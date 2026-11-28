// Phone and desktop alerts using the browser's built-in Web Push (free: Google, Mozilla and Apple deliver them).
// Nothing extra to sign up for: the server key pair (VAPID) is generated on first use and stored encrypted.
// Payloads are encrypted for each device (RFC 8291, aes128gcm) using only WebCrypto.
// A notification is pushed to the same people who would see it in the bell, minus groups they switched off.
import {getSecret,setSecret} from './settings.js';
import {NOTIFY_GROUPS} from './notify.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const te=new TextEncoder();
export const b64u=buf=>btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const unb64u=s=>{const b=atob(String(s).replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((String(s).length+3)%4));const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;};
const concat=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;};
const KEY='webpush_vapid';

export async function vapidKeys(env,origin){
 let k=await getSecret(env,KEY).catch(()=>null);
 if(!k?.privateJwk){
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  k={privateJwk:await crypto.subtle.exportKey('jwk',pair.privateKey),publicKey:b64u(await crypto.subtle.exportKey('raw',pair.publicKey)),subject:origin||null};
  await setSecret(env,KEY,k);
 }else if(origin&&!k.subject){k.subject=origin;await setSecret(env,KEY,k);}
 return k;
}
async function vapidHeader(k,endpoint){
 const aud=new URL(endpoint).origin;
 const head=b64u(te.encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
 const body=b64u(te.encode(JSON.stringify({aud,exp:Math.floor(Date.now()/1000)+12*3600,sub:k.subject&&/^https:/.test(k.subject)?k.subject:'https://garbagegladiators.org'})));
 const key=await crypto.subtle.importKey('jwk',k.privateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
 const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,te.encode(head+'.'+body));
 return 'vapid t='+head+'.'+body+'.'+b64u(sig)+', k='+k.publicKey;
}
const hkdf=async(salt,ikm,info,bytes)=>new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']),bytes*8));

// Encrypts a payload for one subscription (RFC 8291 / RFC 8188, single record).
export async function encryptPayload(sub,plaintext,{salt=crypto.getRandomValues(new Uint8Array(16)),serverKeys}={}){
 const uaPublic=unb64u(sub.p256dh),auth=unb64u(sub.auth);
 const as=serverKeys||await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
 const asPublic=new Uint8Array(await crypto.subtle.exportKey('raw',as.publicKey));
 const uaKey=await crypto.subtle.importKey('raw',uaPublic,{name:'ECDH',namedCurve:'P-256'},false,[]);
 const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:uaKey},as.privateKey,256));
 const ikm=await hkdf(auth,shared,concat(te.encode('WebPush: info\0'),uaPublic,asPublic),32);
 const cek=await hkdf(salt,ikm,te.encode('Content-Encoding: aes128gcm\0'),16);
 const nonce=await hkdf(salt,ikm,te.encode('Content-Encoding: nonce\0'),12);
 const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
 const data=concat(te.encode(plaintext),new Uint8Array([2]));
 const ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce},key,data));
 const header=new Uint8Array(21);header.set(salt,0);new DataView(header.buffer).setUint32(16,4096);header[20]=asPublic.length;
 return concat(header,asPublic,ct);
}

// ---------- Subscriptions ----------
export async function pushKey(env,origin){return {publicKey:(await vapidKeys(env,origin)).publicKey};}
export async function subscribe(env,user,b,origin,ua){
 const endpoint=String(b?.endpoint||''),p256dh=String(b?.keys?.p256dh||''),auth=String(b?.keys?.auth||'');
 if(!/^https:\/\/[^\s]{10,1000}$/.test(endpoint)||!/^[A-Za-z0-9_-]{80,100}$/.test(p256dh)||!/^[A-Za-z0-9_-]{16,30}$/.test(auth))throw httpError(400,'Invalid subscription');
 await vapidKeys(env,origin);
 await env.DB.prepare('INSERT INTO push_subscriptions(id,user_id,endpoint,p256dh,auth,user_agent) VALUES (?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,failures=0')
  .bind(crypto.randomUUID(),user.id,endpoint,p256dh,auth,String(ua||'').slice(0,200)).run();
 return status(env,user);
}
export async function unsubscribe(env,user,b){
 if(b?.endpoint)await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND user_id=?').bind(String(b.endpoint),user.id).run();
 else await env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id=?').bind(user.id).run();
 return status(env,user);
}
export async function status(env,user){
 return {devices:(await env.DB.prepare('SELECT count(*) n FROM push_subscriptions WHERE user_id=?').bind(user.id).first()).n};
}

