// Junk removal module: rates, vehicles & maintenance, item weight library, the job estimator (load planning,
// dump trips, travel, disposal, minimum profitable price), learning from past jobs, inventories, dump-ticket
// photos and estimated-vs-actual on each job. All weights/volumes are estimates until a scale ticket says otherwise.
import {audit} from './auth.js';
import {getPlain,setPlain} from './settings.js';
import {levelOf} from './team.js';

const DUMP="(lower(e.category) LIKE '%dump%' OR lower(e.category) LIKE '%dispos%')";
const httpError=(status,message)=>Object.assign(new Error(message),{status});
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Ask an owner or office manager to do this');};
const num=(v,name,{min=0,max=1e9,int=false,optional=false}={})=>{if(v==null||v===''){if(optional)return null;throw httpError(400,name+' is required');}const n=Number(v);if(!Number.isFinite(n)||n<min||n>max||(int&&!Number.isInteger(n)))throw httpError(400,'Invalid '+name.toLowerCase());return n;};
const str=(v,max,name,req)=>{if(v==null||v===''){if(req)throw httpError(400,name+' is required');return null;}if(typeof v!=='string'||v.trim().length>max)throw httpError(400,'Invalid '+name.toLowerCase());return v.trim()||null;};

// ---------- Settings ----------
export const DEFAULTS={equipment:[],enabled:true,disposalCentsPerTon:8500,minDumpFeeCents:3500,fuelCentsPerMile:65,wageCents:2000,defaultCrew:2,overheadCentsPerJob:2500,equipmentCentsPerJob:0,targetMarginPct:50,minMarginPct:20,milesToDump:10};
export async function junkSettings(env){return {...DEFAULTS,...(await getPlain(env,'junk')||{})};}
export async function saveJunkSettings(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change rates');
 const cur=await junkSettings(env),out={...cur};
 if('enabled' in b)out.enabled=!!b.enabled;
 for(const k of ['disposalCentsPerTon','minDumpFeeCents','fuelCentsPerMile','wageCents','overheadCentsPerJob','equipmentCentsPerJob'])if(k in b)out[k]=num(b[k],k,{max:1e8,int:true});
 for(const [k,max] of [['defaultCrew',20],['milesToDump',500]])if(k in b)out[k]=num(b[k],k,{max});
 for(const k of ['targetMarginPct','minMarginPct'])if(k in b)out[k]=num(b[k],'margin',{max:90});
 if('equipment' in b){
  if(!Array.isArray(b.equipment)||b.equipment.length>30)throw httpError(400,'Invalid equipment list');
  out.equipment=b.equipment.map(e=>({name:str(e?.name,60,'Equipment name',true),costCents:num(e.costCents??0,'Equipment cost',{max:1e6,int:true})}));
 }
 if(out.minMarginPct>out.targetMarginPct)throw httpError(400,'Minimum margin can’t be above the target margin');
 await setPlain(env,'junk',out);(await import('./features.js')).resetFeatureCache();await audit(env.DB,user.id,'junk.settings','');
 return out;
}

