import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {hotp,base32Encode,base32Decode,verifyTotp,stepNow} from '../src/mfa.js';

const enc=new TextEncoder();
const codeAt=async(secret,t=Date.now())=>hotp(base32Decode(secret),stepNow(t));

test('TOTP matches the RFC 6238 SHA-1 test vectors',async()=>{
 const key=enc.encode('12345678901234567890');
 assert.equal(await hotp(key,Math.floor(59/30)),'287082');
 assert.equal(await hotp(key,Math.floor(1111111109/30)),'081804');
 assert.equal(await hotp(key,Math.floor(2000000000/30)),'279037');
 assert.deepEqual([...base32Decode(base32Encode(key))],[...key]);
 const b32=base32Encode(key);
 assert.equal(await verifyTotp(b32,'287082',{now:59000}),1);
 assert.equal(await verifyTotp(b32,'287082',{now:59000+30000}),1,'one step of clock drift is allowed');
 assert.equal(await verifyTotp(b32,'287082',{now:59000+90000}),null,'old codes expire');
 assert.equal(await verifyTotp(b32,'287082',{now:59000,lastStep:1}),null,'a used code cannot be replayed');
 assert.equal(await verifyTotp(b32,'12345',{now:59000}),null);
});

test('two-step sign-in: setup, login challenge, replay protection, recovery codes, disable',async()=>{
 const c=makeClient();
 assert.equal((await c.signIn()).status,200);
 assert.equal((await c.call('account/mfa')).body.enabled,false);
 assert.equal((await c.call('account/mfa/enable','POST',{code:'123456'})).status,400,'setup must start first');
 const setup=(await c.call('account/mfa/setup','POST',{})).body;
 assert.match(setup.otpauth,/^otpauth:\/\/totp\/Jobfather%3Aowner\?secret=[A-Z2-7]+&issuer=Jobfather/);
 assert.equal((await c.call('account/mfa/enable','POST',{code:'000000'})).status,400);
 const on=await c.call('account/mfa/enable','POST',{code:await codeAt(setup.secret)});
 assert.equal(on.status,200);assert.equal(on.body.recoveryCodes.length,8);
 const row=await c.env.DB.prepare('SELECT totp_secret,recovery_codes FROM users').first();
 assert.ok(!row.totp_secret.includes(setup.secret),'secret is stored encrypted');
 assert.ok(!row.recovery_codes.includes(on.body.recoveryCodes[0]),'recovery codes are stored hashed');

 // Password alone no longer signs in.
 await c.call('auth/logout','POST',{});c.logout();
 const first=await c.signIn();
 assert.equal(first.status,200);assert.equal(first.body.mfaRequired,true);assert.ok(first.body.challenge);
 assert.equal((await c.call('customers')).status,401,'no session yet');
 assert.equal((await c.call('auth/mfa','POST',{challenge:first.body.challenge,code:'000000'})).status,401);
 // The code used to enable is already spent (replay protection), so wait for the next step via a fake clock is not possible here:
 // use a recovery code instead, which is single-use.
 const rc=on.body.recoveryCodes[0];
 const done=await c.call('auth/mfa','POST',{challenge:first.body.challenge,code:rc.toUpperCase()});
 assert.equal(done.status,200);assert.equal(done.body.user.username,'owner');
 assert.equal((await c.call('customers')).status,200);
 assert.equal((await c.call('account/mfa')).body.recoveryCodesLeft,7);
 // The challenge is gone after success, and the recovery code can't be reused.
 assert.equal((await c.call('auth/mfa','POST',{challenge:first.body.challenge,code:rc})).status,401);
 c.logout();
 const again=await c.signIn();
 assert.equal((await c.call('auth/mfa','POST',{challenge:again.body.challenge,code:rc})).status,401);

 // Five wrong codes (the reused recovery code was the first) lock the challenge, even for a correct code.
 for(let i=0;i<4;i++)assert.equal((await c.call('auth/mfa','POST',{challenge:again.body.challenge,code:'111111'})).status,401);
 assert.equal((await c.call('auth/mfa','POST',{challenge:again.body.challenge,code:on.body.recoveryCodes[1]})).status,429);
 // Expired challenges are rejected.
 const late=await c.signIn();
 await c.env.DB.prepare("UPDATE login_challenges SET expires_at=datetime('now','-1 minute')").run();
 assert.equal((await c.call('auth/mfa','POST',{challenge:late.body.challenge,code:on.body.recoveryCodes[1]})).status,401);

 const ok=await c.signIn();
 assert.equal((await c.call('auth/mfa','POST',{challenge:ok.body.challenge,code:on.body.recoveryCodes[2]})).status,200);
 assert.equal((await c.call('account/mfa/disable','POST',{password:'wrong-password-000'})).status,400);
 assert.equal((await c.call('account/mfa/disable','POST',{password:'integration-test-password-0123456789'})).status,200);
 c.logout();
 const plain=await c.signIn();
 assert.equal(plain.body.user.username,'owner','password-only sign-in works again');
 const audit=(await c.call('audit')).body.map(a=>a.action);
 for(const a of ['mfa.enabled','mfa.disabled','mfa.recovery_code_used','login.mfa_failed'])assert.ok(audit.includes(a),a);
});

