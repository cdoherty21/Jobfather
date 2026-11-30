// Mileage on a job: the route the truck drives (home base → job → dump → home base by default, with any stops added),
// the road miles of each leg (free map lookups, cached — see distance.js), and the cost at the mileage rate, saved
// as the job's "Fuel & mileage" cost. Saving again updates that same cost. Office and owners only.
import {levelOf} from './team.js';
import {audit} from './auth.js';
import {driveMiles,homeBase} from './distance.js';
import {addressKey} from './address.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');};
export const DEFAULT_HOME='160 Crescent Rd, Fairport, NY 14450';
export const ALPCO={label:'Alpco (dump)',address:'846 Macedon Center Rd, Macedon, NY 14502'};
export const RATE_CENTS=100;// $1 per mile
export const CATEGORY='Fuel & mileage';
const MAX_STOPS=15;
const clip=(v,n)=>String(v??'').replace(/\s+/g,' ').trim().slice(0,n);

async function loadJob(env,jobId){
 const j=await env.DB.prepare('SELECT j.id,j.customer_id,j.disposal_site_id,j.scheduled_start,j.all_day,p.address FROM jobs j LEFT JOIN properties p ON p.id=j.property_id WHERE j.id=?').bind(jobId).first();
 if(!j)throw httpError(404,'Job not found');
 return j;
}

// The calendar day of a job in the business's time zone (all-day jobs are stored as UTC dates).
async function dayOf(env,j){
 if(!j?.scheduled_start)return null;
 if(j.all_day)return j.scheduled_start.slice(0,10);
 const tz=(await (await import('./comms/core.js')).getConfig(env).catch(()=>null))?.hours?.tz||'America/New_York';
 return new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(j.scheduled_start));
}
// Other jobs on the same day: "Next job" stops. Ending a route at one stops this job's miles at the stop before it (the
// job or the dump); the next job's route starts there, so the drive between them is counted once, on the next job.
async function sameDayJobs(env,job){
 const day=await dayOf(env,job);if(!day)return [];
 const t=Date.parse(day+'T12:00:00Z');
 const rows=(await env.DB.prepare("SELECT j.id,j.scheduled_start,j.all_day,c.name,p.address FROM jobs j JOIN customers c ON c.id=j.customer_id JOIN properties p ON p.id=j.property_id WHERE j.id<>? AND j.status<>'cancelled' AND j.scheduled_start>=? AND j.scheduled_start<? ORDER BY j.scheduled_start").bind(job.id,new Date(t-36*3600000).toISOString(),new Date(t+36*3600000).toISOString()).all()).results;
 const out=[];for(const r of rows)if(await dayOf(env,r)===day)out.push(r);
 return out;
}
// The places offered in each stop's list, and the route a job starts with.
async function placesFor(env,job){
 const home=await homeBase(env)||DEFAULT_HOME;
 const sites=(await env.DB.prepare("SELECT id,name,address,is_default FROM disposal_sites WHERE active=1 AND address IS NOT NULL AND trim(address)<>'' ORDER BY is_default DESC,name COLLATE NOCASE").all()).results;
 const props=(await env.DB.prepare('SELECT address FROM properties WHERE customer_id=? ORDER BY rowid').bind(job.customer_id).all()).results;
 const out=[],seen=new Set();
 const add=(label,address)=>{const a=clip(address,300);const k=addressKey(a)||a.toLowerCase();if(!a||seen.has(k))return;seen.add(k);out.push({label,address:a});};
 add('Home base',home);
 if(job.address)add('This job',job.address);
 for(const s of sites)add(s.name+' (dump)',s.address);
 add(ALPCO.label,ALPCO.address);
 for(const p of props)add('Client address',p.address);
 // Same-day jobs as "Next job" (kept even when their address matches another place: the job link matters).
 for(const n of await sameDayJobs(env,job))out.push({label:'Next job: '+n.name,address:clip(n.address,300),nextJobId:n.id});
 const dumpSite=sites.find(s=>s.id===job.disposal_site_id)||sites.find(s=>s.is_default)||sites.find(s=>/^alpco/i.test(s.name));
 const dump=dumpSite?{label:dumpSite.name+' (dump)',address:dumpSite.address}:ALPCO;
 const stops=[{label:'Home base',address:home},...(job.address?[{label:'This job',address:job.address}]:[]),dump,{label:'Home base',address:home}];
 return {places:out,stops};
}

