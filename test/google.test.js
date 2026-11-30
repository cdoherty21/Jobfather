import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {eventId,eventBody} from '../src/google.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const CLIENT_ID='123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';
const idToken='x.'+btoa(JSON.stringify({email:'owner@gladiators.test'})).replace(/=+$/,'')+'.y';

function googleMock(log,events){
 return async(url,init={})=>{
  url=String(url);const method=init.method||'GET';log.push([method,url]);
  if(url.startsWith('https://oauth2.googleapis.com/token'))return Response.json({access_token:'at',refresh_token:'rt',expires_in:3600,scope:'https://www.googleapis.com/auth/calendar.events openid email',id_token:idToken});
  const m=/\/calendars\/primary\/events(?:\/([a-v0-9]+))?/.exec(url);
  if(m){
   const id=m[1];
   if(method==='PUT'){if(!events.has(id))return Response.json({error:{message:'Not Found'}},{status:404});events.set(id,JSON.parse(init.body));return Response.json({id});}
   if(method==='POST'){const b=JSON.parse(init.body);events.set(b.id,b);return Response.json({id:b.id});}
   if(method==='DELETE'){events.delete(id);return new Response(null,{status:204});}
  }
  return Response.json({error:{message:'unexpected '+url}},{status:500});
 };
}
async function connected(){
 const c=makeClient();assert.equal((await c.signIn()).status,200);
 assert.equal((await c.call('integrations/google','POST',{clientId:'bad',clientSecret:'x'})).status,400);
 assert.equal((await c.call('integrations/google','POST',{clientId:CLIENT_ID,clientSecret:'GOCSPX-abcdefghijklmnopqrstu'})).status,200);
 const start=await c.raw('/oauth/google/start');assert.equal(start.status,302);
 const loc=new URL(start.headers.get('Location'));assert.equal(loc.host,'accounts.google.com');assert.equal(loc.searchParams.get('access_type'),'offline');
 const cb=await c.raw('/oauth/google/callback?code=abc&state='+loc.searchParams.get('state'));
 assert.match(cb.headers.get('Location'),/google=connected/);
 return c;
}

test('event ids use only Google-allowed characters',()=>{
 assert.match(eventId('quote-job:5f1d-ABC'),/^[a-v0-9]{5,1024}$/);
});
test('all-day events use dates; timed events use date-times',()=>{
 const base={id:'j1',title:'Cleanout',status:'scheduled',customer_name:'Ann'};
 assert.deepEqual(eventBody({...base,all_day:1,scheduled_start:'2026-12-01T00:00:00.000Z',scheduled_end:'2026-12-03T00:00:00.000Z'},'https://x').start,{date:'2026-12-01'});
 const t=eventBody({...base,all_day:0,scheduled_start:'2026-12-01T15:00:00.000Z',scheduled_end:null},'https://x');
 assert.equal(t.end.dateTime,'2026-12-01T17:00:00.000Z');assert.equal(t.summary,'Ann');assert.match(t.description,/^Cleanout/);
});

