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
 const j=await env.DB.prepare('SELECT j.id,j.customer_id,j.disposal_site_id,p.address FROM jobs j LEFT JOIN properties p ON p.id=j.property_id WHERE j.id=?').bind(jobId).first();
 if(!j)throw httpError(404,'Job not found');
 return j;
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
 const dumpSite=sites.find(s=>s.id===job.disposal_site_id)||sites.find(s=>s.is_default)||sites.find(s=>/^alpco/i.test(s.name));
 const dump=dumpSite?{label:dumpSite.name+' (dump)',address:dumpSite.address}:ALPCO;
 const stops=[{label:'Home base',address:home},...(job.address?[{label:'This job',address:job.address}]:[]),dump,{label:'Home base',address:home}];
 return {places:out,stops};
}

export async function getJobRoute(env,user,jobId){
 requireManager(user);
 const job=await loadJob(env,jobId),{places,stops}=await placesFor(env,job);
 const saved=await env.DB.prepare('SELECT * FROM job_routes WHERE job_id=?').bind(jobId).first();
 const expense=saved?.expense_id?await env.DB.prepare('SELECT id,amount_cents FROM expenses WHERE id=?').bind(saved.expense_id).first():null;
 return {places,stops:saved?JSON.parse(saved.stops):stops,rateCents:saved?.rate_cents??RATE_CENTS,
  saved:saved?{miles:saved.miles,legs:JSON.parse(saved.legs||'[]'),costCents:expense?.amount_cents??null,expenseId:expense?.id||null,updatedAt:saved.updated_at}:null};
}

function cleanStops(b){
 const list=Array.isArray(b?.stops)?b.stops:null;
 if(!list||list.length<2)throw httpError(400,'Add at least two stops');
 if(list.length>MAX_STOPS)throw httpError(400,'Up to '+MAX_STOPS+' stops');
 return list.map((s,i)=>{const address=clip(s?.address,300);if(!address)throw httpError(400,'Stop '+(i+1)+' has no address');return {label:clip(s?.label,80)||null,address};});
}

// Road miles for each leg, in order. A leg whose address can't be found is reported, not guessed.
async function measure(env,stops,rateCents){
 const legs=await Promise.all(stops.slice(1).map(async(s,i)=>{const from=stops[i];const d=await driveMiles(env,from.address,s.address);
  return {from:from.label||from.address,to:s.label||s.address,miles:d?d.miles:null,source:d?.source||null};}));
 const missing=legs.filter(l=>l.miles==null);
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
