// One job, several visits: extra dates saved with the job, shown to calendars, removed with the job.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('job visits: save, list on calendars (visits=1), validation, delete with the job; crew can’t edit',async()=>{
 const c=makeClient();await c.signIn();const db=c.env.DB;
 const cu=(await c.call('customers','POST',{name:'Adam Paulson'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cu,title:'Junk Removal',scheduled_start:'2026-12-07T14:00:00.000Z',scheduled_end:'2026-12-07T17:00:00.000Z',status:'scheduled'})).body.id;
 assert.deepEqual((await c.call('jobs/'+job+'/visits')).body,[]);
 const two=[{starts_at:'2026-12-09T18:00:00.000Z',ends_at:'2026-12-09T21:00:00.000Z'},{starts_at:'2026-12-11T00:00:00.000Z',ends_at:'2026-12-12T00:00:00.000Z',all_day:true}];
 const r=await c.call('jobs/'+job+'/visits','POST',{visits:two});
 assert.equal(r.status,200);assert.deepEqual(r.body.map(v=>[v.starts_at,v.all_day,v.position]),[['2026-12-09T18:00:00.000Z',0,0],['2026-12-11T00:00:00.000Z',1,1]]);
 // Calendars: the job plus its two extra visits, in date order, labelled.
 const week='scheduled_start_from=2026-12-06T00:00:00.000Z&scheduled_start_to=2026-12-13T00:00:00.000Z';
 const cal=(await c.call('jobs?visits=1&'+week)).body;
 assert.deepEqual(cal.map(x=>[x.id===job,x.scheduled_start,x.title]),[[true,'2026-12-07T14:00:00.000Z','Junk Removal'],[true,'2026-12-09T18:00:00.000Z','Junk Removal · visit 2 of 3'],[true,'2026-12-11T00:00:00.000Z','Junk Removal · visit 3 of 3']]);
 assert.equal((await c.call('jobs?'+week)).body.length,1,'without visits=1 the list is unchanged');
 // Only the visit in range shows.
 assert.equal((await c.call('jobs?visits=1&scheduled_start_from=2026-12-10T00:00:00.000Z&scheduled_start_to=2026-12-13T00:00:00.000Z')).body.length,1);
 // Replace with one visit; bad input refused.
 await c.call('jobs/'+job+'/visits','POST',{visits:[two[0]]});
 assert.equal((await c.call('jobs/'+job+'/visits')).body.length,1);
 assert.equal((await c.call('jobs/'+job+'/visits','POST',{visits:[{starts_at:'2026-12-09T18:00:00.000Z',ends_at:'2026-12-09T17:00:00.000Z'}]})).status,400);
 assert.equal((await c.call('jobs/'+job+'/visits','POST',{visits:[{starts_at:'x'}]})).status,400);
 const unsched=(await c.call('jobs','POST',{customer_id:cu,title:'Later'})).body.id;
 assert.match((await c.call('jobs/'+unsched+'/visits','POST',{visits:[two[0]]})).body.error,/first date/);
 // Crew can't change visits.
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('jobs/'+job+'/visits','POST',{visits:[]})).status,403);
 // Deleting the job deletes its visits.
 assert.equal((await c.call('jobs/'+job+'/delete','POST',{})).status,200);
 assert.equal((await db.prepare('SELECT count(*) n FROM job_visits').first()).n,0);
});
