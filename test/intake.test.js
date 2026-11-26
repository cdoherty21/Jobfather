import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {parseSubmission} from '../src/intake.js';

// Mirrors the fields on garbagegladiators.org/contact-us (Gravity Forms form 1).
const submission=(over={})=>({entry_id:'512',form_id:'1',submitted_at:'2026-11-26 14:02:11',fields:[
 {id:'1',label:'Name',type:'name',value:'Donna Milazzo'},
 {id:'3',label:'Email',type:'email',value:'donna@example.test'},
 {id:'4',label:'Phone',type:'phone',value:'(585) 555-0199'},
 {id:'10',label:'Name of city or town your location is in.',type:'text',value:'Fairport'},
 {id:'9',label:'Describe what you need to have done, please.',type:'textarea',value:'Old sectional couch and a treadmill from the basement.\nWalkout door in back.'},
 {id:'11',label:'If possible, please provide photos of what you want removed.',type:'fileupload',value:'https://www.garbagegladiators.org/wp-content/uploads/gravity_forms/1/a.jpg,https://www.garbagegladiators.org/wp-content/uploads/gravity_forms/1/b.jpg'},
 {id:'5',label:'How did you find us?',type:'select',value:'Saw your truck'},
 {id:'12',label:'Consent',type:'consent',value:'I agree to receive text messages from Garbage Gladiators.'},
 ...(over.extra||[])],...over});

async function setup(){const c=makeClient();await c.signIn();const w=(await c.call('integrations/website')).body;
 const post=(body,key=w.key)=>c.raw('/intake/website',{method:'POST',headers:{'Content-Type':'application/json','X-Intake-Key':key},body:JSON.stringify(body)});
 return {c,w,post};}

test('parser maps the live form by type and label (city label contains "name")',()=>{
 const p=parseSubmission(submission());
 assert.equal(p.name,'Donna Milazzo');assert.equal(p.location,'Fairport');assert.equal(p.email,'donna@example.test');assert.equal(p.phone,'(585) 555-0199');
 assert.match(p.description,/sectional couch/);assert.equal(p.referral,'Saw your truck');assert.equal(p.smsConsent,1);assert.equal(p.photos.length,2);
 assert.equal(parseSubmission({fields:[{type:'consent',label:'Consent',value:''},{type:'fileupload',label:'Photos',value:'javascript:alert(1), http://insecure.test/x.jpg'}]}).smsConsent,0);
 assert.deepEqual(parseSubmission({fields:[{type:'fileupload',label:'Photos',value:'javascript:alert(1), http://insecure.test/x.jpg'}]}).photos,[],'only https links kept');
});

test('website submission creates a client and a new website request with details',async()=>{
 const {c,post}=await setup();
 const res=await post(submission());assert.equal(res.status,201);
 const {id,newClient}=await res.json();assert.equal(newClient,true);
 const r=(await c.call('requests/'+id)).body;
 assert.equal(r.status,'new');assert.equal(r.source,'website');assert.equal(r.location,'Fairport');assert.equal(r.referral,'Saw your truck');assert.equal(r.sms_consent,1);
 assert.equal(JSON.parse(r.photos).length,2);assert.equal(r.customer_name,'Donna Milazzo');
 const cust=(await c.call('customers/'+r.customer_id)).body;assert.equal(cust.email,'donna@example.test');assert.equal(cust.phone,'(585) 555-0199');
 assert.equal((await c.call('dashboard')).body.status.requests.new,1);
 assert.ok((await c.call('integrations/website')).body.last,'last received recorded');
});

test('re-sent submission is ignored; existing clients are matched by email or phone',async()=>{
 const {c,post}=await setup();
 const existing=(await c.call('customers','POST',{name:'Donna M.',phone:'585.555.0199'})).body.id;
 const first=await (await post(submission())).json();
 assert.equal(first.newClient,false);assert.equal(first.customerId,existing);
 assert.equal((await c.call('customers/'+existing)).body.email,'donna@example.test','missing email filled in');
 assert.equal((await c.call('customers/'+existing)).body.name,'Donna M.','existing name kept');
 const again=await post(submission());assert.equal(again.status,200);assert.equal((await again.json()).duplicate,true);
 const byEmail=await (await post(submission({entry_id:'513',fields:[{type:'name',label:'Name',value:'Donna'},{type:'email',label:'Email',value:'DONNA@example.test'},{type:'textarea',label:'Describe',value:'Second job'}]}))).json();
 assert.equal(byEmail.customerId,existing);
 assert.equal((await c.call('requests?customer_id='+existing)).body.length,2);
 assert.equal((await c.call('customers')).body.length,1,'no duplicate client');
});

test('intake rejects a wrong key, junk, and empty submissions',async()=>{
 const {post,c}=await setup();
 assert.equal((await post(submission(),'wrong-key-wrong-key-wrong')).status,401);
 assert.equal((await c.raw('/intake/website',{method:'POST',headers:{'X-Intake-Key':(await c.call('integrations/website')).body.key},body:'not json'})).status,400);
 assert.equal((await post({entry_id:'9',fields:[{type:'textarea',label:'Describe',value:'hi'}]})).status,400);
});

test('settings provide a ready-to-paste snippet, a test button and key rotation',async()=>{
 const {c,w,post}=await setup();
 assert.match(w.snippet,/gform_after_submission_1/);assert.ok(w.snippet.includes(w.endpoint));assert.ok(w.snippet.includes(w.key));
 assert.equal(w.endpoint,'https://jobfather.test/intake/website');
 const t=await c.call('integrations/website/test','POST',{});assert.equal(t.status,201);
 assert.equal((await c.call('requests/'+t.body.id)).body.source,'website');
 const rotated=(await c.call('integrations/website/rotate','POST',{})).body;assert.notEqual(rotated.key,w.key);
 assert.equal((await post(submission())).status,401,'old key stops working');
 c.logout();assert.equal((await c.call('integrations/website')).status,401);
});
