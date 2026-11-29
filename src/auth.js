// Accounts, sessions and login rate limiting.
import {hashPassword,verifyPassword,randomToken,sha256,safeEqual} from './security.js';
import {createChallenge} from './mfa.js';
import {cleanEmail} from './accounts.js';

export const COOKIE='__Host-jf_session';
const SESSION_DAYS=30, WINDOW_MIN=15, MAX_USER_FAILS=5, MAX_IP_FAILS=25;
const USERNAME=/^[A-Za-z0-9._@-]{3,64}$/;
const httpError=(status,message)=>Object.assign(new Error(message),{status});

export function cookieValue(request,name){
 for(const part of (request.headers.get('Cookie')||'').split(';')){const i=part.indexOf('=');if(i>0&&part.slice(0,i).trim()===name)return part.slice(i+1).trim();}
 return null;
}
export const sessionCookie=(token,maxAge)=>`${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;

export async function audit(db,userId,action,detail){
 try{await db.prepare('INSERT INTO audit_log(user_id,action,detail) VALUES (?,?,?)').bind(userId||null,action,detail==null?null:String(detail).slice(0,500)).run();}catch{}
}

export async function currentUser(request,env){
 const token=cookieValue(request,COOKIE);
 if(!token||token.length>100)return null;
 return await env.DB.prepare("SELECT u.id,u.username,u.name,u.email,u.role,u.access FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>datetime('now') AND u.disabled=0 AND u.approved=1 AND u.deleted_at IS NULL").bind(await sha256(token)).first();
}

async function tooMany(db,key,max){
 const row=await db.prepare("SELECT failures FROM login_attempts WHERE key=? AND window_start>datetime('now',?)").bind(key,'-'+WINDOW_MIN+' minutes').first();
 return row&&row.failures>=max;
}
async function fail(db,key){
 await db.prepare("INSERT INTO login_attempts(key,failures,window_start) VALUES (?,1,datetime('now')) ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN window_start>datetime('now',?) THEN failures+1 ELSE 1 END, window_start=CASE WHEN window_start>datetime('now',?) THEN window_start ELSE datetime('now') END").bind(key,'-'+WINDOW_MIN+' minutes','-'+WINDOW_MIN+' minutes').run();
}

export async function login(request,env){
 const body=await request.json().catch(()=>null);
 const username=typeof body?.username==='string'?body.username.trim():'',password=typeof body?.password==='string'?body.password:'';
 if(!username||!password||username.length>200||password.length>200)throw httpError(400,'Enter your email and password');
 const db=env.DB,ip=request.headers.get('CF-Connecting-IP')||'unknown',ukey='u:'+username.toLowerCase(),ikey='ip:'+ip;
 if(await tooMany(db,ukey,MAX_USER_FAILS)||await tooMany(db,ikey,MAX_IP_FAILS))throw httpError(429,'Too many attempts. Wait 15 minutes and try again.');
 // Sign in with email address or username.
 let user=await db.prepare('SELECT * FROM users WHERE deleted_at IS NULL AND (username=? COLLATE NOCASE OR (email IS NOT NULL AND lower(email)=lower(?))) ORDER BY username=? COLLATE NOCASE DESC LIMIT 1').bind(username,username,username).first();
 // First sign-in: with no accounts yet, "owner" + the DEV_PASSWORD secret creates the owner account.
 if(!user){
  // (Self sign-ups waiting for approval don't count: they can't stop the owner from setting up.)
  const count=(await db.prepare("SELECT count(*) n FROM users WHERE role='owner'").first()).n;
  if(count===0&&username.toLowerCase()==='owner'&&env.DEV_PASSWORD&&env.DEV_PASSWORD.length>=24&&safeEqual(password,env.DEV_PASSWORD)){
   const id=crypto.randomUUID();
   await db.prepare("INSERT OR IGNORE INTO users(id,username,name,password_hash,role) VALUES (?,?,?,?,'owner')").bind(id,'owner','Owner',await hashPassword(password)).run();
   user=await db.prepare("SELECT * FROM users WHERE username='owner'").first();
   await audit(db,user.id,'account.bootstrap','Owner account created on first sign-in');
  }
 }
 // After restoring from a backup file (passwords are never in backups), an owner account is reclaimed with the
 // same DEV_PASSWORD deployment secret used for the very first sign-in. Other accounts wait for an owner reset.
 if(user&&user.password_hash==='!restored'&&user.role==='owner'&&!user.disabled&&env.DEV_PASSWORD&&env.DEV_PASSWORD.length>=24&&safeEqual(password,env.DEV_PASSWORD)){
  await db.prepare("UPDATE users SET password_hash=?,password_changed_at=datetime('now') WHERE id=? AND password_hash='!restored'").bind(await hashPassword(password),user.id).run();
  user=await db.prepare('SELECT * FROM users WHERE id=?').bind(user.id).first();
  await audit(db,user.id,'account.restored','Owner account reclaimed after a restore');
 }
 const ok=user&&!user.disabled&&await verifyPassword(password,user.password_hash);
 if(!ok){await fail(db,ukey);await fail(db,ikey);await audit(db,user?.id,'login.failed',username);throw httpError(401,'Incorrect email or password');}
 if(!user.approved)throw httpError(403,'Your account is waiting for an owner to approve it. You’ll be able to sign in once they do.');
 await db.prepare('DELETE FROM login_attempts WHERE key=?').bind(ukey).run();
 await db.prepare("DELETE FROM sessions WHERE expires_at<=datetime('now')").run();
 // Two-step sign-in: the password alone doesn't create a session; the authenticator code finishes it.
 if(user.totp_secret)return {mfaRequired:true,challenge:await createChallenge(env,user.id)};
 const token=randomToken(32);
 await db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,datetime('now',?))").bind(await sha256(token),user.id,'+'+SESSION_DAYS+' days').run();
 await audit(db,user.id,'login','');
 return {user:{id:user.id,username:user.username,name:user.name,email:user.email,role:user.role,access:user.access},cookie:sessionCookie(token,SESSION_DAYS*86400)};
}

export async function logout(request,env){
 const token=cookieValue(request,COOKIE);
 if(token)await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(token)).run();
 return sessionCookie('',0);
}

function checkNewPassword(pw){if(typeof pw!=='string'||pw.length<12||pw.length>200)throw httpError(400,'Password must be at least 12 characters');}
function checkUsername(u){if(typeof u!=='string'||!USERNAME.test(u))throw httpError(400,'Username must be 3–64 characters: letters, numbers, . _ @ -');}
const cleanName=n=>{if(n==null||n==='')return null;if(typeof n!=='string'||n.length>100)throw httpError(400,'Invalid name');return n.trim()||null;};

export async function changePassword(request,env,user){
 const {current,next}=await request.json();
 checkNewPassword(next);
 const row=await env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(user.id).first();
 if(typeof current!=='string'||!await verifyPassword(current,row.password_hash))throw httpError(400,'Current password is incorrect');
 const keep=await sha256(cookieValue(request,COOKIE)||'');
 await env.DB.batch([
  env.DB.prepare("UPDATE users SET password_hash=?,password_changed_at=datetime('now') WHERE id=?").bind(await hashPassword(next),user.id),
  env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').bind(user.id,keep),
 ]);
 await audit(env.DB,user.id,'password.changed','');
}

export async function updateAccount(request,env,user){
 const body=await request.json();const sets=[],args=[];
 if('username' in body){checkUsername(body.username);sets.push('username=?');args.push(body.username);}
 if('name' in body){sets.push('name=?');args.push(cleanName(body.name));}
 if('email' in body){sets.push('email=?');args.push(body.email?cleanEmail(body.email):null);}
 if(!sets.length)throw httpError(400,'Nothing to update');
 try{await env.DB.prepare('UPDATE users SET '+sets.join(',')+' WHERE id=?').bind(...args,user.id).run();}
 catch(e){if(/UNIQUE/i.test(e.message))throw httpError(409,'That username or email is already used by another account');throw e;}
 await audit(env.DB,user.id,'account.updated',Object.keys(body).join(','));
}

const requireOwner=user=>{if(user.role!=='owner')throw httpError(403,'Only an owner can manage team members');};
export async function listUsers(env,user){
 requireOwner(user);
 return (await env.DB.prepare("SELECT id,username,name,email,role,access,hourly_rate_cents,disabled,approved,password_hash='!invite' AS invited,created_at,totp_enabled_at IS NOT NULL AS mfa FROM users WHERE deleted_at IS NULL ORDER BY role='owner' DESC,coalesce(list_position,9999),approved DESC,created_at").all()).results;
}
// Removes a worker: they can't sign in and leave the team list, but their name stays on past timesheets and jobs.
// Owners and your own account can't be removed. Their email is freed so it can be used again.
export async function deleteUser(env,user,id){
 requireOwner(user);
 const t=await env.DB.prepare('SELECT id,username,name,email,role FROM users WHERE id=? AND deleted_at IS NULL').bind(id).first();
 if(!t)throw httpError(404,'User not found');
 if(t.role==='owner')throw httpError(400,'Owners can’t be deleted');
 if(t.id===user.id)throw httpError(400,'You can’t delete your own account');
 const open="SELECT id FROM jobs WHERE status IN ('unscheduled','scheduled','in_progress')";
 await env.DB.batch([
  env.DB.prepare("UPDATE users SET disabled=1,deleted_at=datetime('now'),email=NULL,username=substr('deleted-'||substr(id,1,8)||'-'||username,1,64) WHERE id=?").bind(id),
  env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
  env.DB.prepare('DELETE FROM password_resets WHERE user_id=?').bind(id),
  env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id=?').bind(id),
  env.DB.prepare('DELETE FROM crew_members WHERE user_id=?').bind(id),
  env.DB.prepare(`DELETE FROM job_assignments WHERE user_id=? AND job_id IN (${open})`).bind(id),
 ]);
 await audit(env.DB,user.id,'user.deleted',(t.name||t.username)+(t.email?' <'+t.email+'>':''));
 return {deleted:true};
}
// Owners add people by email (they get a "set your password" link) or with a username + temporary password.
export async function createUser(request,env,user,origin){
 requireOwner(user);
 const b=await request.json();
 const email=b.email?cleanEmail(b.email):null,username=b.username?String(b.username).trim():email;
 if(!username)throw httpError(400,'Enter their email address');
 checkUsername(username);
 const invite=!b.password;if(!invite)checkNewPassword(b.password);
 const role=b.role==='owner'?'owner':'member',access=b.access==='crew'?'crew':'office',id=crypto.randomUUID();
 try{await env.DB.prepare('INSERT INTO users(id,username,name,email,password_hash,role,access) VALUES (?,?,?,?,?,?,?)').bind(id,username,cleanName(b.name),email,invite?'!invite':await hashPassword(b.password),role,access).run();}
 catch(e){if(/UNIQUE/i.test(e.message))throw httpError(409,'That email or username is already used by another account');throw e;}
 await audit(env.DB,user.id,'user.created',username+' ('+(role==='owner'?role:access)+')');
 if(!invite)return {id};
 // A new account by email: send the setup link (or hand it back to copy when email isn't working).
 const {sendLink}=await import('./accounts.js');
 try{return {id,...await sendLink(env,user,id,{},origin)};}
 catch(e){const r=await sendLink(env,user,id,{copy:true},origin);return {id,emailError:e.message,...r};}
}
export async function updateUser(request,env,user,id){
 requireOwner(user);
 const b=await request.json(),target=await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
 if(!target)throw httpError(404,'User not found');
 const stmts=[];
 if('role' in b||'disabled' in b){
  const role=b.role==null?target.role:b.role==='owner'?'owner':'member',disabled=b.disabled==null?target.disabled:b.disabled?1:0;
  if(target.role==='owner'&&(role!=='owner'||disabled)){
   const owners=(await env.DB.prepare("SELECT count(*) n FROM users WHERE role='owner' AND disabled=0").first()).n;
   if(owners<=1)throw httpError(400,'Keep at least one active owner');
  }
  stmts.push(env.DB.prepare('UPDATE users SET role=?,disabled=? WHERE id=?').bind(role,disabled,id));
  if(disabled)stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id));
 }
 if('access' in b){if(!['office','crew'].includes(b.access))throw httpError(400,'Access must be office or crew');stmts.push(env.DB.prepare('UPDATE users SET access=? WHERE id=?').bind(b.access,id),env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id));}
 if('email' in b)stmts.push(env.DB.prepare('UPDATE users SET email=? WHERE id=?').bind(b.email?cleanEmail(b.email):null,id));
 if('name' in b)stmts.push(env.DB.prepare('UPDATE users SET name=? WHERE id=?').bind(cleanName(b.name),id));
 if('hourlyRateCents' in b){if(!Number.isSafeInteger(b.hourlyRateCents)||b.hourlyRateCents<0||b.hourlyRateCents>100000)throw httpError(400,'Enter an hourly rate');stmts.push(env.DB.prepare('UPDATE users SET hourly_rate_cents=? WHERE id=?').bind(b.hourlyRateCents,id));}
 if('password' in b){checkNewPassword(b.password);stmts.push(env.DB.prepare("UPDATE users SET password_hash=?,password_changed_at=datetime('now') WHERE id=?").bind(await hashPassword(b.password),id),env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id));}
 if(!stmts.length)throw httpError(400,'Nothing to update');
 try{await env.DB.batch(stmts);}catch(e){if(/UNIQUE/i.test(e.message))throw httpError(409,'That email is already used by another account');throw e;}
 await audit(env.DB,user.id,'user.updated',target.username+': '+Object.keys(b).join(','));
}
