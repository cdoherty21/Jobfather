// Quote requests from the website form's notification emails (Gravity Forms) in Gmail. Gmail and the website are faked.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret} from '../src/settings.js';
import {syncReplies} from '../src/inbox.js';
import {fieldsFromHtml,fieldsFromText,readRequestEmail} from '../src/emailrequests.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const G={clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope:'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}};
const b64u=b=>Buffer.from(b).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
const JPEG=Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0]),Buffer.from('fake-jpeg-data')]);
// The shape of a Gravity Forms {all_fields} notification.
const row=(label,value)=>`<tr bgcolor="#EAF2FA"><td colspan="2"><font style="font-family:sans-serif;font-size:12px"><strong>${label}</strong></font></td></tr><tr bgcolor="#FFFFFF"><td width="20">&nbsp;</td><td><font style="font-family:sans-serif;font-size:12px">${value}</font></td></tr>`;
const GF_HTML=`<html><head><style>td{}</style></head><body><table width="99%" border="0" cellpadding="1" cellspacing="0" bgcolor="#EAEAEA"><tr><td><table width="100%" border="0" cellpadding="5" cellspacing="0" bgcolor="#FFFFFF">
${row('Name','Rosa Delgado')}${row('Email','<a href="mailto:rosa@example.com">rosa@example.com</a>')}${row('Phone','(585) 555-0123')}
${row('Name of city or town your location is in.','Penfield')}${row('Describe what you need to have done, please.','Old couch &amp; a fridge<br>from the garage')}
${row('Upload photos','<a href="https://garbagegladiators.org/wp-content/uploads/gravity_forms/1-abc/2026/11/couch.jpg">couch.jpg</a><br><a href="https://garbagegladiators.org/wp-content/uploads/gravity_forms/1-abc/2026/11/fridge.jpg">fridge.jpg</a>')}
${row('How did you find us?','Search Engine')}</table></td></tr></table></body></html>`;

function fakeGmail(){
 const state={history:'100',messages:{},added:[]};
 const add=(id,{from='WordPress <wordpress@garbagegladiators.org>',subject='New submission from Get A Quote',html=GF_HTML,plain,attach=false,replyTo,labels}={})=>{
  const parts=[];if(plain)parts.push({partId:'0',mimeType:'text/plain',filename:'',body:{data:b64u(plain)}});if(html)parts.push({partId:'1',mimeType:'text/html',filename:'',body:{data:b64u(html)}});
  if(attach)parts.push({partId:'2',mimeType:'image/jpeg',filename:'garage.jpg',body:{attachmentId:'ATT-'+Math.random(),size:JPEG.length}});
  state.messages[id]={id,threadId:'t'+id,labelIds:labels||['INBOX'],internalDate:String(Date.now()),snippet:'New submission',payload:{mimeType:'multipart/mixed',headers:[{name:'From',value:from},{name:'Subject',value:subject},{name:'Date',value:new Date().toUTCString()},...(replyTo?[{name:'Reply-To',value:replyTo}]:[])],parts}};
  state.added.push(id);
 };
 globalThis.fetch=async(url,init={})=>{const u=new URL(String(url));
  if(u.hostname==='garbagegladiators.org')return new Response(JPEG,{headers:{'Content-Type':'image/jpeg'}});
  if(!u.hostname.includes('gmail'))throw new Error('Unexpected network call '+url);
  const p=u.pathname.replace('/gmail/v1/users/me/','');
  if(p==='profile')return Response.json({historyId:state.history});
  if(p==='history'){const ids=state.added.splice(0);return Response.json({historyId:String(Number(state.history)+1),history:ids.map(id=>({messagesAdded:[{message:{id}}]}))});}
  if(p==='messages')return Response.json({messages:Object.keys(state.messages).map(id=>({id}))});
  const att=/^messages\/([^/]+)\/attachments\/(.+)$/.exec(p);if(att)return Response.json({data:b64u(JPEG),size:JPEG.length});
  if(p.startsWith('messages/')){const m=state.messages[decodeURIComponent(p.slice(9))];return m?Response.json(m):Response.json({error:{message:'not found'}},{status:404});}
  return Response.json({error:{message:'unexpected '+p}},{status:400});};
 return {state,add};
}

test('reads Gravity Forms emails: HTML table, plain "Label: value", photo links kept',()=>{
 const f=fieldsFromHtml(GF_HTML);
 assert.deepEqual(f.map(x=>x.label),['Name','Email','Phone','Name of city or town your location is in.','Describe what you need to have done, please.','Upload photos','How did you find us?']);
 assert.equal(f[4].value,'Old couch & a fridge\nfrom the garage');assert.match(f[5].value,/couch\.jpg/);assert.equal(f[1].value,'rosa@example.com');
 assert.deepEqual(fieldsFromText('Name: Bo Li\nEmail: bo@example.com\nDescribe what you need: a piano\nand two chairs').map(x=>[x.label,x.value]),[['Name','Bo Li'],['Email','bo@example.com'],['Describe what you need','a piano\nand two chairs']]);
 const r=readRequestEmail({payload:{mimeType:'text/plain',body:{data:b64u('Name: Bo Li\nDescribe: a piano')},headers:[{name:'Reply-To',value:'Bo <bo@example.com>'}]}});
 assert.ok(r.fields.some(x=>x.type==='email'&&x.value==='bo@example.com'),'Reply-To used when the form has no email field');
});

