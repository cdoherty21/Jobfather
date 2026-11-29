// Quote requests from email: the website form (Gravity Forms) emails each submission to the business Gmail.
// When the owner turns this on, the Gmail sync (every 10 minutes) spots those notification emails — by sender
// and, optionally, subject — and turns each into a client + request, exactly like the old website connection.
// Photos are never copied: Jobfather remembers where each one is (a Gmail attachment or the website's upload
// link) and loads it when someone opens it, so it uses no storage. They follow the request to its quote and job.
import {getPlain,setPlain,getSecret} from './settings.js';
import {gmail,gmailEnabled} from './inbox.js';
import {createWebsiteRequest} from './intake.js';
import {notify} from './notify.js';
import {audit} from './auth.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const KEY='email_requests';
export const EMAIL_REQ_DEFAULTS={enabled:false,from:'',subject:'',last:null};
export async function emailRequestSettings(env){return {...EMAIL_REQ_DEFAULTS,...(await getPlain(env,KEY)||{})};}

// ---------- Reading the email ----------
const header=(m,n)=>(m.payload?.headers||[]).find(h=>h.name.toLowerCase()===n)?.value||'';
const addr=v=>(/<([^>]+)>/.exec(v||'')?.[1]||v||'').trim().toLowerCase();
const b64=s=>{const bin=atob(String(s||'').replace(/-/g,'+').replace(/_/g,'/'));const u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);return u;};
const text=s=>new TextDecoder().decode(b64(s));
function bodyOf(payload,type){
 if(!payload)return '';
 if(payload.mimeType===type&&payload.body?.data&&!payload.filename)return text(payload.body.data);
 for(const p of payload.parts||[]){const t=bodyOf(p,type);if(t)return t;}
 return '';
}
const ENT={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",'#39':"'",rsquo:'’',lsquo:'‘',ldquo:'“',rdquo:'”',ndash:'–',mdash:'—',hellip:'…'};
const decode=s=>s.replace(/&(#x?[0-9a-f]+|[a-z0-9]+);/gi,(m,e)=>{if(e[0]==='#'){const n=e[1]==='x'||e[1]==='X'?parseInt(e.slice(2),16):parseInt(e.slice(1),10);return Number.isFinite(n)&&n>0&&n<0x110000?String.fromCodePoint(n):m;}return ENT[e.toLowerCase()]??m;});
// Visible text of an HTML fragment. Links keep their address (that's where uploaded photos are), except mail/phone links.
function htmlText(html){
 return decode(String(html)
  .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,(m,href,inner)=>/^https?:/i.test(href)?' '+href+' ':inner)
  .replace(/<br\s*\/?>/gi,'\n').replace(/<\/(p|div|li|h\d)>/gi,'\n').replace(/<[^>]+>/g,''))
  .split('\n').map(l=>l.replace(/[ \t ]+/g,' ').trim()).filter(Boolean).join('\n');
}
// Gravity Forms' email is a table: a highlighted label row (bold), then the answer row. Returns [{label,value}].
export function fieldsFromHtml(html){
 const clean=String(html||'').replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi,'');
 const rows=clean.split(/<tr\b/i).slice(1).map(r=>r.split(/<\/tr>/i)[0]);
 const out=[];let cur=null;
 for(const r of rows){
  if(/<tr\b|<table\b/i.test(r))continue;// wrapper rows of nested tables
  const isLabel=/<(strong|b)\b/i.test(r)||/EAF2FA/i.test(r);
  const t=htmlText(r.replace(/^[^>]*>/,''));if(!t)continue;// drop the rest of the <tr …> tag
  if(isLabel&&t.length<=200){cur={label:t.replace(/:$/,''),value:''};out.push(cur);}
  else if(cur){cur.value=(cur.value?cur.value+'\n':'')+t;}
 }
 return out.filter(f=>f.value);
}
// Plain-text emails: "Label: value" lines (values can run onto following lines).
export function fieldsFromText(t){
 const out=[];let cur=null;
 for(const line of String(t||'').replace(/\r/g,'').split('\n')){
  const m=/^\s*([A-Za-z][^:]{0,80}):\s*(.*)$/.exec(line);
  if(m&&!/^https?$/i.test(m[1])){cur={label:m[1].trim(),value:m[2].trim()};out.push(cur);}
  else if(cur&&line.trim())cur.value=(cur.value?cur.value+'\n':'')+line.trim();
 }
 return out.filter(f=>f.value);
}
// Field types from the labels, so the same matching as the website connection applies.
function typed(fields){
 return fields.map(f=>{
  const l=f.label.toLowerCase();
  const type=/e-?mail/.test(l)?'email':/phone|mobile|cell/.test(l)?'phone':/photo|picture|image|upload|file/.test(l)?'fileupload'
   :/consent|text message|\bsms\b/.test(l)?'consent':/^(your |full |first and last |customer )?name\b/.test(l)&&!/city|town|location|business|company|street/.test(l)?'name'
   :/describe|description|details|message|what do you need|what needs|items|comments/.test(l)?'textarea':'';
  return {label:f.label,value:f.value,type};
 });
}
function attachmentsOf(payload,out=[]){
 if(!payload)return out;
 if(payload.filename&&payload.body?.attachmentId&&/^image\//i.test(payload.mimeType||''))out.push({partId:payload.partId,attachmentId:payload.body.attachmentId,filename:payload.filename.slice(0,200),type:payload.mimeType,size:payload.body.size||null});
 for(const p of payload.parts||[])attachmentsOf(p,out);
 return out;
}
// What Jobfather would take from one email (used for the preview and the import).
export function readRequestEmail(m,me=''){
 const html=bodyOf(m.payload,'text/html'),plain=bodyOf(m.payload,'text/plain');
 let fields=html?fieldsFromHtml(html):[];
 if(fields.length<2)fields=fieldsFromText(plain||htmlText(html));
 fields=typed(fields).slice(0,60);
 // No email field? The form usually sets Reply-To to the customer.
 const replyTo=addr(header(m,'reply-to'));
 if(!fields.some(f=>f.type==='email')&&replyTo&&replyTo!==me&&!/wordpress@|no-?reply@/.test(replyTo))fields.push({label:'Email',value:replyTo,type:'email'});
 if(!fields.some(f=>f.type==='textarea')&&!fields.length){const body=(plain||htmlText(html)).trim().slice(0,4000);if(body)fields.push({label:'Message',value:body,type:'textarea'});}
 return {fields,attachments:attachmentsOf(m.payload).slice(0,15)};
}
export const gmailLink=id=>'https://mail.google.com/mail/u/0/#all/'+encodeURIComponent(id);

// Does this email come from the website form? Sender must match; subject too when one is set.
export function isRequestEmail(cfg,m){
 if(!cfg?.enabled||!cfg.from)return false;
 if(addr(header(m,'from'))!==cfg.from.toLowerCase())return false;
 return !cfg.subject||header(m,'subject').toLowerCase().includes(cfg.subject.toLowerCase());
}

// ---------- Import ----------
export async function importRequestEmail(env,m){
 const g=await getSecret(env,'google_calendar').catch(()=>null);
 const {fields,attachments}=readRequestEmail(m,String(g?.email||'').toLowerCase());
 let r;
 try{r=await createWebsiteRequest(env,{fields},{externalId:'gmail:'+m.id,emailLink:gmailLink(m.id)});}
 catch(e){if(e.status===400)return {skipped:'No name, email or phone found in the email'};throw e;}
 if(r.duplicate)return {id:r.id,duplicate:true};
 const rows=[...attachments.map(a=>({source:'gmail',message_id:m.id,part_id:a.partId,attachmentId:a.attachmentId,filename:a.filename,content_type:a.type,size:a.size})),
  ...(r.photos||[]).map(u=>({source:'url',url:u,filename:decodeURIComponent(u.split('/').pop()||'').slice(0,200)}))].slice(0,20);
 // Google Drive storage on: keep a permanent copy in Drive (falls back to the pointer if the copy fails).
 const {driveOn,saveRequestFile}=await import('./drive.js');const toDrive=await driveOn(env);
 const c=await env.DB.prepare('SELECT name FROM customers WHERE id=?').bind(r.customerId).first();
 for(const x of rows){
  if(toDrive){try{
   const bytes=x.source==='gmail'?b64((await gmail(env,'messages/'+encodeURIComponent(m.id)+'/attachments/'+encodeURIComponent(x.attachmentId))).data):await fetchImage(x.url);
   const type=sniffImage(bytes);
   if(type){const id=await saveRequestFile(env,{name:(c?.name||'Customer')+' — '+(x.filename||'photo'),type,bytes});if(id)Object.assign(x,{source:'drive',drive_id:id,content_type:type,size:bytes.length});}
  }catch(e){console.error('request photo copy',e.message);}}
  await env.DB.prepare('INSERT INTO request_photos(id,request_id,source,message_id,part_id,url,drive_id,filename,content_type,size) VALUES (?,?,?,?,?,?,?,?,?,?)')
   .bind(crypto.randomUUID(),r.id,x.source,x.message_id||null,x.part_id||null,x.url||null,x.drive_id||null,x.filename||null,x.content_type||null,x.size||null).run();
 }
 await notify(env,{kind:'request',title:'New quote request from '+(c?.name||'a customer')+(rows.length?' ('+rows.length+' photo'+(rows.length>1?'s':'')+')':''),link:'#/requests/'+encodeURIComponent(r.id),dedupeKey:'req:'+r.id});
 const cfg=await emailRequestSettings(env);await setPlain(env,KEY,{...cfg,last:{at:new Date().toISOString(),name:c?.name||'',requestId:r.id}});
 return {id:r.id,photos:rows.length,newClient:r.newClient};
}

// ---------- Settings & setup helpers (Settings → Integrations) ----------
const manager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');};
export async function emailRequestStatus(env,user){
 manager(user);
 const out={...await emailRequestSettings(env),gmailReady:await gmailEnabled(env),gmailProblem:null};
 // A quick look at the mailbox, so a setup problem (e.g. the Gmail API not switched on) shows on the card right away.
 if(out.gmailReady){try{await gmail(env,'profile');}catch(e){out.gmailProblem={message:e.message,url:e.url||null,code:e.code||null};}}
 return out;
}
export async function saveEmailRequests(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change this');
 const cfg=await emailRequestSettings(env);
 if('from' in b){const f=String(b.from||'').trim().toLowerCase();if(f&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(f))throw httpError(400,'Enter the sender’s email address');cfg.from=f;}
 if('subject' in b)cfg.subject=String(b.subject||'').trim().slice(0,120);
 if('enabled' in b)cfg.enabled=!!b.enabled;
 if(cfg.enabled&&!cfg.from)throw httpError(400,'Pick the email the website sends from first');
 if(cfg.enabled&&!await gmailEnabled(env))throw httpError(400,'Turn on Gmail reading first (Connect Gmail inbox)');
 await setPlain(env,KEY,cfg);await audit(env.DB,user.id,'integration.email_requests',(cfg.enabled?'on ':'off ')+cfg.from);
 return emailRequestStatus(env,user);
}
// Recent inbox emails, so the owner can point at one form email instead of typing the sender.
export async function recentEmails(env,user,url){
 manager(user);
 if(!await gmailEnabled(env))throw httpError(400,'Connect the Gmail inbox first');
 const q=url.searchParams.get('q')||'in:inbox newer_than:30d';
 const list=await gmail(env,'messages?'+new URLSearchParams({q:q.slice(0,200),maxResults:'15'}));
 const out=[];
 for(const x of list.messages||[]){
  const m=await gmail(env,'messages/'+encodeURIComponent(x.id)+'?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date');
  out.push({id:x.id,from:header(m,'from').slice(0,200),fromEmail:addr(header(m,'from')),subject:header(m,'subject').slice(0,200),date:header(m,'date'),snippet:String(m.snippet||'').slice(0,160),
   imported:!!await env.DB.prepare('SELECT 1 FROM requests WHERE external_id=?').bind('gmail:'+x.id).first()});
 }
 return out;
}
export async function previewEmail(env,user,id){
 manager(user);
 const m=await gmail(env,'messages/'+encodeURIComponent(id)+'?format=full');
 const g=await getSecret(env,'google_calendar').catch(()=>null);
 const {parseSubmission}=await import('./intake.js');
 const {fields,attachments}=readRequestEmail(m,String(g?.email||'').toLowerCase());
 const p=parseSubmission({fields});
 return {from:addr(header(m,'from')),subject:header(m,'subject'),fields:fields.map(f=>({label:f.label,value:f.value.slice(0,500)})),
  request:{name:p.name,email:p.email,phone:p.phone,location:p.location,description:p.description.slice(0,1000),referral:p.referral},photos:attachments.length+p.photos.length};
}
export async function importEmail(env,user,id){
 manager(user);
 const m=await gmail(env,'messages/'+encodeURIComponent(id)+'?format=full');
 const r=await importRequestEmail(env,m);
 if(r.skipped)throw httpError(400,r.skipped);
 await audit(env.DB,user.id,'request.email_import',id);
 return r;
}

// ---------- Photos ----------
// Staff see request photos; crew only for a job they're on whose quote came from that request.
async function canSeeRequest(env,user,requestId){
 if(levelOf(user)!=='crew')return;
 const ok=await env.DB.prepare('SELECT 1 FROM jobs j JOIN quotes q ON q.id=j.quote_id JOIN job_assignments a ON a.job_id=j.id WHERE q.request_id=? AND a.user_id=? LIMIT 1').bind(requestId,user.id).first();
 if(!ok)throw httpError(403,'Not available');
}
export async function requestPhotos(env,user,requestId){
 await canSeeRequest(env,user,requestId);
 return (await env.DB.prepare('SELECT id,source,filename,content_type,size,created_at FROM request_photos WHERE request_id=? ORDER BY created_at,rowid').bind(requestId).all()).results;
}
export async function jobRequestPhotos(env,user,jobId){
 const r=await env.DB.prepare('SELECT q.request_id FROM jobs j JOIN quotes q ON q.id=j.quote_id WHERE j.id=? AND q.request_id IS NOT NULL').bind(jobId).first();
 if(!r)return {requestId:null,photos:[]};
 return {requestId:r.request_id,photos:await requestPhotos(env,user,r.request_id)};
}
async function fetchImage(url){
 if(!/^https:\/\//i.test(url||''))throw httpError(404,'Photo not found');
 const res=await fetch(url,{redirect:'follow',cf:{cacheTtl:86400}}).catch(()=>null);
 if(!res?.ok)throw httpError(502,'The website didn’t return the photo');
 if(Number(res.headers.get('content-length'))>25e6)throw httpError(413,'Photo is too large');
 return new Uint8Array(await res.arrayBuffer());
}
function sniffImage(b){
 if(b[0]===0xFF&&b[1]===0xD8)return 'image/jpeg';
 if(b[0]===0x89&&b[1]===0x50&&b[2]===0x4E&&b[3]===0x47)return 'image/png';
 if(b[0]===0x52&&b[1]===0x49&&b[2]===0x46&&b[3]===0x46&&b[8]===0x57&&b[9]===0x45)return 'image/webp';
 if(b[0]===0x47&&b[1]===0x49&&b[2]===0x46)return 'image/gif';
 if(b[4]===0x66&&b[5]===0x74&&b[6]===0x79&&b[7]===0x70)return 'image/heic';
 return null;
}
// Streams one photo from Gmail or the website. Only real images are passed through.
export async function requestPhotoFile(env,user,id){
 const p=await env.DB.prepare('SELECT * FROM request_photos WHERE id=?').bind(id).first();
 if(!p)throw httpError(404,'Photo not found');
 await canSeeRequest(env,user,p.request_id);
 let bytes;
 if(p.source==='gmail'){
  const m=await gmail(env,'messages/'+encodeURIComponent(p.message_id)+'?format=full').catch(e=>{throw httpError(e.status===404?404:502,e.status===404?'The email was deleted from Gmail':'Couldn’t reach Gmail');});
  const find=(x)=>x?.partId===p.part_id?x:(x?.parts||[]).map(find).find(Boolean);
  const part=find(m.payload);if(!part?.body?.attachmentId)throw httpError(404,'Photo not found in the email');
  bytes=b64((await gmail(env,'messages/'+encodeURIComponent(p.message_id)+'/attachments/'+encodeURIComponent(part.body.attachmentId))).data);
 }else if(p.source==='drive'){
  const {download}=await import('./drive.js');
  bytes=await download(env,p.drive_id).catch(e=>{throw httpError(e.status===404?404:502,e.status===404?'This photo was deleted from Google Drive':'Couldn’t load the photo from Google Drive');});
 }else bytes=await fetchImage(p.url);
 const type=sniffImage(bytes);
 if(!type)throw httpError(415,'Not an image');
 return new Response(bytes,{headers:{'Content-Type':type,'Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'",'Content-Disposition':'inline'}});
}