// ---------- Vehicles & maintenance ----------
export async function listVehicles(env){
 return (await env.DB.prepare("SELECT v.*,(SELECT coalesce(sum(cost_cents),0) FROM vehicle_maintenance m WHERE m.vehicle_id=v.id AND m.date>=date('now','-365 days')) maintenance_12m_cents,(SELECT min(next_due_date) FROM vehicle_maintenance m WHERE m.vehicle_id=v.id AND m.next_due_date>=date('now','-30 days')) next_due FROM vehicles v ORDER BY v.active DESC,v.name").all()).results;
}
export async function saveVehicle(env,user,id,b){
 requireManager(user);
 const v={name:str(b?.name,80,'Name',true),kind:['truck','trailer','dump_truck','other'].includes(b.kind)?b.kind:'truck',cap_yd:num(b.capacity_cu_yd,'Capacity',{min:0.1,max:200,optional:true}),cap_lb:num(b.capacity_lb,'Payload',{min:1,max:200000,int:true,optional:true}),
  cpm:num(b.cost_per_mile_cents??0,'Cost per mile',{max:100000,int:true}),fixed:num(b.monthly_fixed_cents??0,'Monthly cost',{max:1e8,int:true}),active:b.active===false?0:1,notes:str(b.notes,500,'Notes')};
 const vals=[v.name,v.kind,v.cap_yd,v.cap_lb,v.cpm,v.fixed,v.active,v.notes];
 if(id){const r=await env.DB.prepare('UPDATE vehicles SET name=?,kind=?,capacity_cu_yd=?,capacity_lb=?,cost_per_mile_cents=?,monthly_fixed_cents=?,active=?,notes=? WHERE id=?').bind(...vals,id).run();if(!r.meta.changes)throw httpError(404,'Vehicle not found');}
 else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO vehicles(name,kind,capacity_cu_yd,capacity_lb,cost_per_mile_cents,monthly_fixed_cents,active,notes,id) VALUES (?,?,?,?,?,?,?,?,?)').bind(...vals,id).run();}
 return {id};
}
export async function listMaintenance(env,vehicleId){
 return (await env.DB.prepare('SELECT * FROM vehicle_maintenance WHERE vehicle_id=? ORDER BY date DESC LIMIT 100').bind(vehicleId).all()).results;
}
export async function addMaintenance(env,user,vehicleId,b){
 requireManager(user);
 if(!await env.DB.prepare('SELECT 1 FROM vehicles WHERE id=?').bind(vehicleId).first())throw httpError(404,'Vehicle not found');
 const date=typeof b?.date==='string'&&/^\d{4}-\d\d-\d\d$/.test(b.date)?b.date:null;if(!date)throw httpError(400,'Enter the date');
 const next=b.next_due_date?(/^\d{4}-\d\d-\d\d$/.test(b.next_due_date)?b.next_due_date:null):null;if(b.next_due_date&&!next)throw httpError(400,'Invalid next due date');
 const id=crypto.randomUUID();
 await env.DB.prepare('INSERT INTO vehicle_maintenance(id,vehicle_id,date,description,cost_cents,odometer,next_due_date,created_by) VALUES (?,?,?,?,?,?,?,?)')
  .bind(id,vehicleId,date,str(b.description,300,'Description',true),num(b.cost_cents??0,'Cost',{max:1e8,int:true}),num(b.odometer,'Odometer',{max:5e6,int:true,optional:true}),next,user.id).run();
 return {id};
}

// ---------- Item library ----------
// A starter list of common items with typical weights/volumes — added only when the owner clicks, and editable.
export const STARTER_ITEMS=[
 ['Sofa / couch','Furniture',150,1.5,0],['Loveseat','Furniture',100,1,0],['Recliner','Furniture',90,0.75,0],['Sectional (per piece)','Furniture',120,1.25,0],
 ['Mattress','Furniture',70,0.75,0],['Box spring','Furniture',40,0.5,0],['Dresser','Furniture',120,0.75,0],['Desk','Furniture',100,0.75,0],
 ['Dining table','Furniture',100,0.75,0],['Dining chair','Furniture',15,0.15,0],['Bookcase','Furniture',60,0.5,0],
 ['Refrigerator','Appliances',250,1,0],['Freezer','Appliances',200,1,0],['Washer','Appliances',150,0.5,0],['Dryer','Appliances',120,0.5,0],['Stove / range','Appliances',150,0.5,0],
 ['TV (flat screen)','Electronics',40,0.25,0],['Treadmill','Fitness',250,0.75,0],['Hot tub (cut up)','Outdoor',600,4,0],['Lawn mower','Outdoor',80,0.5,0],
 ['Tire','Other',25,0.1,0],['Trash / yard waste bag','Bags & boxes',20,0.1,0],['Box of books / papers','Bags & boxes',40,0.05,0],['Carpet (one room)','Construction',60,0.5,0],
 ['Construction debris (per cu yd)','Construction',500,1,0],['Upright piano','Furniture',500,1.5,0]];