test('setup: owner only, needs Gmail reading; pick an email from the inbox and preview it',async()=>{
 const c=makeClient();await c.signIn();
 assert.equal((await c.call('email-requests','POST',{enabled:true,from:'wordpress@garbagegladiators.org'})).status,400,'Gmail not connected');
 await setSecret(c.env,'google_calendar',G);const g=fakeGmail();
 g.add('f1');g.add('x1',{from:'Joe <joe@example.com>',subject:'Hello',html:'<p>hi</p>'});
 const recent=(await c.call('email-requests/recent')).body;
 const form=recent.find(x=>x.id==='f1');assert.equal(form.fromEmail,'wordpress@garbagegladiators.org');
 const pv=(await c.call('email-requests/f1/preview','POST',{})).body;
 assert.deepEqual([pv.request.name,pv.request.email,pv.request.phone,pv.request.location,pv.photos],['Rosa Delgado','rosa@example.com','(585) 555-0123','Penfield',2]);
 assert.equal((await c.call('email-requests','POST',{enabled:true,from:'not an email'})).status,400);
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('email-requests','POST',{enabled:false})).status,403);
 assert.equal((await c.call('email-requests','POST',{enabled:true,from:'WordPress@GarbageGladiators.org',subject:'Get A Quote'})).body.enabled,true);
});

