import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {connected,restoreFetch} from './comms-helpers.js';
import {zonedToUtc,occurrences,suggestOrder,miles,generateSeries} from '../src/schedule.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;restoreFetch();});
const J=encodeURIComponent;
const ymd=d=>d.toISOString().slice(0,10);

test('time zone conversion handles daylight saving; recurrence rules',()=>{
 assert.equal(zonedToUtc('2026-07-14','09:00','America/New_York').toISOString(),'2026-07-14T13:00:00.000Z');
 assert.equal(zonedToUtc('2026-12-15','09:00','America/New_York').toISOString(),'2026-12-15T14:00:00.000Z');
 assert.equal(zonedToUtc('2026-03-09','08:30','America/New_York').toISOString(),'2026-03-09T12:30:00.000Z','day after DST starts');
 assert.deepEqual(occurrences({frequency:'weekly',start_date:'2026-12-01'},'2026-12-22'),['2026-12-01','2026-12-08','2026-12-15','2026-12-22']);
 assert.deepEqual(occurrences({frequency:'biweekly',start_date:'2026-12-01'},'2026-12-31'),['2026-12-01','2026-12-15','2026-12-29']);
 assert.deepEqual(occurrences({frequency:'monthly',start_date:'2027-01-31'},'2027-04-30'),['2027-01-31','2027-02-28','2027-03-31','2027-04-30'],'clamped to month end');
 assert.deepEqual(occurrences({frequency:'weekly',start_date:'2026-12-01',until_date:'2026-12-10'},'2027-01-31'),['2026-12-01','2026-12-08']);
});

test('route ordering finds the short loop',()=>{
 const shop={lat:43.15,lon:-77.45};
 // Four stops placed on a line east of the shop, given out of order.
 const stops=[{lat:43.15,lon:-77.30},{lat:43.15,lon:-77.40},{lat:43.15,lon:-77.20},{lat:43.15,lon:-77.35}];
 assert.deepEqual(suggestOrder(shop,stops),[1,3,0,2]);
 assert.ok(Math.abs(miles({lat:43.15,lon:-77.45},{lat:43.15,lon:-77.40})-2.5)<0.1);
});

