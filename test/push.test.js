import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {pushPending,b64u,unb64u} from '../src/webpush.js';
import {notify} from '../src/notify.js';

const te=new TextEncoder(),td=new TextDecoder();
const hkdf=async(salt,ikm,info,bytes)=>new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']),bytes*8));
// A pretend browser: its own key pair and auth secret, and the matching decryption (RFC 8291).
async function device(){
 const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
 const pub=new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)),auth=crypto.getRandomValues(new Uint8Array(16));
 const decrypt=async body=>{
  body=new Uint8Array(body);const salt=body.slice(0,16),idlen=body[20],asPub=body.slice(21,21+idlen),ct=body.slice(21+idlen);
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:await crypto.subtle.importKey('raw',asPub,{name:'ECDH',namedCurve:'P-256'},false,[])},pair.privateKey,256));
  const ikm=await hkdf(auth,shared,new Uint8Array([...te.encode('WebPush: info\0'),...pub,...asPub]),32);
  const key=await crypto.subtle.importKey('raw',await hkdf(salt,ikm,te.encode('Content-Encoding: aes128gcm\0'),16),'AES-GCM',false,['decrypt']);
  const pt=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:await hkdf(salt,ikm,te.encode('Content-Encoding: nonce\0'),12)},key,ct));
  assert.equal(pt.at(-1),2);return JSON.parse(td.decode(pt.slice(0,-1)));
 };
 return {keys:{p256dh:b64u(pub),auth:b64u(auth)},decrypt};
}
function stubFetch(status=201){
 const sent=[],orig=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{if(String(url).startsWith('https://push.example/')){sent.push({url:String(url),init});return new Response(null,{status});}return orig(url,init);};
 return {sent,restore:()=>{globalThis.fetch=orig;}};
}

test('alerts reach subscribed devices, encrypted and signed; crew only get their own',async()=>{
 const c=makeClient();await c.signIn();
 const key=(await c.call('push/key')).body.publicKey;assert.equal(unb64u(key).length,65);
 const owner=await device();
 assert.equal((await c.call('push/subscribe','POST',{endpoint:'https://push.example/owner-device-0001',keys:owner.keys})).body.devices,1);
 assert.equal((await c.call('push/subscribe','POST',{endpoint:'https://push.example/x',keys:{p256dh:'bad',auth:'x'}})).status,400);
 const cu=(await c.call('users','POST',{username:'crewcarl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('crewcarl','crew-password-123456');
 const crew=await device();
 assert.equal((await cc.call('push/subscribe','POST',{endpoint:'https://push.example/crew-device-0001',keys:crew.keys})).status,200);
 const f=stubFetch();
 try{
  await notify(c.env,{kind:'payment',title:'Jane paid $250.00',link:'#/invoices/1'});
  await notify(c.env,{kind:'assigned',title:'You’re on: Garage cleanout',userId:cu,link:'#/crew'});
  await pushPending(c.env);await pushPending(c.env);
  assert.equal(f.sent.length,2,'each alert once, to the right device');
  const toOwner=f.sent.find(s=>s.url.endsWith('owner-device-0001')),toCrew=f.sent.find(s=>s.url.endsWith('crew-device-0001'));
  assert.equal((await owner.decrypt(toOwner.init.body)).title,'Jane paid $250.00');
  assert.equal((await crew.decrypt(toCrew.init.body)).title,'You’re on: Garage cleanout');
  assert.equal(toOwner.init.headers['Content-Encoding'],'aes128gcm');
  // VAPID: an ES256 JWT for the push service, verifiable with the public key.
  const m=/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(toOwner.init.headers.Authorization);assert.ok(m);assert.equal(m[4],key);
  assert.equal(JSON.parse(td.decode(unb64u(m[2]))).aud,'https://push.example');
  const pub=await crypto.subtle.importKey('raw',unb64u(key),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pub,unb64u(m[3]),te.encode(m[1]+'.'+m[2])));
  // Switched-off group: no alert.
  await c.call('account/notifications','POST',{payment:false});
  await notify(c.env,{kind:'payment',title:'Bob paid',dedupeKey:'x2'});await pushPending(c.env);
  assert.equal(f.sent.length,2);
 }finally{f.restore();}
});

test('expired devices are removed; old notifications are never pushed',async()=>{
 const c=makeClient();await c.signIn();
 const d=await device();
 await c.env.DB.prepare("INSERT INTO notifications(id,kind,title,created_at) VALUES ('old','payment','Old one',datetime('now','-2 hours'))").run();
 await c.call('push/subscribe','POST',{endpoint:'https://push.example/gone-device-0001',keys:d.keys});
 const f=stubFetch(410);
 try{
  await pushPending(c.env);assert.equal(f.sent.length,0,'older than an hour: skipped');
  await notify(c.env,{kind:'request',title:'New request'});await pushPending(c.env);
  assert.equal(f.sent.length,1);
  assert.equal((await c.call('push/status')).body.devices,0);
 }finally{f.restore();}
});

test('clock-in location only with the employee’s own consent',async()=>{
 const c=makeClient();await c.signIn();
 const loc={lat:43.1301234,lng:-77.4612345,accuracy:12.4};
 await c.call('time/clock-in','POST',{location:loc});await c.call('time/clock-out','POST',{location:loc});
 const range='from='+new Date(Date.now()-3600000).toISOString()+'&to='+new Date(Date.now()+3600000).toISOString();
 let e=(await c.call('time/entries?'+range)).body[0];assert.equal(e.start_lat,null);assert.equal(e.end_lat,null);
 assert.equal((await c.call('time/location-consent','POST',{on:true})).body.locationConsent,true);
 await c.call('time/clock-in','POST',{location:loc});await c.call('time/clock-out','POST',{location:{lat:'nope',lng:5}});
 e=(await c.call('time/entries?'+range)).body.find(x=>x.start_lat!=null);
 assert.equal(e.start_lat,43.13012);assert.equal(e.start_lng,-77.46123);assert.equal(e.start_accuracy_m,12);assert.equal(e.end_lat,null);
 assert.equal((await c.call('time/location-consent','POST',{on:false})).body.locationConsent,false);
});