test('owners can reset a team member’s two-step sign-in; members cannot',async()=>{
 const c=makeClient();await c.signIn();
 const m=(await c.call('users','POST',{username:'mike',password:'member-password-123456',role:'member'})).body;
 // A second browser on the same database.
 const mc=makeClient();Object.assign(mc.env,c.env);
 const ownerId=(await c.call('auth/me')).body.id;
 assert.equal((await mc.signIn('mike','member-password-123456')).status,200);
 const setup=(await mc.call('account/mfa/setup','POST',{})).body;
 assert.equal((await mc.call('account/mfa/enable','POST',{code:await codeAt(setup.secret)})).status,200);
 assert.equal((await c.call('users')).body.find(u=>u.username==='mike').mfa,1);
 assert.equal((await mc.call('users/'+ownerId+'/mfa-reset','POST',{})).status,403);
 assert.equal((await c.call('users/'+m.id+'/mfa-reset','POST',{})).status,200);
 assert.equal((await c.call('users')).body.find(u=>u.username==='mike').mfa,0);
});

test('sign-out clears the browser cache and storage',async()=>{
 const c=makeClient();await c.signIn();
 const r=await c.raw('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://jobfather.test'},body:'{}'});
 assert.equal(r.status,200);
 assert.equal(r.headers.get('Clear-Site-Data'),'"cache", "storage"');
});

test('owner backup export includes business data but never secrets',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('customers','POST',{name:'Backup Client',phone:'585-555-0100'});
 await c.call('company','POST',{name:'Garbage Gladiators'});
 const r=await c.raw('/api/admin/export');
 assert.equal(r.status,200);
 assert.match(r.headers.get('Content-Disposition'),/attachment; filename="jobfather-export-\d{4}-\d{2}-\d{2}\.json"/);
 const text=await r.text(),data=JSON.parse(text);
 assert.equal(data.format,'jobfather-export');
 assert.equal(data.tables.customers[0].name,'Backup Client');
 assert.equal(data.tables.settings[0].key,'company');
 assert.ok(!('sessions' in data.tables)&&!('login_challenges' in data.tables)&&!('comm_media' in data.tables));
 assert.ok(!text.includes('password_hash')&&!text.includes('totp_secret')&&!text.includes('pbkdf2'),'no credentials in the export');
 assert.ok(data.tables.users[0].username);
 // Members can't export.
 await c.call('users','POST',{username:'mike',password:'member-password-123456',role:'member'});
 c.logout();await c.signIn('mike','member-password-123456');
 assert.equal((await c.raw('/api/admin/export')).status,403);
});
