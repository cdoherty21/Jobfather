// Google Drive storage (optional, free with the Google account's storage). When the owner turns it on, new job
// photos and dump-ticket pictures are saved in a "Jobfather" folder in Drive (one sub-folder per job, plus
// "Customer requests"), instead of in the database, which keeps the database small on the free plan.
// Permission is drive.file: Jobfather can only see and change files it created — not anything else in Drive.
// If Drive is unreachable when a photo is taken, the photo is kept in the database instead (never lost) and can be
// moved later with "Move photos to Drive".
import {getSecret,getPlain,setPlain} from './settings.js';
import {accessToken,DRIVE_SCOPE,googleApiError} from './google.js';
import {audit} from './auth.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const API='https://www.googleapis.com/drive/v3/files',UPLOAD='https://www.googleapis.com/upload/drive/v3/files';
const KEY='drive_storage',FOLDER='application/vnd.google-apps.folder';

export async function driveGranted(env){const g=await getSecret(env,'google_calendar').catch(()=>null);return !!(g?.tokens&&String(g.scope||'').includes(DRIVE_SCOPE));}
export async function driveSettings(env){return {enabled:false,folderId:null,requestsFolderId:null,...(await getPlain(env,KEY)||{})};}
export async function driveOn(env){return (await driveSettings(env)).enabled&&await driveGranted(env);}

