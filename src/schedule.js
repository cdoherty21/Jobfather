// Scheduling & dispatch: recurring job series, day routes (map + suggested driving order) and
// crew notifications when their job moves. Geocoding uses Photon (OpenStreetMap data, free, no key).
import {audit} from './auth.js';
import {notify} from './notify.js';
import {getCompany} from './documents.js';
import {getPlain,setPlain} from './settings.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const DAY=86400000,HORIZON_DAYS=56;
const isDate=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&!isNaN(Date.parse(s+'T00:00:00Z'));
const isTime=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const validTz=tz=>{try{new Intl.DateTimeFormat('en-US',{timeZone:tz});return true;}catch{return false;}};

// Local wall-clock date+time in a time zone → UTC instant (handles daylight saving).
export function zonedToUtc(date,time,tz){
 const [y,m,d]=date.split('-').map(Number),[hh,mm]=time.split(':').map(Number);
 const guess=Date.UTC(y,m-1,d,hh,mm);
 const offset=t=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)-t;};
 let t=guess-offset(guess);t=guess-offset(t);
 return new Date(t);
}
const addDays=(date,n)=>new Date(Date.parse(date+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
function addMonths(date,n,day){
 const [y,m]=date.split('-').map(Number);const t=new Date(Date.UTC(y,m-1+n,1));
 const last=new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth()+1,0)).getUTCDate();
 return new Date(Date.UTC(t.getUTCFullYear(),t.getUTCMonth(),Math.min(day,last))).toISOString().slice(0,10);
}
// Custom rule: every N days / weeks (on chosen weekdays) / months (same date, or the nth weekday, e.g. 2nd Tuesday;
// nth -1 = last). Returns null for invalid input.
export function parseRule(r){
 if(r==null||r==='')return null;
 if(typeof r==='string'){try{r=JSON.parse(r);}catch{return null;}}
 if(!r||typeof r!=='object')return null;
 const every=r.every==null?1:Number(r.every),unit=r.unit;
 if(!Number.isInteger(every)||every<1||every>52||!['day','week','month'].includes(unit))return null;
 const out={every,unit};
 if(unit==='week'){const w=[...new Set((Array.isArray(r.weekdays)?r.weekdays:[]).map(Number))].filter(x=>Number.isInteger(x)&&x>=0&&x<=6).sort();out.weekdays=w;}
 if(unit==='month'&&r.nth!=null){const n=Number(r.nth),wd=Number(r.weekday);if(![1,2,3,4,-1].includes(n)||!Number.isInteger(wd)||wd<0||wd>6)return null;out.nth=n;out.weekday=wd;}
 return out;
}
const dow=d=>new Date(d+'T00:00:00Z').getUTCDay();
function nthWeekday(y,m,nth,wd){
 if(nth===-1){const last=new Date(Date.UTC(y,m+1,0));const back=(last.getUTCDay()-wd+7)%7;return new Date(last.getTime()-back*DAY).toISOString().slice(0,10);}
 const first=new Date(Date.UTC(y,m,1));const fwd=(wd-first.getUTCDay()+7)%7;const d=new Date(first.getTime()+(fwd+(nth-1)*7)*DAY);
 return d.getUTCMonth()===m?d.toISOString().slice(0,10):null;
}
// Occurrence dates from start up to (and including) `through`.
export function occurrences(s,through){
 const rule=parseRule(s.rule);
 if(rule)return ruleOccurrences(s,rule,through);
 const out=[],day=Number(s.start_date.slice(8,10));
 for(let i=0;i<400;i++){
  const d=s.frequency==='monthly'?addMonths(s.start_date,i,day):addDays(s.start_date,i*(s.frequency==='biweekly'?14:7));
  if(d>through||(s.until_date&&d>s.until_date))break;
  out.push(d);
 }
 return out;
}

