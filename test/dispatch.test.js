import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {occurrences,parseRule,describeRule} from '../src/schedule.js';

const user=async(c,username,access='crew')=>(await c.call('users','POST',{username,password:username+'-password-123456',role:'member',access})).body.id;
const at=(day,h)=>new Date(Date.UTC(2027,0,day,h)).toISOString();

test('custom recurrence: every N days/weeks on chosen weekdays, nth weekday of the month, last weekday',()=>{
 const s=(rule,start='2027-01-04',until=null)=>({start_date:start,until_date:until,frequency:'weekly',rule:JSON.stringify(rule)});
 assert.deepEqual(occurrences(s({every:3,unit:'day'}),'2027-01-13'),['2027-01-04','2027-01-07','2027-01-10','2027-01-13']);
 // Mondays and Thursdays every 2 weeks (2027-01-04 is a Monday).
 assert.deepEqual(occurrences(s({every:2,unit:'week',weekdays:[1,4]}),'2027-01-31'),['2027-01-04','2027-01-07','2027-01-18','2027-01-21']);
 // 2nd Tuesday every month.
 assert.deepEqual(occurrences(s({every:1,unit:'month',nth:2,weekday:2},'2027-01-01'),'2027-04-30'),['2027-01-12','2027-02-09','2027-03-09','2027-04-13']);
 // Last Friday every 3 months, stops at the end date.
 assert.deepEqual(occurrences(s({every:3,unit:'month',nth:-1,weekday:5},'2027-01-01','2027-08-01'),'2027-12-31'),['2027-01-29','2027-04-30','2027-07-30']);
 assert.equal(parseRule({every:0,unit:'week'}),null);assert.equal(parseRule({every:1,unit:'year'}),null);assert.equal(parseRule({every:1,unit:'month',nth:5,weekday:1}),null);
 assert.equal(describeRule(s({every:2,unit:'week',weekdays:[1,4]})),'Every 2 weeks on Mon, Thu');
 assert.equal(describeRule(s({every:1,unit:'month',nth:2,weekday:2})),'Monthly on the 2nd Tue');
 assert.equal(describeRule({frequency:'biweekly'}),'Every 2 weeks','old series keep working');
});

test('recurring series with a custom rule and a named crew create the right visits with the crew assigned',async()=>{
 const c=makeClient();await c.signIn();
 const a=await user(c,'amy'),bo=await user(c,'bobby');
 const crew=(await c.call('crews','POST',{name:'Truck 1 crew',color:'#2255aa',userIds:[a,bo]})).body.id;
 const cust=(await c.call('customers','POST',{name:'Acme Storage'})).body.id;
 const start=new Date(Date.now()+86400000).toISOString().slice(0,10);
 const r=(await c.call('series','POST',{customer_id:cust,title:'Dumpster area cleanup',start_date:start,time_of_day:'08:00',duration_minutes:120,rule:{every:1,unit:'week',weekdays:[1,3,5]},crew_id:crew})).body;
 assert.equal(r.schedule,'Every week on Mon, Wed, Fri');assert.ok(r.created>=20,'about 3 a week for 8 weeks');
 const job=(await c.call('jobs/'+encodeURIComponent(r.upcoming[0].id)+'/crew')).body;
 assert.deepEqual(job.map(x=>x.id).sort(),[a,bo].sort());
 assert.equal((await c.call('series','POST',{customer_id:cust,title:'x',start_date:start,time_of_day:'08:00',rule:{every:1,unit:'fortnight'}})).status,400);
});

