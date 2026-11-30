// Labor on a job, entered job by job (like Mileage): pick workers, then either a start and end time or hours and
// minutes. Entries are ordinary time entries (they show in Timesheets too) and the job's "Labor" cost is kept equal to
// them × each person's hourly rate (syncJobLabor). Office and owners enter time; only owners see pay-based amounts.
import {jobLabor,addEntry,syncJobLabor,levelOf} from './team.js';
import {audit} from './auth.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const manager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');};
const owner=user=>{if(user.role!=='owner')throw httpError(403,'Only an owner can see and record labor cost (it shows pay rates).');};
const mins=(a,b)=>Math.max(0,Math.round((Date.parse(b||new Date().toISOString())-Date.parse(a))/60000));
async function mustJob(env,jobId){const j=await env.DB.prepare('SELECT id,scheduled_start FROM jobs WHERE id=?').bind(jobId).first();if(!j)throw httpError(404,'Job not found');return j;}

// The job's time entries, the people who can be picked, and totals (cost for owners only).
export async function getJobTime(env,user,jobId){
 manager(user);await mustJob(env,jobId);
 const isOwner=user.role==='owner';
 const rows=(await env.DB.prepare('SELECT t.id,t.user_id,coalesce(u.name,u.username) name,t.started_at,t.ended_at,t.note,t.source,u.hourly_rate_cents rate FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.job_id=? ORDER BY t.started_at,name').bind(jobId).all()).results;
 const entries=rows.map(r=>{const m=mins(r.started_at,r.ended_at);return {id:r.id,userId:r.user_id,name:r.name,startedAt:r.started_at,endedAt:r.ended_at,running:!r.ended_at,minutes:m,note:r.note,source:r.source,...(isOwner?{costCents:Math.round(m*r.rate/60)}:{})};});
 const members=(await env.DB.prepare('SELECT id,coalesce(name,username) name,hourly_rate_cents rate FROM users WHERE disabled=0 ORDER BY coalesce(name,username) COLLATE NOCASE').all()).results.map(u=>({id:u.id,name:u.name,hasRate:u.rate>0}));
 const done=entries.filter(e=>!e.running);
 const labor=await env.DB.prepare("SELECT amount_cents FROM expenses WHERE job_id=? AND source='labor' LIMIT 1").bind(jobId).first();
 return {entries,members,minutes:done.reduce((n,e)=>n+e.minutes,0),...(isOwner?{costCents:done.reduce((n,e)=>n+e.costCents,0),laborCostCents:labor?.amount_cents??null}:{})};
}

// Add the same time for one or more workers. Either {startedAt, endedAt} or {minutes, startedAt} (hours and minutes:
// the start is only a placement; if a worker already has time then, theirs is placed right after it).
export async function addJobTime(env,user,jobId,b){
 manager(user);await mustJob(env,jobId);
 const ids=Array.isArray(b?.userIds)?[...new Set(b.userIds.filter(x=>typeof x==='string'))].slice(0,20):[];
 if(!ids.length)throw httpError(400,'Pick at least one worker');
 const byDuration=b.minutes!=null;
 const dur=byDuration?Math.round(Number(b.minutes)):null;
 if(byDuration&&(!Number.isFinite(dur)||dur<1||dur>24*60))throw httpError(400,'Enter hours and minutes (up to 24 hours)');
 let start=Date.parse(b?.startedAt);if(!Number.isFinite(start))throw httpError(400,byDuration?'Choose the date':'Enter a start time');
 let end=byDuration?start+dur*60000:Date.parse(b?.endedAt);
 if(!byDuration&&!Number.isFinite(end))throw httpError(400,'Enter an end time');
 // Hours and minutes for today shouldn't end in the future.
 if(byDuration&&end>Date.now()){end=Date.now()-60000;start=end-dur*60000;}
 const out=[];
 for(const userId of ids){
  let s=start,e=end;
  for(let tries=0;tries<6;tries++){
   try{out.push((await addEntry(env,user,{userId,jobId,startedAt:new Date(s).toISOString(),endedAt:new Date(e).toISOString(),note:b?.note})).id);break;}
   catch(x){
    if(x.status!==409||!byDuration)throw x;
    // Place it after the time that's in the way.
    const clash=await env.DB.prepare('SELECT max(ended_at) e FROM time_entries WHERE user_id=? AND ended_at>? AND started_at<?').bind(userId,new Date(s).toISOString(),new Date(e).toISOString()).first();
    if(!clash?.e)throw x;s=Date.parse(clash.e)+60000;e=s+dur*60000;
    if(e>Date.now())throw httpError(409,'That much time doesn’t fit on this day for one of the workers. Use start and end times instead.');
   }
  }
 }
 return {added:out.length,...await getJobTime(env,user,jobId)};
}

export async function getLaborCost(env,user,jobId){
 owner(user);await mustJob(env,jobId);
 const l=await jobLabor(env,user,jobId);
 const saved=await env.DB.prepare("SELECT id,amount_cents FROM expenses WHERE job_id=? AND source='labor' LIMIT 1").bind(jobId).first();
 return {minutes:l.minutes,people:l.people,costCents:l.costCents||0,saved:saved?{id:saved.id,amountCents:saved.amount_cents}:null};
}
// Kept for the API: bring the Labor cost in line with the time now (it normally updates by itself).
export async function saveLaborCost(env,user,jobId){
 const l=await getLaborCost(env,user,jobId);
 if(!l.minutes)throw httpError(400,'No time is logged on this job yet.');
 await syncJobLabor(env,jobId);
 await audit(env.DB,user.id,'job.labor_cost',jobId);
 return getLaborCost(env,user,jobId);
}
