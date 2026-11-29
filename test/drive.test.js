// Google Drive photo storage, against a fake Drive (nothing real is uploaded).
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret} from '../src/settings.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const SCOPE='https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.send';
const G=scope=>({clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope,tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}});
const JPEG=Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0]),Buffer.from('a job photo')]);
function fakeDrive({failUploads=false}={}){
 const files=new Map();let n=0;
 globalThis.fetch=async(url,init={})=>{const u=new URL(String(url));
  if(!u.hostname.endsWith('googleapis.com')||!u.pathname.includes('/drive/v3/files'))throw new Error('Unexpected network call '+url);
  assert.equal(init.headers?.Authorization,'Bearer at');
  const id=decodeURIComponent(u.pathname.split('/files/')[1]||'');
  if(u.pathname.startsWith('/upload/')){
   if(failUploads)return Response.json({error:{message:'Backend Error'}},{status:503});
   const raw=Buffer.from(await new Response(init.body).arrayBuffer());const text=raw.toString('latin1');
   const meta=JSON.parse(/\r\n\r\n(\{.*?\})\r\n--/s.exec(text)[1]);const start=text.indexOf('\r\n\r\n',text.indexOf(meta.name)+meta.name.length)+4,end=text.lastIndexOf('\r\n--');
   const f={id:'file'+(++n),...meta,data:raw.subarray(start,end)};files.set(f.id,f);return Response.json({id:f.id});
  }
  if(init.method==='POST'){const meta=JSON.parse(init.body);const f={id:'folder'+(++n),...meta};files.set(f.id,f);return Response.json({id:f.id});}
  if(init.method==='DELETE'){files.delete(id);return new Response(null,{status:204});}
  const f=files.get(id);if(!f)return Response.json({error:{message:'File not found'}},{status:404});
  if(u.searchParams.get('alt')==='media')return new Response(f.data);
  return Response.json({id:f.id,trashed:false});
 };
 return files;
}

test('Drive storage: opt-in, photos and tickets go to a folder per job, load back, delete; move old photos; never lost if Drive fails',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane Smith'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Garage cleanout',status:'scheduled'})).body.id,J=encodeURIComponent(job);
 const data=JPEG.toString('base64');
 // Before Drive: photo stays in the database.
 const old=(await c.call('jobs/'+J+'/photos','POST',{kind:'before',data})).body.id;
 await setSecret(c.env,'google_calendar',G(SCOPE));
 assert.equal((await c.call('drive','POST',{enabled:true})).status,400,'needs the Drive permission first');
 await setSecret(c.env,'google_calendar',G(SCOPE+' https://www.googleapis.com/auth/drive.file'));
 const files=fakeDrive();
 const st=(await c.call('drive','POST',{enabled:true})).body;assert.equal(st.enabled,true);assert.equal(st.inDatabase,1);
 assert.ok([...files.values()].some(f=>f.name==='Jobfather'&&f.mimeType==='application/vnd.google-apps.folder'));
 // New photo → Drive, in "Jane Smith — Garage cleanout".
 const ph=(await c.call('jobs/'+J+'/photos','POST',{kind:'after',data})).body.id;
 const row=await c.env.DB.prepare('SELECT drive_id,data FROM job_photos WHERE id=?').bind(ph).first();
 assert.ok(row.drive_id);assert.equal(row.data,null,'nothing kept in the database');
 const folder=[...files.values()].find(f=>f.name==='Jane Smith — Garage cleanout');assert.ok(folder);assert.deepEqual(files.get(row.drive_id).parents,[folder.id]);
 let img=await c.raw('/api/photos/'+ph);assert.equal(img.status,200);assert.deepEqual(Buffer.from(await img.arrayBuffer()),JPEG);
 // Dump ticket picture → Drive too.
 const exp=(await c.call('expenses','POST',{job_id:job,category:'Dump / disposal fees',amount_cents:4200})).body.id;
 assert.equal((await c.call('expenses/'+exp+'/receipt','POST',{data})).status,200);
 assert.ok((await c.env.DB.prepare('SELECT drive_id FROM expense_receipts WHERE expense_id=?').bind(exp).first()).drive_id);
 img=await c.raw('/api/expenses/'+exp+'/receipt');assert.deepEqual(Buffer.from(await img.arrayBuffer()),JPEG);
 // Move the older photo; its database copy is emptied only after the upload.
 const mv=(await c.call('drive/move','POST',{})).body;assert.equal(mv.moved,1);assert.equal(mv.inDatabase,0);
 img=await c.raw('/api/photos/'+old);assert.equal(img.status,200);assert.deepEqual(Buffer.from(await img.arrayBuffer()),JPEG);
 // Delete removes it from Drive.
 const before=files.size;assert.equal((await c.call('photos/'+ph+'/delete','POST',{})).status,200);assert.equal(files.size,before-1);
 // Drive down: the photo is saved in the database instead.
 fakeDrive({failUploads:true});
 const kept=(await c.call('jobs/'+J+'/photos','POST',{kind:'other',data})).body.id;
 assert.ok((await c.env.DB.prepare('SELECT data FROM job_photos WHERE id=? AND drive_id IS NULL').bind(kept).first()).data,'kept in the database');
 // Only owners change storage; crew can't see the settings.
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('drive','POST',{enabled:false})).status,403);
 assert.equal((await oc.call('drive/move','POST',{})).status,403);
});
