import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {calculate} from '../src/junk.js';

const JPEG='/9j/'+Buffer.from('fake-jpeg-body').toString('base64');

test('calculator: trips by volume or weight, disposal minimum, travel, margins, minimum price',()=>{
 const base={crew:2,hours:3,wageCents:2000,disposalCentsPerTon:8000,minDumpFeeCents:4000,fuelCentsPerMile:50,overheadCentsPerJob:2000,targetMarginPct:50,minMarginPct:20,milesToJob:10,milesToDump:5,
  vehicle:{capacity_cu_yd:15,capacity_lb:4000,cost_per_mile_cents:0}};
 let r=calculate({...base,items:[{name:'Sofa',quantity:2,weight_lb:150,volume_cu_yd:1.5}]});
 assert.equal(r.volume_cu_yd,3);assert.equal(r.weight_lb,300);assert.equal(r.trips,1);
 assert.equal(r.laborCents,12000);
 assert.equal(r.disposalCents,4000,'minimum dump fee beats 0.15 t × $80');
 assert.equal(r.miles,30);assert.equal(r.travelCents,1500);
 assert.equal(r.costCents,12000+4000+1500+2000);
 assert.equal(r.priceCents,39000,'cost ÷ (1−50%), rounded up to $5');
 assert.equal(r.minimumCents,24500);
 assert.ok(r.minimumCents<r.priceCents);
 // Heavy load: weight limits trips, and per-ton disposal beats the minimum.
 r=calculate({...base,items:[{name:'Concrete',quantity:10,weight_lb:1000,volume_cu_yd:0.5}]});
 assert.equal(r.trips,3);assert.equal(r.limitedBy,'weight');
 assert.equal(r.disposalCents,40000,'5 t × $80');
 assert.equal(r.loadPlan.length,3);assert.equal(r.miles,10*2+5*2*3);
 // Big volume: volume limits trips; extra volume/weight added.
 r=calculate({...base,items:[],extraVolume:40,extraWeight:2000});
 assert.equal(r.trips,3);assert.equal(r.limitedBy,'volume');
 // Truck cost per mile overrides the fuel rate; empty estimate costs only overhead.
 r=calculate({...base,vehicle:{capacity_cu_yd:15,cost_per_mile_cents:100},extraVolume:5});
 assert.equal(r.travelCents,3000);
 r=calculate({...base,crew:0,items:[],milesToJob:0});
 assert.equal(r.trips,0);assert.equal(r.disposalCents,0);assert.equal(r.costCents,2000);
});

