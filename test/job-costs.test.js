// Job costs on the job page: up to 5 dump costs; labor from timesheets kept as one cost; mileage marked as such.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('dump costs: up to 5 per job; other costs unaffected',async()=>{
 const c=makeClient();await c.signIn();
 const cu=(await c.call('customers','POST',{name:'Jo'})).body.id,job=(await c.call('jobs','POST',{customer_id:cu,title:'Garage'})).body.id;
 for(let i=0;i<5;i++)assert.equal((await c.call('expenses','POST',{job_id:job,category:'Dump / disposal fees',amount_cents:1000+i,weight_lb:500})).status,201);
 const r=await c.call('expenses','POST',{job_id:job,category:'Dump / disposal fees',amount_cents:999});
 assert.equal(r.status,400);assert.match(r.body.error,/up to 5 dump costs/);
 assert.equal((await c.call('expenses','POST',{job_id:job,category:'Other: Supplies',amount_cents:500})).status,201);
 const ex=(await c.call('expenses?job_id='+job)).body;assert.equal(ex.length,6);assert.equal(ex.find(e=>e.category==='Other: Supplies').source,null);
});

test('labor from timesheets: hours × rate added as one Labor cost, updated when time changes; owners only',async()=>{
 const c=makeClient();await c.signIn();const db=c.env.DB;
 const cu=(await c.call('customers','POST',{name:'Jo'})).body.id,job=(await c.call('jobs','POST',{customer_id:cu,title:'Garage'})).body.id;
 let l=(await c.call('jobs/'+job+'/labor-cost')).body;assert.equal(l.minutes,0);assert.equal(l.saved,null);
 assert.equal((await c.call('jobs/'+job+'/labor-cost','POST',{})).status,400,'nothing logged yet');
 await c.call('users','POST',{username:'zach',password:'crew-password-123456',role:'member',access:'crew'});
 const zach=(await db.prepare("SELECT id FROM users WHERE username='zach'").first()).id;
 await db.prepare('UPDATE users SET hourly_rate_cents=2000 WHERE id=?').bind(zach).run();
 await db.prepare("INSERT INTO time_entries(id,user_id,job_id,started_at,ended_at) VALUES ('t1',?,?,'2026-11-30T14:00:00.000Z','2026-11-30T17:00:00.000Z')").bind(zach,job).run();
 l=(await c.call('jobs/'+job+'/labor-cost')).body;assert.equal(l.minutes,180);assert.equal(l.costCents,6000);
 let s=(await c.call('jobs/'+job+'/labor-cost','POST',{})).body;assert.equal(s.saved.amountCents,6000);
 // More time logged → saving updates the same cost.
 await db.prepare("INSERT INTO time_entries(id,user_id,job_id,started_at,ended_at) VALUES ('t2',?,?,'2026-11-30T18:00:00.000Z','2026-11-30T19:30:00.000Z')").bind(zach,job).run();
 s=(await c.call('jobs/'+job+'/labor-cost','POST',{})).body;assert.equal(s.costCents,9000);
 const ex=(await c.call('expenses?job_id='+job)).body;
 assert.deepEqual(ex.map(e=>[e.category,e.amount_cents,e.source]),[['Labor',9000,'labor']]);
 // Office and crew can't see pay-based labor cost.
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('jobs/'+job+'/labor-cost')).status,403);
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('zach','crew-password-123456');
 assert.equal((await cc.call('jobs/'+job+'/labor-cost','POST',{})).status,403);
});

test('time on a job: pick workers, start/end or hours & minutes; the Labor cost follows automatically',async()=>{
 const c=makeClient();await c.signIn();const db=c.env.DB;
 const cu=(await c.call('customers','POST',{name:'Jo'})).body.id,job=(await c.call('jobs','POST',{customer_id:cu,title:'Garage'})).body.id;
 for(const [u,rate] of [['ethan',2000],['zach',1500]]){await c.call('users','POST',{username:u,password:'crew-password-123456',role:'member',access:'crew'});await db.prepare('UPDATE users SET hourly_rate_cents=? WHERE username=?').bind(rate,u).run();}
 const id=async u=>(await db.prepare('SELECT id FROM users WHERE username=?').bind(u).first()).id;
 const [ethan,zach]=[await id('ethan'),await id('zach')];
 const labor=async()=>(await db.prepare("SELECT amount_cents a FROM expenses WHERE job_id=? AND source='labor'").bind(job).first())?.a??null;
 // Start & end for two workers: 2 hours each.
 let r=await c.call('jobs/'+job+'/time','POST',{userIds:[ethan,zach],startedAt:'2026-11-20T14:00:00.000Z',endedAt:'2026-11-20T16:00:00.000Z'});
 assert.equal(r.status,201);assert.equal(r.body.added,2);
 assert.equal(await labor(),4000+3000);
 // Hours & minutes: 1h30 for Ethan the same day — placed after his existing time instead of clashing.
 r=await c.call('jobs/'+job+'/time','POST',{userIds:[ethan],minutes:90,startedAt:'2026-11-20T14:00:00.000Z'});
 assert.equal(r.status,201);assert.equal(r.body.minutes,2*120+90);
 assert.equal(await labor(),7000+3000);
 const t=(await c.call('jobs/'+job+'/time')).body;
 assert.equal(t.entries.length,3);assert.equal(t.costCents,10000);assert.equal(t.laborCostCents,10000);
 assert.ok(t.members.some(m=>m.name==='ethan'&&m.hasRate));
 // Edit (Zach worked 3h) and remove (Ethan's extra time): Labor follows.
 const z=t.entries.find(e=>e.userId===zach);
 assert.equal((await c.call('time/entries/'+z.id,'PATCH',{startedAt:'2026-11-20T14:00:00.000Z',endedAt:'2026-11-20T17:00:00.000Z'})).status,200);
 assert.equal(await labor(),4000+4500+3000);
 const extra=t.entries.find(e=>e.userId===ethan&&e.minutes===90);
 await c.call('time/entries/'+extra.id+'/delete','POST',{});
 assert.equal(await labor(),4000+4500);
 // All time removed → no Labor cost.
 for(const e of (await c.call('jobs/'+job+'/time')).body.entries)await c.call('time/entries/'+e.id+'/delete','POST',{});
 assert.equal(await labor(),null);
 // Bad input.
 assert.equal((await c.call('jobs/'+job+'/time','POST',{userIds:[],minutes:30,startedAt:'2026-11-20T14:00:00.000Z'})).status,400);
 assert.equal((await c.call('jobs/'+job+'/time','POST',{userIds:[ethan],minutes:0,startedAt:'2026-11-20T14:00:00.000Z'})).status,400);
 // Crew can't use the job time tool.
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('ethan','crew-password-123456');
 assert.equal((await cc.call('jobs/'+job+'/time')).status,403);
});