function ruleOccurrences(s,rule,through){
 const out=[],end=s.until_date&&s.until_date<through?s.until_date:through,push=d=>{if(d>=s.start_date&&d<=end)out.push(d);};
 if(rule.unit==='day'){for(let i=0;i<400;i++){const d=addDays(s.start_date,i*rule.every);if(d>end)break;out.push(d);}return out;}
 if(rule.unit==='week'){
  const days=rule.weekdays?.length?rule.weekdays:[dow(s.start_date)];
  const weekStart=addDays(s.start_date,-dow(s.start_date));
  for(let w=0;w<400&&out.length<400;w+=rule.every){const base=addDays(weekStart,w*7);if(base>end)break;for(const wd of days)push(addDays(base,wd));}
  return out;
 }
 const [y,m]=s.start_date.split('-').map(Number),day=Number(s.start_date.slice(8,10));
 for(let i=0;i<240;i+=rule.every){
  const t=new Date(Date.UTC(y,m-1+i,1));
  const d=rule.nth!=null?nthWeekday(t.getUTCFullYear(),t.getUTCMonth(),rule.nth,rule.weekday):addMonths(s.start_date,i,day);
  if(d&&d>end)break;if(d)push(d);
 }
 return out;
}
// Plain-English description of a series' schedule.
export function describeRule(s){
 const r=parseRule(s.rule);const W=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
 if(!r)return {weekly:'Every week',biweekly:'Every 2 weeks',monthly:'Every month'}[s.frequency]||s.frequency;
 const ev=r.every===1?'Every ':'Every '+r.every+' ';
 if(r.unit==='day')return r.every===1?'Every day':'Every '+r.every+' days';
 if(r.unit==='week')return (r.every===1?'Every week':'Every '+r.every+' weeks')+(r.weekdays?.length?' on '+r.weekdays.map(d=>W[d]).join(', '):'');
 if(r.nth!=null)return (r.every===1?'Monthly':'Every '+r.every+' months')+' on the '+({1:'1st',2:'2nd',3:'3rd',4:'4th','-1':'last'})[r.nth]+' '+W[r.weekday];
 return r.every===1?'Every month':ev+'months';
}

