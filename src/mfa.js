// Two-factor sign-in with authenticator apps (TOTP, RFC 6238: 30-second steps, 6 digits, SHA-1),
// single-use recovery codes, and short-lived login challenges between the password and code steps.
import {encryptJson,decryptJson,randomToken,sha256,safeEqual,verifyPassword} from './security.js';
import {audit,sessionCookie,COOKIE} from './auth.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(bytes){let bits=0,value=0,out='';for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=B32[(value>>>(bits-5))&31];bits-=5;}}if(bits>0)out+=B32[(value<<(5-bits))&31];return out;}
export function base32Decode(s){const clean=String(s).toUpperCase().replace(/[^A-Z2-7]/g,'');let bits=0,value=0;const out=[];for(const c of clean){value=(value<<5)|B32.indexOf(c);bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}return new Uint8Array(out);}
export async function hotp(secretBytes,counter){
 const msg=new Uint8Array(8);let c=counter;for(let i=7;i>=0;i--){msg[i]=c&255;c=Math.floor(c/256);}
 const key=await crypto.subtle.importKey('raw',secretBytes,{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const h=new Uint8Array(await crypto.subtle.sign('HMAC',key,msg));
 const o=h[19]&15;const bin=((h[o]&127)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3];
 return String(bin%1000000).padStart(6,'0');
}
export const stepNow=(t=Date.now())=>Math.floor(t/30000);
// Accepts the current step ±1 (clock drift); returns the matched step or null.
export async function verifyTotp(secretB32,code,{now=Date.now(),lastStep=null}={}){
 if(!/^\d{6}$/.test(String(code||'')))return null;
 const key=base32Decode(secretB32),s=stepNow(now);
 for(const step of [s,s-1,s+1]){if(lastStep!=null&&step<=lastStep)continue;if(safeEqual(await hotp(key,step),String(code)))return step;}
 return null;
}

export async function mfaStatus(env,user){
 const r=await env.DB.prepare('SELECT totp_enabled_at,recovery_codes FROM users WHERE id=?').bind(user.id).first();
 return {enabled:!!r?.totp_enabled_at,enabledAt:r?.totp_enabled_at||null,recoveryCodesLeft:r?.recovery_codes?JSON.parse(r.recovery_codes).length:0};
}
export async function mfaSetup(env,user){
 const secret=base32Encode(crypto.getRandomValues(new Uint8Array(20)));
 await env.DB.prepare('UPDATE users SET totp_pending=? WHERE id=?').bind(await encryptJson(env,{secret}),user.id).run();
 const label=encodeURIComponent('Jobfather:'+user.username);
 return {secret,otpauth:'otpauth://totp/'+label+'?secret='+secret+'&issuer=Jobfather&algorithm=SHA1&digits=6&period=30'};
}
async function newRecoveryCodes(){
 const codes=Array.from({length:8},()=>randomToken(8).replace(/[-_]/g,'x').slice(0,10).toLowerCase());
 return {codes,hashes:await Promise.all(codes.map(c=>sha256(c)))};
}
export async function mfaEnable(env,user,{code}){
 const r=await env.DB.prepare('SELECT totp_pending FROM users WHERE id=?').bind(user.id).first();
 if(!r?.totp_pending)throw httpError(400,'Start setup first');
 const {secret}=await decryptJson(env,r.totp_pending);
 const step=await verifyTotp(secret,code);
 if(step==null)throw httpError(400,'That code didn’t match. Check the time on your phone and try the newest code.');
 const {codes,hashes}=await newRecoveryCodes();
 await env.DB.prepare("UPDATE users SET totp_secret=?,totp_pending=NULL,totp_enabled_at=datetime('now'),totp_last_step=?,recovery_codes=? WHERE id=?").bind(await encryptJson(env,{secret}),step,JSON.stringify(hashes),user.id).run();
 await audit(env.DB,user.id,'mfa.enabled','');
 return {recoveryCodes:codes};
}
export async function mfaDisable(env,user,{password,targetUserId}){
 const id=targetUserId||user.id;
 if(targetUserId&&targetUserId!==user.id){if(user.role!=='owner')throw httpError(403,'Only an owner can reset another person’s two-step sign-in');}
 else{
  const r=await env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(user.id).first();
  if(typeof password!=='string'||!await verifyPassword(password,r.password_hash))throw httpError(400,'Password is incorrect');
 }
 await env.DB.prepare('UPDATE users SET totp_secret=NULL,totp_pending=NULL,totp_enabled_at=NULL,totp_last_step=NULL,recovery_codes=NULL WHERE id=?').bind(id).run();
 await audit(env.DB,user.id,'mfa.disabled',id===user.id?'':'reset for '+id);
}

// Called after a correct password for users with two-step sign-in: issue a 5-minute challenge.
export async function createChallenge(env,userId){
 const token=randomToken(24);
 await env.DB.prepare("DELETE FROM login_challenges WHERE expires_at<datetime('now') OR user_id=?").bind(userId).run();
 await env.DB.prepare("INSERT INTO login_challenges(token_hash,user_id,expires_at) VALUES (?,?,datetime('now','+5 minutes'))").bind(await sha256(token),userId).run();
 return token;
}
export async function completeChallenge(env,{challenge,code}){
 if(typeof challenge!=='string'||challenge.length>100)throw httpError(400,'Sign in again');
 const h=await sha256(challenge);
 const c=await env.DB.prepare("SELECT * FROM login_challenges WHERE token_hash=? AND expires_at>datetime('now')").bind(h).first();
 if(!c)throw httpError(401,'This sign-in expired. Enter your password again.');
 if(c.attempts>=5){await env.DB.prepare('DELETE FROM login_challenges WHERE token_hash=?').bind(h).run();throw httpError(429,'Too many wrong codes. Enter your password again.');}
 const u=await env.DB.prepare('SELECT id,username,name,role,access,totp_secret,totp_last_step,recovery_codes,disabled FROM users WHERE id=?').bind(c.user_id).first();
 if(!u||u.disabled||!u.totp_secret)throw httpError(401,'Sign in again');
 const value=String(code||'').trim().toLowerCase().replace(/\s/g,'');
 let ok=false;
 if(/^\d{6}$/.test(value)){
  const {secret}=await decryptJson(env,u.totp_secret);
  const step=await verifyTotp(secret,value,{lastStep:u.totp_last_step});
  if(step!=null){ok=true;await env.DB.prepare('UPDATE users SET totp_last_step=? WHERE id=?').bind(step,u.id).run();}
 }else if(value.length>=8){
  const hashes=JSON.parse(u.recovery_codes||'[]'),hv=await sha256(value),i=hashes.indexOf(hv);
  if(i>=0){ok=true;hashes.splice(i,1);await env.DB.prepare('UPDATE users SET recovery_codes=? WHERE id=?').bind(JSON.stringify(hashes),u.id).run();await audit(env.DB,u.id,'mfa.recovery_code_used',hashes.length+' left');}
 }
 if(!ok){await env.DB.prepare('UPDATE login_challenges SET attempts=attempts+1 WHERE token_hash=?').bind(h).run();await audit(env.DB,u.id,'login.mfa_failed','');throw httpError(401,'That code didn’t match');}
 await env.DB.prepare('DELETE FROM login_challenges WHERE token_hash=?').bind(h).run();
 const token=randomToken(32);
 await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,datetime('now','+30 days'))").bind(await sha256(token),u.id).run();
 await audit(env.DB,u.id,'login','two-step');
 return {user:{id:u.id,username:u.username,name:u.name,role:u.role,access:u.access},cookie:sessionCookie(token,30*86400)};
}
export {COOKIE};
