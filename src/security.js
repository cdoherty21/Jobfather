// Password hashing, tokens and at-rest encryption using WebCrypto only.
const enc=new TextEncoder();
export const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export const fromB64url=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),c=>c.charCodeAt(0));
export const randomToken=(n=32)=>b64url(crypto.getRandomValues(new Uint8Array(n)));
export async function sha256(s){return b64url(await crypto.subtle.digest('SHA-256',enc.encode(s)));}
export function safeEqual(a,b){a=String(a);b=String(b);let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0);return diff===0;}
// Iterations kept moderate so a login fits the Workers free-plan CPU budget; login attempts are rate limited.
const ITER=25000;
async function pbkdf2(password,salt,iter){const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits']);return b64url(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:iter},key,256));}
export async function hashPassword(password){const salt=crypto.getRandomValues(new Uint8Array(16));return 'pbkdf2$'+ITER+'$'+b64url(salt)+'$'+await pbkdf2(password,salt,ITER);}
export async function verifyPassword(password,stored){
 const [alg,iter,salt,hash]=String(stored).split('$');if(alg!=='pbkdf2'||!hash)return false;
 return safeEqual(await pbkdf2(password,fromB64url(salt),Number(iter)),hash);
}
async function aesKey(env){
 const raw=env.APP_ENCRYPTION_KEY&&fromB64url(env.APP_ENCRYPTION_KEY);
 if(!raw||raw.length!==32)throw Object.assign(new Error('Encryption key is not configured on the server'),{status:503});
 return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
}
export async function encryptJson(env,obj){const iv=crypto.getRandomValues(new Uint8Array(12));const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv},await aesKey(env),enc.encode(JSON.stringify(obj)));return 'v1:'+b64url(iv)+':'+b64url(ct);}
export async function decryptJson(env,s){const [v,iv,ct]=String(s).split(':');if(v!=='v1')throw new Error('Unknown secret format');return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:fromB64url(iv)},await aesKey(env),fromB64url(ct))));}
export async function hmacHex(secret,msg){const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(msg)))].map(b=>b.toString(16).padStart(2,'0')).join('');}
export const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
