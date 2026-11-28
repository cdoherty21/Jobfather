import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const J=encodeURIComponent;

test('estimator: truck + trailer capacity, disposal site rates, equipment list, comparable jobs',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('junk/settings','POST',{disposalCentsPerTon:8000,minDumpFeeCents:3000,equipment:[{name:'Appliance dolly',costCents:1500},{name:'Rented dumpster',costCents:25000}]});
 const truck=(await c.call('junk/vehicles','POST',{name:'Box truck',kind:'truck',capacity_cu_yd:15,capacity_lb:4000,cost_per_mile_cents:60})).body.id;
 const trailer=(await c.call('junk/vehicles','POST',{name:'Dump trailer',kind:'trailer',capacity_cu_yd:10,capacity_lb:6000,cost_per_mile_cents:20})).body.id;
 const site=(await c.call('junk/sites','POST',{name:'Mill Seat Landfill',rate_per_ton_cents:6500,min_fee_cents:5000,miles_from_shop:22,is_default:true})).body.id;
 await c.call('junk/sites','POST',{name:'Transfer station',rate_per_ton_cents:9500,min_fee_cents:2000});
 const est=async b=>(await c.call('junk/estimate','POST',{crew:2,hours:3,extraVolume:24,extraWeight:6000,...b})).body;
 let e=await est({vehicleIds:[truck]});
 assert.equal(e.result.trips,2,'24 yd in a 15 yd truck');assert.equal(e.input.site.name,'Mill Seat Landfill','default site used');assert.equal(e.input.milesToDump,22);
 assert.equal(e.result.disposalCents,Math.max(2*5000,Math.round(3*6500)),'site rates, not the default rates');
 e=await est({vehicleIds:[truck,trailer]});
 assert.equal(e.input.vehicle.name,'Box truck + Dump trailer');assert.equal(e.result.trips,1,'25 yd combined');assert.equal(e.input.vehicle.cost_per_mile_cents,80);
 e=await est({vehicleIds:[truck],equipment:['Appliance dolly','Not on the list']});
 assert.deepEqual(e.input.equipmentItems,['Appliance dolly']);assert.equal(e.result.otherCents,e.rates.overheadCentsPerJob+1500);
 assert.equal((await c.call('junk/estimate','POST',{vehicleIds:['00000000-0000-0000-0000-000000000000']})).status,400);
 assert.equal((await c.call('junk/sites','POST',{name:''})).status,400);
 assert.equal((await c.call('junk/sites')).body.filter(x=>x.is_default).length,1,'only one default');
 // Comparable past jobs.
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 for(const [vol,price] of [[10,40000],[20,70000],[30,95000]]){
  const ee=await est({extraVolume:vol,extraWeight:0});
  const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:price})).body.id;
  await c.call('quotes/'+q+'/estimate','POST',{estimate:ee});await c.call('quotes/'+q,'PATCH',{status:'approved'});
  const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:vol+' yd job'})).body.id;
  await c.call('jobs/'+J(job),'PATCH',{status:'completed',scheduled_start:new Date(Date.now()-86400000).toISOString()});
  const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});
 }
 const h=(await est({extraVolume:19,extraWeight:0})).history;
 assert.deepEqual(h.comparables.map(x=>x.title),['20 yd job','10 yd job','30 yd job']);assert.equal(h.comparables[0].per_yd_cents,3500);
});

test('jobs: truck + trailer + disposal site; truck report splits a shared job between them',async()=>{
 const c=makeClient();await c.signIn();
 const truck=(await c.call('junk/vehicles','POST',{name:'Box truck',kind:'truck',capacity_cu_yd:15})).body.id;
 const trailer=(await c.call('junk/vehicles','POST',{name:'Trailer',kind:'trailer',capacity_cu_yd:10})).body.id;
 const site=(await c.call('junk/sites','POST',{name:'Landfill',rate_per_ton_cents:6500})).body.id;
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Estate cleanout',status:'completed',scheduled_start:new Date(Date.now()-86400000).toISOString()})).body.id;
 assert.equal((await c.call('jobs/'+J(job)+'/vehicle','POST',{vehicleId:truck,trailerId:trailer,siteId:site})).status,200);
 const d=(await c.call('jobs/'+J(job)+'/junk')).body;
 assert.deepEqual([d.vehicleName,d.trailerName,d.siteName],['Box truck','Trailer','Landfill']);
 assert.equal((await c.call('jobs/'+J(job)+'/vehicle','POST',{trailerId:truck+'x'})).status,400);
 assert.equal((await c.call('jobs/'+J(job)+'/vehicle','POST',{})).status,400);
 await c.env.DB.prepare("INSERT INTO invoices(id,job_id,total_cents,status) VALUES (?,?,80000,'sent')").bind(crypto.randomUUID(),job).run();
 const from=new Date(Date.now()-30*86400000).toISOString(),to=new Date(Date.now()+86400000).toISOString();
 const rows=(await c.call('reports/vehicles?from='+J(from)+'&to='+J(to))).body.rows;
 assert.equal(rows.find(r=>r.vehicle==='Box truck').revenue,400);assert.equal(rows.find(r=>r.vehicle==='Trailer').revenue,400);
});

test('client record: lifetime numbers, payments, photos and internal notes; job instructions reach the crew',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const ref=(await c.call('customers','POST',{name:'Neighbor Ned'})).body.id;
 await c.call('customers/'+ref+'/preferences','POST',{referred_by:cust});
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:30000})).body.id;await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Garage'})).body.id;
 await c.call('jobs/'+J(job),'PATCH',{status:'completed',scheduled_start:new Date(Date.now()-86400000).toISOString(),instructions:'Gate code 4412. Leave the red bike.'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:20000,provider:'check',key:'client360-pay-01'});
 const s=(await c.call('customers/'+cust+'/summary')).body;
 assert.deepEqual([s.invoiced,s.paid,s.balance,s.jobs_done,s.averageJobCents,s.referrals],[30000,20000,10000,1,30000,1]);
 assert.equal(s.payments.length,1);
 assert.equal((await c.call('customers/'+cust+'/notes','POST',{notes:'  Prefers texts after 5pm  '})).body.notes,'Prefers texts after 5pm');
 assert.equal((await c.call('customers/'+cust+'/summary')).body.notes,'Prefers texts after 5pm');
 // Crew see instructions on their own job, but not client records.
 const carl=(await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 await c.call('jobs/'+J(job)+'/crew','POST',{userIds:[carl]});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('crew/jobs/'+J(job))).body.instructions,'Gate code 4412. Leave the red bike.');
 assert.equal((await cc.call('customers/'+cust+'/summary')).status,403);assert.equal((await cc.call('customers/'+cust+'/notes','POST',{notes:'x'})).status,403);
 assert.equal((await cc.call('junk/sites')).status,403);
});
