// Operations: free-tier usage and limits, scheduled-job health, a small log of unexpected errors, and the
// daily clean-up of old log data (never clients, jobs, quotes, invoices, payments or expenses).
import {getPlain,setPlain} from './settings.js';
import {audit} from './auth.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const MB=1024*1024;
// Cloudflare free plan (Workers Free + D1 Free) and Gmail sending limits, as published.
export const FREE_LIMITS={dbBytes:500*MB,d1RowsReadPerDay:5_000_000,d1RowsWrittenPerDay:100_000,workerRequestsPerDay:100_000,cronTriggers:5,gmailPerDay:500};

/* ---------- Error log ---------- */
const scrub=s=>String(s||'').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,':id').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g,'[email]').replace(/\+?\d[\d\s().-]{8,}\d/g,'[number]').slice(0,500);
export async function logError(env,source,err){
 try{
  await env.DB.prepare('INSERT INTO app_errors(source,message) VALUES (?,?)').bind(scrub(source).slice(0,100),scrub(err?.stack||err?.message||err)).run();
  if(Math.random()<0.05)await env.DB.prepare('DELETE FROM app_errors WHERE id<=(SELECT max(id)-200 FROM app_errors)').run();
 }catch(e){console.error('logError',e);}
}
export async function listErrors(env){return (await env.DB.prepare('SELECT id,source,message,created_at FROM app_errors ORDER BY id DESC LIMIT 50').all()).results;}
export async function clearErrors(env,user){if(user.role!=='owner')throw httpError(403,'Owners only');await env.DB.prepare('DELETE FROM app_errors').run();await audit(env.DB,user.id,'ops.errors.cleared','');return {ok:true};}

/* ---------- Scheduled jobs ---------- */
// Runs every task, records how each went (one settings write per run: 144 a day), and runs the daily clean-up.
export async function runScheduled(env,tasks){
 const started=Date.now(),state=await getPlain(env,'ops_cron')||{};
 state.tasks=state.tasks||{};
 await Promise.all(Object.entries(tasks).map(async([name,fn])=>{
  const t=Date.now();
  try{await fn();state.tasks[name]={ok:true,at:new Date().toISOString(),ms:Date.now()-t,lastError:state.tasks[name]?.lastError||null};}
  catch(e){console.error(name,e);state.tasks[name]={ok:false,at:new Date().toISOString(),ms:Date.now()-t,lastError:scrub(e?.message||e).slice(0,200),lastErrorAt:new Date().toISOString()};await logError(env,'scheduled '+name,e);}
 }));
 const today=new Date().toISOString().slice(0,10);
 if(state.cleanupDate!==today){
  try{state.cleanup={at:new Date().toISOString(),...await cleanup(env)};state.cleanupDate=today;}catch(e){await logError(env,'scheduled cleanup',e);}
 }
 state.runsDate===today?state.runsToday=(state.runsToday||0)+1:(state.runsDate=today,state.runsToday=1);
 state.lastRunAt=new Date().toISOString();state.lastMs=Date.now()-started;
 await setPlain(env,'ops_cron',state);
 return state;
}

/* ---------- Retention ---------- */
export const RETENTION_DEFAULTS={auditDays:730,notificationsDays:180,automationHistoryDays:365,emailLogDays:0,errorDays:90};
export async function retention(env){return {...RETENTION_DEFAULTS,...(await getPlain(env,'retention')||{})};}
export async function saveRetention(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change data retention');
 const out=await retention(env);
 for(const [k,min] of [['auditDays',90],['notificationsDays',30],['automationHistoryDays',30],['emailLogDays',0],['errorDays',7]]){
  if(!(k in b))continue;const n=Number(b[k]);
  if(!Number.isInteger(n)||n<0||n>3650||(n>0&&n<min))throw httpError(400,'Keep at least '+min+' days (or 0 to keep forever)');
  if(k==='auditDays'&&n===0){out[k]=0;continue;}
  out[k]=n;
 }
 await setPlain(env,'retention',out);await audit(env.DB,user.id,'retention.updated',JSON.stringify(out));
 return out;
}
// Only log-type data. Business and financial records are never deleted here.
export async function cleanup(env){
 const r=await retention(env),D=env.DB,ago=d=>'-'+d+' days',out={};
 const run=async(k,sql,...b)=>{out[k]=(await D.prepare(sql).bind(...b).run()).meta?.changes||0;};
 await run('sessions',"DELETE FROM sessions WHERE expires_at<datetime('now')");
 await run('loginAttempts',"DELETE FROM login_attempts WHERE window_start<datetime('now','-2 days')");
 await run('loginChallenges',"DELETE FROM login_challenges WHERE expires_at<datetime('now','-1 day')").catch(()=>{});
 if(r.auditDays)await run('audit',"DELETE FROM audit_log WHERE created_at<datetime('now',?)",ago(r.auditDays));
 if(r.notificationsDays)await run('notifications',"DELETE FROM notifications WHERE created_at<datetime('now',?)",ago(r.notificationsDays));
 if(r.automationHistoryDays){
  await run('automationRuns',"DELETE FROM automation_runs WHERE status IN ('done','skipped','failed','cancelled') AND created_at<datetime('now',?)",ago(r.automationHistoryDays));
  await run('automationEvents',"DELETE FROM automation_events WHERE processed_at IS NOT NULL AND created_at<datetime('now',?)",ago(Math.min(r.automationHistoryDays,90)));
 }
 if(r.emailLogDays)await run('emailBodies',"UPDATE email_log SET body=NULL WHERE body IS NOT NULL AND created_at<datetime('now',?)",ago(r.emailLogDays));
 if(r.errorDays)await run('errors',"DELETE FROM app_errors WHERE created_at<datetime('now',?)",ago(r.errorDays));
 return out;
}

