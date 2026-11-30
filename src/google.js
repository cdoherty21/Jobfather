// Google Calendar: OAuth 2.0 connection and push of scheduled jobs as events (Jobfather is the source of truth).
import {getSecret,setSecret,getPlain,setPlain,removeSetting} from './settings.js';
import {randomToken,safeEqual} from './security.js';
import {audit} from './auth.js';

const AUTH_URL='https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL='https://oauth2.googleapis.com/token';
const REVOKE_URL='https://oauth2.googleapis.com/revoke';
const API='https://www.googleapis.com/calendar/v3';
// gmail.send lets Jobfather email quotes and invoices from the connected Google account (send only; it can't read mail).
const SCOPE='https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.send openid email';
export const GMAIL_SCOPE='https://www.googleapis.com/auth/gmail.send';
// Optional: read client replies (asked for only when the owner turns on “Bring email replies into Jobfather”).
export const GMAIL_READ_SCOPE='https://www.googleapis.com/auth/gmail.readonly';
// Optional: store photos in Google Drive. drive.file only reaches files Jobfather itself created — not the rest of Drive.
export const DRIVE_SCOPE='https://www.googleapis.com/auth/drive.file';
const KEY='google_calendar',STATE='google_oauth_state',LAST='google_calendar_last_sync';
const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const googleRedirectUri=origin=>origin+'/oauth/google/callback';

// Deterministic event IDs (base32hex alphabet) make retries idempotent: one job, one event.
export const eventId=jobId=>'jf'+[...new TextEncoder().encode(jobId)].map(b=>b.toString(16).padStart(2,'0')).join('');