async function call(env,url,init={}){
 const s=await accessToken(env);
 const res=await fetch(url,{...init,headers:{...(init.headers||{}),Authorization:'Bearer '+s.tokens.accessToken}});
 if(!res.ok){const d=await res.json().catch(()=>({}));if(res.status===404)throw Object.assign(new Error('Google Drive: not found'),{status:404});throw googleApiError('drive',res.status,d);}
 return res;
}
const q=s=>"'"+String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'";
async function folder(env,name,parent){
 const body={name:String(name).replace(/[\\/]/g,'-').slice(0,120)||'Untitled',mimeType:FOLDER,...(parent?{parents:[parent]}:{})};
 return (await (await call(env,API+'?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()).id;
}
// Still there (and not in the trash)? Owners sometimes delete folders by hand.
async function alive(env,id){if(!id)return false;try{const f=await (await call(env,API+'/'+encodeURIComponent(id)+'?fields=id,trashed')).json();return !f.trashed;}catch(e){if(e.status===404)return false;throw e;}}
async function rootFolder(env){
 const s=await driveSettings(env);
 if(await alive(env,s.folderId))return s.folderId;
 const id=await folder(env,'Jobfather');await setPlain(env,KEY,{...s,folderId:id,requestsFolderId:null});
 await env.DB.prepare('UPDATE jobs SET drive_folder_id=NULL WHERE drive_folder_id IS NOT NULL').run();
 return id;
}
async function jobFolder(env,jobId){
 const j=await env.DB.prepare('SELECT j.id,j.title,j.drive_folder_id,c.name customer FROM jobs j LEFT JOIN customers c ON c.id=j.customer_id WHERE j.id=?').bind(jobId).first();
 if(!j)throw httpError(404,'Job not found');
 if(j.drive_folder_id&&await alive(env,j.drive_folder_id))return j.drive_folder_id;
 const id=await folder(env,[j.customer,j.title].filter(Boolean).join(' — ')||'Job',await rootFolder(env));
 await env.DB.prepare('UPDATE jobs SET drive_folder_id=? WHERE id=?').bind(id,jobId).run();
 return id;
}
async function requestsFolder(env){
 const root=await rootFolder(env),s=await driveSettings(env);
 if(await alive(env,s.requestsFolderId))return s.requestsFolderId;
 const id=await folder(env,'Customer requests',root);await setPlain(env,KEY,{...s,requestsFolderId:id});return id;
}
export async function upload(env,{name,type,bytes,parent}){
 const boundary='jf'+crypto.randomUUID().replace(/-/g,'');
 const meta=JSON.stringify({name:String(name).replace(/[\\/]/g,'-').slice(0,180),parents:[parent]});
 const enc=new TextEncoder();
 const head=enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`),tail=enc.encode(`\r\n--${boundary}--`);
 const body=new Uint8Array(head.length+bytes.length+tail.length);body.set(head,0);body.set(bytes,head.length);body.set(tail,head.length+bytes.length);
 return (await (await call(env,UPLOAD+'?uploadType=multipart&fields=id',{method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body})).json()).id;
}
export async function download(env,id){return new Uint8Array(await (await call(env,API+'/'+encodeURIComponent(id)+'?alt=media')).arrayBuffer());}
export async function remove(env,id){try{await call(env,API+'/'+encodeURIComponent(id),{method:'DELETE'});}catch(e){if(e.status!==404)console.error('drive delete',e.message);}}

const ext=t=>({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/heic':'heic','application/pdf':'pdf'})[t]||'bin';
const stamp=()=>new Date().toISOString().slice(0,16).replace('T',' ').replace(':','.');
// Saves a job photo / ticket picture in the job's folder. Returns the Drive id, or null if Drive is off or failed.
export async function saveJobFile(env,jobId,{label,type,bytes}){
 if(!jobId||!await driveOn(env))return null;
 try{return await upload(env,{name:label+' '+stamp()+'.'+ext(type),type,bytes,parent:await jobFolder(env,jobId)});}
 catch(e){console.error('drive upload',e.message);return null;}
}
export async function saveRequestFile(env,{name,type,bytes}){
 if(!await driveOn(env))return null;
 try{return await upload(env,{name:stamp()+' '+name,type,bytes,parent:await requestsFolder(env)});}
 catch(e){console.error('drive upload',e.message);return null;}
}

// ---------- Settings (Settings → Integrations → Google Drive) ----------
async function counts(env){
 const one=async sql=>(await env.DB.prepare(sql).first()).n;
 return {inDatabase:await one("SELECT count(*) n FROM job_photos WHERE drive_id IS NULL AND storage='d1' AND data IS NOT NULL")+await one('SELECT count(*) n FROM expense_receipts WHERE drive_id IS NULL AND length(data)>0'),
  inDrive:await one('SELECT count(*) n FROM job_photos WHERE drive_id IS NOT NULL')+await one('SELECT count(*) n FROM expense_receipts WHERE drive_id IS NOT NULL')};
}
export async function driveStatus(env,user){
 if(user.role!=='owner'&&user.access==='crew')throw httpError(403,'Not available for crew accounts');
 const s=await driveSettings(env);
 return {enabled:s.enabled,granted:await driveGranted(env),folderUrl:s.folderId?'https://drive.google.com/drive/folders/'+s.folderId:null,...await counts(env)};
}
export async function saveDrive(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change storage');
 const s=await driveSettings(env);
 if(b?.enabled&&!await driveGranted(env))throw httpError(400,'Allow Google Drive first (Connect Google Drive)');
 s.enabled=!!b?.enabled;await setPlain(env,KEY,s);
 if(s.enabled)await rootFolder(env).catch(e=>{throw httpError(502,'Couldn’t create the Jobfather folder in Drive: '+e.message+'. Is the Google Drive API turned on in Google Cloud?');});
 await audit(env.DB,user.id,'integration.drive.'+(s.enabled?'on':'off'),'');
 return driveStatus(env,user);
}
// Moves photos already in the database into Drive, a few at a time (the page calls again until none are left).
// A photo's database copy is emptied only after Drive confirms the upload.
export async function moveToDrive(env,user,{limit=10}={}){
 if(user.role!=='owner')throw httpError(403,'Only an owner can move photos');
 if(!await driveOn(env))throw httpError(400,'Turn on Google Drive storage first');
 let moved=0;
 const photos=(await env.DB.prepare("SELECT id,job_id,kind,content_type,data FROM job_photos WHERE drive_id IS NULL AND storage='d1' AND data IS NOT NULL ORDER BY created_at LIMIT ?").bind(limit).all()).results;
 for(const p of photos){
  const id=await upload(env,{name:(p.kind==='other'?'Photo':p.kind[0].toUpperCase()+p.kind.slice(1))+' '+p.id.slice(0,8)+'.'+ext(p.content_type),type:p.content_type,bytes:new Uint8Array(p.data),parent:await jobFolder(env,p.job_id)});
  await env.DB.prepare('UPDATE job_photos SET drive_id=?,data=NULL WHERE id=? AND drive_id IS NULL').bind(id,p.id).run();moved++;
 }
 if(photos.length<limit){
  const tickets=(await env.DB.prepare('SELECT r.expense_id,r.content_type,r.data,e.job_id FROM expense_receipts r JOIN expenses e ON e.id=r.expense_id WHERE r.drive_id IS NULL AND length(r.data)>0 LIMIT ?').bind(limit-photos.length).all()).results;
  for(const t of tickets){
   const parent=t.job_id?await jobFolder(env,t.job_id):await rootFolder(env);
   const id=await upload(env,{name:'Ticket '+t.expense_id.slice(0,8)+'.'+ext(t.content_type),type:t.content_type,bytes:new Uint8Array(t.data),parent});
   await env.DB.prepare("UPDATE expense_receipts SET drive_id=?,data=X'' WHERE expense_id=? AND drive_id IS NULL").bind(id,t.expense_id).run();moved++;
  }
 }
 if(moved)await audit(env.DB,user.id,'integration.drive.moved',String(moved));
 return {moved,...await counts(env)};
}
