// Job mileage route: defaults, miles per leg, cost at $1/mile saved as the job's "Fuel & mileage" cost. Maps faked.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const PLACES={'160 crescent':[43.0884,-77.4183],'846 macedon':[43.0724,-77.3170],'393 high':[43.0990,-77.4200],'14 elm':[43.1301,-77.4752]};
function fakeMaps(){
 globalThis.fetch=async url=>{const u=new URL(String(url));
  if(u.hostname==='photon.komoot.io'){const q=u.searchParams.get('q').toLowerCase();const k=Object.keys(PLACES).find(k=>q.startsWith(k));return Response.json({features:k?[{geometry:{coordinates:[PLACES[k][1],PLACES[k][0]]}}]:[]});}
  if(u.hostname==='router.project-osrm.org'){const [[lon1,lat1],[lon2,lat2]]=u.pathname.split('/').pop().split(';').map(x=>x.split(',').map(Number));
   const d=Math.hypot((lat2-lat1)*69,(lon2-lon1)*51)*1.25;return Response.json({routes:[{distance:d*1609.344,duration:d/35*3600}]});}
  throw new Error('unexpected '+url);};
}
async function jobAt(c,address){
 const cust=(await c.call('customers','POST',{name:'Adam Paulson'})).body.id;
 const prop=(await c.call('properties','POST',{customer_id:cust,address})).body.id;
 return (await c.call('jobs','POST',{customer_id:cust,property_id:prop,title:'Junk Removal'})).body.id;
}

test('mileage: route starts home base → job → Alpco → home base; miles per leg; saved as a $1/mile job cost, updated on resave',async()=>{
 const c=makeClient();await c.signIn();fakeMaps();
 const job=await jobAt(c,'393 High St Ext, Fairport, NY 14450');
 const r=(await c.call('jobs/'+job+'/route')).body;
 assert.deepEqual(r.stops.map(s=>s.address),['160 Crescent Rd, Fairport, NY 14450','393 High St Ext, Fairport, NY 14450','846 Macedon Center Rd, Macedon, NY 14502','160 Crescent Rd, Fairport, NY 14450']);
 assert.equal(r.stops[2].label,'Alpco (dump)','Alpco is a known dump site');
 assert.ok(r.places.some(p=>p.label==='Home base')&&r.places.some(p=>p.label==='This job'));
 assert.equal(r.rateCents,100);assert.equal(r.saved,null);
 const p=(await c.call('jobs/'+job+'/route/preview','POST',{stops:r.stops})).body;
 assert.equal(p.legs.length,3);assert.ok(p.complete);assert.ok(p.miles>5,'miles: '+p.miles);assert.equal(p.costCents,Math.round(p.miles*100));
 assert.equal((await c.call('expenses?job_id='+job)).body.length,0,'preview saves nothing');
 const s=(await c.call('jobs/'+job+'/route','POST',{stops:r.stops})).body;
 let ex=(await c.call('expenses?job_id='+job)).body;
 assert.deepEqual(ex.map(e=>[e.category,e.amount_cents]),[['Fuel & mileage',s.costCents]]);
 assert.equal(ex[0].source,'mileage','marked as coming from the Mileage section');
 // Add a stop (another drop-off), save again: same cost updated, not a second one.
 const more=[...r.stops.slice(0,2),{label:null,address:'14 Elm St, Penfield, NY 14526'},...r.stops.slice(2)];
 const s2=(await c.call('jobs/'+job+'/route','POST',{stops:more})).body;
 assert.ok(s2.miles>s.miles);
 ex=(await c.call('expenses?job_id='+job)).body;
 assert.deepEqual(ex.map(e=>[e.category,e.amount_cents]),[['Fuel & mileage',s2.costCents]]);
 const again=(await c.call('jobs/'+job+'/route')).body;
 assert.equal(again.stops.length,5);assert.equal(again.saved.miles,s2.miles);assert.equal(again.saved.costCents,s2.costCents);
 // Removing the cost by hand: the route stays, saving adds the cost back.
 await c.call('expenses/'+ex[0].id+'/delete','POST',{});
 assert.equal((await c.call('jobs/'+job+'/route')).body.saved.costCents,null);
 await c.call('jobs/'+job+'/route','POST',{stops:more});
 assert.equal((await c.call('expenses?job_id='+job)).body.length,1);
 // Deleting the job removes its route.
 assert.equal((await c.call('jobs/'+job+'/delete','POST',{})).status,200);
 assert.equal((await c.env.DB.prepare('SELECT count(*) n FROM job_routes').first()).n,0);
});

test('mileage: an address that can’t be found isn’t saved; bad input refused; crew can’t use it',async()=>{
 const c=makeClient();await c.signIn();fakeMaps();
 const job=await jobAt(c,'393 High St Ext, Fairport, NY 14450');
 const stops=[{address:'160 Crescent Rd, Fairport, NY 14450'},{address:'Nowhere Lane, Atlantis'}];
 const p=(await c.call('jobs/'+job+'/route/preview','POST',{stops})).body;
 assert.equal(p.complete,false);assert.match(p.problem,/Couldn’t find a route/);
 assert.equal((await c.call('jobs/'+job+'/route','POST',{stops})).status,400);
 assert.equal((await c.call('expenses?job_id='+job)).body.length,0);
 assert.equal((await c.call('jobs/'+job+'/route','POST',{stops:[{address:'x'}]})).status,400);
 assert.equal((await c.call('jobs/nope/route')).status,404);
 await c.call('users','POST',{username:'carlcrew',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carlcrew','crew-password-123456');
 assert.equal((await cc.call('jobs/'+job+'/route')).status,403);
});
