// Online booking from the client hub: the business chooses which services can be booked instantly and which need an
// estimate visit first; clients pick from open time slots within business hours. Slots respect advance notice and
// how many jobs can run at once. Booking re-checks the slot so two clients can't take the last place.
import {getPlain,setPlain} from './settings.js';
import {audit} from './auth.js';
import {notify} from './notify.js';
import {zonedToUtc} from './schedule.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const DAY=86400000;
export const BOOKING_DEFAULTS={enabled:false,slotMinutes:120,noticeHours:24,daysAhead:14,capacity:1,services:[]};
export async function bookingSettings(env){return {...BOOKING_DEFAULTS,...(await getPlain(env,'booking')||{})};}
export async function saveBooking(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change online booking');
 const out=await bookingSettings(env);
 if('enabled' in b)out.enabled=!!b.enabled;
 for(const [k,min,max] of [['slotMinutes',30,480],['noticeHours',0,336],['daysAhead',1,60],['capacity',1,20]]){
  if(!(k in b))continue;const n=Number(b[k]);if(!Number.isInteger(n)||n<min||n>max)throw httpError(400,'Invalid '+k);out[k]=n;
 }
 if('services' in b){
  if(!Array.isArray(b.services)||b.services.length>20)throw httpError(400,'Invalid services');
  out.services=b.services.map((s,i)=>{
   const name=String(s?.name||'').trim();if(!name||name.length>80)throw httpError(400,'Each service needs a name');
   const dur=Number(s.durationMinutes);if(!Number.isInteger(dur)||dur<15||dur>720)throw httpError(400,'Duration must be 15 minutes to 12 hours');
   if(!['instant','estimate'].includes(s.mode))throw httpError(400,'Choose instant booking or estimate first');
   return {id:/^[a-z0-9-]{1,40}$/.test(s.id||'')?s.id:'svc-'+(i+1)+'-'+crypto.randomUUID().slice(0,6),name,durationMinutes:dur,mode:s.mode,note:String(s.note||'').trim().slice(0,200)};
  });
 }
 if(out.enabled&&!out.services.length)throw httpError(400,'Add at least one service before turning booking on');
 await setPlain(env,'booking',out);await audit(env.DB,user.id,'booking.settings','');
 return out;
}

const DAYS=['sun','mon','tue','wed','thu','fri','sat'];
async function hours(env){try{const {getConfig}=await import('./comms/core.js');return (await getConfig(env)).hours;}catch{return null;}}
const localParts=(t,tz)=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,dow:p.weekday.slice(0,3).toLowerCase()};};
const toMin=s=>{const [h,m]=String(s).split(':').map(Number);return h*60+m;};
const hhmm=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');

// Open slots for a service, grouped by day in the business time zone.
export async function availableSlots(env,serviceId,{now=Date.now()}={}){
 const s=await bookingSettings(env);
 const svc=s.services.find(x=>x.id===serviceId);if(!s.enabled||!svc)throw httpError(404,'That service can’t be booked online');
 const hrs=await hours(env)||{tz:'America/New_York',days:{}};const tz=hrs.tz||'America/New_York';
 const from=now+s.noticeHours*3600000,until=now+s.daysAhead*DAY;
 const busy=(await env.DB.prepare("SELECT scheduled_start,coalesce(scheduled_end,scheduled_start) scheduled_end,all_day FROM jobs WHERE status IN ('scheduled','in_progress','unscheduled') AND scheduled_start IS NOT NULL AND scheduled_start<? AND coalesce(scheduled_end,scheduled_start)>?")
  .bind(new Date(until+DAY).toISOString(),new Date(now).toISOString()).all()).results.map(j=>({s:Date.parse(j.scheduled_start),e:Math.max(Date.parse(j.scheduled_end),Date.parse(j.scheduled_start)+3600000)}));
 const days=[];
 for(let t=now;t<=until;t+=DAY){
  const {date,dow}=localParts(t,tz);if(days.some(d=>d.date===date))continue;
  const h=hrs.days?.[dow];if(!h||h.closed)continue;
  const open=toMin(h.open||'08:00'),close=toMin(h.close||'17:00'),slots=[];
  for(let m=open;m+svc.durationMinutes<=close;m+=s.slotMinutes){
   const start=zonedToUtc(date,hhmm(m),tz).getTime(),end=start+svc.durationMinutes*60000;
   if(start<from)continue;
   if(busy.filter(b=>b.s<end&&b.e>start).length>=s.capacity)continue;
   slots.push({start:new Date(start).toISOString(),end:new Date(end).toISOString(),label:new Date(start).toLocaleTimeString('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit'})});
  }
  if(slots.length)days.push({date,label:new Date(Date.parse(date+'T12:00:00Z')).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'}),slots});
 }
 return {service:svc,tz,days};
}
// Books a slot for a hub client: instant services become a scheduled job; estimate-first services become an
// estimate visit (a scheduled job) plus a request for the office.
export async function book(env,link,{serviceId,start,notes}){
 const {service,days}=await availableSlots(env,serviceId);
 const slot=days.flatMap(d=>d.slots).find(x=>x.start===start);
 if(!slot)throw httpError(409,'Sorry, that time was just taken. Please pick another.');
 const prop=await env.DB.prepare('SELECT id FROM properties WHERE customer_id=? ORDER BY rowid LIMIT 1').bind(link.customer_id).first();
 const note=String(notes||'').trim().slice(0,1000);
 const reqId=crypto.randomUUID(),jobId='booked:'+crypto.randomUUID();
 const when=new Date(slot.start).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
 const title=service.mode==='estimate'?'Estimate visit — '+service.name:service.name;
 await env.DB.batch([
  env.DB.prepare("INSERT INTO requests(id,customer_id,description,status,source) VALUES (?,?,?,'new','hub')").bind(reqId,link.customer_id,(service.mode==='estimate'?'Booked an estimate visit: ':'Booked online: ')+service.name+' · '+when+(note?'\n'+note:'')),
  env.DB.prepare("INSERT INTO jobs(id,customer_id,property_id,title,scheduled_start,scheduled_end,status,booked_online,instructions) VALUES (?,?,?,?,?,?,'scheduled',1,?)").bind(jobId,link.customer_id,prop?.id||null,title,slot.start,slot.end,note||null),
 ]);
 await notify(env,{kind:'request',title:link.name+' booked '+title+' for '+when,body:note||null,link:'#/jobs/'+encodeURIComponent(jobId)});
 await audit(env.DB,null,'booking.created',link.customer_id+' '+service.name+' '+slot.start);
 return {jobId,requestId:reqId,when,title};
}