// ---------- Recurring series ----------
export async function createSeries(env,user,body){
 const b=body||{};
 const c=await env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(b.customer_id).first();if(!c)throw httpError(400,'Choose a client');
 if(b.property_id){const p=await env.DB.prepare('SELECT customer_id FROM properties WHERE id=?').bind(b.property_id).first();if(!p||p.customer_id!==b.customer_id)throw httpError(400,'That property belongs to another client');}
 if(b.quote_id){const q=await env.DB.prepare('SELECT customer_id,status FROM quotes WHERE id=?').bind(b.quote_id).first();if(!q||q.customer_id!==b.customer_id||q.status!=='approved')throw httpError(400,'Link an approved quote for this client (its total is the price per visit)');}
 const title=typeof b.title==='string'?b.title.trim():'';if(!title||title.length>200)throw httpError(400,'Enter a job title');
 const rule=b.rule!=null&&b.rule!==''?parseRule(b.rule):null;
 if(b.rule!=null&&b.rule!==''&&!rule)throw httpError(400,'That repeat pattern isn’t valid');
 if(rule?.unit==='week'&&!rule.weekdays.length)rule.weekdays=[new Date(b.start_date+'T00:00:00Z').getUTCDay()];
 if(rule)b.frequency=rule.unit==='month'?'monthly':'weekly';
 if(!['weekly','biweekly','monthly'].includes(b.frequency))throw httpError(400,'Choose how often');
 const crewId=typeof b.crew_id==='string'&&b.crew_id?b.crew_id:null;
 if(crewId&&!await env.DB.prepare('SELECT 1 FROM crews WHERE id=? AND active=1').bind(crewId).first())throw httpError(400,'Unknown crew');
 if(!isDate(b.start_date))throw httpError(400,'Choose the first date');
 if(b.until_date!=null&&b.until_date!==''&&(!isDate(b.until_date)||b.until_date<b.start_date))throw httpError(400,'The end date must be after the first date');
 const allDay=!!b.all_day;
 if(!allDay&&!isTime(b.time_of_day))throw httpError(400,'Choose a start time');
 const dur=Number(b.duration_minutes??120);if(!allDay&&(!Number.isInteger(dur)||dur<15||dur>1440))throw httpError(400,'Duration must be 15 minutes to 24 hours');
 const tz=b.tz||'America/New_York';if(!validTz(tz))throw httpError(400,'Unknown time zone');
 const crew=Array.isArray(b.crew)?[...new Set(b.crew.filter(x=>typeof x==='string'))].slice(0,20):[];
 if(crew.length){const n=(await env.DB.prepare(`SELECT count(*) n FROM users WHERE disabled=0 AND id IN (${crew.map(()=>'?').join(',')})`).bind(...crew).first()).n;if(n!==crew.length)throw httpError(400,'Unknown team member');}
 const id=crypto.randomUUID();
 await env.DB.prepare('INSERT INTO job_series(id,customer_id,property_id,quote_id,title,frequency,start_date,time_of_day,duration_minutes,all_day,until_date,tz,crew,created_by,rule,crew_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(id,b.customer_id,b.property_id||null,b.quote_id||null,title,b.frequency,b.start_date,allDay?null:b.time_of_day,allDay?1440:dur,allDay?1:0,b.until_date||null,tz,JSON.stringify(crew),user.id,rule?JSON.stringify(rule):null,crewId).run();
 // An existing job can become the first visit of the series.
 if(typeof b.from_job_id==='string')await env.DB.prepare("UPDATE jobs SET series_id=?,status=CASE WHEN status='unscheduled' AND scheduled_start IS NOT NULL THEN 'scheduled' ELSE status END WHERE id=? AND customer_id=? AND series_id IS NULL").bind(id,b.from_job_id,b.customer_id).run();
 const made=await generateSeries(env,id,{skipDates:b.from_job_id?await jobDates(env,b.from_job_id,tz):[]});
 await audit(env.DB,user.id,'series.created',title+' '+b.frequency+' ('+made+' visits)');
 return {id,created:made,...await getSeries(env,id)};
}
async function jobDates(env,jobId,tz){
 const j=await env.DB.prepare('SELECT scheduled_start,all_day FROM jobs WHERE id=?').bind(jobId).first();
 if(!j?.scheduled_start)return [];
 return [j.all_day?j.scheduled_start.slice(0,10):new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(j.scheduled_start))];
}
// Creates any missing visits within the horizon. Idempotent: each visit has a deterministic id.
export async function generateSeries(env,id,{skipDates=[],now=Date.now()}={}){
 const s=await env.DB.prepare('SELECT * FROM job_series WHERE id=?').bind(id).first();
 if(!s||!s.active)return 0;
 const through=new Date(now+HORIZON_DAYS*DAY).toISOString().slice(0,10),today=new Date(now-DAY).toISOString().slice(0,10);
 const dates=occurrences(s,through).filter(d=>d>=today&&!skipDates.includes(d)&&(!s.generated_through||d>s.generated_through));
 let crew=JSON.parse(s.crew||'[]');let made=0;
 if(s.crew_id)crew=[...new Set([...crew,...(await env.DB.prepare('SELECT m.user_id FROM crew_members m JOIN users u ON u.id=m.user_id WHERE m.crew_id=? AND u.disabled=0').bind(s.crew_id).all()).results.map(r=>r.user_id)])];
 for(const d of dates){
  const start=s.all_day?new Date(d+'T00:00:00Z'):zonedToUtc(d,s.time_of_day,s.tz);
  const end=new Date(start.getTime()+(s.all_day?DAY:s.duration_minutes*60000));
  const jid='series:'+s.id+':'+d;
  const r=await env.DB.prepare("INSERT OR IGNORE INTO jobs(id,customer_id,quote_id,property_id,title,scheduled_start,scheduled_end,all_day,status,series_id,crew_id) VALUES (?,?,?,?,?,?,?,?,'scheduled',?,?)")
   .bind(jid,s.customer_id,s.quote_id,s.property_id,s.title,start.toISOString(),end.toISOString(),s.all_day,s.id,s.crew_id||null).run();
  if(r.meta.changes){made++;for(const u of crew)await env.DB.prepare('INSERT OR IGNORE INTO job_assignments(job_id,user_id,assigned_by) VALUES (?,?,?)').bind(jid,u,s.created_by).run();}
 }
 await env.DB.prepare('UPDATE job_series SET generated_through=? WHERE id=?').bind(through,s.id).run();
 return made;
}
export async function seriesScheduled(env){
 const rows=(await env.DB.prepare("SELECT id FROM job_series WHERE active=1 AND (generated_through IS NULL OR generated_through<?) LIMIT 20").bind(new Date(Date.now()+(HORIZON_DAYS-1)*DAY).toISOString().slice(0,10)).all()).results;
 for(const r of rows)await generateSeries(env,r.id).catch(e=>console.error('series',r.id,e));
}
export async function getSeries(env,id){
 const s=await env.DB.prepare('SELECT s.*,c.name customer_name FROM job_series s JOIN customers c ON c.id=s.customer_id WHERE s.id=?').bind(id).first();
 if(!s)throw httpError(404,'Series not found');
 const next=(await env.DB.prepare("SELECT id,scheduled_start,status FROM jobs WHERE series_id=? AND status IN ('scheduled','in_progress') ORDER BY scheduled_start LIMIT 5").bind(id).all()).results;
 const count=(await env.DB.prepare('SELECT count(*) n FROM jobs WHERE series_id=?').bind(id).first()).n;
 return {...s,crew:JSON.parse(s.crew||'[]'),rule:parseRule(s.rule),schedule:describeRule(s),upcoming:next,visits:count};
}
export async function listSeries(env,url){
 const cid=url.searchParams.get('customer_id');
 const rows=(await env.DB.prepare(`SELECT s.id,s.title,s.frequency,s.rule,s.start_date,s.time_of_day,s.all_day,s.until_date,s.active,s.customer_id,c.name customer_name FROM job_series s JOIN customers c ON c.id=s.customer_id ${cid?'WHERE s.customer_id=?':''} ORDER BY s.active DESC,s.created_at DESC LIMIT 100`).bind(...(cid?[cid]:[])).all()).results;
 return rows.map(r=>({...r,schedule:describeRule(r)}));
}
// Stopping removes future visits that haven't started (and have no invoice or time logged); history stays.
export async function stopSeries(env,user,id,{removeFuture=true}={}){
 const s=await env.DB.prepare('SELECT * FROM job_series WHERE id=?').bind(id).first();
 if(!s)throw httpError(404,'Series not found');
 await env.DB.prepare("UPDATE job_series SET active=0,stopped_at=datetime('now') WHERE id=?").bind(id).run();
 let removed=0;
 if(removeFuture){
  const ids=(await env.DB.prepare("SELECT j.id FROM jobs j WHERE j.series_id=? AND j.status='scheduled' AND j.scheduled_start>? AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id) AND NOT EXISTS (SELECT 1 FROM time_entries t WHERE t.job_id=j.id) AND NOT EXISTS (SELECT 1 FROM expenses e WHERE e.job_id=j.id)").bind(id,new Date().toISOString()).all()).results.map(r=>r.id);
  // Cancelled rather than deleted, so Google Calendar sync removes the events and nothing referencing them breaks.
  for(const jid of ids){await env.DB.prepare("UPDATE jobs SET status='cancelled' WHERE id=?").bind(jid).run();removed++;}
 }
 await audit(env.DB,user.id,'series.stopped',s.title+' ('+removed+' future visits cancelled)');
 return {removed};
}