test('scheduled jobs are pushed to Google Calendar, updated, and removed when unscheduled or cancelled',async()=>{
 const log=[],events=new Map();globalThis.fetch=googleMock(log,events);
 const c=await connected();
 const st=(await c.call('integrations')).body.google;
 assert.equal(st.connected,true);assert.equal(st.email,'owner@gladiators.test');
 const cust=(await c.call('customers','POST',{name:'Ann'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Garage',scheduled_start:'2026-12-01T00:00:00.000Z',scheduled_end:'2026-12-02T00:00:00.000Z',all_day:true,status:'scheduled'})).body.id;
 const eid=eventId(job);
 assert.deepEqual(events.get(eid).start,{date:'2026-12-01'});
 assert.equal(events.get(eid).summary,'Ann');
 // Unscheduled job creates nothing.
 const j2=(await c.call('jobs','POST',{customer_id:cust,title:'Later'})).body.id;
 assert.equal(events.has(eventId(j2)),false);
 // Moving the job and renaming the client both update the event.
 await c.call('jobs/'+job,'PATCH',{all_day:false,scheduled_start:'2026-12-05T14:00:00.000Z',scheduled_end:'2026-12-05T16:00:00.000Z'});
 assert.equal(events.get(eid).start.dateTime,'2026-12-05T14:00:00.000Z');
 await c.call('customers/'+cust,'PATCH',{name:'Ann B'});
 assert.equal(events.get(eid).summary,'Ann B');
 await c.call('jobs/'+job,'PATCH',{status:'cancelled'});
 assert.equal(events.has(eid),false);
 const after=(await c.call('integrations')).body.google;
 assert.equal(after.pending,0);assert.deepEqual(after.errors,[]);
});

test('Google errors are recorded on the job and retried',async()=>{
 const log=[],events=new Map();let fail=true;const mock=googleMock(log,events);
 globalThis.fetch=async(url,init)=>fail&&String(url).includes('/calendar/v3/')?Response.json({error:{message:'Rate limit'}},{status:429}):mock(url,init);
 const c=await connected();
 const cust=(await c.call('customers','POST',{name:'Bo'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Shed',scheduled_start:'2026-12-01T15:00:00.000Z',status:'scheduled'})).body.id;
 assert.equal((await c.call('jobs/'+job)).status,200);
 let st=(await c.call('integrations')).body.google;
 assert.equal(st.errors[0].error,'Rate limit');
 fail=false;
 const r=(await c.call('integrations/google/retry','POST',{})).body;
 assert.equal(r.synced,1);assert.equal(events.has(eventId(job)),true);
 st=(await c.call('integrations')).body.google;assert.equal(st.errors.length,0);
});

test('all-day ICS feed entries use DATE values',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Cy'})).body.id;
 await c.call('jobs','POST',{customer_id:cust,title:'Attic',scheduled_start:'2026-12-01T00:00:00.000Z',scheduled_end:'2026-12-03T00:00:00.000Z',all_day:true,status:'scheduled'});
 const url=(await c.call('integrations')).body.calendar.url;
 const ics=await (await c.raw(new URL(url).pathname)).text();
 assert.match(ics,/DTSTART;VALUE=DATE:20261201/);assert.match(ics,/DTEND;VALUE=DATE:20261203/);
});

test('calendar events use the job’s site address, never the billing address',async()=>{
 const log=[],events=new Map();globalThis.fetch=googleMock(log,events);
 const c=await connected();
 const cust=(await c.call('customers','POST',{name:'Bob Ray',billing_street:'PO Box 12',billing_city:'Penfield',billing_state:'NY',billing_zip:'14526'})).body.id;
 const site=(await c.call('properties','POST',{customer_id:cust,street:'88 Lake Rd',city:'Webster',state:'NY',zip:'14580'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,property_id:site,scheduled_start:'2026-12-01T15:00:00.000Z',scheduled_end:'2026-12-01T17:00:00.000Z',status:'scheduled'})).body.id;
 const ev=events.get(eventId(job));
 assert.equal(ev.location,'88 Lake Rd, Webster, NY 14580');assert.equal(ev.summary,'Bob Ray');
 // Editing the billing address leaves the event alone; moving the site updates it.
 await c.call('customers/'+cust,'PATCH',{billing_street:'PO Box 99'});
 assert.equal(events.get(eventId(job)).location,'88 Lake Rd, Webster, NY 14580');
});

test('Google Calendar: each extra visit on a job gets its own event; removing a visit or the job removes its event',async()=>{
 const log=[],events=new Map();globalThis.fetch=googleMock(log,events);
 const c=await connected();
 const cust=(await c.call('customers','POST',{name:'Adam Paulson'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Junk Removal',scheduled_start:'2026-12-07T14:00:00.000Z',scheduled_end:'2026-12-07T17:00:00.000Z',status:'scheduled'})).body.id;
 const vs=(await c.call('jobs/'+job+'/visits','POST',{visits:[{starts_at:'2026-12-09T18:00:00.000Z',ends_at:'2026-12-09T21:00:00.000Z'},{starts_at:'2026-12-11T00:00:00.000Z',ends_at:'2026-12-12T00:00:00.000Z',all_day:true}]})).body;
 const {googleSync}=await import('../src/google.js');await googleSync(c.env,'https://app.test');
 assert.ok(events.has(eventId(job)));
 const v2=events.get(eventId(vs[0].id)),v3=events.get(eventId(vs[1].id));
 assert.equal(v2.start.dateTime,'2026-12-09T18:00:00.000Z');assert.match(v2.description,/^Visit 2 of 3/);
 assert.deepEqual(v3.start,{date:'2026-12-11'});
 // Drop visit 3: its event goes.
 await c.call('jobs/'+job+'/visits','POST',{visits:[{starts_at:'2026-12-09T18:00:00.000Z',ends_at:'2026-12-09T21:00:00.000Z'}]});
 assert.equal(events.has(eventId(vs[1].id)),false);
 await googleSync(c.env,'https://app.test');
 const left=(await c.call('jobs/'+job+'/visits')).body;assert.ok(events.has(eventId(left[0].id)));
 // Delete the job: all its events go.
 await c.call('jobs/'+job+'/delete','POST',{});
 assert.equal([...events.keys()].filter(k=>k===eventId(job)||k===eventId(left[0].id)).length,0);
});