async function base(){
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Acme Storage',phone:'585-555-0100'})).body.id;
 const prop=(await c.call('properties','POST',{customer_id:cust,address:'1 Main St, Penfield, NY'})).body.id;
 const crew=(await c.call('users','POST',{username:'carl',name:'Carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 return {c,cust,prop,crew};
}

test('recurring series creates visits ahead, assigns crew, links the per-visit quote, and stops cleanly',async()=>{
 const {c,cust,prop,crew}=await base();
 const q=(await c.call('quotes','POST',{customer_id:cust,property_id:prop,total_cents:15000})).body.id;
 const start=ymd(new Date(Date.now()+86400000));
 assert.equal((await c.call('series','POST',{customer_id:cust,property_id:prop,quote_id:q,title:'Weekly pickup',frequency:'weekly',start_date:start,time_of_day:'08:00'})).status,400,'quote must be approved');
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 assert.equal((await c.call('series','POST',{customer_id:cust,title:'X',frequency:'daily',start_date:start,time_of_day:'08:00'})).status,400);
 const r=await c.call('series','POST',{customer_id:cust,property_id:prop,quote_id:q,title:'Weekly pickup',frequency:'weekly',start_date:start,time_of_day:'08:00',duration_minutes:90,crew:[crew],tz:'America/New_York'});
 assert.equal(r.status,201);
 assert.ok(r.body.created>=8&&r.body.created<=9,'about 8 weeks ahead: '+r.body.created);
 const jobs=(await c.call('jobs?status=scheduled&limit=100')).body.filter(j=>j.series_id===r.body.id);
 assert.equal(jobs.length,r.body.created);
 const first=jobs.sort((a,b)=>a.scheduled_start.localeCompare(b.scheduled_start))[0];
 assert.equal(Date.parse(first.scheduled_end)-Date.parse(first.scheduled_start),90*60000);
 assert.equal(first.quote_id,q);assert.equal(first.crew_ids,crew);
 assert.equal(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hour12:false}).format(new Date(first.scheduled_start)),'08');
 // Generating again is a no-op (idempotent); the cron extends the horizon later.
 assert.equal(await generateSeries(c.env,r.body.id),0);
 assert.ok(await generateSeries(c.env,r.body.id,{now:Date.now()+14*86400000})>=1);
 // Invoicing a visit uses the per-visit quote total.
 await c.call('jobs/'+J(first.id),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:first.id})).body.id;
 assert.equal((await c.call('invoices/'+J(inv))).body.total_cents,15000);
 // Log time on the second visit so it is kept when the series stops.
 const second=jobs[1];
 await c.env.DB.prepare("INSERT INTO time_entries(id,user_id,job_id,started_at,ended_at) VALUES ('t1',?,?,?,?)").bind(crew,second.id,new Date(Date.now()-7200000).toISOString(),new Date(Date.now()-3600000).toISOString()).run();
 const stop=(await c.call('series/'+r.body.id+'/stop','POST',{})).body;
 const after=(await c.call('jobs?limit=100')).body.filter(j=>j.series_id===r.body.id);
 assert.equal(after.find(j=>j.id===first.id).status,'completed','completed visit kept');
 assert.equal(after.find(j=>j.id===second.id).status,'scheduled','visit with time logged kept');
 assert.equal(stop.removed,after.filter(j=>j.status==='cancelled').length);
 assert.ok(stop.removed>=6);
 assert.equal(await generateSeries(c.env,r.body.id,{now:Date.now()+60*86400000}),0,'stopped series creates nothing');
 assert.equal((await c.call('series?customer_id='+cust)).body[0].active,0);
});

test('turning an existing job into a series keeps it as the first visit',async()=>{
 const {c,cust,prop}=await base();
 const startDate=ymd(new Date(Date.now()+2*86400000));
 const job=(await c.call('jobs','POST',{customer_id:cust,property_id:prop,title:'Monthly cleanout',scheduled_start:startDate+'T00:00:00.000Z',scheduled_end:new Date(Date.parse(startDate+'T00:00:00Z')+86400000).toISOString(),all_day:true})).body.id;
 const r=(await c.call('series','POST',{customer_id:cust,property_id:prop,title:'Monthly cleanout',frequency:'monthly',start_date:startDate,all_day:true,from_job_id:job})).body;
 const jobs=(await c.call('jobs?limit=100')).body.filter(j=>j.series_id===r.id);
 assert.ok(jobs.some(j=>j.id===job),'original job joined the series');
 assert.equal(jobs.filter(j=>j.scheduled_start.startsWith(startDate)).length,1,'no duplicate on the first date');
 assert.ok(jobs.every(j=>j.all_day===1));
});