test('settings, trucks, maintenance and item library: owner/office only, validated',async()=>{
 const c=makeClient();await c.signIn();
 let s=(await c.call('junk/settings')).body;assert.equal(s.enabled,true);assert.equal(s.targetMarginPct,50);
 assert.equal((await c.call('junk/settings','POST',{targetMarginPct:10,minMarginPct:30})).status,400);
 s=(await c.call('junk/settings','POST',{disposalCentsPerTon:9000,minDumpFeeCents:3000,milesToDump:12})).body;
 assert.equal(s.disposalCentsPerTon,9000);assert.equal(s.milesToDump,12);
 assert.equal((await c.call('junk/vehicles','POST',{name:''})).status,400);
 const truck=(await c.call('junk/vehicles','POST',{name:'Box truck',kind:'truck',capacity_cu_yd:15,capacity_lb:5000,cost_per_mile_cents:70,monthly_fixed_cents:60000})).body.id;
 assert.equal((await c.call('junk/vehicles/'+truck+'/maintenance','POST',{date:'2026-11-01',description:'Oil change',cost_cents:8900,next_due_date:'2027-02-01'})).status,201);
 const v=(await c.call('junk/vehicles')).body;
 assert.equal(v[0].maintenance_12m_cents,8900);assert.equal(v[0].next_due,'2027-02-01');
 assert.equal((await c.call('junk/vehicles/'+truck,'PATCH',{name:'Box truck 1',capacity_cu_yd:16,active:false})).status,200);
 assert.equal((await c.call('junk/vehicles')).body[0].active,0);
 assert.equal((await c.call('junk/items/starter','POST',{})).status,201);
 assert.equal((await c.call('junk/items/starter','POST',{})).status,409,'only into an empty library');
 const items=(await c.call('junk/items')).body;assert.ok(items.length>20);
 const sofa=items.find(i=>i.name==='Sofa / couch');
 await c.call('junk/items/'+sofa.id,'PATCH',{name:'Sofa / couch',category:'Furniture',weight_lb:175,volume_cu_yd:1.5,active:false});
 assert.ok(!(await c.call('junk/items')).body.some(i=>i.id===sofa.id),'inactive items hidden');
 assert.ok((await c.call('junk/items?all=1')).body.some(i=>i.id===sofa.id&&i.weight_lb===175));
 // Crew: read-only enabled flag and items, nothing else.
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.deepEqual((await cc.call('junk/settings')).body,{enabled:true});
 assert.equal((await cc.call('junk/items')).status,200);
 for(const [p,m] of [['junk/settings','POST'],['junk/vehicles','GET'],['junk/vehicles','POST'],['junk/estimate','POST'],['reports/accuracy?from=2026-01-01&to=2026-12-31','GET']])assert.equal((await cc.call(p,m,m==='POST'?{}:undefined)).status,403,p);
 // Office can manage trucks but not the owner's rates.
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('junk/settings','POST',{targetMarginPct:40})).status,403);
 assert.equal((await oc.call('junk/vehicles','POST',{name:'Trailer',kind:'trailer',capacity_cu_yd:10})).status,201);
});

