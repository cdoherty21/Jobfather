// Dispatch: named crews, time off, availability and scheduling conflicts. Assigning a crew copies its members
// into job_assignments (which stays the one source of truth for who's on a job).
import {audit} from './auth.js';
import {levelOf,setJobCrew} from './team.js';
import {notify} from './notify.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Ask an owner or office manager to do this');};
const isDate=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&!isNaN(Date.parse(s+'T00:00:00Z'));
const NAME="coalesce(u.name,u.username)";

/* ---------- Crews ---------- */
export async function listCrews(env,user,{all=false}={}){
 requireManager(user);
 const crews=(await env.DB.prepare(`SELECT * FROM crews ${all?'':'WHERE active=1'} ORDER BY active DESC,name COLLATE NOCASE`).all()).results;
 const members=(await env.DB.prepare(`SELECT m.crew_id,u.id,${NAME} name FROM crew_members m JOIN users u ON u.id=m.user_id WHERE u.disabled=0 ORDER BY name`).all()).results;
 return crews.map(c=>({...c,members:members.filter(m=>m.crew_id===c.id).map(({crew_id,...m})=>m)}));
}
export async function saveCrew(env,user,id,b){
 requireManager(user);
 const name=typeof b?.name==='string'?b.name.trim():'';if(!name||name.length>60)throw httpError(400,'Give the crew a name');
 const color=typeof b.color==='string'&&/^#[0-9a-fA-F]{6}$/.test(b.color)?b.color:'#c9a24a';
 const ids=Array.isArray(b.userIds)?[...new Set(b.userIds.filter(x=>typeof x==='string'))].slice(0,20):[];
 if(ids.length){const n=(await env.DB.prepare(`SELECT count(*) n FROM users WHERE disabled=0 AND id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).first()).n;if(n!==ids.length)throw httpError(400,'Unknown team member');}
 if(id){const r=await env.DB.prepare('UPDATE crews SET name=?,color=?,active=? WHERE id=?').bind(name,color,b.active===false?0:1,id).run();if(!r.meta.changes)throw httpError(404,'Crew not found');}
 else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO crews(id,name,color) VALUES (?,?,?)').bind(id,name,color).run();}
 await env.DB.batch([env.DB.prepare('DELETE FROM crew_members WHERE crew_id=?').bind(id),...ids.map(u=>env.DB.prepare('INSERT INTO crew_members(crew_id,user_id) VALUES (?,?)').bind(id,u))]);
 await audit(env.DB,user.id,'crew.saved',name+' ('+ids.length+')');
 return {id};
}
// Book a whole crew on a job (replaces the current assignments) and remember which crew it was.
export async function assignCrew(env,user,jobId,b){
 requireManager(user);
 const crewId=b?.crewId||null;
 let ids=Array.isArray(b?.extraUserIds)?b.extraUserIds:[];
 if(crewId){
  const c=await env.DB.prepare('SELECT id FROM crews WHERE id=? AND active=1').bind(crewId).first();if(!c)throw httpError(400,'Unknown crew');
  ids=[...new Set([...(await env.DB.prepare('SELECT m.user_id FROM crew_members m JOIN users u ON u.id=m.user_id WHERE m.crew_id=? AND u.disabled=0').bind(crewId).all()).results.map(r=>r.user_id),...ids])];
 }
 const r=await setJobCrew(env,user,jobId,{userIds:ids});
 await env.DB.prepare('UPDATE jobs SET crew_id=? WHERE id=?').bind(crewId,jobId).run();
 return {crew:r,crewId,conflicts:await jobConflicts(env,jobId)};
}

/* ---------- Time off ---------- */
export async function listTimeOff(env,user,url){
 const from=url.searchParams.get('from')||new Date(Date.now()-30*86400000).toISOString().slice(0,10),to=url.searchParams.get('to')||new Date(Date.now()+365*86400000).toISOString().slice(0,10);
 const mine=levelOf(user)==='crew';
 return (await env.DB.prepare(`SELECT t.*,${NAME} name FROM time_off t JOIN users u ON u.id=t.user_id WHERE t.end_date>=? AND t.start_date<=?${mine?' AND t.user_id=?':''} ORDER BY t.start_date`).bind(from,to,...(mine?[user.id]:[])).all()).results;
}
// Managers add approved time off for anyone; crew members request their own (pending until approved).
export async function addTimeOff(env,user,b){
 const manager=levelOf(user)!=='crew';
 const userId=manager&&b?.userId?b.userId:user.id;
 if(!isDate(b?.start_date)||!isDate(b?.end_date)||b.end_date<b.start_date)throw httpError(400,'Choose the first and last day off');
 if(Date.parse(b.end_date)-Date.parse(b.start_date)>366*86400000)throw httpError(400,'Time off can be at most a year');
 if(!await env.DB.prepare('SELECT 1 FROM users WHERE id=? AND disabled=0').bind(userId).first())throw httpError(400,'Unknown team member');
 const id=crypto.randomUUID(),status=manager?'approved':'requested';
 const reason=typeof b.reason==='string'?b.reason.trim().slice(0,200)||null:null;
 await env.DB.prepare('INSERT INTO time_off(id,user_id,start_date,end_date,reason,status,created_by,decided_by) VALUES (?,?,?,?,?,?,?,?)').bind(id,userId,b.start_date,b.end_date,reason,status,user.id,manager?user.id:null).run();
 if(!manager)await notify(env,{kind:'approval',title:(user.name||user.username)+' asked for time off '+b.start_date+(b.end_date!==b.start_date?' to '+b.end_date:''),link:'#/schedule?view=timeoff'});
 await audit(env.DB,user.id,'timeoff.'+(manager?'added':'requested'),userId+' '+b.start_date+'→'+b.end_date);
 return {id,status,conflicts:await userConflicts(env,userId,b.start_date,b.end_date)};
}
export async function decideTimeOff(env,user,id,b){
 requireManager(user);
 const status=b?.status;if(!['approved','declined'].includes(status))throw httpError(400,'Approve or decline');
 const t=await env.DB.prepare('SELECT * FROM time_off WHERE id=?').bind(id).first();if(!t)throw httpError(404,'Not found');
 await env.DB.prepare('UPDATE time_off SET status=?,decided_by=? WHERE id=?').bind(status,user.id,id).run();
 if(t.user_id!==user.id)await notify(env,{userId:t.user_id,kind:'approval',title:'Your time off '+t.start_date+(t.end_date!==t.start_date?' to '+t.end_date:'')+' was '+status,link:'#/time'});
 await audit(env.DB,user.id,'timeoff.'+status,t.user_id+' '+t.start_date);
 return {id,status};
}
export async function deleteTimeOff(env,user,id){
 const t=await env.DB.prepare('SELECT * FROM time_off WHERE id=?').bind(id).first();if(!t)throw httpError(404,'Not found');
 if(levelOf(user)==='crew'&&(t.user_id!==user.id||t.status!=='requested'))throw httpError(403,'Ask an owner or office manager to change this');
 await env.DB.prepare('DELETE FROM time_off WHERE id=?').bind(id).run();
 return {ok:true};
}

/* ---------- Conflicts & availability ---------- */
// Dates (YYYY-MM-DD, business time zone) a job touches.
const dayOf=(iso,tz)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(iso));
async function tzOf(env){try{const {getConfig}=await import('./comms/core.js');return (await getConfig(env)).hours?.tz||'America/New_York';}catch{return 'America/New_York';}}
// Problems with one job's crew: overlapping jobs and time off.
export async function jobConflicts(env,jobId){
 const j=await env.DB.prepare('SELECT id,scheduled_start,scheduled_end,all_day,status FROM jobs WHERE id=?').bind(jobId).first();
 if(!j?.scheduled_start||j.status==='cancelled')return [];
 const tz=await tzOf(env);
 const end=j.scheduled_end||new Date(Date.parse(j.scheduled_start)+2*3600000).toISOString();
 const d0=j.all_day?j.scheduled_start.slice(0,10):dayOf(j.scheduled_start,tz),d1=j.all_day?new Date(Date.parse(end)-1).toISOString().slice(0,10):dayOf(end,tz);
 const out=[];
 const overlap=(await env.DB.prepare(`SELECT a.user_id,${NAME} name,o.id job_id,o.title,o.scheduled_start,o.scheduled_end FROM job_assignments a JOIN users u ON u.id=a.user_id
   JOIN job_assignments oa ON oa.user_id=a.user_id AND oa.job_id<>a.job_id JOIN jobs o ON o.id=oa.job_id
   WHERE a.job_id=? AND o.status NOT IN ('cancelled','completed') AND o.scheduled_start<? AND coalesce(o.scheduled_end,strftime('%Y-%m-%dT%H:%M:%fZ',o.scheduled_start,'+2 hours'))>?`).bind(jobId,end,j.scheduled_start).all()).results;
 for(const o of overlap)out.push({userId:o.user_id,name:o.name,kind:'job',jobId:o.job_id,detail:'Also booked on '+o.title});
 const off=(await env.DB.prepare(`SELECT t.user_id,${NAME} name,t.start_date,t.end_date,t.status FROM job_assignments a JOIN users u ON u.id=a.user_id JOIN time_off t ON t.user_id=a.user_id
   WHERE a.job_id=? AND t.status IN ('approved','requested') AND t.start_date<=? AND t.end_date>=?`).bind(jobId,d1,d0).all()).results;
 for(const t of off)out.push({userId:t.user_id,name:t.name,kind:'time_off',detail:(t.status==='requested'?'Asked for time off ':'Off ')+t.start_date+(t.end_date!==t.start_date?' to '+t.end_date:'')});
 return out;
}
async function userConflicts(env,userId,from,to){
 const tz=await tzOf(env);
 return (await env.DB.prepare("SELECT j.id,j.title,j.scheduled_start,j.all_day FROM jobs j JOIN job_assignments a ON a.job_id=j.id WHERE a.user_id=? AND j.status IN ('scheduled','unscheduled','in_progress') AND substr(j.scheduled_start,1,10)>=? AND substr(j.scheduled_start,1,10)<=? ORDER BY j.scheduled_start").bind(userId,addDay(from,-1),addDay(to,1)).all()).results
  .filter(j=>{const d=j.all_day?j.scheduled_start.slice(0,10):dayOf(j.scheduled_start,tz);return d>=from&&d<=to;}).map(({all_day,...j})=>j);
}
const addDay=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
// All conflicts for jobs in a range (for marking them on the calendar).
export async function rangeConflicts(env,user,url){
 requireManager(user);
 const from=url.searchParams.get('from'),to=url.searchParams.get('to');
 if(!from||!to||isNaN(Date.parse(from))||isNaN(Date.parse(to))||Date.parse(to)-Date.parse(from)>45*86400000)throw httpError(400,'Choose a range of up to 45 days');
 const jobs=(await env.DB.prepare("SELECT DISTINCT j.id FROM jobs j JOIN job_assignments a ON a.job_id=j.id WHERE j.status NOT IN ('cancelled','completed') AND j.scheduled_start<? AND coalesce(j.scheduled_end,j.scheduled_start)>=? LIMIT 300").bind(to,from).all()).results;
 const out={};
 for(const j of jobs){const c=await jobConflicts(env,j.id);if(c.length)out[j.id]=c;}
 return out;
}
// Who's free on a day: time off, booked jobs and hours.
export async function availability(env,user,url){
 requireManager(user);
 const date=url.searchParams.get('date');if(!isDate(date))throw httpError(400,'Choose a day');
 const tz=await tzOf(env);
 const people=(await env.DB.prepare(`SELECT u.id,${NAME} name,u.access,u.role FROM users u WHERE u.disabled=0 AND (u.access='crew' OR u.id IN (SELECT user_id FROM job_assignments) OR u.id IN (SELECT user_id FROM crew_members)) ORDER BY name`).all()).results;
 const lo=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString(),hi=new Date(Date.parse(date+'T00:00:00Z')+2*86400000).toISOString();
 const jobs=(await env.DB.prepare(`SELECT a.user_id,j.id,j.title,j.scheduled_start,j.scheduled_end,j.all_day FROM job_assignments a JOIN jobs j ON j.id=a.job_id WHERE j.status NOT IN ('cancelled') AND j.scheduled_start<? AND coalesce(j.scheduled_end,j.scheduled_start)>?`).bind(hi,lo).all()).results
  .filter(j=>(j.all_day?j.scheduled_start.slice(0,10):dayOf(j.scheduled_start,tz))===date);
 const off=(await env.DB.prepare("SELECT user_id,status,reason FROM time_off WHERE status IN ('approved','requested') AND start_date<=? AND end_date>=?").bind(date,date).all()).results;
 return people.map(p=>{
  const mine=jobs.filter(j=>j.user_id===p.id),o=off.find(t=>t.user_id===p.id);
  const hours=mine.reduce((n,j)=>n+(j.all_day?8:Math.max(0,(Date.parse(j.scheduled_end||j.scheduled_start)-Date.parse(j.scheduled_start))/3600000||2)),0);
  return {id:p.id,name:p.name,jobs:mine.map(j=>({id:j.id,title:j.title,start:j.scheduled_start,end:j.scheduled_end})),hours:Math.round(hours*10)/10,
   timeOff:o?{status:o.status,reason:o.reason}:null,status:o?.status==='approved'?'off':mine.length?(hours>=8?'full':'busy'):'free'};
 });
}