export async function getJobRoute(env,user,jobId){
 requireManager(user);
 const job=await loadJob(env,jobId),{places,stops:defaults}=await placesFor(env,job);
 const saved=await env.DB.prepare('SELECT * FROM job_routes WHERE job_id=?').bind(jobId).first();
 // Did an earlier job's route end with "Next job" pointing here? Then this route starts where that job ended.
 const prev=await env.DB.prepare("SELECT r.job_id,r.stops,c.name FROM job_routes r JOIN jobs j ON j.id=r.job_id JOIN customers c ON c.id=j.customer_id WHERE r.job_id<>? AND instr(r.stops,?)>0 LIMIT 1").bind(jobId,'"nextJobId":"'+jobId+'"').first();
 let stops=defaults,prevEnd=null;
 if(prev){const ps=JSON.parse(prev.stops);const at=ps.findIndex(x=>x.nextJobId===jobId);prevEnd=at>0?ps[at-1]:null;}
 if(prevEnd){
  const start={label:'Where '+prev.name+'’s job ended'+(prevEnd.label&&prevEnd.label!=='This job'?' ('+prevEnd.label+')':''),address:prevEnd.address};
  places.unshift(start);
  stops=[start,...defaults.slice(1)];
 }
 const expense=saved?.expense_id?await env.DB.prepare('SELECT id,amount_cents FROM expenses WHERE id=?').bind(saved.expense_id).first():null;
 return {places,stops:saved?JSON.parse(saved.stops):stops,rateCents:saved?.rate_cents??RATE_CENTS,
  continuesFrom:prevEnd?{jobId:prev.job_id,name:prev.name,from:prevEnd.label||prevEnd.address}:null,
  saved:saved?{miles:saved.miles,legs:JSON.parse(saved.legs||'[]'),costCents:expense?.amount_cents??null,expenseId:expense?.id||null,updatedAt:saved.updated_at}:null};
}

function cleanStops(b){
 const list=Array.isArray(b?.stops)?b.stops:null;
 if(!list||list.length<2)throw httpError(400,'Add at least two stops');
 if(list.length>MAX_STOPS)throw httpError(400,'Up to '+MAX_STOPS+' stops');
 const out=list.map((s,i)=>{const address=clip(s?.address,300);if(!address)throw httpError(400,'Stop '+(i+1)+' has no address');
  const next=typeof s?.nextJobId==='string'&&/^[0-9a-f-]{36}$/.test(s.nextJobId)?s.nextJobId:null;
  return {label:clip(s?.label,80)||null,address,...(next?{nextJobId:next}:{})};});
 if(out.slice(0,-1).some(s=>s.nextJobId))throw httpError(400,'“Next job” can only be the last stop: the route ends there and the next job picks up from it.');
 return out;
}

// Road miles for each leg, in order. A leg whose address can't be found is reported, not guessed.
async function measure(env,stops,rateCents){
 const next=stops.at(-1)?.nextJobId?stops.at(-1):null,counted=next?stops.slice(0,-1):stops;
 if(counted.length<2)throw httpError(400,'Add the stops before “Next job”');
 const legs=await Promise.all(counted.slice(1).map(async(s,i)=>{const from=counted[i];const d=await driveMiles(env,from.address,s.address);
  return {from:from.label||from.address,to:s.label||s.address,miles:d?d.miles:null,source:d?.source||null};}));
 const missing=legs.filter(l=>l.miles==null);
 // Shown, not counted: the drive on to the next job is counted on that job.
 if(next)legs.push({from:counted.at(-1).label||counted.at(-1).address,to:next.label||next.address,miles:null,source:'next'});
 const miles=Math.round(legs.reduce((n,l)=>n+(l.miles||0),0)*10)/10;
 return {legs,miles,costCents:Math.round(miles*rateCents),rateCents,complete:!missing.length,
  problem:missing.length?'Couldn’t find a route for: '+missing.map(l=>l.from+' → '+l.to).join(', ')+'. Check the address.':null};
}

export async function previewJobRoute(env,user,jobId,b){
 requireManager(user);await loadJob(env,jobId);
 return measure(env,cleanStops(b),RATE_CENTS);
}

// Save the route and record (or update) the job's mileage cost.
export async function saveJobRoute(env,user,jobId,b){
 requireManager(user);await loadJob(env,jobId);
 const stops=cleanStops(b),D=env.DB;
 const saved=await D.prepare('SELECT rate_cents,expense_id FROM job_routes WHERE job_id=?').bind(jobId).first();
 const r=await measure(env,stops,saved?.rate_cents??RATE_CENTS);
 if(!r.complete)throw httpError(400,r.problem);
 let expenseId=saved?.expense_id&&await D.prepare('SELECT id FROM expenses WHERE id=? AND job_id=?').bind(saved.expense_id,jobId).first()?saved.expense_id:null;
 const write=[];
 if(expenseId)write.push(D.prepare("UPDATE expenses SET amount_cents=?,category=?,source='mileage' WHERE id=?").bind(r.costCents,CATEGORY,expenseId));
 else{expenseId=crypto.randomUUID();write.push(D.prepare("INSERT INTO expenses(id,job_id,category,amount_cents,source) VALUES (?,?,?,?,'mileage')").bind(expenseId,jobId,CATEGORY,r.costCents));}
 write.push(D.prepare('INSERT INTO job_routes(job_id,stops,legs,miles,rate_cents,expense_id,updated_at) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(job_id) DO UPDATE SET stops=excluded.stops,legs=excluded.legs,miles=excluded.miles,expense_id=excluded.expense_id,updated_at=CURRENT_TIMESTAMP')
  .bind(jobId,JSON.stringify(stops),JSON.stringify(r.legs),r.miles,r.rateCents,expenseId));
 await D.batch(write);
 await audit(D,user.id,'job.mileage',jobId+' '+r.miles+' mi '+(r.costCents/100).toFixed(2));
 return {...r,expenseId};
}
