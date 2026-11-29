// Job forms & checklists (templates → filled-in copies on each job) and job photos.
// Crew can fill forms and add photos only on jobs they're assigned to.
import {audit} from './auth.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const TYPES=['checkbox','yesno','text','number','select','photo'];
const MAX_PHOTO=1024*1024,MAX_PHOTOS_PER_JOB=60;
const isManager=user=>levelOf(user)!=='crew';
const requireManager=user=>{if(!isManager(user))throw httpError(403,'Ask an owner or office manager to do this');};
async function canSeeJob(env,user,jobId){
 const j=await env.DB.prepare('SELECT id,status FROM jobs WHERE id=?').bind(jobId).first();
 if(!j)throw httpError(404,'Job not found');
 if(!isManager(user)&&!await env.DB.prepare('SELECT 1 FROM job_assignments WHERE job_id=? AND user_id=?').bind(jobId,user.id).first())throw httpError(404,'Job not found');
 return j;
}

// ---------- Templates ----------
function cleanFields(fields){
 if(!Array.isArray(fields)||!fields.length||fields.length>60)throw httpError(400,'Add between 1 and 60 questions');
 const ids=new Set();
 return fields.map((f,i)=>{
  const label=typeof f?.label==='string'?f.label.trim():'';
  if(!label||label.length>200)throw httpError(400,'Question '+(i+1)+' needs a label');
  if(!TYPES.includes(f.type))throw httpError(400,'Unknown question type');
  let id=typeof f.id==='string'&&/^[a-z0-9_-]{1,40}$/i.test(f.id)?f.id:'q'+(i+1);
  while(ids.has(id))id+='x';ids.add(id);
  const out={id,type:f.type,label,required:!!f.required};
  if(f.type==='select'){const opts=(Array.isArray(f.options)?f.options:[]).map(o=>String(o).trim()).filter(Boolean).slice(0,20);if(opts.length<2)throw httpError(400,'“'+label+'” needs at least two choices');out.options=opts;}
  if(f.help&&typeof f.help==='string')out.help=f.help.trim().slice(0,300);
  return out;
 });
}
export async function listTemplates(env){
 return (await env.DB.prepare('SELECT * FROM form_templates ORDER BY active DESC,name COLLATE NOCASE').all()).results.map(t=>({...t,fields:JSON.parse(t.fields)}));
}
export async function saveTemplate(env,user,id,b){
 requireManager(user);
 const name=typeof b?.name==='string'?b.name.trim():'';if(!name||name.length>100)throw httpError(400,'Name the checklist');
 const fields=cleanFields(b.fields),desc=typeof b.description==='string'?b.description.trim().slice(0,500)||null:null;
 const flags=[b.autoAttach?1:0,b.required?1:0,b.active===false?0:1];
 if(id){
  const r=await env.DB.prepare("UPDATE form_templates SET name=?,description=?,fields=?,auto_attach=?,required=?,active=?,updated_at=datetime('now') WHERE id=?").bind(name,desc,JSON.stringify(fields),...flags,id).run();
  if(!r.meta.changes)throw httpError(404,'Checklist not found');
 }else{
  id=crypto.randomUUID();
  await env.DB.prepare('INSERT INTO form_templates(id,name,description,fields,auto_attach,required,active,created_by) VALUES (?,?,?,?,?,?,?,?)').bind(id,name,desc,JSON.stringify(fields),...flags,user.id).run();
 }
 await audit(env.DB,user.id,'form.template.saved',name);
 return {id};
}
// A ready-made junk-removal checklist the owner can add with one click (then edit freely).
export const STARTER={name:'Junk removal job checklist',description:'Walkthrough at arrival and sign-off before leaving.',autoAttach:true,required:false,fields:[
 {type:'yesno',label:'Walked through the items with the client',required:true},
 {type:'yesno',label:'Any hazardous items? (paint, chemicals, propane, tires, batteries)',required:true,help:'If yes, note them below and check disposal rules.'},
 {type:'text',label:'Existing damage or access notes (stairs, tight doors, parking)'},
 {type:'photo',label:'Before photos taken',required:true},
 {type:'select',label:'Load size',options:['Minimum','1/8 truck','1/4 truck','1/2 truck','3/4 truck','Full truck','More than one truck'],required:true},
 {type:'checkbox',label:'Area swept and left clean',required:true},
 {type:'photo',label:'After photos taken',required:true},
 {type:'number',label:'Dump weight (lb)',help:'From the scale ticket.'},
 {type:'yesno',label:'Client happy with the job',required:true},
]};

