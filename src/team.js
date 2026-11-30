// Team: access levels, job assignments, timesheets and the crew (field) view.
// Levels: owner (everything), office (everything except team management and pay rates),
// crew (only jobs they're assigned to and their own time — no prices, invoices, clients list or settings).
import {audit} from './auth.js';
import {notify} from './notify.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const levelOf=user=>user.role==='owner'?'owner':user.access==='crew'?'crew':'office';
const isManager=user=>levelOf(user)!=='crew';
const requireManager=user=>{if(!isManager(user))throw httpError(403,'Ask an owner or office manager to do this');};
const iso=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(v)&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
const minutes=(a,b)=>Math.max(0,Math.round((Date.parse(b||new Date().toISOString())-Date.parse(a))/60000));
const cleanNote=n=>{if(n==null||n==='')return null;if(typeof n!=='string'||n.length>500)throw httpError(400,'Note is limited to 500 characters');return n.trim()||null;};
const NAME="coalesce(u.name,u.username)";
// (Reports already count labor from time entries, so they leave this cost out; it's never sent to QuickBooks.)
// A job's "Labor" cost always matches its finished time entries × each person's hourly rate. Runs whenever time on
// the job is added, changed, removed or clocked out; with no time left, the Labor cost is removed.
export async function syncJobLabor(env,jobId){
 if(!jobId)return;
 const D=env.DB;
 const rows=(await D.prepare('SELECT t.started_at,t.ended_at,u.hourly_rate_cents rate FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.job_id=? AND t.ended_at IS NOT NULL').bind(jobId).all()).results;
 const cents=Math.round(rows.reduce((n,r)=>n+minutes(r.started_at,r.ended_at)*r.rate/60,0));
 const ex=await D.prepare("SELECT id,amount_cents FROM expenses WHERE job_id=? AND source='labor' LIMIT 1").bind(jobId).first();
 if(!rows.length){if(ex)await D.prepare('DELETE FROM expenses WHERE id=?').bind(ex.id).run();return;}
 if(ex){if(ex.amount_cents!==cents)await D.prepare("UPDATE expenses SET amount_cents=?,category='Labor' WHERE id=?").bind(cents,ex.id).run();}
 else if(await D.prepare('SELECT 1 FROM jobs WHERE id=?').bind(jobId).first())await D.prepare("INSERT INTO expenses(id,job_id,category,amount_cents,source,qb_sync_needed) VALUES (?,?,'Labor',?,'labor',0)").bind(crypto.randomUUID(),jobId,cents).run();
}