// ---------- Crew notification when a job moves ----------
export async function notifyReschedule(env,user,jobId,before){
 const j=await env.DB.prepare('SELECT id,title,scheduled_start,all_day,status FROM jobs WHERE id=?').bind(jobId).first();
 if(!j||j.scheduled_start===before||!j.scheduled_start)return;
 const crew=(await env.DB.prepare('SELECT user_id FROM job_assignments WHERE job_id=?').bind(jobId).all()).results.map(r=>r.user_id).filter(id=>id!==user.id);
 const tz=(await getPlain(env,'phone_config'))?.hours?.tz||'America/New_York';
 const d=new Date(j.scheduled_start);
 const when=j.all_day?d.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'}):d.toLocaleString('en-US',{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:tz});
 for(const id of crew)await notify(env,{userId:id,kind:'rescheduled',title:(before?'Moved: ':'Scheduled: ')+j.title,body:'Now '+when,link:'#/jobs/'+encodeURIComponent(jobId),dedupeKey:'moved:'+jobId+':'+id+':'+j.scheduled_start});
}

// ---------- Day route ----------
async function geocode(address){
 try{
  const res=await fetch('https://photon.komoot.io/api/?'+new URLSearchParams({q:address,limit:'1',lang:'en'}),{headers:{'User-Agent':'GG-Operations/1.0',Accept:'application/json'},signal:AbortSignal.timeout?.(4000)});
  if(!res.ok)return null;
  const f=(await res.json()).features?.[0];
  const [lon,lat]=f?.geometry?.coordinates||[];
  return Number.isFinite(lat)&&Number.isFinite(lon)?{lat,lon}:null;
 }catch{return null;}
}
const R=3958.8,rad=x=>x*Math.PI/180;
export const miles=(a,b)=>{const dLat=rad(b.lat-a.lat),dLon=rad(b.lon-a.lon);const h=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(h));};
// Nearest-neighbour then 2-opt: good routes for the handful of stops a junk-removal crew does in a day.
export function suggestOrder(start,stops){
 const n=stops.length;if(n<2)return stops.map((_,i)=>i);
 const pts=start?[start,...stops]:stops,off=start?1:0,dist=(i,j)=>miles(pts[i],pts[j]);
 const left=new Set(stops.map((_,i)=>i+off));let cur=start?0:off,order=start?[]:[off];if(!start)left.delete(off);
 while(left.size){let best=null,bd=Infinity;for(const j of left){const d=dist(cur,j);if(d<bd){bd=d;best=j;}}order.push(best);left.delete(best);cur=best;}
 const path=start?[0,...order]:order,len=p=>p.slice(1).reduce((s,x,i)=>s+dist(p[i],x),0);
 let improved=true,guard=0;
 while(improved&&guard++<50){improved=false;for(let i=1;i<path.length-1;i++)for(let k=i+1;k<path.length;k++){const np=[...path.slice(0,i),...path.slice(i,k+1).reverse(),...path.slice(k+1)];if(len(np)<len(path)-1e-9){path.splice(0,path.length,...np);improved=true;}}}
 return (start?path.slice(1):path).map(i=>i-off);
}
export async function dayRoute(env,user,url){
 const from=url.searchParams.get('from'),to=url.searchParams.get('to'),who=url.searchParams.get('user_id');
 if(!from||!to||isNaN(Date.parse(from))||isNaN(Date.parse(to))||Date.parse(to)-Date.parse(from)>2*DAY)throw httpError(400,'Choose a day');
 const args=[to,from],extra=who?' AND EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id=j.id AND a.user_id=?)':'';
 if(who)args.push(who);
 const jobs=(await env.DB.prepare(`SELECT j.id,j.title,j.status,j.scheduled_start,j.scheduled_end,j.all_day,j.property_id,c.name customer_name,p.address,p.lat,p.lon,p.geocoded_at,
  (SELECT group_concat(coalesce(u.name,u.username),', ') FROM job_assignments a JOIN users u ON u.id=a.user_id WHERE a.job_id=j.id) crew_names
  FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN properties p ON p.id=j.property_id WHERE j.status<>'cancelled' AND j.scheduled_start<? AND coalesce(j.scheduled_end,j.scheduled_start)>?${extra} ORDER BY j.all_day DESC,j.scheduled_start LIMIT 40`).bind(...args).all()).results;
 // Look up coordinates for addresses we haven't seen (a few per request, cached on the property).
 let looked=0;
 for(const j of jobs)if(j.address&&j.lat==null&&!j.geocoded_at&&looked<8){
  looked++;const g=await geocode(j.address);
  await env.DB.prepare("UPDATE properties SET lat=?,lon=?,geocoded_at=datetime('now') WHERE id=?").bind(g?.lat??null,g?.lon??null,j.property_id).run();
  for(const x of jobs)if(x.property_id===j.property_id){x.lat=g?.lat??null;x.lon=g?.lon??null;}
 }
 const co=await getCompany(env);let start=null;
 // Routes start and end at the home base (where the trucks are kept), else the business address.
 const base=(co.homeBase||co.address||'').trim();
 if(base){
  let cached=await getPlain(env,'company_geo');
  if(!cached||cached.address!==base){const g=await geocode(base);cached={address:base,...(g||{lat:null,lon:null})};await setPlain(env,'company_geo',cached);}
  if(cached.lat!=null)start={label:co.homeBase?'Home base':co.name,address:base,lat:cached.lat,lon:cached.lon};
 }
 const located=jobs.filter(j=>j.lat!=null);
 // "times": keep appointment order (timed visits first, by time); otherwise the shortest driving order.
 const byTime=url.searchParams.get('mode')==='times';
 const order=byTime?located.map((j,i)=>[j,i]).sort((a,b)=>(a[0].all_day-b[0].all_day)||String(a[0].scheduled_start).localeCompare(String(b[0].scheduled_start))).map(x=>x[1]):suggestOrder(start,located);
 const ordered=order.map(i=>located[i]);
 const pts=[...(start?[start]:[]),...ordered,...(start?[start]:[])];
 const straight=pts.slice(1).reduce((s,p,i)=>s+miles(pts[i],p),0);
 const stops=ordered.map(j=>j.address);
 const mapsUrl=stops.length?'https://www.google.com/maps/dir/?'+new URLSearchParams({api:'1',...(start?{origin:start.address,destination:start.address}:{destination:stops[stops.length-1]}),...(stops.length>(start?0:1)?{waypoints:(start?stops:stops.slice(0,-1)).slice(0,9).join('|')}:{}),travelmode:'driving'}):null;
 const strip=({geocoded_at,property_id,...j})=>j;
 // Road distance ≈ 1.3 × straight line; about 30 mph average in town, plus the legs between stops.
 const legs=pts.slice(1).map((p,i)=>Math.round(miles(pts[i],p)*1.3*10)/10);
 return {start,mode:byTime?'times':'shortest',jobs:jobs.map(strip),suggested:ordered.map(j=>j.id),estimatedMiles:Math.round(straight*1.3*10)/10,estimatedDriveMinutes:Math.round(straight*1.3/30*60),legs,mapsUrl,missing:jobs.filter(j=>j.lat==null).map(j=>({id:j.id,title:j.title,address:j.address||null})),
  note:start?null:'Add your home base in Settings → Company so routes start and end where the trucks are kept.'};
}