test('assigned crew are notified when their job moves; crew can’t use scheduling APIs',async()=>{
 const {c,cust,prop,crew}=await base();
 const job=(await c.call('jobs','POST',{customer_id:cust,property_id:prop,title:'Basement',scheduled_start:'2026-12-03T14:00:00.000Z',scheduled_end:'2026-12-03T16:00:00.000Z'})).body.id;
 await c.call('jobs/'+J(job)+'/crew','POST',{userIds:[crew]});
 await c.call('jobs/'+J(job),'PATCH',{title:'Basement and garage'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.ok(!(await cc.call('notifications')).body.items.some(n=>n.kind==='rescheduled'),'title change alone doesn’t notify');
 await c.call('jobs/'+J(job),'PATCH',{scheduled_start:'2026-12-04T14:00:00.000Z',scheduled_end:'2026-12-04T16:00:00.000Z'});
 const n=(await cc.call('notifications')).body.items.find(x=>x.kind==='rescheduled');
 assert.ok(n);assert.match(n.title,/Moved: Basement and garage/);assert.match(n.body,/Fri, Dec 4/);
 assert.equal((await cc.call('series')).status,403);
 assert.equal((await cc.call('schedule/route?from=2026-12-04T05:00:00.000Z&to=2026-12-05T05:00:00.000Z')).status,403);
});

test('day route geocodes addresses once, starts at the shop and builds a Google Maps link',async()=>{
 const {c,cust}=await base();
 await c.call('company','POST',{address:'100 Shop Rd, Penfield, NY'});
 const coords={'100 Shop Rd, Penfield, NY':[-77.45,43.15],'1 Far St, Webster, NY':[-77.20,43.15],'2 Near St, Penfield, NY':[-77.40,43.15],'3 Mid St, Fairport, NY':[-77.30,43.15]};
 let calls=0;
 globalThis.fetch=async(url,init)=>{url=String(url);if(url.startsWith('https://photon.komoot.io/')){calls++;const q=new URL(url).searchParams.get('q');const co=coords[q];return Response.json({features:co?[{geometry:{coordinates:co}}]:[]});}return realFetch(url,init);};
 const mk=async(addr,hour)=>{const p=(await c.call('properties','POST',{customer_id:cust,address:addr})).body.id;return (await c.call('jobs','POST',{customer_id:cust,property_id:p,title:'Job '+addr.split(' ')[1],scheduled_start:`2026-12-10T${hour}:00:00.000Z`,scheduled_end:`2026-12-10T${hour}:30:00.000Z`})).body.id;};
 const far=await mk('1 Far St, Webster, NY','14'),near=await mk('2 Near St, Penfield, NY','15'),mid=await mk('3 Mid St, Fairport, NY','16');
 await mk('9 Nowhere Ln, Atlantis','17');
 const q='schedule/route?from=2026-12-10T05:00:00.000Z&to=2026-12-11T05:00:00.000Z';
 const r=(await c.call(q)).body;
 assert.deepEqual(r.suggested,[near,mid,far]);
 assert.equal(r.start.address,'100 Shop Rd, Penfield, NY');
 assert.equal(r.missing.length,1);assert.equal(r.missing[0].address,'9 Nowhere Ln, Atlantis');
 assert.ok(r.estimatedMiles>20&&r.estimatedMiles<40,String(r.estimatedMiles));
 const maps=new URL(r.mapsUrl);
 assert.equal(maps.searchParams.get('origin'),'100 Shop Rd, Penfield, NY');
 assert.equal(maps.searchParams.get('waypoints'),'2 Near St, Penfield, NY|3 Mid St, Fairport, NY|1 Far St, Webster, NY');
 const before=calls;await c.call(q);
 assert.equal(calls,before,'coordinates are cached, including addresses that weren’t found');
});

test('recurring visits don’t each trigger an "appointment booked" text; one-off jobs still do',async()=>{
 const {c}=await connected();
 await c.call('comms/automations/appointment_confirmation','POST',{enabled:true});
 const cust=(await c.call('customers','POST',{name:'Acme',phone:'585-555-0123'})).body.id;
 await c.call('series','POST',{customer_id:cust,title:'Weekly pickup',frequency:'weekly',start_date:ymd(new Date(Date.now()+86400000)),time_of_day:'10:00'});
 await c.call('jobs','POST',{customer_id:cust,title:'One-off',scheduled_start:'2026-12-20T15:00:00.000Z',scheduled_end:'2026-12-20T16:00:00.000Z'});
 const {processEvents}=await import('../src/comms/automations.js');await processEvents(c.env,{limit:100});
 const q=(await c.env.DB.prepare("SELECT count(*) n FROM comm_outbox WHERE automation_key='appointment_confirmation'").first()).n;
 assert.equal(q,1);
});
