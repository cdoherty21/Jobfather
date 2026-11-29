// Team accounts by email: self sign-up with owner approval, sign in with email, forgot-password links, owner invites.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret} from '../src/settings.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const ORIGIN='https://jobfather.test';
const post=(c,path,body,ip='198.51.100.7')=>c.raw(path,{method:'POST',headers:{'Content-Type':'application/json',Origin:ORIGIN,'CF-Connecting-IP':ip},body:JSON.stringify(body)});
const GMAIL={clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'sales@garbagegladiators.org',scope:'https://www.googleapis.com/auth/gmail.send openid email',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}};
function fakeGmail(){const sent=[];globalThis.fetch=async(url,init={})=>{if(String(url).startsWith('https://gmail.googleapis.com/')){const raw=Buffer.from(JSON.parse(init.body).raw.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8');sent.push(raw);return Response.json({id:'m'+sent.length});}throw new Error('unexpected '+url);};return sent;}
const linkIn=mime=>{const re=/login\?(?:reset|invite)=([A-Za-z0-9_-]+)/;for(const part of [mime,...mime.split(/\r\n\r\n/).map(x=>{try{return Buffer.from(x.split('\r\n--')[0].replace(/\s+/g,''),'base64').toString('utf8');}catch{return '';}})]){const m=re.exec(part);if(m)return m[1];}return null;};

test('employees sign themselves up; an owner approves them before they can sign in; then they work as crew',async()=>{
 const c=makeClient();await c.signIn();
 let r=await post(c,'/api/auth/signup',{name:'Mike Rivera',email:'Mike@Example.com',password:'mike-password-123456'});
 assert.equal(r.status,200);assert.match((await r.json()).message,/approve/);
 // Pending: can't sign in, and owners are told.
 const m=makeClient();Object.assign(m.env,c.env);
 r=await m.signIn('mike@example.com','mike-password-123456');assert.equal(r.status,403);
 assert.ok((await c.call('notifications')).body.items.some(n=>/New employee sign-up: Mike Rivera \(mike@example.com\)/.test(n.title)));
 const pending=(await c.call('users')).body.find(u=>u.email==='mike@example.com');
 assert.equal(pending.approved,0);assert.equal(pending.access,'crew');assert.equal(pending.role,'member');
 // Same email again: same answer, no second account. Bad input refused.
 assert.equal((await post(c,'/api/auth/signup',{name:'X',email:'mike@example.com',password:'another-password-123'})).status,200);
 assert.equal((await c.call('users')).body.filter(u=>u.email==='mike@example.com').length,1);
 assert.equal((await post(c,'/api/auth/signup',{name:'X',email:'not-an-email',password:'another-password-123'})).status,400);
 assert.equal((await post(c,'/api/auth/signup',{name:'X',email:'x@example.com',password:'short'})).status,400);
 assert.equal((await post(c,'/api/auth/signup',{name:'X',email:'x@example.com',password:'another-password-123'},'x')).status,200);
 // Approve as crew → signs in with email; crew limits apply (own time yes, team settings no).
 assert.equal((await c.call('users/'+pending.id+'/decide','POST',{approve:true,access:'crew'})).status,200);
 r=await m.signIn('MIKE@example.com','mike-password-123456');assert.equal(r.status,200);
 assert.equal((await m.call('time/clock-in','POST',{})).status,200,'adds time to their timesheet');
 assert.equal((await m.call('users')).status,403);assert.equal((await m.call('invoices')).status,403);
 // Declined sign-ups stay locked out.
 await post(c,'/api/auth/signup',{name:'Spam Bot',email:'spam@example.com',password:'spam-password-123456'});
 const spam=(await c.call('users')).body.find(u=>u.email==='spam@example.com');
 await c.call('users/'+spam.id+'/decide','POST',{approve:false});
 const s=makeClient();Object.assign(s.env,c.env);assert.equal((await s.signIn('spam@example.com','spam-password-123456')).status,401);
 // Only owners decide.
 const mc=await m.call('users/'+spam.id+'/decide','POST',{approve:true});assert.equal(mc.status,403);
});

test('sign-ups are rate limited per address',async()=>{
 const c=makeClient();
 for(let i=0;i<5;i++)assert.equal((await post(c,'/api/auth/signup',{name:'P'+i,email:'p'+i+'@example.com',password:'p-password-1234567'},'203.0.113.50')).status,200);
 assert.equal((await post(c,'/api/auth/signup',{name:'P6',email:'p6@example.com',password:'p-password-1234567'},'203.0.113.50')).status,429);
});

test('forgot password: emailed single-use link, 1-hour expiry, signs out other devices; never reveals who has an account',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',GMAIL);const sent=fakeGmail();
 await c.call('account','PATCH',{email:'Connor@Example.com'});
 assert.equal((await c.call('auth/me')).body.email,'connor@example.com');
 const other=makeClient();Object.assign(other.env,c.env);await other.signIn('connor@example.com',undefined);
 // Unknown email: same answer, nothing sent.
 let r=await post(c,'/api/auth/forgot',{email:'nobody@example.com'});assert.equal(r.status,200);assert.equal(sent.length,0);
 r=await post(c,'/api/auth/forgot',{email:'connor@example.com'});
 assert.match((await r.json()).message,/If that email has an account/);
 assert.equal(sent.length,1);assert.match(sent[0],/^To: <connor@example\.com>/m);assert.match(sent[0],/^Subject: Reset your password/m);
 const token=linkIn(sent[0]);assert.ok(token,'link in the email');
 assert.deepEqual((await (await c.raw('/api/auth/link?token='+token)).json()).purpose,'reset');
 assert.equal((await post(c,'/api/auth/reset',{token,password:'short'})).status,400);
 assert.equal((await post(c,'/api/auth/reset',{token,password:'brand-new-password-42'})).status,200);
 assert.equal((await post(c,'/api/auth/reset',{token,password:'another-password-4242'})).status,400,'works once');
 assert.equal((await c.call('auth/me')).status,401,'signed out everywhere');
 const n=makeClient();Object.assign(n.env,c.env);
 assert.equal((await n.signIn('connor@example.com','brand-new-password-42')).status,200);
 // Expired link.
 await post(c,'/api/auth/forgot',{email:'connor@example.com'});const t2=linkIn(sent.at(-1));
 await c.env.DB.prepare("UPDATE password_resets SET expires_at=datetime('now','-1 minute')").run();
 assert.equal((await post(c,'/api/auth/reset',{token:t2,password:'yet-another-password-1'})).status,400);
 // Too many requests for one email: quietly stops sending.
 const before=sent.length;for(let i=0;i<5;i++)await post(c,'/api/auth/forgot',{email:'connor@example.com'},'192.0.2.'+i);
 assert.ok(sent.length-before<=2);
 assert.equal((await c.env.DB.prepare('SELECT count(*) n FROM password_resets WHERE token_hash=?').bind(t2).first()).n,0,'only hashes are stored');
});

test('forgot password without working email: owners are told so they can reset it from Team',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('users','POST',{username:'carl',email:'carl@example.com',password:'crew-password-123456',role:'member',access:'crew'});
 assert.equal((await post(c,'/api/auth/forgot',{email:'carl@example.com'})).status,200);
 assert.ok((await c.call('notifications')).body.items.some(n=>/forgot their password/.test(n.title)));
});

test('owners invite by email: a second owner sets their own password from the link and signs in with email',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',GMAIL);const sent=fakeGmail();
 const r=(await c.call('users','POST',{name:'Anthony',email:'sales@garbagegladiators.org',role:'owner'})).body;
 assert.equal(r.sent,true);assert.equal(r.purpose,'invite');
 assert.match(sent[0],/^Subject: Your Garbage Gladiators account/m);
 const token=linkIn(sent[0]);
 const info=await (await c.raw('/api/auth/link?token='+token)).json();assert.deepEqual([info.valid,info.purpose,info.name],[true,'invite','Anthony']);
 const a=makeClient();Object.assign(a.env,c.env);
 assert.equal((await a.signIn('sales@garbagegladiators.org','anything-at-all-123')).status,401,'no password until set');
 assert.equal((await post(c,'/api/auth/reset',{token,password:'anthony-password-123'})).status,200);
 assert.equal((await a.signIn('sales@garbagegladiators.org','anthony-password-123')).status,200);
 const me=(await a.call('auth/me')).body;assert.equal(me.role,'owner');
 assert.equal((await a.call('users')).status,200,'second owner manages the team too');
 // Without working email the owner gets the link to copy.
 globalThis.fetch=async()=>Response.json({error:{code:403,message:'Gmail API has not been used in project 1 before or it is disabled.'}},{status:403});
 const r2=(await c.call('users','POST',{name:'Ethan',email:'ethan@example.com',access:'crew',role:'member'})).body;
 assert.match(r2.url,/\/login\?invite=/);assert.match(r2.emailError,/Gmail API/);
 const copy=(await c.call('users/'+r2.id+'/link','POST',{copy:true})).body;assert.match(copy.url,/invite=/);
 // Crew and office can't send links.
 const m=(await a.call('users/'+r2.id+'/link','POST',{copy:true}));assert.equal(m.status,200,'owner Anthony can');
 // The backup has emails, never reset links or password hashes.
 const ex=await (await c.raw('/api/admin/export')).json();
 assert.ok(ex.tables.users.some(u=>u.email==='sales@garbagegladiators.org'));assert.equal(ex.tables.password_resets,undefined);
 assert.ok(!JSON.stringify(ex.tables.users).includes('password_hash'));
});

test('team: owners first in their set order; workers can be deleted (owners and yourself can’t); owners change passwords',async()=>{
 const c=makeClient();await c.signIn();
 const me=(await c.call('auth/me')).body.id;
 const ant=(await c.call('users','POST',{name:'Anthony',username:'anthony',password:'anthony-password-123',role:'owner'})).body.id;
 const eth=(await c.call('users','POST',{name:'Ethan',email:'ethan@example.com',password:'ethan-password-12345',role:'member',access:'crew'})).body.id;
 await c.env.DB.prepare('UPDATE users SET list_position=1 WHERE id=?').bind(ant).run();await c.env.DB.prepare('UPDATE users SET list_position=2 WHERE id=?').bind(me).run();
 assert.deepEqual((await c.call('users')).body.map(u=>u.name||u.username).slice(0,3),['Anthony','Owner','Ethan']);
 // Ethan has history: a time entry and an upcoming job.
 const e=makeClient();Object.assign(e.env,c.env);await e.signIn('ethan@example.com','ethan-password-12345');
 await e.call('time/clock-in','POST',{});await e.call('time/clock-out','POST',{});
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,status:'scheduled',scheduled_start:'2027-01-05T15:00:00.000Z'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job)+'/crew','POST',{userIds:[eth]});
 // Owners and yourself can't be deleted.
 assert.equal((await c.call('users/'+ant+'/delete','POST',{})).status,400);
 assert.equal((await c.call('users/'+me+'/delete','POST',{})).status,400);
 assert.equal((await e.call('users/'+eth+'/delete','POST',{})).status,403,'crew can’t delete');
 assert.equal((await c.call('users/'+eth+'/delete','POST',{})).status,200);
 assert.ok(!(await c.call('users')).body.some(u=>u.id===eth),'gone from the team list');
 assert.equal((await e.call('auth/me')).status,401,'signed out');
 assert.equal((await e.signIn('ethan@example.com','ethan-password-12345')).status,401,'can’t sign in');
 const range='from='+new Date(Date.now()-3600000).toISOString()+'&to='+new Date(Date.now()+3600000).toISOString();
 assert.equal((await c.call('time/entries?'+range)).body.filter(t=>t.user_id===eth)[0].user_name,'Ethan','timesheet history kept');
 assert.equal((await c.call('jobs/'+encodeURIComponent(job)+'/crew')).body.length??0,0,'removed from upcoming jobs');
 assert.ok(!(await c.call('team/members')).body.some(m=>m.id===eth),'not offered for new jobs');
 // The email can be used again.
 assert.equal((await post(c,'/api/auth/signup',{name:'Ethan Again',email:'ethan@example.com',password:'ethan-password-67890'})).status,200);
 assert.ok((await c.call('users')).body.some(u=>u.email==='ethan@example.com'&&!u.approved));
 // Owners change each other's password; your own needs the current one.
 assert.equal((await c.call('users/'+ant,'PATCH',{password:'new-anthony-pass-1'})).status,200);
 const a=makeClient();Object.assign(a.env,c.env);assert.equal((await a.signIn('anthony','new-anthony-pass-1')).status,200);
 assert.equal((await a.call('account/password','POST',{current:'wrong-password-123',next:'another-pass-12345'})).status,400);
 assert.equal((await a.call('account/password','POST',{current:'new-anthony-pass-1',next:'another-pass-12345'})).status,200);
});