// ---------- Forms on a job ----------
async function autoAttach(env,jobId){
 const t=(await env.DB.prepare('SELECT id,name,fields,required FROM form_templates WHERE active=1 AND auto_attach=1').all()).results;
 for(const x of t)await env.DB.prepare('INSERT OR IGNORE INTO job_forms(id,job_id,template_id,name,fields,required) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),jobId,x.id,x.name,x.fields,x.required).run();
}
export async function jobForms(env,user,jobId){
 const j=await canSeeJob(env,user,jobId);
 if(!['completed','cancelled'].includes(j.status))await autoAttach(env,jobId);
 const rows=(await env.DB.prepare(`SELECT f.*,coalesce(u.name,u.username) completed_by_name FROM job_forms f LEFT JOIN users u ON u.id=f.completed_by WHERE f.job_id=? ORDER BY f.created_at`).bind(jobId).all()).results;
 return rows.map(f=>({...f,fields:JSON.parse(f.fields),answers:JSON.parse(f.answers)}));
}
export async function attachForm(env,user,jobId,b){
 await canSeeJob(env,user,jobId);
 const t=await env.DB.prepare('SELECT * FROM form_templates WHERE id=? AND active=1').bind(b?.templateId).first();
 if(!t)throw httpError(400,'Choose a checklist');
 const r=await env.DB.prepare('INSERT OR IGNORE INTO job_forms(id,job_id,template_id,name,fields,required) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),jobId,t.id,t.name,t.fields,t.required).run();
 if(!r.meta.changes)throw httpError(409,'That checklist is already on this job');
 return jobForms(env,user,jobId);
}
function checkAnswer(f,v){
 if(v==null||v==='')return null;
 if(f.type==='checkbox')return v===true;
 if(f.type==='yesno'){if(v!=='yes'&&v!=='no')throw httpError(400,'Answer yes or no for “'+f.label+'”');return v;}
 if(f.type==='number'){const n=Number(v);if(!Number.isFinite(n)||Math.abs(n)>1e9)throw httpError(400,'Enter a number for “'+f.label+'”');return n;}
 if(f.type==='select'){if(!f.options.includes(v))throw httpError(400,'Choose an option for “'+f.label+'”');return v;}
 if(f.type==='text'){if(typeof v!=='string'||v.length>2000)throw httpError(400,'Answer for “'+f.label+'” is too long');return v.trim()||null;}
 if(f.type==='photo')return v===true;
 return null;
}
export async function saveForm(env,user,formId,b){
 const form=await env.DB.prepare('SELECT * FROM job_forms WHERE id=?').bind(formId).first();
 if(!form)throw httpError(404,'Form not found');
 const job=await canSeeJob(env,user,form.job_id);
 if(form.status==='completed'&&!isManager(user))throw httpError(409,'This checklist is finished. Ask the office to reopen it.');
 const fields=JSON.parse(form.fields),old=JSON.parse(form.answers),answers={};
 const incoming=b?.answers&&typeof b.answers==='object'?b.answers:{};
 for(const f of fields)answers[f.id]=f.id in incoming?checkAnswer(f,incoming[f.id]):old[f.id]??null;
 // Photo questions count as answered once the job has a photo of the matching kind.
 const kinds=new Set((await env.DB.prepare('SELECT DISTINCT kind FROM job_photos WHERE job_id=?').bind(form.job_id).all()).results.map(r=>r.kind));
 for(const f of fields)if(f.type==='photo'&&!answers[f.id]){const want=/after/i.test(f.label)?'after':/before/i.test(f.label)?'before':null;if(want?kinds.has(want):kinds.size)answers[f.id]=true;}
 let status=form.status;
 if(b?.complete===true){
  const missing=fields.filter(f=>f.required&&(answers[f.id]==null||answers[f.id]===false||answers[f.id]===''));
  if(missing.length)throw httpError(400,'Still needed: '+missing.map(f=>f.label).slice(0,4).join('; ')+(missing.length>4?'…':''));
  status='completed';
 }else if(b?.reopen===true){requireManager(user);status='in_progress';}
 await env.DB.prepare("UPDATE job_forms SET answers=?,status=?,completed_by=CASE WHEN ?='completed' AND status<>'completed' THEN ? WHEN ?='in_progress' THEN NULL ELSE completed_by END,completed_at=CASE WHEN ?='completed' AND status<>'completed' THEN datetime('now') WHEN ?='in_progress' THEN NULL ELSE completed_at END,updated_by=?,updated_at=datetime('now') WHERE id=?")
  .bind(JSON.stringify(answers),status,status,user.id,status,status,status,user.id,formId).run();
 if(status!==form.status)await audit(env.DB,user.id,'form.'+(status==='completed'?'completed':'reopened'),form.name+' on '+job.id);
 return (await jobForms(env,user,form.job_id)).find(f=>f.id===formId);
}
// Used before a job is marked complete (office PATCH and crew button).
export async function incompleteRequired(env,jobId){
 await autoAttach(env,jobId);
 return (await env.DB.prepare("SELECT name FROM job_forms WHERE job_id=? AND required=1 AND status<>'completed'").bind(jobId).all()).results.map(r=>r.name);
}

// ---------- Photos ----------
const b64ToBytes=s=>{const bin=atob(s);const out=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out;};
function sniff(bytes){
 if(bytes[0]===0xFF&&bytes[1]===0xD8&&bytes[2]===0xFF)return 'image/jpeg';
 if(bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4E&&bytes[3]===0x47)return 'image/png';
 if(bytes[0]===0x52&&bytes[1]===0x49&&bytes[2]===0x46&&bytes[3]===0x46&&bytes[8]===0x57&&bytes[9]===0x45)return 'image/webp';
 return null;
}
export async function listPhotos(env,user,jobId){
 await canSeeJob(env,user,jobId);
 return (await env.DB.prepare('SELECT p.id,p.kind,p.caption,p.shared,p.size,p.width,p.height,p.created_at,coalesce(u.name,u.username) uploaded_by_name,p.uploaded_by FROM job_photos p LEFT JOIN users u ON u.id=p.uploaded_by WHERE p.job_id=? ORDER BY p.created_at').bind(jobId).all()).results;
}
export async function addPhoto(env,user,jobId,b){
 await canSeeJob(env,user,jobId);
 if(!['before','after','other'].includes(b?.kind))throw httpError(400,'Choose before, after or other');
 if(typeof b.data!=='string'||b.data.length>Math.ceil(MAX_PHOTO*4/3)+8)throw httpError(413,'Photo is too large (max 1 MB after resizing)');
 let bytes;try{bytes=b64ToBytes(b.data);}catch{throw httpError(400,'Photo data is damaged');}
 const type=sniff(bytes);if(!type)throw httpError(400,'Only JPEG, PNG or WebP photos');
 const n=(await env.DB.prepare('SELECT count(*) n FROM job_photos WHERE job_id=?').bind(jobId).first()).n;
 if(n>=MAX_PHOTOS_PER_JOB)throw httpError(409,'This job already has '+MAX_PHOTOS_PER_JOB+' photos');
 const id=crypto.randomUUID(),caption=typeof b.caption==='string'?b.caption.trim().slice(0,200)||null:null;
 const w=Number.isInteger(b.width)?b.width:null,h=Number.isInteger(b.height)?b.height:null;
 const {saveJobFile}=await import('./drive.js');
 const driveId=await saveJobFile(env,jobId,{label:b.kind==='other'?'Photo':b.kind[0].toUpperCase()+b.kind.slice(1),type,bytes});
 if(driveId){
  await env.DB.prepare("INSERT INTO job_photos(id,job_id,kind,caption,content_type,size,width,height,storage,drive_id,uploaded_by) VALUES (?,?,?,?,?,?,?,?,'d1',?,?)").bind(id,jobId,b.kind,caption,type,bytes.length,w,h,driveId,user.id).run();
 }else if(env.PHOTOS){
  await env.PHOTOS.put('jobs/'+id,bytes,{httpMetadata:{contentType:type}});
  await env.DB.prepare("INSERT INTO job_photos(id,job_id,kind,caption,content_type,size,width,height,storage,uploaded_by) VALUES (?,?,?,?,?,?,?,?,'r2',?)").bind(id,jobId,b.kind,caption,type,bytes.length,w,h,user.id).run();
 }else{
  await env.DB.prepare("INSERT INTO job_photos(id,job_id,kind,caption,content_type,size,width,height,storage,data,uploaded_by) VALUES (?,?,?,?,?,?,?,?,'d1',?,?)").bind(id,jobId,b.kind,caption,type,bytes.length,w,h,bytes,user.id).run();
 }
 return {id};
}
export async function photoFile(env,user,id){
 const p=await env.DB.prepare('SELECT id,job_id,content_type,storage,data,drive_id FROM job_photos WHERE id=?').bind(id).first();
 if(!p)throw httpError(404,'Photo not found');
 await canSeeJob(env,user,p.job_id);
 let body=p.data;
 if(p.drive_id){const {download}=await import('./drive.js');body=await download(env,p.drive_id).catch(e=>{throw httpError(e.status===404?404:502,e.status===404?'This photo was deleted from Google Drive':'Couldn’t load the photo from Google Drive');});}
 else if(p.storage==='r2'){const o=await env.PHOTOS?.get('jobs/'+id);if(!o)throw httpError(404,'Photo not found');body=o.body;}
 else body=new Uint8Array(p.data);
 return new Response(body,{headers:{'Content-Type':p.content_type,'Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}});
}
export async function deletePhoto(env,user,id){
 const p=await env.DB.prepare('SELECT id,job_id,uploaded_by,storage,drive_id FROM job_photos WHERE id=?').bind(id).first();
 if(!p)throw httpError(404,'Photo not found');
 await canSeeJob(env,user,p.job_id);
 if(!isManager(user)&&p.uploaded_by!==user.id)throw httpError(403,'You can only remove photos you took');
 if(p.storage==='r2')await env.PHOTOS?.delete('jobs/'+id);
 if(p.drive_id){const {remove}=await import('./drive.js');await remove(env,p.drive_id);}
 await env.DB.prepare('DELETE FROM job_photos WHERE id=?').bind(id).run();
 await audit(env.DB,user.id,'photo.deleted',p.job_id);
}
export async function storageUsage(env){
 const r=await env.DB.prepare("SELECT count(*) n,coalesce(sum(CASE WHEN storage='d1' THEN size ELSE 0 END),0) d1,coalesce(sum(CASE WHEN storage='r2' THEN size ELSE 0 END),0) r2 FROM job_photos").first();
 return {photos:r.n,photoBytesInDatabase:r.d1,photoBytesInR2:r.r2,databaseLimitBytes:500*1024*1024,r2:!!env.PHOTOS};
}
