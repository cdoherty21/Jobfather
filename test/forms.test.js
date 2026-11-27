import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const J=encodeURIComponent;
// Smallest valid JPEG/PNG headers are enough: the server checks the file signature.
const JPEG=Buffer.concat([Buffer.from([0xFF,0xD8,0xFF,0xE0]),Buffer.alloc(2000,7)]).toString('base64');
const GIF=Buffer.from('GIF89a'+'x'.repeat(50)).toString('base64');

async function setup(){
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane Smith'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Garage cleanout',scheduled_start:'2026-12-02T15:00:00.000Z',scheduled_end:'2026-12-02T17:00:00.000Z',status:'scheduled'})).body.id;
 const other=(await c.call('jobs','POST',{customer_id:cust,title:'Other'})).body.id;
 const crewId=(await c.call('users','POST',{username:'carl',name:'Carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 const crew=makeClient();Object.assign(crew.env,c.env);await crew.signIn('carl','crew-password-123456');
 await c.call('jobs/'+J(job)+'/crew','POST',{userIds:[crewId]});
 return {c,crew,job,other,cust};
}

test('checklist templates: validation, starter checklist, auto-attach, snapshot on the job',async()=>{
 const {c,crew,job}=await setup();
 assert.equal((await c.call('forms/templates','POST',{name:'X',fields:[]})).status,400);
 assert.equal((await c.call('forms/templates','POST',{name:'X',fields:[{type:'select',label:'Size',options:['one']}]})).status,400);
 assert.equal((await c.call('forms/templates','POST',{name:'X',fields:[{type:'magic',label:'?'}]})).status,400);
 assert.equal((await crew.call('forms/templates','POST',{name:'X',fields:[{type:'checkbox',label:'ok'}]})).status,403);
 const starter=(await c.call('forms/templates/starter','POST',{})).body.id;
 const forms=(await c.call('jobs/'+J(job)+'/forms')).body;
 assert.equal(forms.length,1,'auto-attached');assert.equal(forms[0].name,'Junk removal job checklist');assert.equal(forms[0].fields.length,9);
 assert.equal((await c.call('jobs/'+J(job)+'/forms')).body.length,1,'only once');
 // Editing the template doesn't change the copy already on the job.
 const t=(await c.call('forms/templates')).body[0];
 await c.call('forms/templates/'+starter,'PATCH',{name:'Renamed',fields:[{type:'checkbox',label:'Only one'}],autoAttach:true});
 assert.equal((await c.call('jobs/'+J(job)+'/forms')).body[0].fields.length,9);
 assert.equal(t.auto_attach,1);
 // Crew can see templates (to add one) and the forms on their job, not on others.
 assert.equal((await crew.call('forms/templates')).status,200);
 assert.equal((await crew.call('jobs/'+J(job)+'/forms')).status,200);
});

test('filling a required checklist: answers validated, photos count, completion gate on the job',async()=>{
 const {c,crew,job,other}=await setup();
 const tid=(await c.call('forms/templates','POST',{name:'Sign-off',required:true,autoAttach:true,fields:[
  {type:'yesno',label:'Client happy',required:true},{type:'select',label:'Load',options:['Half','Full'],required:true},{type:'number',label:'Weight'},{type:'photo',label:'After photos',required:true},{type:'checkbox',label:'Swept',required:true}]})).body.id;
 const [form]=(await crew.call('jobs/'+J(job)+'/forms')).body;
 const ids=Object.fromEntries(form.fields.map(f=>[f.label,f.id]));
 assert.equal((await crew.call('job-forms/'+form.id,'PATCH',{answers:{[ids['Client happy']]:'maybe'}})).status,400);
 assert.equal((await crew.call('job-forms/'+form.id,'PATCH',{answers:{[ids.Load]:'Tiny'}})).status,400);
 let r=await crew.call('job-forms/'+form.id,'PATCH',{answers:{[ids['Client happy']]:'yes',[ids.Load]:'Full',[ids.Weight]:'1200',[ids.Swept]:true}});
 assert.equal(r.status,200);assert.equal(r.body.answers[ids.Weight],1200);
 r=await crew.call('job-forms/'+form.id,'PATCH',{complete:true});
 assert.equal(r.status,400);assert.match(r.body.error,/After photos/);
 // Job can't be completed while the required checklist is open — from the crew app or the office.
 await crew.call('crew/jobs/'+J(job)+'/status','POST',{status:'in_progress'});
 r=await crew.call('crew/jobs/'+J(job)+'/status','POST',{status:'completed'});
 assert.equal(r.status,409);assert.match(r.body.error,/Sign-off/);
 assert.equal((await c.call('jobs/'+J(job),'PATCH',{status:'completed'})).status,409);
 // An "after" photo satisfies the photo question.
 assert.equal((await crew.call('jobs/'+J(job)+'/photos','POST',{kind:'after',data:JPEG,width:1600,height:1200})).status,201);
 r=await crew.call('job-forms/'+form.id,'PATCH',{complete:true});
 assert.equal(r.status,200);assert.equal(r.body.status,'completed');assert.equal(r.body.completed_by_name,'Carl');
 assert.equal((await crew.call('job-forms/'+form.id,'PATCH',{answers:{[ids.Weight]:5}})).status,409,'crew can’t edit a finished checklist');
 assert.equal((await crew.call('crew/jobs/'+J(job)+'/status','POST',{status:'completed'})).status,200);
 // Office can reopen.
 assert.equal((await c.call('job-forms/'+form.id,'PATCH',{reopen:true})).body.status,'in_progress');
 // Crew can't touch forms on jobs they aren't on.
 const [o]=(await c.call('jobs/'+J(other)+'/forms')).body;
 assert.equal((await crew.call('job-forms/'+o.id,'PATCH',{answers:{}})).status,404);
 assert.equal((await crew.call('jobs/'+J(other)+'/forms','POST',{templateId:tid})).status,404);
});

test('photos: type checked, size limited, private to the job’s team, deletable, not in backups',async()=>{
 const {c,crew,job,other}=await setup();
 assert.equal((await crew.call('jobs/'+J(job)+'/photos','POST',{kind:'before',data:GIF})).status,400,'only JPEG/PNG/WebP');
 assert.equal((await crew.call('jobs/'+J(job)+'/photos','POST',{kind:'sideways',data:JPEG})).status,400);
 assert.equal((await crew.call('jobs/'+J(job)+'/photos','POST',{kind:'before',data:'A'.repeat(1500000)})).status,413);
 assert.equal((await crew.call('jobs/'+J(other)+'/photos','POST',{kind:'before',data:JPEG})).status,404);
 const id=(await crew.call('jobs/'+J(job)+'/photos','POST',{kind:'before',caption:'Garage before',data:JPEG})).body.id;
 const list=(await c.call('jobs/'+J(job)+'/photos')).body;
 assert.equal(list.length,1);assert.equal(list[0].caption,'Garage before');assert.equal(list[0].uploaded_by_name,'Carl');assert.ok(!('data' in list[0]));
 const img=await crew.raw('/api/photos/'+id);
 assert.equal(img.status,200);assert.equal(img.headers.get('Content-Type'),'image/jpeg');
 assert.equal(Buffer.from(await img.arrayBuffer()).toString('base64'),JPEG);
 c.logout();assert.equal((await c.raw('/api/photos/'+id)).status,401,'signed-out visitors can’t see photos');
 await c.signIn();
 const exp=await (await c.raw('/api/admin/export')).json();
 assert.equal(exp.tables.job_photos.length,1);assert.ok(!('data' in exp.tables.job_photos[0]),'photo files are left out of backups');
 assert.equal((await c.call('storage')).body.photos,1);
 assert.equal((await crew.call('storage')).status,403);
 assert.equal((await crew.call('photos/'+id+'/delete','POST',{})).status,200);
 assert.equal((await c.call('jobs/'+J(job)+'/photos')).body.length,0);
});

test('photos go to an R2 bucket when one is bound',async()=>{
 const store=new Map();
 const PHOTOS={put:async(k,v)=>{store.set(k,v);},get:async k=>store.has(k)?{body:store.get(k)}:null,delete:async k=>{store.delete(k);}};
 const c=makeClient({PHOTOS});await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'J'})).body.id;
 const id=(await c.call('jobs/'+J(job)+'/photos','POST',{kind:'other',data:JPEG})).body.id;
 assert.ok(store.has('jobs/'+id));
 const row=await c.env.DB.prepare('SELECT storage,data FROM job_photos WHERE id=?').bind(id).first();
 assert.equal(row.storage,'r2');assert.equal(row.data,null);
 assert.equal((await c.raw('/api/photos/'+id)).status,200);
 await c.call('photos/'+id+'/delete','POST',{});assert.equal(store.size,0);
});