test('sync: form emails become clients + requests with photos (once); other mail untouched; photos follow to the job',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',G);const g=fakeGmail();
 await c.call('email-requests','POST',{enabled:true,from:'wordpress@garbagegladiators.org',subject:'get a quote'});
 await syncReplies(c.env);// first run starts from now
 g.add('f1',{attach:true});g.add('f2',{subject:'Contact form message'});g.add('x1',{from:'stranger@spam.test',subject:'New submission from Get A Quote'});
 const r=await syncReplies(c.env);assert.equal(r.requests,1);
 const reqs=(await c.call('requests?limit=50')).body;assert.equal(reqs.length,1,'only the matching sender + subject');
 const req=reqs[0];assert.equal(req.customer_name,'Rosa Delgado');assert.equal(req.location,'Penfield');assert.equal(req.referral,'Search Engine');
 assert.match(req.description,/Old couch & a fridge/);assert.match(req.email_link,/mail\.google\.com.*f1/);
 const photos=(await c.call('requests/'+req.id+'/photos')).body;
 assert.deepEqual(photos.map(p=>p.source).sort(),['gmail','url','url']);
 for(const p of photos){const res=await c.raw('/api/request-photos/'+p.id);assert.equal(res.status,200);assert.equal(res.headers.get('content-type'),'image/jpeg');}
 assert.ok((await c.call('notifications')).body.items.some(n=>/New quote request from Rosa Delgado \(3 photos\)/.test(n.title)));
 // Same email again (re-sync or manual import): no duplicate. Same words via the old website snippet: no duplicate.
 g.add('f1',{attach:true});await syncReplies(c.env);
 assert.equal((await c.call('email-requests/f1/import','POST',{})).body.duplicate,true);
 const key=(await c.call('integrations/website')).body.key;
 const snip=await c.raw('/intake/website',{method:'POST',headers:{'Content-Type':'application/json','X-Intake-Key':key},body:JSON.stringify({entry_id:'77',form_id:'1',fields:[{type:'name',label:'Name',value:'Rosa Delgado'},{type:'email',label:'Email',value:'rosa@example.com'},{type:'textarea',label:'Describe',value:'Old couch & a fridge\nfrom the garage'}]})});
 assert.equal((await snip.json()).duplicate,true);
 assert.equal((await c.call('requests?limit=50')).body.length,1);
 // Request → quote → job: the photos come along, and the assigned crew can open them.
 const q=(await c.call('quotes','POST',{customer_id:req.customer_id,request_id:req.id,total_cents:30000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Couch + fridge'})).body.id;
 assert.equal((await c.call('jobs/'+encodeURIComponent(job)+'/request-photos')).body.photos.length,3);
 const carl=(await c.call('users','POST',{username:'carlcrew',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carlcrew','crew-password-123456');
 assert.equal((await cc.raw('/api/request-photos/'+photos[0].id)).status,403,'not on the job yet');
 await c.call('jobs/'+encodeURIComponent(job)+'/crew','POST',{userIds:[carl]});
 assert.equal((await cc.raw('/api/request-photos/'+photos[0].id)).status,200);
 assert.equal((await cc.call('jobs/'+encodeURIComponent(job)+'/request-photos')).body.photos.length,3);assert.equal((await cc.call('requests/'+req.id+'/photos')).status,403,'crew never open requests directly');
 assert.equal((await cc.call('email-requests/recent')).status,403);
});

test('with Google Drive storage on, the customer’s photos are copied into Drive at import',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',{...G,scope:G.scope+' https://www.googleapis.com/auth/drive.file'});
 const g=fakeGmail(),gmailFetch=globalThis.fetch,drive=new Map();let n=0;
 globalThis.fetch=async(url,init={})=>{const u=new URL(String(url));
  if(!u.pathname.includes('/drive/v3/files'))return gmailFetch(url,init);
  const id=decodeURIComponent(u.pathname.split('/files/')[1]||'');
  if(u.pathname.startsWith('/upload/')){const raw=Buffer.from(await new Response(init.body).arrayBuffer());const f={id:'f'+(++n),raw};drive.set(f.id,f);return Response.json({id:f.id});}
  if(init.method==='POST'){const f={id:'d'+(++n),...JSON.parse(init.body)};drive.set(f.id,f);return Response.json({id:f.id});}
  const f=drive.get(id);if(!f)return Response.json({error:{message:'nf'}},{status:404});
  if(u.searchParams.get('alt')==='media'){const t=f.raw.toString('latin1');return new Response(f.raw.subarray(t.indexOf('\xFF\xD8'),t.lastIndexOf('\r\n--')));}
  return Response.json({id,trashed:false});
 };
 assert.equal((await c.call('drive','POST',{enabled:true})).status,200);
 await c.call('email-requests','POST',{enabled:true,from:'wordpress@garbagegladiators.org'});
 await syncReplies(c.env);g.add('f9',{attach:true});await syncReplies(c.env);
 const req=(await c.call('requests?limit=5')).body[0];
 const photos=(await c.call('requests/'+req.id+'/photos')).body;
 assert.deepEqual(photos.map(p=>p.source),['drive','drive','drive'],'attachment and both website photos copied');
 assert.ok([...drive.values()].some(f=>f.name==='Customer requests'));
 const img=await c.raw('/api/request-photos/'+photos[0].id);assert.equal(img.status,200);assert.deepEqual(Buffer.from(await img.arrayBuffer()),JPEG);
});

test('a Gmail API that isn’t switched on is explained plainly, with the link to switch it on',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',G);
 const msg='Gmail API has not been used in project 123456789 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=123456789 then retry.';
 globalThis.fetch=async url=>{if(String(url).includes('gmail.googleapis.com'))return Response.json({error:{code:403,message:msg,status:'PERMISSION_DENIED',details:[{reason:'SERVICE_DISABLED'}]}},{status:403});throw new Error('unexpected '+url);};
 const st=(await c.call('email-requests')).body;
 assert.equal(st.gmailReady,true);
 assert.equal(st.gmailProblem.code,'api_disabled');
 assert.match(st.gmailProblem.message,/Gmail API isn.t switched on/);
 assert.equal(st.gmailProblem.url,'https://console.developers.google.com/apis/api/gmail.googleapis.com/overview?project=123456789');
 const r=await c.call('email-requests/recent');
 assert.equal(r.status,400);assert.match(r.body.error,/switched on/);assert.match(r.body.url,/gmail\.googleapis\.com/);
 // Missing permission → reconnect advice.
 globalThis.fetch=async()=>Response.json({error:{code:403,message:'Request had insufficient authentication scopes.',status:'PERMISSION_DENIED'}},{status:403});
 assert.equal((await c.call('email-requests')).body.gmailProblem.code,'scope');
 // Working Gmail: no problem shown.
 fakeGmail();
 assert.equal((await c.call('email-requests')).body.gmailProblem,null);
});

test('form emails sent from the business’s own Gmail address to itself (labelled Sent and Inbox) are still read',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',G);const g=fakeGmail();
 await c.call('email-requests','POST',{enabled:true,from:'office@garbagegladiators.org',subject:'New Garbage Gladiators Contact'});
 await syncReplies(c.env);
 g.add('own1',{from:'Garbage Gladiators <office@garbagegladiators.org>',subject:'New Garbage Gladiators Contact',labels:['SENT','INBOX','UNREAD']});
 g.add('own2',{from:'office@garbagegladiators.org',subject:'Re: your quote',html:'<p>our reply</p>',labels:['SENT']});
 assert.equal((await syncReplies(c.env)).requests,1);
 const reqs=(await c.call('requests?limit=10')).body;assert.equal(reqs.length,1);assert.equal(reqs[0].customer_name,'Rosa Delgado');
 assert.equal((await c.call('inbox')).body.items.length,0,'our own sent mail is still not stored as a client reply');
});
