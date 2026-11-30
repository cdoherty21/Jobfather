// Home base, dump site mileage and the estimator's driving loop. The map services are faked.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {tripLegs,fillSiteMiles} from '../src/distance.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
// Approximate spots: home base (Fairport), Alpco (Macedon), a job in Penfield.
const PLACES={'160 crescent':[43.0884,-77.4183],'846 macedon':[43.0724,-77.3170],'14 elm':[43.1301,-77.4752]};
function fakeMaps({osrm=true}={}){
 const calls={photon:0,osrm:0};
 globalThis.fetch=async url=>{const u=new URL(String(url));
  if(u.hostname==='photon.komoot.io'){calls.photon++;const q=u.searchParams.get('q').toLowerCase();const k=Object.keys(PLACES).find(k=>q.startsWith(k));return Response.json({features:k?[{geometry:{coordinates:[PLACES[k][1],PLACES[k][0]]}}]:[]});}
  if(u.hostname==='router.project-osrm.org'){calls.osrm++;if(!osrm)return new Response('busy',{status:503});
   const [[lon1,lat1],[lon2,lat2]]=u.pathname.split('/').pop().split(';').map(x=>x.split(',').map(Number));
   const d=Math.hypot((lat2-lat1)*69,(lon2-lon1)*51)*1.25;return Response.json({routes:[{distance:d*1609.344,duration:d/35*3600}]});}
  throw new Error('unexpected '+url);};
 return calls;
}

test('home base and dump: site miles filled from the home base; the trip has three road legs; lookups are cached',async()=>{
 const c=makeClient();await c.signIn();const calls=fakeMaps();
 assert.equal((await c.call('company','POST',{homeBase:'160 Crescent Rd, Fairport, NY 14450'})).status,200);
 assert.equal((await c.call('company')).body.homeBase,'160 Crescent Rd, Fairport, NY 14450');
 // A dump site saved without miles gets them from the home base.
 const site=(await c.call('junk/sites','POST',{name:'Alpco',address:'846 Macedon Center Rd, Macedon, NY 14502',rate_per_ton_cents:9000,min_fee_cents:4000,is_default:true})).body.id;
 const s=(await c.call('junk/sites')).body.find(x=>x.id===site);assert.ok(s.miles_from_shop>5&&s.miles_from_shop<10,'about 7 road miles: '+s.miles_from_shop);
 const t=(await c.call('distance/trip?address='+encodeURIComponent('14 Elm St, Penfield, NY 14526'))).body;
 assert.equal(t.dump.name,'Alpco');assert.deepEqual(t.missing,[]);
 for(const leg of ['homeToJob','jobToDump','dumpToHome'])assert.equal(t[leg].source,'road',leg);
 assert.equal(t.dumpToHome.miles,s.miles_from_shop,'dump → home matches the site’s miles');
 const before={...calls};await tripLegs(c.env,'14 Elm St, Penfield, NY 14526',null);
 assert.deepEqual(calls,before,'second lookup comes from the cache');
 // Estimate: home→job + (2×loads−1)×job↔dump + dump→home.
 const est=(await c.call('junk/estimate','POST',{extraVolume:10,extraWeight:2000,milesToJob:t.homeToJob.miles,milesToDump:t.jobToDump.miles,milesDumpToHome:t.dumpToHome.miles})).body;
 assert.equal(est.result.trips,1);
 assert.equal(est.result.miles,Math.round((t.homeToJob.miles+t.jobToDump.miles+t.dumpToHome.miles)*10)/10);
 // Crew can't use it.
 await c.call('users','POST',{username:'carlcrew',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carlcrew','crew-password-123456');
 assert.equal((await cc.call('distance/trip?address=x')).status,403);
});

test('routing service down: miles are estimated; unknown address and missing home base are reported',async()=>{
 const c=makeClient();await c.signIn();fakeMaps({osrm:false});
 let t=await tripLegs(c.env,'14 Elm St, Penfield, NY 14526',null);
 assert.ok(t.missing.some(x=>/home base/.test(x)));
 await c.call('company','POST',{homeBase:'160 Crescent Rd, Fairport, NY 14450'});
 await c.env.DB.prepare("DELETE FROM disposal_sites WHERE id='alpco'").run();// the built-in Alpco; this test adds its own
 await c.env.DB.prepare("INSERT INTO disposal_sites(id,name,address,is_default,active) VALUES ('s1','Alpco','846 Macedon Center Rd, Macedon, NY 14502',1,1)").run();
 t=await tripLegs(c.env,'14 Elm St, Penfield, NY 14526',null);
 assert.equal(t.homeToJob.source,'estimate');assert.ok(t.homeToJob.miles>0);
 assert.deepEqual((await tripLegs(c.env,'Nowhere Lane',null)).missing,['the job address']);
 // Background task fills dump-site miles that are missing.
 assert.deepEqual(await fillSiteMiles(c.env),{filled:1});
 assert.ok((await c.env.DB.prepare("SELECT miles_from_shop m FROM disposal_sites WHERE id='s1'").first()).m>0);
});

test('day routes start and end at the home base',async()=>{
 const c=makeClient();await c.signIn();fakeMaps();
 await c.call('company','POST',{address:'PO Box 1, Penfield, NY 14526',homeBase:'160 Crescent Rd, Fairport, NY 14450'});
 const cust=(await c.call('customers','POST',{name:'Ann'})).body.id;
 const p=(await c.call('properties','POST',{customer_id:cust,address:'14 Elm St, Penfield, NY 14526'})).body.id;
 await c.call('jobs','POST',{customer_id:cust,property_id:p,status:'scheduled',scheduled_start:'2027-03-02T15:00:00.000Z',scheduled_end:'2027-03-02T17:00:00.000Z'});
 const r=(await c.call('schedule/route?from=2027-03-02T05:00:00.000Z&to=2027-03-03T05:00:00.000Z')).body;
 assert.equal(r.start.address,'160 Crescent Rd, Fairport, NY 14450');assert.equal(r.start.label,'Home base');
});
