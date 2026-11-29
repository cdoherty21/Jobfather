// Team accounts by email: employee self sign-up (an owner approves before they can sign in), forgotten-password
// links sent by email, and owner invites ("set your password" links). Links are random, single use, stored only
// as a hash, and expire (reset: 1 hour, invite: 7 days). Answers never reveal whether an email has an account.
import {hashPassword,randomToken,sha256} from './security.js';
import {audit} from './auth.js';
import {notify} from './notify.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const EMAIL=/^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/;
export const cleanEmail=e=>{const s=String(e||'').trim().toLowerCase();if(!s||s.length>200||!EMAIL.test(s))throw httpError(400,'Enter a valid email address');return s;};
export function checkNewPassword(pw){if(typeof pw!=='string'||pw.length<12||pw.length>200)throw httpError(400,'Password must be at least 12 characters');}
const HOURS={reset:1,invite:24*7};

// Simple per-key rate limit (shares the login attempts table).
async function limited(db,key,max,minutes=60){
 const row=await db.prepare("SELECT failures,window_start>datetime('now',?) fresh FROM login_attempts WHERE key=?").bind('-'+minutes+' minutes',key).first();
 if(row&&row.fresh&&row.failures>=max)return true;
 await db.prepare("INSERT INTO login_attempts(key,failures,window_start) VALUES (?,1,datetime('now')) ON CONFLICT(key) DO UPDATE SET failures=CASE WHEN window_start>datetime('now',?) THEN failures+1 ELSE 1 END, window_start=CASE WHEN window_start>datetime('now',?) THEN window_start ELSE datetime('now') END").bind(key,'-'+minutes+' minutes','-'+minutes+' minutes').run();
 return false;
}
const owners=async env=>(await env.DB.prepare("SELECT id FROM users WHERE role='owner' AND disabled=0 AND approved=1").all()).results.map(r=>r.id);
async function tellOwners(env,n){for(const id of await owners(env))await notify(env,{...n,userId:id,dedupeKey:n.dedupeKey?n.dedupeKey+':'+id:null});}

// ---------- Self sign-up ----------
export async function signup(request,env){
 const b=await request.json().catch(()=>({}));
 const name=String(b.name||'').trim().slice(0,100),email=cleanEmail(b.email);checkNewPassword(b.password);
 if(!name)throw httpError(400,'Enter your name');
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';
 if(await limited(env.DB,'signup:'+ip,5))throw httpError(429,'Too many sign-ups from here. Try again later.');
 const done={ok:true,message:'Thanks! An owner needs to approve your account. You’ll be able to sign in once they do.'};
 // Already registered (or the email is someone's username): same answer, nothing changes.
 if(await env.DB.prepare('SELECT 1 FROM users WHERE lower(email)=? OR lower(username)=?').bind(email,email).first())return done;
 const id=crypto.randomUUID();
 try{await env.DB.prepare("INSERT INTO users(id,username,name,email,password_hash,role,access,approved) VALUES (?,?,?,?,?,'member','crew',0)").bind(id,email,name,email,await hashPassword(b.password)).run();}
 catch(e){if(/UNIQUE/i.test(e.message))return done;throw e;}
 await audit(env.DB,id,'user.signup',name+' <'+email+'>');
 await tellOwners(env,{kind:'team',title:'New employee sign-up: '+name+' ('+email+')',body:'Approve or decline in Settings → Team.',link:'#/settings/team',dedupeKey:'signup:'+id});
 return done;
}