export async function listItems(env,all){return (await env.DB.prepare(`SELECT * FROM item_library ${all?'':'WHERE active=1'} ORDER BY coalesce(category,'~'),name COLLATE NOCASE`).all()).results;}
export async function saveItem(env,user,id,b){
 requireManager(user);
 const vals=[str(b?.name,100,'Name',true),str(b.category,40,'Category'),num(b.weight_lb,'Weight',{max:100000}),num(b.volume_cu_yd,'Volume',{max:500}),num(b.surcharge_cents??0,'Surcharge',{max:1e7,int:true}),b.active===false?0:1];
 if(id){const r=await env.DB.prepare('UPDATE item_library SET name=?,category=?,weight_lb=?,volume_cu_yd=?,surcharge_cents=?,active=? WHERE id=?').bind(...vals,id).run();if(!r.meta.changes)throw httpError(404,'Item not found');}
 else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO item_library(name,category,weight_lb,volume_cu_yd,surcharge_cents,active,id) VALUES (?,?,?,?,?,?,?)').bind(...vals,id).run();}
 return {id};
}
export async function addStarterItems(env,user){
 requireManager(user);
 if((await env.DB.prepare('SELECT count(*) n FROM item_library').first()).n)throw httpError(409,'You already have items in the library');
 for(const [n,c,w,v,s] of STARTER_ITEMS)await env.DB.prepare('INSERT INTO item_library(id,name,category,weight_lb,volume_cu_yd,surcharge_cents) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),n,c,w,v,s).run();
 return {added:STARTER_ITEMS.length};
}

// ---------- Estimator ----------
// Pure calculation (tested separately). Money in cents.
export function calculate(i){
 const items=(i.items||[]).map(x=>({name:String(x.name||'Item').slice(0,100),quantity:Number(x.quantity)||0,weight_lb:Number(x.weight_lb)||0,volume_cu_yd:Number(x.volume_cu_yd)||0,surcharge_cents:Math.max(0,Math.round(Number(x.surcharge_cents)||0))})).filter(x=>x.quantity>0);
 const volume=Math.round((items.reduce((n,x)=>n+x.volume_cu_yd*x.quantity,0)+(Number(i.extraVolume)||0))*100)/100;
 const weight=Math.round(items.reduce((n,x)=>n+x.weight_lb*x.quantity,0)+(Number(i.extraWeight)||0));
 const cap=i.vehicle||{};
 const tripsBy={volume:cap.capacity_cu_yd?Math.ceil(volume/cap.capacity_cu_yd):0,weight:cap.capacity_lb?Math.ceil(weight/cap.capacity_lb):0};
 const trips=volume>0||weight>0?Math.max(1,tripsBy.volume,tripsBy.weight):0;
 const limitedBy=tripsBy.weight>tripsBy.volume?'weight':'volume';
 const loadPlan=Array.from({length:trips},(_,k)=>({trip:k+1,volume_cu_yd:Math.round(volume/trips*100)/100,weight_lb:Math.round(weight/trips)}));
 // Route: home base → job → dump (and back to the job for each extra load) → home base.
 // With the dump → home leg known: home→job + (2×loads − 1)×job↔dump + dump→home. Otherwise the older approximation.
 const back=Number(i.milesDumpToHome);
 const miles=Math.round((Number.isFinite(back)&&back>0&&trips
  ?(Number(i.milesToJob)||0)+(2*trips-1)*(Number(i.milesToDump)||0)+back
  :(Number(i.milesToJob)||0)*2+(Number(i.milesToDump)||0)*2*trips)*10)/10;
 const perMile=cap.cost_per_mile_cents||i.fuelCentsPerMile||0;
 const laborCents=Math.round((Number(i.crew)||0)*(Number(i.hours)||0)*(Number(i.wageCents)||0));
 const disposalCents=trips?Math.max(trips*(i.minDumpFeeCents||0),Math.round(weight/2000*(i.disposalCentsPerTon||0))):0;
 const travelCents=Math.round(miles*perMile);
 const surchargeCents=items.reduce((n,x)=>n+x.surcharge_cents*x.quantity,0);
 const otherCents=(Number(i.overheadCentsPerJob)||0)+(Number(i.equipmentCentsPerJob)||0);
 const costCents=laborCents+disposalCents+travelCents+surchargeCents+otherCents;
 const at=pct=>pct>=100?Infinity:Math.ceil(costCents/(1-pct/100));
 const round5=c=>Math.ceil(c/500)*500;
 const priceCents=costCents?round5(at(Number(i.targetMarginPct)||0)):0,minimumCents=costCents?round5(at(Number(i.minMarginPct)||0)):0;
 return {items,volume_cu_yd:volume,weight_lb:weight,trips,limitedBy,loadPlan,miles,laborCents,disposalCents,travelCents,surchargeCents,otherCents,costCents,priceCents,minimumCents,
  profitCents:priceCents-costCents,marginPct:priceCents?Math.round((priceCents-costCents)/priceCents*1000)/10:null};
}
// What past jobs say: real pounds per cubic yard and what similar-sized jobs were invoiced at.
async function history(env,volume){
 const rows=(await env.DB.prepare(`SELECT q.estimate,j.id,(SELECT coalesce(sum(weight_lb),0) FROM expenses e WHERE e.job_id=j.id) actual_lb,
   (SELECT coalesce(sum(i.total_cents),0) FROM invoices i WHERE i.job_id=j.id AND i.status IN ('sent','partial','paid')) invoiced
  ,j.title,j.scheduled_start FROM jobs j JOIN quotes q ON q.id=j.quote_id WHERE j.status='completed' AND q.estimate IS NOT NULL ORDER BY j.scheduled_start DESC LIMIT 300`).all()).results
  .map(r=>{let e={};try{e=JSON.parse(r.estimate);}catch{}return {id:r.id,title:r.title,date:r.scheduled_start,vol:e.result?.volume_cu_yd||0,estLb:e.result?.weight_lb||0,actualLb:r.actual_lb,invoiced:r.invoiced};}).filter(r=>r.vol>0);
 const weighed=rows.filter(r=>r.actualLb>0);
 const density=weighed.length>=3?Math.round(weighed.reduce((n,r)=>n+r.actualLb,0)/weighed.reduce((n,r)=>n+r.vol,0)):null;
 const similar=volume>0?rows.filter(r=>r.invoiced>0&&r.vol>=volume*0.65&&r.vol<=volume*1.35):[];
 const weightBias=weighed.length>=3?Math.round((weighed.reduce((n,r)=>n+r.actualLb,0)/Math.max(1,weighed.reduce((n,r)=>n+r.estLb,0))-1)*100):null;
 // The five past jobs closest in size, for a side-by-side look.
 const comparables=volume>0?rows.filter(r=>r.invoiced>0).sort((a,b)=>Math.abs(a.vol-volume)-Math.abs(b.vol-volume)).slice(0,5).map(r=>({id:r.id,title:r.title,date:r.date,volume_cu_yd:r.vol,actual_lb:r.actualLb||null,invoiced_cents:r.invoiced,per_yd_cents:Math.round(r.invoiced/r.vol)})):[];
 return {jobs:rows.length,weighedJobs:weighed.length,actualLbPerCuYd:density,estimateWeightBiasPct:weightBias,comparables,
  similar:similar.length?{count:similar.length,avgInvoicedCents:Math.round(similar.reduce((n,r)=>n+r.invoiced,0)/similar.length),minCents:Math.min(...similar.map(r=>r.invoiced)),maxCents:Math.max(...similar.map(r=>r.invoiced))}:null};
}
export async function estimateJob(env,user,b){
 requireManager(user);
 const s=await junkSettings(env);
 // A truck plus a trailer: capacities and per-mile costs add up.
 const ids=[...new Set((Array.isArray(b?.vehicleIds)?b.vehicleIds:b?.vehicleId?[b.vehicleId]:[]).filter(x=>typeof x==='string'))].slice(0,3);
 const vs=ids.length?(await env.DB.prepare(`SELECT * FROM vehicles WHERE id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all()).results.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id)):[];
 if(vs.length!==ids.length)throw httpError(400,'Unknown truck or trailer');
 const sum=k=>vs.some(v=>v[k])?vs.reduce((n,v)=>n+(v[k]||0),0):null;
 const vehicle=vs.length?{id:vs[0].id,name:vs.map(v=>v.name).join(' + '),capacity_cu_yd:sum('capacity_cu_yd'),capacity_lb:sum('capacity_lb'),cost_per_mile_cents:sum('cost_per_mile_cents')}:null;
 // Disposal facility rates override the default rates.
 const site=b?.siteId?await env.DB.prepare('SELECT * FROM disposal_sites WHERE id=?').bind(b.siteId).first():(await env.DB.prepare('SELECT * FROM disposal_sites WHERE is_default=1 AND active=1').first());
 if(b?.siteId&&!site)throw httpError(400,'Unknown disposal site');
 const chosen=(s.equipment||[]).filter(e=>(Array.isArray(b?.equipment)?b.equipment:[]).includes(e.name));
 const equipCents=chosen.reduce((n,e)=>n+e.costCents,0)+num(b?.equipmentCents??(chosen.length?0:s.equipmentCentsPerJob),'Equipment',{max:1e7,int:true});
 const input={crew:num(b?.crew??s.defaultCrew,'Crew size',{min:0,max:20}),hours:num(b?.hours??0,'Hours',{max:200}),wageCents:num(b?.wageCents??s.wageCents,'Wage',{max:100000,int:true}),
  items:Array.isArray(b?.items)?b.items.slice(0,200):[],extraVolume:num(b?.extraVolume??0,'Volume',{max:1000}),extraWeight:num(b?.extraWeight??0,'Weight',{max:500000}),
  milesToJob:num(b?.milesToJob??0,'Miles',{max:1000}),milesToDump:num(b?.milesToDump??site?.miles_from_shop??s.milesToDump,'Miles to dump',{max:1000}),milesDumpToHome:num(b?.milesDumpToHome??0,'Miles back',{max:1000}),
  disposalCentsPerTon:site?site.rate_per_ton_cents:s.disposalCentsPerTon,minDumpFeeCents:site?site.min_fee_cents:s.minDumpFeeCents,fuelCentsPerMile:s.fuelCentsPerMile,overheadCentsPerJob:s.overheadCentsPerJob,equipmentCentsPerJob:equipCents,
  equipmentItems:chosen.map(e=>e.name),site:site?{id:site.id,name:site.name}:null,vehicles:vs.map(v=>({id:v.id,name:v.name,kind:v.kind})),
  targetMarginPct:num(b?.targetMarginPct??s.targetMarginPct,'Margin',{max:90}),minMarginPct:s.minMarginPct,
  vehicle:vehicle?{id:vehicle.id,name:vehicle.name,capacity_cu_yd:vehicle.capacity_cu_yd,capacity_lb:vehicle.capacity_lb,cost_per_mile_cents:vehicle.cost_per_mile_cents}:null};
 const result=calculate(input);
 return {input,result,history:await history(env,result.volume_cu_yd),rates:s};
}
// Saves the estimate (and its items as the quote's inventory) on a quote, for estimated-vs-actual later.
export async function attachEstimate(env,user,quoteId,b){
 requireManager(user);
 const q=await env.DB.prepare('SELECT id FROM quotes WHERE id=?').bind(quoteId).first();if(!q)throw httpError(404,'Quote not found');
 const e=b?.estimate;if(!e?.input||!e?.result)throw httpError(400,'Missing estimate');
 const json=JSON.stringify({input:e.input,result:e.result,at:new Date().toISOString()});if(json.length>60000)throw httpError(400,'Estimate is too large');
 await env.DB.prepare('UPDATE quotes SET estimate=? WHERE id=?').bind(json,quoteId).run();
 await env.DB.prepare("DELETE FROM inventory_items WHERE parent_type='quote' AND parent_id=?").bind(quoteId).run();
 let pos=0;for(const it of e.result.items||[])await env.DB.prepare("INSERT INTO inventory_items(id,parent_type,parent_id,name,quantity,weight_lb,volume_cu_yd,position) VALUES (?,'quote',?,?,?,?,?,?)").bind(crypto.randomUUID(),quoteId,String(it.name).slice(0,100),it.quantity,it.weight_lb,it.volume_cu_yd,pos++).run();
 return {ok:true};
}

// ---------- Inventory ----------
async function parentOk(env,user,type,id){
 const t=type==='quote'?'quotes':type==='job'?'jobs':null;if(!t)throw httpError(400,'Invalid record');
 if(!await env.DB.prepare(`SELECT 1 FROM ${t} WHERE id=?`).bind(id).first())throw httpError(404,'Not found');
 if(levelOf(user)==='crew'&&(type!=='job'||!await env.DB.prepare('SELECT 1 FROM job_assignments WHERE job_id=? AND user_id=?').bind(id,user.id).first()))throw httpError(404,'Not found');
}
export async function getInventory(env,user,type,id){
 await parentOk(env,user,type,id);
 let rows=(await env.DB.prepare('SELECT * FROM inventory_items WHERE parent_type=? AND parent_id=? ORDER BY position,created_at').bind(type,id).all()).results;
 // A job starts from its quote's estimated inventory until the crew records what was actually there.
 let fromQuote=false;
 if(type==='job'&&!rows.length){const j=await env.DB.prepare('SELECT quote_id FROM jobs WHERE id=?').bind(id).first();if(j?.quote_id){rows=(await env.DB.prepare("SELECT * FROM inventory_items WHERE parent_type='quote' AND parent_id=? ORDER BY position").bind(j.quote_id).all()).results;fromQuote=rows.length>0;}}
 return {items:rows,fromQuote};
}
export async function saveInventory(env,user,type,id,b){
 await parentOk(env,user,type,id);
 const items=(Array.isArray(b?.items)?b.items:[]).slice(0,300).map((x,i)=>({name:str(x?.name,100,'Item name',true),quantity:num(x.quantity??1,'Quantity',{min:0.01,max:10000}),weight_lb:num(x.weight_lb,'Weight',{max:100000,optional:true}),volume_cu_yd:num(x.volume_cu_yd,'Volume',{max:500,optional:true}),
  disposition:['dump','donate','recycle','keep','resell'].includes(x.disposition)?x.disposition:'dump',position:i}));
 await env.DB.prepare('DELETE FROM inventory_items WHERE parent_type=? AND parent_id=?').bind(type,id).run();
 for(const x of items)await env.DB.prepare('INSERT INTO inventory_items(id,parent_type,parent_id,name,quantity,weight_lb,volume_cu_yd,disposition,position) VALUES (?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),type,id,x.name,x.quantity,x.weight_lb,x.volume_cu_yd,x.disposition,x.position).run();
 return getInventory(env,user,type,id);
}

// ---------- Job: vehicle and estimated vs actual ----------
export async function jobJunk(env,user,jobId){
 const j=await env.DB.prepare('SELECT j.id,j.vehicle_id,j.trailer_id,j.disposal_site_id,j.quote_id,q.estimate,v.name vehicle_name,t.name trailer_name,d.name site_name FROM jobs j LEFT JOIN quotes q ON q.id=j.quote_id LEFT JOIN vehicles v ON v.id=j.vehicle_id LEFT JOIN vehicles t ON t.id=j.trailer_id LEFT JOIN disposal_sites d ON d.id=j.disposal_site_id WHERE j.id=?').bind(jobId).first();
 if(!j)throw httpError(404,'Job not found');
 if(levelOf(user)==='crew'&&!await env.DB.prepare('SELECT 1 FROM job_assignments WHERE job_id=? AND user_id=?').bind(jobId,user.id).first())throw httpError(404,'Job not found');
 let est=null;try{est=j.estimate?JSON.parse(j.estimate):null;}catch{}
 const exp=await env.DB.prepare("SELECT coalesce(sum(weight_lb),0) lb,coalesce(sum(CASE WHEN lower(category) LIKE '%dump%' OR lower(category) LIKE '%dispos%' THEN amount_cents ELSE 0 END),0) disposal,count(CASE WHEN lower(category) LIKE '%dump%' OR lower(category) LIKE '%dispos%' THEN 1 END) tickets,(SELECT count(*) FROM expense_receipts r JOIN expenses x ON x.id=r.expense_id WHERE x.job_id=?) photos FROM expenses WHERE job_id=?").bind(jobId,jobId).first();
 const hrs=(await env.DB.prepare('SELECT coalesce(sum((julianday(ended_at)-julianday(started_at))*24),0) h FROM time_entries WHERE job_id=? AND ended_at IS NOT NULL').bind(jobId).first()).h;
 const r=est?.result,inp=est?.input;
 const manager=levelOf(user)!=='crew';
 const tickets=(await env.DB.prepare(`SELECT e.id,e.category,e.amount_cents,e.weight_lb,e.created_at,(r.expense_id IS NOT NULL) has_photo FROM expenses e LEFT JOIN expense_receipts r ON r.expense_id=e.id WHERE e.job_id=? AND ${DUMP} ORDER BY e.created_at`).bind(jobId).all()).results
  .map(t=>({id:t.id,weight_lb:t.weight_lb,created_at:t.created_at,has_photo:!!t.has_photo,...(manager?{amount_cents:t.amount_cents}:{})}));
 return {vehicleId:j.vehicle_id,vehicleName:j.vehicle_name,trailerId:j.trailer_id,trailerName:j.trailer_name,siteId:j.disposal_site_id,siteName:j.site_name,hasEstimate:!!r,tickets,
  estimated:r?{weight_lb:r.weight_lb,volume_cu_yd:r.volume_cu_yd,trips:r.trips,crewHours:Math.round((inp.crew||0)*(inp.hours||0)*10)/10,...(manager?{disposalCents:r.disposalCents,costCents:r.costCents}:{})}:null,
  actual:{weight_lb:exp.lb||null,dumpTickets:exp.tickets,ticketPhotos:exp.photos,crewHours:hrs?Math.round(hrs*10)/10:null,...(manager?{disposalCents:exp.disposal||null}:{})}};
}
export async function setJobVehicle(env,user,jobId,b){
 requireManager(user);
 const sets=[],vals=[];
 for(const [k,col,table] of [['vehicleId','vehicle_id','vehicles'],['trailerId','trailer_id','vehicles'],['siteId','disposal_site_id','disposal_sites']]){
  if(!(k in (b||{})))continue;
  const v=b[k]||null;
  if(v&&!await env.DB.prepare(`SELECT 1 FROM ${table} WHERE id=?`).bind(v).first())throw httpError(400,table==='vehicles'?'Unknown vehicle':'Unknown disposal site');
  sets.push(col+'=?');vals.push(v);
 }
 if(!sets.length)throw httpError(400,'Nothing to change');
 const r=await env.DB.prepare(`UPDATE jobs SET ${sets.join(',')} WHERE id=?`).bind(...vals,jobId).run();if(!r.meta.changes)throw httpError(404,'Job not found');
 return {ok:true};
}

// ---------- Disposal facilities ----------
export async function listSites(env,user){requireManager(user);return (await env.DB.prepare('SELECT * FROM disposal_sites ORDER BY active DESC,is_default DESC,name COLLATE NOCASE').all()).results;}
export async function saveSite(env,user,id,b){
 requireManager(user);
 const vals=[str(b?.name,80,'Name',true),str(b.address,300,'Address'),num(b.rate_per_ton_cents??0,'Rate per ton',{max:1e7,int:true}),num(b.min_fee_cents??0,'Minimum fee',{max:1e7,int:true}),num(b.miles_from_shop,'Miles',{max:1000,optional:true}),str(b.accepts,300,'Accepts'),b.is_default?1:0,b.active===false?0:1];
 // No mileage typed: work it out from the home base (free map lookup).
 if(vals[4]==null&&vals[1]){const {driveMiles,homeBase}=await import('./distance.js');const d=await driveMiles(env,await homeBase(env),vals[1]).catch(()=>null);if(d)vals[4]=d.miles;}
 if(vals[6])await env.DB.prepare('UPDATE disposal_sites SET is_default=0').run();
 if(id){const r=await env.DB.prepare('UPDATE disposal_sites SET name=?,address=?,rate_per_ton_cents=?,min_fee_cents=?,miles_from_shop=?,accepts=?,is_default=?,active=? WHERE id=?').bind(...vals,id).run();if(!r.meta.changes)throw httpError(404,'Site not found');}
 else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO disposal_sites(name,address,rate_per_ton_cents,min_fee_cents,miles_from_shop,accepts,is_default,active,id) VALUES (?,?,?,?,?,?,?,?,?)').bind(...vals,id).run();}
 await audit(env.DB,user.id,'disposal_site.saved',vals[0]);
 return {id};
}

// ---------- Dump-ticket / receipt photos ----------
const b64ToBytes=s=>{const bin=atob(s);const out=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out;};
async function expenseOk(env,user,expenseId){
 const e=await env.DB.prepare('SELECT id,job_id FROM expenses WHERE id=?').bind(expenseId).first();if(!e)throw httpError(404,'Expense not found');
 if(levelOf(user)==='crew'&&!await env.DB.prepare('SELECT 1 FROM job_assignments WHERE job_id=? AND user_id=?').bind(e.job_id,user.id).first())throw httpError(404,'Expense not found');
 return e;
}
export async function setReceipt(env,user,expenseId,b){
 const e=await expenseOk(env,user,expenseId);
 if(typeof b?.data!=='string'||b.data.length>1400000)throw httpError(413,'Photo is too large (max 1 MB after resizing)');
 const bytes=b64ToBytes(b.data);
 const type=bytes[0]===0xFF&&bytes[1]===0xD8?'image/jpeg':bytes[0]===0x89&&bytes[1]===0x50?'image/png':null;if(!type)throw httpError(400,'Use a JPEG or PNG photo');
 // With Google Drive storage on, the picture goes to the job's Drive folder and the database keeps an empty copy.
 const {saveJobFile,remove}=await import('./drive.js');
 const old=await env.DB.prepare('SELECT drive_id FROM expense_receipts WHERE expense_id=?').bind(expenseId).first();
 const driveId=await saveJobFile(env,e.job_id,{label:'Dump ticket',type,bytes});
 await env.DB.prepare("INSERT INTO expense_receipts(expense_id,content_type,size,data,drive_id,uploaded_by) VALUES (?,?,?,?,?,?) ON CONFLICT(expense_id) DO UPDATE SET content_type=excluded.content_type,size=excluded.size,data=excluded.data,drive_id=excluded.drive_id,uploaded_by=excluded.uploaded_by,created_at=datetime('now')").bind(expenseId,type,bytes.length,driveId?new Uint8Array(0):bytes,driveId,user.id).run();
 if(old?.drive_id&&old.drive_id!==driveId)await remove(env,old.drive_id);
 return {ok:true};
}
export async function getReceipt(env,user,expenseId){
 await expenseOk(env,user,expenseId);
 const r=await env.DB.prepare('SELECT content_type,data,drive_id FROM expense_receipts WHERE expense_id=?').bind(expenseId).first();if(!r)throw httpError(404,'No photo');
 const body=r.drive_id?await (await import('./drive.js')).download(env,r.drive_id).catch(()=>{throw httpError(404,'This picture is no longer in Google Drive');}):new Uint8Array(r.data);
 return new Response(body,{headers:{'Content-Type':r.content_type,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}});
}

// ---------- Reports ----------
export async function junkAccuracy(env,from,to){
 const rows=(await env.DB.prepare(`SELECT j.id,j.title,j.scheduled_start,q.estimate,
   (SELECT sum(e.weight_lb) FROM expenses e WHERE e.job_id=j.id) act_lb,
   (SELECT sum(e.amount_cents) FROM expenses e WHERE e.job_id=j.id AND ${DUMP}) act_disposal,
   (SELECT sum((julianday(t.ended_at)-julianday(t.started_at))*24) FROM time_entries t WHERE t.job_id=j.id AND t.ended_at IS NOT NULL) act_hours,
   (SELECT sum(i.total_cents) FROM invoices i WHERE i.job_id=j.id AND i.status IN ('sent','partial','paid')) invoiced
  FROM jobs j JOIN quotes q ON q.id=j.quote_id WHERE j.status='completed' AND q.estimate IS NOT NULL AND j.scheduled_start>=? AND j.scheduled_start<? ORDER BY j.scheduled_start`).bind(from,to).all()).results;
 return {rows:rows.map(r=>{let e={};try{e=JSON.parse(r.estimate);}catch{}const res=e.result||{},inp=e.input||{};
  const estH=Math.round((inp.crew||0)*(inp.hours||0)*10)/10;
  return {date:String(r.scheduled_start||'').slice(0,10),job:r.title,est_lb:res.weight_lb??null,act_lb:r.act_lb||null,weight_diff:r.act_lb&&res.weight_lb?Math.round((r.act_lb-res.weight_lb)/res.weight_lb*1000)/10:null,
   est_disposal:res.disposalCents??null,act_disposal:r.act_disposal||null,est_hours:estH||null,act_hours:r.act_hours?Math.round(r.act_hours*10)/10:null,est_price:res.priceCents??null,invoiced:r.invoiced||null};})};
}
export async function junkVehicleReport(env,from,to){
 const months=Math.max(0,(Date.parse(to)-Date.parse(from))/(30.44*86400000));
 const vs=(await env.DB.prepare('SELECT id,name,monthly_fixed_cents FROM vehicles').all()).results;
 const out=[];
 for(const v of vs){
  // A job done with a truck and a trailer counts for both; its revenue and costs are split between them.
  const j=await env.DB.prepare(`SELECT count(*) jobs,coalesce(sum((SELECT coalesce(sum(i.total_cents),0) FROM invoices i WHERE i.job_id=j.id AND i.status IN ('sent','partial','paid'))*1.0/(CASE WHEN j.vehicle_id IS NOT NULL AND j.trailer_id IS NOT NULL THEN 2 ELSE 1 END)),0) revenue,
    coalesce(sum((SELECT coalesce(sum(e.amount_cents),0) FROM expenses e WHERE e.job_id=j.id AND lower(e.category)<>'labor')*1.0/(CASE WHEN j.vehicle_id IS NOT NULL AND j.trailer_id IS NOT NULL THEN 2 ELSE 1 END)),0) direct FROM jobs j WHERE (j.vehicle_id=?1 OR j.trailer_id=?1) AND j.status='completed' AND j.scheduled_start>=?2 AND j.scheduled_start<?3`).bind(v.id,from,to).first();
  const m=(await env.DB.prepare('SELECT coalesce(sum(cost_cents),0) c FROM vehicle_maintenance WHERE vehicle_id=? AND date>=? AND date<?').bind(v.id,from.slice(0,10),to.slice(0,10)).first()).c;
  j.revenue=Math.round(j.revenue);j.direct=Math.round(j.direct);
  const fixed=Math.round(v.monthly_fixed_cents*months),profit=j.revenue-j.direct-m-fixed;
  out.push({vehicle:v.name,jobs:j.jobs,revenue:j.revenue,direct:j.direct,maintenance:m,fixed,profit,margin:j.revenue?Math.round(profit/j.revenue*1000)/10:null});
 }
 return out;
}