test('crews: assign a whole crew; conflicts for double-booking and time off; availability for a day',async()=>{
 const c=makeClient();await c.signIn();
 const a=await user(c,'amy'),bo=await user(c,'bobby'),cy=await user(c,'cyrus');
 const crew=(await c.call('crews','POST',{name:'Truck 1',userIds:[a,bo]})).body.id;
 assert.equal((await c.call('crews')).body[0].members.length,2);
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const mk=async(title,s,e)=>(await c.call('jobs','POST',{customer_id:cust,title,status:'scheduled',scheduled_start:s,scheduled_end:e})).body.id;
 const j1=await mk('Morning job',at(11,14),at(11,17)),j2=await mk('Overlapping job',at(11,16),at(11,18)),j3=await mk('Next day',at(12,14),at(12,16));
 let r=(await c.call('jobs/'+encodeURIComponent(j1)+'/assign-crew','POST',{crewId:crew})).body;
 assert.deepEqual(r.crew.map(x=>x.id).sort(),[a,bo].sort());assert.deepEqual(r.conflicts,[]);
 assert.equal((await c.env.DB.prepare('SELECT crew_id FROM jobs WHERE id=?').bind(j1).first()).crew_id,crew);
 r=(await c.call('jobs/'+encodeURIComponent(j2)+'/assign-crew','POST',{crewId:null,extraUserIds:[a,cy]})).body;
 assert.equal(r.conflicts.length,1);assert.equal(r.conflicts[0].kind,'job');assert.match(r.conflicts[0].detail,/Morning job/);
 // Time off on the 12th clashes with j3.
 await c.call('jobs/'+encodeURIComponent(j3)+'/assign-crew','POST',{crewId:crew});
 const off=(await c.call('time-off','POST',{userId:bo,start_date:'2027-01-12',end_date:'2027-01-13',reason:'Dentist'})).body;
 assert.equal(off.status,'approved');assert.equal(off.conflicts.length,1,'manager is told about the clash');
 const cj=(await c.call('jobs/'+encodeURIComponent(j3)+'/conflicts')).body;
 assert.equal(cj[0].kind,'time_off');assert.match(cj[0].detail,/Off 2027-01-12 to 2027-01-13/);
 const range=(await c.call('schedule/conflicts?from='+at(10,0)+'&to='+at(14,0))).body;
 assert.deepEqual(Object.keys(range).sort(),[j1,j2,j3].sort());
 const av=(await c.call('schedule/availability?date=2027-01-12')).body;
 const by=Object.fromEntries(av.map(p=>[p.name,p]));
 assert.equal(by.bobby.status,'off');assert.equal(by.amy.status,'busy');assert.equal(by.cyrus.status,'free');
});

test('time off: crew request their own (pending), can’t approve or touch others; managers approve',async()=>{
 const c=makeClient();await c.signIn();
 const a=await user(c,'amy'),bo=await user(c,'bobby');
 const ca=makeClient();Object.assign(ca.env,c.env);await ca.signIn('amy','amy-password-123456');
 const req=(await ca.call('time-off','POST',{userId:bo,start_date:'2027-02-01',end_date:'2027-02-01'})).body;
 assert.equal(req.status,'requested');
 assert.equal((await c.env.DB.prepare('SELECT user_id FROM time_off WHERE id=?').bind(req.id).first()).user_id,a,'always their own');
 assert.ok((await c.call('notifications')).body.items.some(n=>/asked for time off/.test(n.title)));
 assert.equal((await ca.call('time-off/'+req.id,'POST',{status:'approved'})).status,403);
 assert.equal((await ca.call('time-off','POST',{start_date:'2027-02-05',end_date:'2027-02-01'})).status,400);
 const other=(await c.call('time-off','POST',{userId:bo,start_date:'2027-03-01',end_date:'2027-03-02'})).body.id;
 assert.equal((await ca.call('time-off/'+other+'/delete','POST',{})).status,403);
 assert.deepEqual((await ca.call('time-off')).body.map(t=>t.id),[req.id],'crew only see their own');
 assert.equal((await c.call('time-off/'+req.id,'POST',{status:'approved'})).body.status,'approved');
 assert.ok((await ca.call('notifications')).body.items.some(n=>/was approved/.test(n.title)));
 assert.equal((await ca.call('crews')).status,403);assert.equal((await ca.call('schedule/availability?date=2027-02-01')).status,403);
});

test('day route can keep appointment order and estimates drive time',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const pts=[[43.16,-77.61],[43.10,-77.45],[43.20,-77.50]];
 const ids=[];
 for(const [i,[lat,lon]] of pts.entries()){
  const p=(await c.call('properties','POST',{customer_id:cust,address:'Stop '+i})).body.id;
  await c.env.DB.prepare("UPDATE properties SET lat=?,lon=?,geocoded_at=datetime('now') WHERE id=?").bind(lat,lon,p).run();
  ids.push((await c.call('jobs','POST',{customer_id:cust,property_id:p,title:'Stop '+i,status:'scheduled',scheduled_start:at(11,13+i)})).body.id);
 }
 const q=mode=>c.call('schedule/route?'+new URLSearchParams({from:at(11,5),to:at(12,5),...(mode?{mode}:{})})).then(r=>r.body);
 const t=await q('times');assert.equal(t.mode,'times');assert.deepEqual(t.suggested,ids,'appointment order kept');
 assert.ok(t.estimatedDriveMinutes>0&&t.legs.length===2);
 const s=await q();assert.equal(s.mode,'shortest');assert.equal(s.suggested.length,3);
});