// ---------- Links (forgot password / invite) ----------
async function makeLink(env,userId,purpose,origin,createdBy=null){
 const token=randomToken(32);
 await env.DB.prepare("DELETE FROM password_resets WHERE user_id=? AND (used_at IS NOT NULL OR expires_at<=datetime('now') OR purpose=?)").bind(userId,purpose).run();
 await env.DB.prepare("INSERT INTO password_resets(token_hash,user_id,purpose,expires_at,created_by) VALUES (?,?,?,datetime('now',?),?)").bind(await sha256(token),userId,purpose,'+'+HOURS[purpose]+' hours',createdBy).run();
 return origin+'/login?'+(purpose==='invite'?'invite':'reset')+'='+token;
}
async function emailLink(env,u,purpose,url){
 const {sendEmail,documentEmail}=await import('./email.js');const {getCompany}=await import('./documents.js');
 const co=await getCompany(env);
 const invite=purpose==='invite';
 const msg=documentEmail({company:co.name,logoUrl:null,heading:invite?'Set up your Jobfather account':'Reset your password',
  intro:(u.name?'Hi '+u.name.split(' ')[0]+',\n\n':'')+(invite?'An account has been created for you. Use the button below to choose your password. The link works once and expires in 7 days.':'Someone (hopefully you) asked to reset your password. Use the button below to choose a new one. The link works once and expires in 1 hour. If you didn’t ask, you can ignore this email.'),
  buttonLabel:invite?'Set my password':'Choose a new password',url,footer:co.name});
 await sendEmail(env,{to:u.email,subject:invite?'Your '+co.name+' account':'Reset your password',fromName:co.name,...msg});
}
export async function forgotPassword(request,env,origin){
 const b=await request.json().catch(()=>({}));
 const done={ok:true,message:'If that email has an account, we’ve sent a link to reset the password. It expires in 1 hour.'};
 let email;try{email=cleanEmail(b.email);}catch{return done;}
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';
 if(await limited(env.DB,'forgot:'+ip,10)||await limited(env.DB,'forgot:'+email,3))return done;
 const u=await env.DB.prepare('SELECT id,name,email FROM users WHERE lower(email)=? AND disabled=0 AND approved=1').bind(email).first();
 if(!u)return done;
 const url=await makeLink(env,u.id,'reset',origin);
 try{await emailLink(env,u,'reset',url);await audit(env.DB,u.id,'password.reset_requested','');}
 catch(e){
  // Email isn't set up (or failed): an owner can still reset it from Settings → Team.
  await audit(env.DB,u.id,'password.reset_email_failed',String(e.message).slice(0,200));
  await tellOwners(env,{kind:'team',title:(u.name||u.email)+' forgot their password',body:'The reset email couldn’t be sent ('+String(e.message).slice(0,120)+'). Reset it in Settings → Team.',link:'#/settings/team',dedupeKey:'forgot:'+u.id+':'+new Date().toISOString().slice(0,13)});
 }
 return done;
}
export async function linkInfo(env,url){
 const token=url.searchParams.get('token')||'';
 if(!/^[A-Za-z0-9_-]{20,100}$/.test(token))return {valid:false};
 const r=await env.DB.prepare("SELECT r.purpose,u.name,u.email FROM password_resets r JOIN users u ON u.id=r.user_id WHERE r.token_hash=? AND r.used_at IS NULL AND r.expires_at>datetime('now') AND u.disabled=0").bind(await sha256(token)).first();
 return r?{valid:true,purpose:r.purpose,name:r.name,email:r.email}:{valid:false};
}
export async function resetPassword(request,env){
 const b=await request.json().catch(()=>({}));
 checkNewPassword(b.password);
 const token=String(b.token||'');
 if(!/^[A-Za-z0-9_-]{20,100}$/.test(token))throw httpError(400,'This link isn’t valid. Ask for a new one.');
 const hash=await sha256(token);
 const r=await env.DB.prepare("SELECT r.user_id,r.purpose FROM password_resets r JOIN users u ON u.id=r.user_id WHERE r.token_hash=? AND r.used_at IS NULL AND r.expires_at>datetime('now') AND u.disabled=0").bind(hash).first();
 if(!r)throw httpError(400,'This link has expired or was already used. Ask for a new one.');
 // Claim the link first so it can't be used twice at the same moment.
 const claim=await env.DB.prepare("UPDATE password_resets SET used_at=datetime('now') WHERE token_hash=? AND used_at IS NULL").bind(hash).run();
 if(!claim.meta.changes)throw httpError(400,'This link was already used. Ask for a new one.');
 await env.DB.batch([
  env.DB.prepare("UPDATE users SET password_hash=?,password_changed_at=datetime('now') WHERE id=?").bind(await hashPassword(b.password),r.user_id),
  env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(r.user_id),
  env.DB.prepare('DELETE FROM password_resets WHERE user_id=? AND token_hash<>?').bind(r.user_id,hash),
 ]);
 await audit(env.DB,r.user_id,r.purpose==='invite'?'password.set_from_invite':'password.reset','');
 return {ok:true};
}

// ---------- Owner tools (Settings → Team) ----------
const requireOwner=user=>{if(user.role!=='owner')throw httpError(403,'Only an owner can manage team members');};
// Emails a setup link (new account) or reset link to a team member; copy=true returns the link instead.
export async function sendLink(env,user,id,b,origin){
 requireOwner(user);
 const u=await env.DB.prepare('SELECT id,name,email,password_hash,disabled,approved FROM users WHERE id=?').bind(id).first();
 if(!u)throw httpError(404,'User not found');
 if(u.disabled)throw httpError(400,'Enable the account first');
 const purpose=u.password_hash==='!invite'?'invite':'reset';
 const url=await makeLink(env,u.id,purpose,origin,user.id);
 await audit(env.DB,user.id,'user.link_'+(b?.copy?'copied':'emailed'),(u.email||u.id)+' '+purpose);
 if(b?.copy)return {url,purpose};
 if(!u.email)throw httpError(400,'Add their email address first, or copy the link instead');
 try{await emailLink(env,u,purpose,url);}catch(e){throw Object.assign(httpError(400,'The email couldn’t be sent: '+e.message+' Copy the link and send it yourself instead.'),{url:null});}
 return {sent:true,purpose};
}
export async function decideSignup(env,user,id,b){
 requireOwner(user);
 const u=await env.DB.prepare('SELECT id,name,email,approved FROM users WHERE id=?').bind(id).first();
 if(!u||u.approved)throw httpError(404,'No sign-up waiting');
 if(b?.approve){
  const access=b.access==='office'?'office':'crew';
  await env.DB.prepare('UPDATE users SET approved=1,access=?,disabled=0 WHERE id=? AND approved=0').bind(access,id).run();
  await audit(env.DB,user.id,'user.approved',(u.email||u.id)+' ('+access+')');
  return {approved:true};
 }
 // Declined: the account is switched off (kept for the activity log), and the email can sign up again later only if an owner re-enables it.
 await env.DB.prepare('UPDATE users SET disabled=1 WHERE id=? AND approved=0').bind(id).run();
 await audit(env.DB,user.id,'user.declined',u.email||u.id);
 return {declined:true};
}