// ---------- Sending ----------
async function sendOne(env,k,sub,payload){
 const body=await encryptPayload(sub,JSON.stringify(payload));
 const res=await fetch(sub.endpoint,{method:'POST',headers:{Authorization:await vapidHeader(k,sub.endpoint),'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:'86400',Urgency:'normal'},body});
 if(res.status===404||res.status===410){await env.DB.prepare('DELETE FROM push_subscriptions WHERE id=?').bind(sub.id).run();return 'gone';}
 if(!res.ok){await env.DB.prepare('UPDATE push_subscriptions SET failures=failures+1 WHERE id=?').bind(sub.id).run();await env.DB.prepare('DELETE FROM push_subscriptions WHERE id=? AND failures>=10').bind(sub.id).run();return 'failed';}
 await env.DB.prepare("UPDATE push_subscriptions SET last_ok_at=datetime('now'),failures=0 WHERE id=?").bind(sub.id).run();
 return 'sent';
}
const offKinds=u=>{let g=[];try{g=JSON.parse(u.notify_off||'[]');}catch{}return new Set(g.flatMap(x=>NOTIFY_GROUPS[x]?.[1]||[]));};

// Sends new notifications (from the last hour) to subscribed devices. Each notification is claimed once.
export async function pushPending(env,{limit=20}={}){
 const any=await env.DB.prepare('SELECT 1 FROM push_subscriptions LIMIT 1').first();
 if(!any){await env.DB.prepare("UPDATE notifications SET pushed_at=datetime('now') WHERE pushed_at IS NULL").run();return {sent:0};}
 const rows=(await env.DB.prepare("SELECT * FROM notifications WHERE pushed_at IS NULL AND created_at>=datetime('now','-1 hour') ORDER BY created_at LIMIT ?").bind(limit).all()).results;
 await env.DB.prepare("UPDATE notifications SET pushed_at=datetime('now') WHERE pushed_at IS NULL AND created_at<datetime('now','-1 hour')").run();
 if(!rows.length)return {sent:0};
 const k=await vapidKeys(env);
 const subs=(await env.DB.prepare('SELECT s.*,u.role,u.access,u.notify_off FROM push_subscriptions s JOIN users u ON u.id=s.user_id WHERE u.disabled=0').all()).results;
 let sent=0;
 for(const n of rows){
  const claim=await env.DB.prepare("UPDATE notifications SET pushed_at=datetime('now') WHERE id=? AND pushed_at IS NULL").bind(n.id).run();
  if(!claim.meta.changes)continue;
  const to=subs.filter(s=>(n.user_id?s.user_id===n.user_id:levelOf(s)!=='crew')&&!offKinds(s).has(n.kind));
  for(const s of to){try{if(await sendOne(env,k,s,{title:n.title,body:n.body||'',link:n.link||'',tag:n.id})==='sent')sent++;}catch(e){console.error('push',e.message);}}
 }
 return {sent};
}
// A test alert to the person's own devices.
export async function testPush(env,user){
 const k=await vapidKeys(env);
 const subs=(await env.DB.prepare('SELECT * FROM push_subscriptions WHERE user_id=?').bind(user.id).all()).results;
 if(!subs.length)throw httpError(400,'Turn on alerts on this device first');
 let sent=0;for(const s of subs)if(await sendOne(env,k,s,{title:'Alerts are working',body:'You’ll get new requests, payments and job changes here.',link:'#/',tag:'test'})==='sent')sent++;
 return {sent,devices:subs.length};
}