// ---------- Members & assignments ----------
export async function teamMembers(env,user){
 requireManager(user);
 return (await env.DB.prepare(`SELECT id,username,name,role,access FROM users WHERE disabled=0 ORDER BY ${'coalesce(name,username)'} COLLATE NOCASE`).all()).results.map(u=>({id:u.id,name:u.name||u.username,username:u.username,level:levelOf(u)}));
}
async function assigned(env,jobId,userId){return !!(await env.DB.prepare('SELECT 1 FROM job_assignments WHERE job_id=? AND user_id=?').bind(jobId,userId).first());}
export async function jobCrew(env,user,jobId){
 if(!isManager(user)&&!await assigned(env,jobId,user.id))throw httpError(404,'Job not found');
 return (await env.DB.prepare(`SELECT u.id,${NAME} name,a.assigned_at FROM job_assignments a JOIN users u ON u.id=a.user_id WHERE a.job_id=? ORDER BY name`).bind(jobId).all()).results;
}
export async function setJobCrew(env,user,jobId,body){
 requireManager(user);
 const ids=Array.isArray(body?.userIds)?[...new Set(body.userIds.filter(x=>typeof x==='string'))].slice(0,20):null;
 if(!ids)throw httpError(400,'Choose team members');
 const job=await env.DB.prepare('SELECT j.id,j.title,j.scheduled_start,j.status FROM jobs j WHERE j.id=?').bind(jobId).first();
 if(!job)throw httpError(404,'Job not found');
 if(ids.length){const n=(await env.DB.prepare(`SELECT count(*) n FROM users WHERE disabled=0 AND id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).first()).n;if(n!==ids.length)throw httpError(400,'Unknown or disabled team member');}
 const before=new Set((await env.DB.prepare('SELECT user_id FROM job_assignments WHERE job_id=?').bind(jobId).all()).results.map(r=>r.user_id));
 const stmts=[env.DB.prepare(`DELETE FROM job_assignments WHERE job_id=?${ids.length?` AND user_id NOT IN (${ids.map(()=>'?').join(',')})`:''}`).bind(jobId,...ids)];
 for(const id of ids)stmts.push(env.DB.prepare('INSERT OR IGNORE INTO job_assignments(job_id,user_id,assigned_by) VALUES (?,?,?)').bind(jobId,id,user.id));
 await env.DB.batch(stmts);
 for(const id of ids)if(!before.has(id)&&id!==user.id)await notify(env,{userId:id,kind:'assigned',title:'You’re on a job: '+job.title,body:job.scheduled_start?null:'Not scheduled yet',link:'#/jobs/'+encodeURIComponent(jobId),dedupeKey:'assigned:'+jobId+':'+id+':'+Date.now()});
 await audit(env.DB,user.id,'job.crew',jobId+' → '+ids.length);
 return jobCrew(env,user,jobId);
}

// ---------- Timesheets ----------
async function openEntry(env,userId){return env.DB.prepare(`SELECT t.*,j.title job_title FROM time_entries t LEFT JOIN jobs j ON j.id=t.job_id WHERE t.user_id=? AND t.ended_at IS NULL`).bind(userId).first();}
export async function timeStatus(env,user){
 const open=await openEntry(env,user.id);
 const now=new Date(),day=new Date(now.getTime()-86400000).toISOString(),week=new Date(now.getTime()-7*86400000).toISOString();
 const rows=(await env.DB.prepare('SELECT started_at,ended_at FROM time_entries WHERE user_id=? AND started_at>=?').bind(user.id,week).all()).results;
 return {open:open?{...open,minutes:minutes(open.started_at)}:null,last24hMinutes:rows.filter(r=>r.started_at>=day).reduce((n,r)=>n+minutes(r.started_at,r.ended_at),0),last7dMinutes:rows.reduce((n,r)=>n+minutes(r.started_at,r.ended_at),0),locationConsent:await consented(env,user)};
}
async function checkJob(env,user,jobId){
 if(jobId==null||jobId==='')return null;
 if(typeof jobId!=='string')throw httpError(400,'Invalid job');
 const j=await env.DB.prepare('SELECT id FROM jobs WHERE id=?').bind(jobId).first();
 if(!j)throw httpError(400,'Job not found');
 if(!isManager(user)&&!await assigned(env,jobId,user.id)&&!await recentJob(env,jobId))throw httpError(403,'You can log time on your assigned jobs or jobs from the last two weeks');
 return jobId;
}
// Jobs anyone on the team can log their hours on: dated (any visit) from 14 days ago to the end of today (in the
// business's time zone), not cancelled. Future jobs aren't offered: hours are logged for work that's happened.
const RECENT=`j.status<>'cancelled' AND ((j.scheduled_start>=?1 AND j.scheduled_start<?2) OR EXISTS (SELECT 1 FROM job_visits v WHERE v.job_id=j.id AND v.starts_at>=?1 AND v.starts_at<?2))`;
let TZ_CACHE=null;
async function endOfToday(env){
 TZ_CACHE??=(await (await import('./comms/core.js')).getConfig(env).catch(()=>null))?.hours?.tz||'America/New_York';
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:TZ_CACHE,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
 const sinceMidnight=((+p.hour)*3600+(+p.minute)*60+(+p.second))*1000;
 return new Date(Date.now()-sinceMidnight+86400000).toISOString();// local midnight tonight (to the second)
}
const recentRange=async env=>[new Date(Date.now()-14*86400000).toISOString(),await endOfToday(env)];
async function recentJob(env,jobId){return !!await env.DB.prepare('SELECT 1 FROM jobs j WHERE j.id=?3 AND '+RECENT).bind(...await recentRange(env),jobId).first();}
// The jobs offered when logging time: recent jobs up to today, plus (crew) their assigned / (office) open jobs dated
// today or earlier. Nothing in the future.
export async function timeJobs(env,user){
 const [a,b]=await recentRange(env);
 const sel=`SELECT j.id,j.title,j.status,j.scheduled_start,c.name customer_name,p.address property_address FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN properties p ON p.id=j.property_id`;
 const recent=(await env.DB.prepare(sel+' WHERE '+RECENT+' ORDER BY j.scheduled_start DESC LIMIT 150').bind(a,b).all()).results;
 const open=isManager(user)
  ?(await env.DB.prepare(sel+" WHERE j.status IN ('scheduled','in_progress') AND j.scheduled_start<? ORDER BY j.scheduled_start DESC LIMIT 100").bind(b).all()).results
  :(await env.DB.prepare(sel+" JOIN job_assignments x ON x.job_id=j.id AND x.user_id=? WHERE j.status<>'cancelled' AND j.scheduled_start<? ORDER BY j.scheduled_start DESC LIMIT 100").bind(user.id,b).all()).results;
 const seen=new Set();return [...recent,...open].filter(j=>!seen.has(j.id)&&seen.add(j.id));
}
// Location at clock in/out: recorded only if the employee turned it on for themselves, and only at that moment
// (never tracked in between). The phone sends it; anything malformed is ignored.
async function consented(env,user){return !!(await env.DB.prepare('SELECT location_consent_at FROM users WHERE id=?').bind(user.id).first())?.location_consent_at;}
function cleanLocation(l){
 const lat=Number(l?.lat),lng=Number(l?.lng),acc=Number(l?.accuracy);
 if(!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return [null,null,null];
 return [Math.round(lat*1e5)/1e5,Math.round(lng*1e5)/1e5,Number.isFinite(acc)&&acc>=0?Math.min(Math.round(acc),100000):null];
}
export async function setLocationConsent(env,user,b){
 await env.DB.prepare("UPDATE users SET location_consent_at=CASE WHEN ? THEN coalesce(location_consent_at,datetime('now')) ELSE NULL END WHERE id=?").bind(b?.on?1:0,user.id).run();
 const {audit}=await import('./auth.js');await audit(env.DB,user.id,'time.location_consent.'+(b?.on?'on':'off'),'');
 return timeStatus(env,user);
}
export async function clockIn(env,user,body){
 const jobId=await checkJob(env,user,body?.jobId);
 const id=crypto.randomUUID(),now=new Date().toISOString();
 const [lat,lng,acc]=await consented(env,user)?cleanLocation(body?.location):[null,null,null];
 try{await env.DB.prepare("INSERT INTO time_entries(id,user_id,job_id,started_at,source,created_by,start_lat,start_lng,start_accuracy_m) VALUES (?,?,?,?,'clock',?,?,?,?)").bind(id,user.id,jobId,now,user.id,lat,lng,acc).run();}
 catch(e){if(/UNIQUE/i.test(e.message))throw httpError(409,'You’re already clocked in. Clock out first.');throw e;}
 return timeStatus(env,user);
}
export async function clockOut(env,user,body){
 const open=await openEntry(env,user.id);
 if(!open)throw httpError(409,'You’re not clocked in');
 let now=new Date().toISOString();if(now<=open.started_at)now=new Date(Date.parse(open.started_at)+1000).toISOString();
 const [lat,lng,acc]=await consented(env,user)?cleanLocation(body?.location):[null,null,null];
 await env.DB.prepare("UPDATE time_entries SET ended_at=?,note=coalesce(?,note),end_lat=?,end_lng=?,end_accuracy_m=?,updated_at=datetime('now') WHERE id=? AND ended_at IS NULL").bind(now,cleanNote(body?.note),lat,lng,acc,open.id).run();
 await syncJobLabor(env,open.job_id);
 // Switching jobs: clock straight into the next one.
 if(body?.nextJobId)return clockIn(env,user,{jobId:body.nextJobId,location:body.location});
 return timeStatus(env,user);
}
export async function listEntries(env,user,url){
 const from=iso(url.searchParams.get('from')),to=iso(url.searchParams.get('to'));
 if(!from||!to||to<=from)throw httpError(400,'Choose a date range');
 if(Date.parse(to)-Date.parse(from)>62*86400000)throw httpError(400,'Choose a range of two months or less');
 const where=['t.started_at>=?','t.started_at<?'],args=[from,to];
 const who=url.searchParams.get('user_id'),job=url.searchParams.get('job_id');
 if(!isManager(user)){where.push('t.user_id=?');args.push(user.id);}else if(who){where.push('t.user_id=?');args.push(who);}
 if(job){where.push('t.job_id=?');args.push(job);}
 const rows=(await env.DB.prepare(`SELECT t.*,${NAME} user_name,u.hourly_rate_cents,j.title job_title,a.username approved_by_name FROM time_entries t JOIN users u ON u.id=t.user_id LEFT JOIN jobs j ON j.id=t.job_id LEFT JOIN users a ON a.id=t.approved_by WHERE ${where.join(' AND ')} ORDER BY t.started_at DESC LIMIT 1000`).bind(...args).all()).results;
 const owner=user.role==='owner';
 return rows.map(r=>{const m=minutes(r.started_at,r.ended_at);const {hourly_rate_cents:rate,...rest}=r;return {...rest,minutes:m,running:!r.ended_at,...(owner?{costCents:Math.round(m*rate/60)}:{})};});
}
async function overlaps(env,userId,start,end,exceptId){
 return !!(await env.DB.prepare("SELECT 1 FROM time_entries WHERE user_id=? AND id<>? AND started_at<? AND coalesce(ended_at,'9999')>?").bind(userId,exceptId||'',end,start).first());
}
export async function addEntry(env,user,body){
 const userId=isManager(user)&&typeof body?.userId==='string'?body.userId:user.id;
 let start=iso(body?.startedAt),end=iso(body?.endedAt);
 if(body?.minutes!=null&&!body?.endedAt){
  const dur=Math.round(Number(body.minutes));
  if(!Number.isFinite(dur)||dur<1||dur>24*60)throw httpError(400,'Enter hours and minutes (up to 24 hours)');
  if(!start)throw httpError(400,'Choose the date');
  let s=Date.parse(start),e=s+dur*60000;
  if(e>Date.now()){e=Date.now()-60000;s=e-dur*60000;}
  for(let i=0;i<6;i++){const clash=await env.DB.prepare('SELECT max(coalesce(ended_at,?3)) e FROM time_entries WHERE user_id=?1 AND coalesce(ended_at,?3)>?2 AND started_at<?4').bind(isManager(user)&&typeof body?.userId==='string'?body.userId:user.id,new Date(s).toISOString(),new Date().toISOString(),new Date(e).toISOString()).first();
   if(!clash?.e)break;s=Date.parse(clash.e)+60000;e=s+dur*60000;}
  if(e>Date.now()+60000)throw httpError(409,'That much time doesn’t fit on that day. Enter start and end times instead.');
  start=new Date(s).toISOString();end=new Date(e).toISOString();
 }
 if(!start||!end)throw httpError(400,'Enter a start and end time');
 if(end<=start)throw httpError(400,'End must be after start');
 if(Date.parse(end)-Date.parse(start)>24*3600000)throw httpError(400,'An entry can’t be longer than 24 hours');
 if(end>new Date(Date.now()+60000).toISOString())throw httpError(400,'Time can’t be in the future');
 const u=await env.DB.prepare('SELECT id FROM users WHERE id=?').bind(userId).first();if(!u)throw httpError(400,'Unknown team member');
 const jobId=await checkJob(env,{...user,id:userId,...(isManager(user)?{}:{access:'crew'})},body?.jobId);
 if(await overlaps(env,userId,start,end))throw httpError(409,'This overlaps another entry for the same person');
 const id=crypto.randomUUID();
 await env.DB.prepare("INSERT INTO time_entries(id,user_id,job_id,started_at,ended_at,note,source,created_by) VALUES (?,?,?,?,?,?,'manual',?)").bind(id,userId,jobId,start,end,cleanNote(body?.note),user.id).run();
 await audit(env.DB,user.id,'time.added',(userId===user.id?'own':userId)+' '+start);
 await syncJobLabor(env,jobId);
 return {id};
}
export async function updateEntry(env,user,id,body){
 const e=await env.DB.prepare('SELECT * FROM time_entries WHERE id=?').bind(id).first();
 if(!e||(!isManager(user)&&e.user_id!==user.id))throw httpError(404,'Entry not found');
 if(!isManager(user)&&e.approved_at)throw httpError(409,'This entry is approved. Ask an owner or office manager to change it.');
 const start='startedAt' in body?iso(body.startedAt):e.started_at;
 const end='endedAt' in body?(body.endedAt==null&&!e.ended_at?null:iso(body.endedAt)):e.ended_at;
 if(!start||('endedAt' in body&&body.endedAt!=null&&!end))throw httpError(400,'Invalid time');
 if(end&&end<=start)throw httpError(400,'End must be after start');
 if(end&&Date.parse(end)-Date.parse(start)>24*3600000)throw httpError(400,'An entry can’t be longer than 24 hours');
 if(await overlaps(env,e.user_id,start,end||'9999',e.id))throw httpError(409,'This overlaps another entry for the same person');
 const jobId='jobId' in body?await checkJob(env,isManager(user)?user:{...user,access:'crew'},body.jobId):e.job_id;
 const note='note' in body?cleanNote(body.note):e.note;
 // Any change clears approval so it gets a fresh look.
 await env.DB.prepare("UPDATE time_entries SET started_at=?,ended_at=?,job_id=?,note=?,approved_at=NULL,approved_by=NULL,updated_at=datetime('now') WHERE id=?").bind(start,end,jobId,note,id).run();
 await audit(env.DB,user.id,'time.edited',id+(e.user_id===user.id?'':' for '+e.user_id));
 await syncJobLabor(env,e.job_id);if(jobId!==e.job_id)await syncJobLabor(env,jobId);
 return {id};
}
export async function deleteEntry(env,user,id){
 const e=await env.DB.prepare('SELECT * FROM time_entries WHERE id=?').bind(id).first();
 if(!e||(!isManager(user)&&e.user_id!==user.id))throw httpError(404,'Entry not found');
 if(!isManager(user)&&e.approved_at)throw httpError(409,'Approved entries can only be removed by an owner or office manager');
 await env.DB.prepare('DELETE FROM time_entries WHERE id=?').bind(id).run();
 await audit(env.DB,user.id,'time.deleted',e.user_id+' '+e.started_at+'–'+(e.ended_at||'running'));
 await syncJobLabor(env,e.job_id);
}
export async function approveEntries(env,user,body){
 requireManager(user);
 const ids=Array.isArray(body?.ids)?body.ids.filter(x=>typeof x==='string').slice(0,500):[];
 if(!ids.length)throw httpError(400,'Nothing to approve');
 const r=await env.DB.prepare(`UPDATE time_entries SET approved_at=datetime('now'),approved_by=? WHERE ended_at IS NOT NULL AND approved_at IS NULL AND id IN (${ids.map(()=>'?').join(',')})`).bind(user.id,...ids).run();
 await audit(env.DB,user.id,'time.approved',r.meta.changes+' entries');
 return {approved:r.meta.changes};
}
// Spreadsheet-safe: text starting with = + - @ gets a ' prefix so Excel won't run it as a formula.
const csvCell=v=>{let s=v==null?'':String(v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
export async function exportEntries(env,user,url){
 requireManager(user);
 const rows=await listEntries(env,user,url);
 const tz=url.searchParams.get('tz')||'America/New_York';
 let fmt;try{fmt=new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});}catch{throw httpError(400,'Unknown time zone');}
 const local=s=>s?fmt.format(new Date(s)).replace(',',''):'';
 const head=['Person','Job','Start','End','Hours','Note','Approved',...(user.role==='owner'?['Labor cost']:[])];
 const lines=[head,...rows.slice().reverse().map(r=>[r.user_name,r.job_title||'',local(r.started_at),r.running?'(still clocked in)':local(r.ended_at),(r.minutes/60).toFixed(2),r.note||'',r.approved_at?'Yes':'No',...(user.role==='owner'?[(r.costCents/100).toFixed(2)]:[])])];
 const body=lines.map(l=>l.map(csvCell).join(',')).join('\r\n')+'\r\n';
 return new Response(body,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="timesheets-${url.searchParams.get('from').slice(0,10)}.csv"`,'Cache-Control':'no-store'}});
}
export async function jobLabor(env,user,jobId){
 if(!isManager(user)&&!await assigned(env,jobId,user.id))throw httpError(404,'Job not found');
 const rows=(await env.DB.prepare(`SELECT t.user_id,${NAME} name,t.started_at,t.ended_at,u.hourly_rate_cents rate FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.job_id=?`).bind(jobId).all()).results;
 const people={};let total=0,cost=0;
 for(const r of rows){const m=minutes(r.started_at,r.ended_at);total+=m;cost+=m*r.rate/60;(people[r.user_id]??={name:r.name,minutes:0}).minutes+=m;}
 return {minutes:total,people:Object.values(people),...(user.role==='owner'?{costCents:Math.round(cost)}:{})};
}