export async function googleStatus(env,origin){
 const s=await getSecret(env,KEY);
 let errors=[],pending=0;
 if(s?.tokens){
  errors=(await env.DB.prepare('SELECT id,title,gcal_error error FROM jobs WHERE gcal_error IS NOT NULL LIMIT 10').all()).results;
  pending=(await env.DB.prepare('SELECT count(*) n FROM jobs WHERE gcal_sync_needed=1').first()).n;
 }
 return {configured:!!s?.clientId,connected:!!s?.tokens,email:s?.email||null,canEmail:!!s?.tokens&&String(s.scope||'').includes(GMAIL_SCOPE),canReadReplies:!!s?.tokens&&String(s.scope||'').includes(GMAIL_READ_SCOPE),canUseDrive:!!s?.tokens&&String(s.scope||'').includes(DRIVE_SCOPE),calendarId:s?.calendarId||'primary',
  clientIdHint:s?.clientId?s.clientId.slice(0,8)+'…':null,redirectUri:googleRedirectUri(origin),lastSync:await getPlain(env,LAST),errors,pending};
}
export async function saveGoogleConfig(env,user,body){
 const clientId=String(body?.clientId||'').trim(),clientSecret=String(body?.clientSecret||'').trim();
 if(!/^[0-9]{5,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/.test(clientId))throw httpError(400,'Client ID looks wrong — it ends in .apps.googleusercontent.com');
 if(!/^[A-Za-z0-9_-]{20,80}$/.test(clientSecret))throw httpError(400,'Client secret looks wrong — copy it from the OAuth client in Google Cloud');
 const old=await getSecret(env,KEY);
 await setSecret(env,KEY,{...(old?.clientId===clientId?old:{}),clientId,clientSecret});
 await audit(env.DB,user.id,'integration.google.configured','');
}
export async function saveGoogleOptions(env,user,body){
 const s=await getSecret(env,KEY);if(!s?.tokens)throw httpError(400,'Google Calendar is not connected');
 const calendarId=String(body?.calendarId||'').trim()||'primary';
 if(calendarId.length>200||!/^[^\s/?#]+$/.test(calendarId))throw httpError(400,'Calendar ID looks wrong');
 if(calendarId!==s.calendarId){
  // Check the calendar is writable before switching; events already in the old calendar stay there.
  await gApi(env,'GET','/calendars/'+encodeURIComponent(calendarId)+'/events?maxResults=1').catch(e=>{throw httpError(400,'Can’t open that calendar: '+e.message);});
  await setSecret(env,KEY,{...(await getSecret(env,KEY)),calendarId});
  await env.DB.prepare('UPDATE jobs SET gcal_event=0,gcal_error=NULL,gcal_sync_needed=CASE WHEN scheduled_start IS NOT NULL THEN 1 ELSE 0 END').run();
  await audit(env.DB,user.id,'integration.google.calendar',calendarId);
 }
}
export async function googleStart(env,origin,{replies=false,drive=false}={}){
 const s=await getSecret(env,KEY);
 if(!s?.clientId)throw httpError(400,'Save your Google Client ID and secret first');
 const state=randomToken(24);
 await setPlain(env,STATE,{state,expires:Date.now()+10*60*1000});
 const q=new URLSearchParams({client_id:s.clientId,response_type:'code',scope:SCOPE+(replies||String(s.scope||'').includes(GMAIL_READ_SCOPE)?' '+GMAIL_READ_SCOPE:'')+(drive||String(s.scope||'').includes(DRIVE_SCOPE)?' '+DRIVE_SCOPE:''),redirect_uri:googleRedirectUri(origin),state,access_type:'offline',prompt:'consent',include_granted_scopes:'true'});
 return AUTH_URL+'?'+q;
}
async function tokenRequest(s,params){
 const res=await fetch(TOKEN_URL,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams({client_id:s.clientId,client_secret:s.clientSecret,...params}).toString()});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw httpError(data.error==='invalid_grant'?400:502,data.error==='invalid_grant'?'Google connection expired or was removed — reconnect in Settings':'Google sign-in failed: '+(data.error_description||data.error||res.status));
 return data;
}
function emailFrom(idToken){try{return JSON.parse(atob(idToken.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).email||null;}catch{return null;}}

export async function googleCallback(env,origin,url,user){
 const saved=await getPlain(env,STATE);await removeSetting(env,STATE);
 const state=url.searchParams.get('state')||'',code=url.searchParams.get('code');
 if(url.searchParams.get('error'))throw httpError(400,'Google Calendar connection was cancelled');
 if(!saved||saved.expires<Date.now()||!safeEqual(state,saved.state))throw httpError(400,'Connection link expired — click Connect Google Calendar again');
 if(!code)throw httpError(400,'Google did not return an authorization code');
 const s=await getSecret(env,KEY);
 const t=await tokenRequest(s,{grant_type:'authorization_code',code,redirect_uri:googleRedirectUri(origin)});
 if(!t.refresh_token)throw httpError(400,'Google did not grant offline access — remove Jobfather under your Google Account → Security → Third-party access, then connect again');
 if(!String(t.scope||'').includes('calendar.events'))throw httpError(400,'Calendar access was not granted — tick the calendar box on Google’s consent screen');
 await setSecret(env,KEY,{...s,email:emailFrom(t.id_token||''),calendarId:s.calendarId||'primary',origin,scope:String(t.scope||''),tokens:{accessToken:t.access_token,refreshToken:t.refresh_token,expiresAt:Date.now()+(t.expires_in-120)*1000}});
 // Catch up: every upcoming or recent scheduled job is pushed on the next sync.
 await env.DB.prepare("UPDATE jobs SET gcal_sync_needed=1,gcal_error=NULL WHERE scheduled_start IS NOT NULL AND status<>'cancelled' AND coalesce(scheduled_end,scheduled_start)>=?").bind(new Date(Date.now()-30*86400000).toISOString()).run();
 await audit(env.DB,user.id,'integration.google.connected',emailFrom(t.id_token||'')||'');
}
export async function googleDisconnect(env,user){
 const s=await getSecret(env,KEY);
 if(s?.tokens)await fetch(REVOKE_URL+'?token='+encodeURIComponent(s.tokens.refreshToken),{method:'POST'}).catch(()=>{});
 await removeSetting(env,KEY);
 await env.DB.prepare('UPDATE jobs SET gcal_event=0,gcal_error=NULL').run();
 await audit(env.DB,user.id,'integration.google.disconnected','');
}

export async function accessToken(env){
 const s=await getSecret(env,KEY);
 if(!s?.tokens)throw httpError(400,'Google Calendar is not connected');
 if(Date.now()<s.tokens.expiresAt)return s;
 const t=await tokenRequest(s,{grant_type:'refresh_token',refresh_token:s.tokens.refreshToken});
 s.tokens={...s.tokens,accessToken:t.access_token,expiresAt:Date.now()+(t.expires_in-120)*1000,...(t.refresh_token?{refreshToken:t.refresh_token}:{})};
 await setSecret(env,KEY,s);return s;
}
async function gApi(env,method,path,body){
 const s=await accessToken(env);
 const res=await fetch(API+path,{method,headers:{Authorization:'Bearer '+s.tokens.accessToken,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 if(res.status===204)return null;
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw Object.assign(new Error(data.error?.message||'Google Calendar error '+res.status),{status:res.status,google:true});
 return data;
}

const ymdUtc=iso=>iso.slice(0,10);
export function eventBody(j,origin){
 const start=j.scheduled_start,end=j.scheduled_end||(j.all_day?new Date(Date.parse(start)+86400000).toISOString():new Date(Date.parse(start)+2*3600000).toISOString());
 const when=j.all_day?{start:{date:ymdUtc(start)},end:{date:ymdUtc(end)}}:{start:{dateTime:new Date(start).toISOString()},end:{dateTime:new Date(end).toISOString()}};
 return {...when,status:'confirmed',
  // The client's name is the event title; any other job title goes in the notes.
  summary:j.customer_name||j.title,
  ...(j.address?{location:j.address}:{location:''}),
  description:[j.customer_name&&j.title&&j.title!==j.customer_name?j.title:'','Status: '+j.status.replace('_',' '),j.phone?'Phone: '+j.phone:'',origin?origin+'/#/jobs/'+encodeURIComponent(j.id):''].filter(Boolean).join('\n'),
  source:origin?{title:'Jobfather',url:origin+'/#/jobs/'+encodeURIComponent(j.id)}:undefined,
  extendedProperties:{private:{jobfatherJobId:j.id}}};
}

// A job's extra visits (2, 3…): one event each, like the job's own. remove=true takes them all off the calendar.
async function pushVisits(env,base,origin,j,remove){
 const vs=(await env.DB.prepare('SELECT * FROM job_visits WHERE job_id=? ORDER BY position').bind(j.id).all()).results;
 for(const [i,v] of vs.entries()){
  const eid=eventId(v.id);
  if(remove){if(v.gcal_event){await gApi(env,'DELETE',base+'/'+eid).catch(e=>{if(e.status!==404&&e.status!==410)throw e;});await env.DB.prepare('UPDATE job_visits SET gcal_event=0 WHERE id=?').bind(v.id).run();}continue;}
  const body=eventBody({...j,scheduled_start:v.starts_at,scheduled_end:v.ends_at,all_day:v.all_day},origin);
  body.description='Visit '+(i+2)+' of '+(vs.length+1)+'\n'+body.description;body.extendedProperties={private:{jobfatherJobId:j.id,jobfatherVisitId:v.id}};
  try{await gApi(env,'PUT',base+'/'+eid,body);}
  catch(e){if(e.status!==404)throw e;await gApi(env,'POST',base,{...body,id:eid});}
  if(!v.gcal_event)await env.DB.prepare('UPDATE job_visits SET gcal_event=1 WHERE id=?').bind(v.id).run();
 }
}
// Removes calendar events of visits taken off a job (nothing to do when Google isn't connected).
export async function removeVisitEvents(env,visitIds){
 const s=await getSecret(env,KEY).catch(()=>null);
 if(!s?.tokens)return;
 for(const id of visitIds)await gApi(env,'DELETE','/calendars/'+encodeURIComponent(s.calendarId||'primary')+'/events/'+eventId(id)).catch(e=>{if(e.status!==404&&e.status!==410)throw e;});
}
// Pushes one job. Clears the dirty flag first so an edit made mid-sync re-flags it.
async function pushJob(env,calendarId,origin,id){
 await env.DB.prepare('UPDATE jobs SET gcal_sync_needed=0 WHERE id=?').bind(id).run();
 const j=await env.DB.prepare('SELECT j.*,c.name customer_name,c.phone,p.address FROM jobs j LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN properties p ON p.id=j.property_id WHERE j.id=?').bind(id).first();
 if(!j)return 'skipped';
 const base='/calendars/'+encodeURIComponent(calendarId)+'/events',eid=eventId(j.id);
 try{
  if(!j.scheduled_start||j.status==='cancelled'){
   if(!j.gcal_event)return 'skipped';
   await gApi(env,'DELETE',base+'/'+eid).catch(e=>{if(e.status!==404&&e.status!==410)throw e;});
   await env.DB.prepare('UPDATE jobs SET gcal_event=0,gcal_error=NULL WHERE id=?').bind(id).run();
   await pushVisits(env,base,origin,j,true);
   return 'removed';
  }
  const body=eventBody(j,origin);
  // PUT also restores an event someone deleted in Google; a 404 means it never existed, so insert it.
  try{await gApi(env,'PUT',base+'/'+eid,body);}
  catch(e){if(e.status!==404)throw e;await gApi(env,'POST',base,{...body,id:eid});}
  await env.DB.prepare('UPDATE jobs SET gcal_event=1,gcal_error=NULL WHERE id=?').bind(id).run();
  await pushVisits(env,base,origin,j,false);
  return 'synced';
 }catch(e){
  await env.DB.prepare('UPDATE jobs SET gcal_sync_needed=1,gcal_error=? WHERE id=?').bind(String(e.message).slice(0,300),id).run();
  if(!e.google)throw e;
  return 'error';
 }
}

export async function googleSync(env,origin,{ids,limit=20}={}){
 const s=await getSecret(env,KEY).catch(()=>null);
 if(!s?.tokens)return {synced:0,removed:0,errors:0,skipped:true};
 origin=origin||s.origin||'';
 const rows=ids?ids.map(id=>({id})):(await env.DB.prepare('SELECT id FROM jobs WHERE gcal_sync_needed=1 ORDER BY gcal_error IS NOT NULL,scheduled_start LIMIT ?').bind(limit).all()).results;
 const out={synced:0,removed:0,errors:0};
 try{for(const r of rows){const x=await pushJob(env,s.calendarId||'primary',origin,r.id);if(x==='synced')out.synced++;else if(x==='removed')out.removed++;else if(x==='error')out.errors++;}}
 catch(e){out.error=e.message;}
 if(!ids){const more=(await env.DB.prepare('SELECT count(*) n FROM jobs WHERE gcal_sync_needed=1 AND gcal_error IS NULL').first()).n;out.more=more>0;await setPlain(env,LAST,{at:new Date().toISOString(),...out});}
 return out;
}
// Removes a deleted job's event from Google Calendar (nothing to do when Google isn't connected).
export async function removeJobEvent(env,jobId){
 const s=await getSecret(env,KEY).catch(()=>null);
 if(!s?.tokens)return;
 await gApi(env,'DELETE','/calendars/'+encodeURIComponent(s.calendarId||'primary')+'/events/'+eventId(jobId)).catch(e=>{if(e.status!==404&&e.status!==410)throw e;});
 const vs=(await env.DB.prepare('SELECT id FROM job_visits WHERE job_id=? AND gcal_event=1').bind(jobId).all()).results.map(v=>v.id);
 if(vs.length)await removeVisitEvents(env,vs);
}
// Remember the app's address so the scheduled (cron) sync can link events back to jobs.
export async function rememberOrigin(env,origin){const s=await getSecret(env,KEY).catch(()=>null);if(s?.tokens&&s.origin!==origin)await setSecret(env,KEY,{...s,origin});}
export async function googleRetry(env,user){await env.DB.prepare('UPDATE jobs SET gcal_error=NULL,gcal_sync_needed=1 WHERE gcal_error IS NOT NULL').run();await audit(env.DB,user.id,'integration.google.retry','');}
export const googleScheduled=env=>googleSync(env,null,{limit:25});

// Turns a Google API error into a plain explanation. The usual first-time problem: the Gmail (or Drive) API isn't
// switched on in the Google Cloud project, even though the sign-in worked. Google's message includes the exact
// link to switch it on; we pass that link along.
const API_NAMES={gmail:['Gmail API','gmail.googleapis.com'],drive:['Google Drive API','drive.googleapis.com'],calendar:['Google Calendar API','calendar-json.googleapis.com']};
export function googleApiError(service,status,data){
 const err=data?.error||{},msg=String(err.message||''),reasons=JSON.stringify(err.details||err.errors||[]);
 const [name,host]=API_NAMES[service]||[service,''];
 const mk=(m,code,extra={})=>Object.assign(new Error(m),{status:400,code,...extra});
 if(/has not been used in project|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(msg+reasons)){
  const url=(/https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"']+/.exec(msg)||[])[0]||'https://console.cloud.google.com/apis/library/'+host;
  return mk(`The ${name} isn't switched on for your Google Cloud project yet. Open the link, click Enable (it's free), wait a minute, then try again.`,'api_disabled',{url});
 }
 if(status===403&&/insufficient|scope/i.test(msg+reasons))return mk(`Google didn't give Jobfather permission for this. Reconnect Google and tick every box on Google's permission screen.`,'scope');
 if(status===401)return mk('The Google sign-in has expired. Reconnect Google in Settings → Integrations.','expired');
 return Object.assign(new Error(name.replace(' API','')+': '+(msg||'request failed ('+status+')')),{status:status>=500?502:400});
}