test('estimate → quote keeps the estimate and inventory; the job inherits it; estimated vs actual; dump-ticket photos',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('junk/settings','POST',{disposalCentsPerTon:8000,minDumpFeeCents:4000});
 const truck=(await c.call('junk/vehicles','POST',{name:'Box truck',capacity_cu_yd:15,capacity_lb:4000,cost_per_mile_cents:60,monthly_fixed_cents:30000})).body.id;
 const est=(await c.call('junk/estimate','POST',{vehicleId:truck,crew:2,hours:2,milesToJob:8,items:[{name:'Sofa',quantity:1,weight_lb:150,volume_cu_yd:1.5},{name:'Fridge',quantity:1,weight_lb:250,volume_cu_yd:1,surcharge_cents:2500}]})).body;
 assert.equal(est.result.weight_lb,400);assert.equal(est.result.trips,1);assert.equal(est.input.vehicle.name,'Box truck');
 assert.equal(est.result.surchargeCents,2500);assert.ok(est.result.priceCents>est.result.minimumCents);
 assert.equal(est.history.jobs,0);assert.equal(est.history.actualLbPerCuYd,null);
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:est.result.priceCents,estimated_cost_cents:est.result.costCents})).body.id;
 assert.equal((await c.call('quotes/'+q+'/estimate','POST',{estimate:est})).status,200);
 assert.deepEqual((await c.call('inventory/quote/'+q)).body.items.map(i=>i.name),['Sofa','Fridge']);
 const job=(await c.call('jobs','POST',{customer_id:cust,quote_id:q,title:'Garage cleanout',status:'scheduled',scheduled_start:new Date(Date.now()-86400000).toISOString()})).body.id;
 let inv=(await c.call('inventory/job/'+job)).body;
 assert.equal(inv.fromQuote,true);assert.equal(inv.items.length,2);
 assert.equal((await c.call('jobs/'+job+'/vehicle','POST',{vehicleId:truck})).status,200);
 assert.equal((await c.call('jobs/'+job+'/vehicle','POST',{vehicleId:'00000000-0000-0000-0000-000000000000'})).status,400);
 // Crew on the job: records what was really there, adds a dump ticket with a photo.
 const carl=(await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 await c.call('jobs/'+job+'/crew','POST',{userIds:[carl]});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 inv=(await cc.call('inventory/job/'+job,'POST',{items:[{name:'Sofa',quantity:1,disposition:'donate'},{name:'Fridge',quantity:1,disposition:'recycle'},{name:'Boxes',quantity:6,weight_lb:30,disposition:'dump'}]})).body;
 assert.equal(inv.fromQuote,false);assert.deepEqual(inv.items.map(i=>i.disposition),['donate','recycle','dump']);
 assert.equal((await cc.call('inventory/quote/'+q)).status,403,'crew can’t open quotes');
 const ticket=(await cc.call('crew/jobs/'+job+'/expenses','POST',{category:'Dump / disposal fees',amount_cents:5200,weight_lb:640})).body.id;
 assert.equal((await cc.call('expenses/'+ticket+'/receipt','POST',{data:Buffer.from('not an image').toString('base64')})).status,400);
 assert.equal((await cc.call('expenses/'+ticket+'/receipt','POST',{data:JPEG})).status,200);
 const photo=await cc.raw('/api/expenses/'+ticket+'/receipt');
 assert.equal(photo.status,200);assert.equal(photo.headers.get('content-type'),'image/jpeg');
 let jj=(await cc.call('jobs/'+job+'/junk')).body;
 assert.equal(jj.vehicleName,'Box truck');assert.equal(jj.tickets.length,1);assert.equal(jj.tickets[0].has_photo,true);
 assert.equal(jj.tickets[0].amount_cents,undefined,'crew don’t see money');assert.equal(jj.estimated.disposalCents,undefined);
 assert.equal(jj.estimated.weight_lb,400);assert.equal(jj.actual.weight_lb,640);
 // Another crew member not on the job sees nothing.
 await c.call('users','POST',{username:'dan',password:'crew-password-123456',role:'member',access:'crew'});
 const dc=makeClient();Object.assign(dc.env,c.env);await dc.signIn('dan','crew-password-123456');
 assert.equal((await dc.call('jobs/'+job+'/junk')).status,404);assert.equal((await dc.call('inventory/job/'+job)).status,404);
 assert.equal((await dc.raw('/api/expenses/'+ticket+'/receipt')).status,404);
 jj=(await c.call('jobs/'+job+'/junk')).body;
 assert.equal(jj.actual.disposalCents,5200);assert.equal(jj.estimated.disposalCents,est.result.disposalCents);
 // Completed + invoiced: shows in the accuracy and truck reports and teaches the estimator.
 await c.call('jobs/'+job,'PATCH',{status:'completed'});
 await c.env.DB.prepare("INSERT INTO invoices(id,job_id,total_cents,status) VALUES (?,?,?,'sent')").bind(crypto.randomUUID(),job,est.result.priceCents).run();
 const from=new Date(Date.now()-30*86400000).toISOString(),to=new Date(Date.now()+86400000).toISOString();
 const acc=(await c.call('reports/accuracy?from='+from+'&to='+to)).body;
 assert.equal(acc.rows.length,1);assert.equal(acc.rows[0].est_lb,400);assert.equal(acc.rows[0].act_lb,640);assert.equal(acc.rows[0].weight_diff,60);
 const veh=(await c.call('reports/vehicles?from='+from+'&to='+to)).body;
 const row=veh.rows.find(r=>r.vehicle==='Box truck');
 assert.equal(row.jobs,1);assert.equal(row.direct,52);assert.ok(row.fixed>0);
 const csv=await c.raw('/api/reports/vehicles.csv?from='+from+'&to='+to);assert.equal(csv.status,200);
 const hist=(await c.call('junk/estimate','POST',{crew:2,hours:2,extraVolume:2.5})).body.history;
 assert.equal(hist.jobs,1);assert.equal(hist.weighedJobs,1);
 assert.equal(hist.actualLbPerCuYd,null,'needs at least 3 weighed jobs before suggesting a density');
 assert.equal(hist.similar.count,1);
});