// ---------- Crew view: their jobs only, without prices ----------
const CREW_JOB=`SELECT j.id,j.title,j.status,j.scheduled_start,j.scheduled_end,j.all_day,j.instructions,c.name customer_name,c.phone customer_phone,p.address property_address,
 (SELECT group_concat(${'coalesce(u.name,u.username)'},', ') FROM job_assignments a2 JOIN users u ON u.id=a2.user_id WHERE a2.job_id=j.id) crew_names
 FROM job_assignments a JOIN jobs j ON j.id=a.job_id JOIN customers c ON c.id=j.customer_id LEFT JOIN properties p ON p.id=j.property_id WHERE a.user_id=?`;
export async function crewJobs(env,user){
 const since=new Date(Date.now()-2*86400000).toISOString();
 const rows=(await env.DB.prepare(CREW_JOB+` AND j.status NOT IN ('cancelled') AND (j.status<>'completed' OR coalesce(j.scheduled_end,j.scheduled_start,'')>=?) ORDER BY coalesce(j.scheduled_start,'9999'),j.id LIMIT 100`).bind(user.id,since).all()).results;
 // A job's extra dates (visit 2, 3…) are listed on their own days too.
 const {visitRows}=await import('./visits.js');
 const extra=await visitRows(env,rows,since,null);
 return extra.length?[...rows,...extra].sort((a,b)=>String(a.scheduled_start||'9').localeCompare(String(b.scheduled_start||'9'))):rows;
}
export async function crewJob(env,user,jobId){
 const j=await env.DB.prepare(CREW_JOB+' AND j.id=?').bind(user.id,jobId).first();
 if(!j)throw httpError(404,'Job not found');
 j.visits=(await env.DB.prepare('SELECT starts_at,ends_at,all_day FROM job_visits WHERE job_id=? ORDER BY position').bind(jobId).all()).results;
 const notes=await env.DB.prepare("SELECT description FROM requests WHERE customer_id=(SELECT customer_id FROM jobs WHERE id=?) ORDER BY created_at DESC LIMIT 1").bind(jobId).first();
 const items=(await env.DB.prepare("SELECT li.description,li.quantity FROM quote_line_items li JOIN jobs j ON j.quote_id=li.quote_id WHERE j.id=? AND (li.optional=0 OR li.selected=1) ORDER BY li.position").bind(jobId).all()).results;
 return {...j,workItems:items,clientNotes:notes?.description||null};
}
export async function crewJobStatus(env,user,jobId,body){
 const next=body?.status;
 if(!['in_progress','completed'].includes(next))throw httpError(400,'Invalid status');
 if(!await assigned(env,jobId,user.id))throw httpError(404,'Job not found');
 const from=next==='in_progress'?"('scheduled','unscheduled')":"('scheduled','in_progress')";
 const r=await env.DB.prepare(`UPDATE jobs SET status=? WHERE id=? AND status IN ${from}`).bind(next,jobId).run();
 if(!r.meta.changes)throw httpError(409,'This job’s status changed; refresh and try again');
 await audit(env.DB,user.id,'job.status',jobId+' → '+next);
 return {id:jobId,status:next};
}
// Same categories as the office expense form, so QuickBooks account mapping applies.
export const CREW_EXPENSE_CATEGORIES=['Dump / disposal fees','Fuel & mileage','Equipment rental','Supplies','Other'];
const CATS=CREW_EXPENSE_CATEGORIES;
export async function crewExpense(env,user,jobId,body){
 if(!await assigned(env,jobId,user.id))throw httpError(404,'Job not found');
 const amount=body?.amount_cents,weight=body?.weight_lb==null||body.weight_lb===''?null:Number(body.weight_lb);
 if(!CATS.includes(body?.category))throw httpError(400,'Choose a category');
 if(!Number.isSafeInteger(amount)||amount<0||amount>10000000)throw httpError(400,'Enter the amount');
 if(weight!=null&&(!Number.isFinite(weight)||weight<0||weight>200000))throw httpError(400,'Invalid weight');
 const id=crypto.randomUUID();
 await env.DB.prepare('INSERT INTO expenses(id,job_id,category,amount_cents,weight_lb) VALUES (?,?,?,?,?)').bind(id,jobId,body.category,amount,weight).run();
 await audit(env.DB,user.id,'expense.crew',jobId+' '+body.category+' '+amount);
 return {id};
}

// Routes reachable by crew accounts. Everything else under /api is refused for crew.
export function crewAllowed(path,method){
 if(path==='/api/forms/templates')return method==='GET';
 if(path==='/api/junk/settings'||path==='/api/junk/items')return method==='GET';
 if(/^\/api\/jobs\/[^/]+\/junk$/.test(path))return method==='GET';
 return /^\/api\/(search|auth\/(me|logout)|account(\/.*)?|notifications(\/read)?|push\/(key|status|subscribe|unsubscribe|test)|time\/.*|time-off(\/[0-9a-f-]{36}\/delete)?|crew\/.*|jobs\/[^/]+\/(crew|labor|forms|photos|request-photos)|request-photos\/[0-9a-f-]{36}|inventory\/job\/[^/]+|expenses\/[^/]+\/receipt|job-forms\/[^/]+|tasks(\/[0-9a-f-]{36})?|custom-values\/job\/[^/]+|photos\/[^/]+(\/delete)?|comms\/.*)$/.test(path);
}