/* ---------- Usage ---------- */
async function dbSize(env){
 try{const r=await env.DB.prepare('SELECT 1').run();if(r?.meta?.size_after)return r.meta.size_after;}catch{}
 try{const a=await env.DB.prepare('PRAGMA page_count').first(),b=await env.DB.prepare('PRAGMA page_size').first();const n=Object.values(a||{})[0]*Object.values(b||{})[0];if(n)return n;}catch{}
 return null;
}
const pct=(a,b)=>a==null||!b?null:Math.round(a/b*1000)/10;
export async function usage(env,user){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 const D=env.DB,month=new Date().toISOString().slice(0,7)+'-01 00:00:00',day=new Date().toISOString().slice(0,10)+' 00:00:00';
 const one=async(sql,...b)=>{try{return Object.values(await D.prepare(sql).bind(...b).first()||{})[0]??0;}catch{return null;}};
 const size=await dbSize(env);
 const tables=[['customers','Clients'],['jobs','Jobs'],['quotes','Quotes'],['invoices','Invoices'],['payments','Payments'],['comm_messages','Text messages'],['comm_calls','Calls'],['email_log','Emails'],['audit_log','Activity log'],['notifications','Notifications'],['automation_runs','Automation history']];
 const counts=[];for(const [t,label] of tables)counts.push({label,rows:await one(`SELECT count(*) FROM ${t}`)});
 const files={photos:await one("SELECT coalesce(sum(size),0) FROM job_photos WHERE storage='d1' AND drive_id IS NULL"),photosR2:await one("SELECT coalesce(sum(size),0) FROM job_photos WHERE storage='r2' AND drive_id IS NULL"),
  photosDrive:await one('SELECT coalesce(sum(size),0) FROM job_photos WHERE drive_id IS NOT NULL'),tickets:await one('SELECT coalesce(sum(size),0) FROM expense_receipts WHERE drive_id IS NULL'),catalog:await one('SELECT coalesce(sum(length(image)),0) FROM catalog_items'),phoneMedia:await one('SELECT coalesce(sum(size),0) FROM comm_media')};
 const email={today:await one("SELECT count(*) FROM email_log WHERE status='sent' AND direction='out' AND created_at>=?",day),month:await one("SELECT count(*) FROM email_log WHERE status='sent' AND direction='out' AND created_at>=?",month),failedMonth:await one("SELECT count(*) FROM email_log WHERE status='failed' AND created_at>=?",month)};
 const st=await D.prepare("SELECT count(*) n,coalesce(sum(amount_cents),0) c FROM payments WHERE provider='stripe' AND created_at>=?").bind(month).first();
 const stripe={payments:st.n,amountCents:st.c,estimatedFeesCents:Math.round(st.c*0.029+st.n*30)};
 let twilio=null,ai=null;
 try{const {getConfig,getCreds}=await import('./comms/core.js');const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
  // Only estimate Twilio costs once a Twilio account is actually connected.
  if(creds&&cfg?.prices){const {monthEstimate}=await import('./comms/usage.js');const e=await monthEstimate(env,cfg);twilio={estimateDollars:e.totalDollars,lines:e.lines};}
  ai={enabled:!!(cfg?.ai?.enabled&&cfg?.ai?.approvedAt),provider:cfg?.ai?.provider||null};}catch{}
 const cron=await getPlain(env,'ops_cron')||null;
 const errors=await one("SELECT count(*) FROM app_errors WHERE created_at>=datetime('now','-1 day')");
 const warnings=[];
 if(size!=null&&size>0.7*FREE_LIMITS.dbBytes)warnings.push({level:size>0.9*FREE_LIMITS.dbBytes?'high':'medium',text:'The database is '+pct(size,FREE_LIMITS.dbBytes)+'% of the free 500 MB. Move photos to R2 or shorten retention.'});
 if(files.photos>200*MB)warnings.push({level:'medium',text:'Job photos use '+Math.round(files.photos/MB)+' MB of the database. Turning on R2 (free up to 10 GB) would keep the database small.'});
 if(email.today>0.8*FREE_LIMITS.gmailPerDay)warnings.push({level:'medium',text:email.today+' emails sent today. Gmail allows about '+FREE_LIMITS.gmailPerDay+' a day on a regular account (2,000 on Google Workspace).'});
 const last=cron?.lastRunAt?Date.parse(cron.lastRunAt):null;
 if(last&&Date.now()-last>40*60000)warnings.push({level:'high',text:'Scheduled tasks haven’t run since '+new Date(last).toLocaleString('en-US',{timeZone:'America/New_York'})+'. Syncs, reminders and automations may be paused.'});
 for(const [name,t] of Object.entries(cron?.tasks||{}))if(!t.ok)warnings.push({level:'medium',text:'Background task “'+name+'” failed on its last run: '+t.lastError});
 if(errors>=10)warnings.push({level:'medium',text:errors+' unexpected errors in the last 24 hours. See the error log below.'});
 if(email.failedMonth>=5)warnings.push({level:'medium',text:email.failedMonth+' emails failed to send this month.'});
 return {limits:FREE_LIMITS,database:{bytes:size,pct:pct(size,FREE_LIMITS.dbBytes),counts},files,email,stripe,twilio,ai,cron,errors24h:errors,warnings,
  notMeasured:['Worker requests and CPU time (free: 100,000 requests a day, 10 ms CPU each) and D1 rows read/written (free: 5 million reads, 100,000 writes a day) are shown in the Cloudflare dashboard under Workers & Pages → jobfather → Metrics, and Storage & Databases → D1. Jobfather can’t read them without an extra API token.']};
}
