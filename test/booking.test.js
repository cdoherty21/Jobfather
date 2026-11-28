import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {availableSlots} from '../src/booking.js';

const ORIGIN='https://jobfather.test';
const form=(c,path,fields)=>c.raw(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:ORIGIN},body:new URLSearchParams(fields).toString()});
async function hubFor(c,name){
 const id=(await c.call('customers','POST',{name,email:name.toLowerCase()+'@example.com'})).body.id;
 const url=(await c.call('customers/'+id+'/hub-link','POST',{})).body.url;
 return {id,base:new URL(url).pathname.replace(/\/$/,'')};
}

test('booking settings: owner only, validated; off by default',async()=>{
 const c=makeClient();await c.signIn();
 assert.equal((await c.call('booking')).body.enabled,false);
 assert.equal((await c.call('booking','POST',{enabled:true})).status,400,'needs a service');
 assert.equal((await c.call('booking','POST',{services:[{name:'Pickup',durationMinutes:5,mode:'instant'}]})).status,400);
 assert.equal((await c.call('booking','POST',{services:[{name:'Pickup',durationMinutes:60,mode:'whenever'}]})).status,400);
 const b=(await c.call('booking','POST',{enabled:true,services:[{name:'Single item pickup',durationMinutes:60,mode:'instant'}]})).body;
 assert.equal(b.services[0].name,'Single item pickup');assert.ok(b.services[0].id);
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('booking','POST',{enabled:false})).status,403);
});

test('slots: inside business hours, after the notice period, minus busy times (capacity)',async()=>{
 const c=makeClient();await c.signIn();
 const b=(await c.call('booking','POST',{enabled:true,slotMinutes:120,noticeHours:24,daysAhead:3,capacity:1,services:[{name:'Garage cleanout',durationMinutes:120,mode:'instant'}]})).body;
 const sid=b.services[0].id,now=Date.parse('2027-03-01T15:00:00Z');// Monday 10:00 New York
 let r=await availableSlots(c.env,sid,{now});
 const first=r.days[0];
 assert.equal(first.date,'2027-03-02','tomorrow (24h notice)');
 assert.deepEqual(first.slots.map(s=>s.label),['10:00 AM','12:00 PM','2:00 PM','4:00 PM','6:00 PM'],'8 AM is inside the 24-hour notice; 8–8 business hours');
 // A job at 12–2 takes that slot (capacity 1)…
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 await c.call('jobs','POST',{customer_id:cust,title:'Busy',status:'scheduled',scheduled_start:'2027-03-02T17:00:00.000Z',scheduled_end:'2027-03-02T19:00:00.000Z'});
 r=await availableSlots(c.env,sid,{now});
 assert.ok(!r.days[0].slots.some(s=>s.label==='12:00 PM'));
 // …unless two crews can go out at once.
 await c.call('booking','POST',{capacity:2});
 r=await availableSlots(c.env,sid,{now});assert.ok(r.days[0].slots.some(s=>s.label==='12:00 PM'));
});

test('hub booking: instant services land on the schedule, estimate services book a visit; a taken slot is refused',async()=>{
 const c=makeClient();await c.signIn();
 const svc=(await c.call('booking','POST',{enabled:true,noticeHours:0,daysAhead:7,services:[{name:'Single item pickup',durationMinutes:60,mode:'instant'},{name:'Whole-house cleanout',durationMinutes:60,mode:'estimate'}]})).body.services;
 const a=await hubFor(c,'Ann'),b=await hubFor(c,'Bob');
 c.logout();
 let page=await (await c.raw(a.base)).text();
 assert.match(page,/Book a visit/);assert.match(page,/Single item pickup/);assert.match(page,/Free estimate visit/);
 page=await (await c.raw(a.base+'/book?service='+svc[0].id)).text();
 const start=/name="start" value="([^"]+)"/.exec(page)[1];
 const res=await form(c,a.base+'/book',{service:svc[0].id,start,notes:'Old couch, 2nd floor'});
 assert.equal(res.status,200);assert.match(await res.text(),/You’re booked/);
 const again=await form(c,b.base+'/book',{service:svc[0].id,start});
 assert.equal(again.status,303);assert.match(new URL(again.headers.get('location')).searchParams.get('error'),/just taken/);
 const est=/name="start" value="([^"]+)"/.exec(await (await c.raw(b.base+'/book?service='+svc[1].id)).text())[1];
 assert.equal((await form(c,b.base+'/book',{service:svc[1].id,start:est})).status,200);
 await c.signIn();
 const jobs=(await c.call('jobs?limit=50')).body.filter(j=>j.booked_online);
 assert.deepEqual(jobs.map(j=>j.title).sort(),['Estimate visit — Whole-house cleanout','Single item pickup']);
 const ann=jobs.find(j=>j.customer_id===a.id);assert.equal(ann.status,'scheduled');assert.equal(ann.scheduled_start,start);assert.equal(ann.instructions,'Old couch, 2nd floor');
 assert.equal((await c.call('requests?limit=50')).body.filter(r=>/Booked/.test(r.description)).length,2);
 assert.ok((await c.call('notifications')).body.items.some(n=>/booked Single item pickup/.test(n.title)));
 // Turned off: no booking section, page explains.
 await c.call('booking','POST',{enabled:false});c.logout();
 assert.doesNotMatch(await (await c.raw(a.base)).text(),/Book a visit/);
 assert.match(await (await c.raw(a.base+'/book?service='+svc[0].id)).text(),/isn’t available/);
});

test('job photos are private until shared, and only to that client',async()=>{
 const c=makeClient();await c.signIn();
 const a=await hubFor(c,'Ann'),b=await hubFor(c,'Bob');
 const job=(await c.call('jobs','POST',{customer_id:a.id,title:'Garage',status:'completed'})).body.id;
 const jpeg='/9j/'+Buffer.from('fake-photo').toString('base64');
 const ph=(await c.call('jobs/'+encodeURIComponent(job)+'/photos','POST',{kind:'after',data:jpeg,width:10,height:10})).body.id;
 c.logout();
 assert.doesNotMatch(await (await c.raw(a.base)).text(),/Photos from your jobs/);
 assert.equal((await c.raw(a.base+'/photos/'+ph)).status,404);
 await c.signIn();assert.equal((await c.call('jobs/'+encodeURIComponent(job)+'/share-photos','POST',{shared:true})).body.changed,1);c.logout();
 assert.match(await (await c.raw(a.base)).text(),/Photos from your jobs/);
 const img=await c.raw(a.base+'/photos/'+ph);assert.equal(img.status,200);assert.equal(img.headers.get('content-type'),'image/jpeg');
 assert.equal((await c.raw(b.base+'/photos/'+ph)).status,404,'another client can’t open it');
});
