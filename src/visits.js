// Jobs with more than one date/time: the job's own schedule is visit 1; extra visits (2, 3…) are kept here. They show
// on the Schedule, Home and Google Calendar (each visit its own event). Costs, labor and the invoice stay on the job.
import {levelOf} from './team.js';
import {audit} from './auth.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const MAX=30;
const iso=v=>{const t=Date.parse(v);return typeof v==='string'&&Number.isFinite(t)?new Date(t).toISOString():null;};

export async function getVisits(env,user,jobId){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 if(!await env.DB.prepare('SELECT 1 FROM jobs WHERE id=?').bind(jobId).first())throw httpError(404,'Job not found');
 return (await env.DB.prepare('SELECT id,starts_at,ends_at,all_day,position FROM job_visits WHERE job_id=? ORDER BY position,starts_at').bind(jobId).all()).results;
}

// Replace the job's extra visits with this list (in order). Visits that were removed lose their calendar events.
export async function saveVisits(env,user,jobId,b){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 const j=await env.DB.prepare('SELECT id,scheduled_start FROM jobs WHERE id=?').bind(jobId).first();
 if(!j)throw httpError(404,'Job not found');
 const list=Array.isArray(b?.visits)?b.visits:null;if(!list)throw httpError(400,'Invalid visits');
 if(list.length>MAX)throw httpError(400,'Up to '+(MAX+1)+' dates per job');
 if(list.length&&!j.scheduled_start)throw httpError(400,'Set the job’s first date before adding more');
 const clean=list.map((v,i)=>{const s=iso(v?.starts_at),e=iso(v?.ends_at);
  if(!s||!e)throw httpError(400,'Date '+(i+2)+' needs a start and end');
  if(e<=s)throw httpError(400,'Date '+(i+2)+': the end must be after the start');
  if(Date.parse(e)-Date.parse(s)>31*86400000)throw httpError(400,'Date '+(i+2)+' is longer than a month');
  return {starts_at:s,ends_at:e,all_day:v?.all_day?1:0,position:i};});
 const D=env.DB;
 const old=(await D.prepare('SELECT id,gcal_event FROM job_visits WHERE job_id=?').bind(jobId).all()).results;
 await D.batch([D.prepare('DELETE FROM job_visits WHERE job_id=?').bind(jobId),
  ...clean.map(v=>D.prepare('INSERT INTO job_visits(id,job_id,starts_at,ends_at,all_day,position) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),jobId,v.starts_at,v.ends_at,v.all_day,v.position)),
  D.prepare('UPDATE jobs SET gcal_sync_needed=1 WHERE id=? AND (scheduled_start IS NOT NULL OR gcal_event=1)').bind(jobId)]);
 const gone=old.filter(v=>v.gcal_event).map(v=>v.id);
 if(gone.length){const {removeVisitEvents}=await import('./google.js');await removeVisitEvents(env,gone).catch(e=>console.error('gcal visits',e));}
 await audit(D,user.id,'job.visits',jobId+' '+(clean.length+1)+' dates');
 return getVisits(env,user,jobId);
}
