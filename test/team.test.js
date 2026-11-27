import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const PW='member-password-123456';
async function team(){
 const owner=makeClient();await owner.signIn();
 const add=async(username,access)=>(await owner.call('users','POST',{username,name:username[0].toUpperCase()+username.slice(1),password:PW,role:'member',access})).body.id;
 const ids={office:await add('olivia','office'),crew:await add('carl','crew'),crew2:await add('dana','crew')};
 const as=async u=>{const c=makeClient();Object.assign(c.env,owner.env);assert.equal((await c.signIn(u,PW)).status,200);return c;};
 const cust=(await owner.call('customers','POST',{name:'Jane Smith',phone:'585-555-0199'})).body.id;
 const prop=(await owner.call('properties','POST',{customer_id:cust,address:'14 Elm St'})).body.id;
 const q=(await owner.call('quotes','POST',{customer_id:cust,property_id:prop,total_cents:60000})).body.id;
 await owner.call('quote_line_items','POST',{quote_id:q,description:'Full truck load',quantity:1,unit_price_cents:60000});
 await owner.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await owner.call('workflows/quote-to-job','POST',{id:q,title:'Garage cleanout'})).body.id;
 await owner.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'scheduled',scheduled_start:'2026-12-01T15:00:00.000Z',scheduled_end:'2026-12-01T17:00:00.000Z'});
 const other=(await owner.call('jobs','POST',{customer_id:cust,title:'Other job'})).body.id;
 return {owner,ids,as,cust,q,job,other,office:await as('olivia'),crew:await as('carl'),crew2:await as('dana')};
}
const J=encodeURIComponent;

test('crew accounts are limited to their assigned jobs, with no prices or office data',async()=>{
 const t=await team();
 assert.equal((await t.crew.call('auth/me')).body.access,'crew');
 for(const p of ['customers','quotes','invoices','payments','jobs','dashboard','company','integrations','users','hub/settings','admin/export','team/members'])
  assert.equal((await t.crew.call(p)).status,403,p);
 assert.equal((await t.crew.call('customers','POST',{name:'X'})).status,403);
 assert.equal((await t.crew.raw('/print/quote/'+t.q)).status,403);
 assert.equal((await t.crew.call('crew/jobs')).body.length,0,'nothing until assigned');
 assert.equal((await t.crew.call('crew/jobs/'+J(t.job))).status,404);

 // Office assigns the crew member; they're notified.
 const crew=(await t.office.call('jobs/'+J(t.job)+'/crew','POST',{userIds:[t.ids.crew,t.ids.crew2]})).body;
 assert.deepEqual(crew.map(c=>c.name).sort(),['Carl','Dana']);
 assert.equal((await t.crew.call('jobs/'+J(t.job)+'/crew','POST',{userIds:[t.ids.crew]})).status,403,'crew can’t change assignments');
 const n=(await t.crew.call('notifications')).body;assert.ok(n.items.some(x=>x.kind==='assigned'&&/Garage cleanout/.test(x.title)));
 assert.equal((await t.owner.call('jobs/'+J(t.job))).body.crew_names.split(', ').sort().join(),'Carl,Dana');

 const list=(await t.crew.call('crew/jobs')).body;
 assert.equal(list.length,1);assert.equal(list[0].customer_name,'Jane Smith');assert.equal(list[0].property_address,'14 Elm St');
 const detail=(await t.crew.call('crew/jobs/'+J(t.job))).body;
 assert.deepEqual(detail.workItems,[{description:'Full truck load',quantity:1}]);
 assert.ok(!JSON.stringify(detail).includes('60000')&&!JSON.stringify(list).includes('60000'),'no prices in the crew view');
 assert.equal((await t.crew.call('crew/jobs/'+J(t.other))).status,404,'unassigned job hidden');

 // Status changes and dump tickets on their own job only.
 assert.equal((await t.crew.call('crew/jobs/'+J(t.job)+'/status','POST',{status:'cancelled'})).status,400);
 assert.equal((await t.crew.call('crew/jobs/'+J(t.job)+'/status','POST',{status:'in_progress'})).status,200);
 assert.equal((await t.crew.call('crew/jobs/'+J(t.other)+'/status','POST',{status:'in_progress'})).status,404);
 assert.equal((await t.crew.call('crew/jobs/'+J(t.job)+'/expenses','POST',{category:'Dump / disposal fees',amount_cents:8550,weight_lb:1200})).status,201);
 assert.equal((await t.crew.call('crew/jobs/'+J(t.job)+'/expenses','POST',{category:'Bonus',amount_cents:1})).status,400);
 assert.equal((await t.owner.call('expenses?job_id='+J(t.job))).body[0].amount_cents,8550);
 assert.equal((await t.crew.call('crew/jobs/'+J(t.job)+'/status','POST',{status:'completed'})).status,200);
 assert.equal((await t.owner.call('jobs/'+J(t.job))).body.status,'completed');

 // Team-wide notifications (which can mention prices) aren't shown to crew.
 await t.owner.env.DB.prepare("INSERT INTO notifications(id,kind,title) VALUES ('n1','quote_approved','Jane approved quote ($600.00)')").run();
 assert.ok(!(await t.crew.call('notifications')).body.items.some(x=>x.id==='n1'));
 assert.ok((await t.office.call('notifications')).body.items.some(x=>x.id==='n1'));

 // Switching someone to crew signs them out so the new access applies at once.
 assert.equal((await t.owner.call('users/'+t.ids.office,'PATCH',{access:'crew'})).status,200);
 assert.equal((await t.office.call('auth/me')).status,401);
 assert.equal((await t.office.call('users/'+t.ids.crew,'PATCH',{access:'office'})).status,401);
});

test('timesheets: clock in/out, one open clock, crew sees only their own, approval and CSV',async()=>{
 const t=await team();
 await t.office.call('jobs/'+J(t.job)+'/crew','POST',{userIds:[t.ids.crew]});
 assert.equal((await t.crew.call('time/clock-in','POST',{jobId:t.other})).status,403,'crew can only clock into assigned jobs');
 let s=(await t.crew.call('time/clock-in','POST',{jobId:t.job})).body;
 assert.equal(s.open.job_id,t.job);assert.equal(s.open.job_title,'Garage cleanout');
 assert.equal((await t.crew.call('time/clock-in','POST',{})).status,409,'already clocked in');
 // Pretend they started 2 hours ago.
 await t.owner.env.DB.prepare("UPDATE time_entries SET started_at=? WHERE ended_at IS NULL").bind(new Date(Date.now()-2*3600000).toISOString()).run();
 s=(await t.crew.call('time/clock-out','POST',{note:'Loaded and dumped'})).body;
 assert.equal(s.open,null);assert.ok(s.last24hMinutes>=119&&s.last24hMinutes<=121);
 assert.equal((await t.crew.call('time/clock-out','POST',{})).status,409);

 // Manual entry for a forgotten shift; overlaps rejected; future rejected.
 const h=n=>new Date(Date.now()-n*3600000).toISOString();
 assert.equal((await t.crew.call('time/entries','POST',{startedAt:h(26),endedAt:h(24),note:'Forgot to clock'})).status,201);
 assert.equal((await t.crew.call('time/entries','POST',{startedAt:h(25),endedAt:h(23)})).status,409);
 assert.equal((await t.crew.call('time/entries','POST',{startedAt:h(1),endedAt:new Date(Date.now()+7200000).toISOString()})).status,400);
 assert.equal((await t.crew.call('time/entries','POST',{startedAt:h(5),endedAt:h(4),userId:t.ids.crew2})).status,201,'crew userId is ignored: own entry');
 const range='from='+J(h(48))+'&to='+J(new Date(Date.now()+60000).toISOString());
 const mine=(await t.crew.call('time/entries?'+range)).body;
 assert.equal(mine.length,3);assert.ok(mine.every(e=>e.user_id===t.ids.crew));assert.ok(!('costCents' in mine[0]),'no pay info for crew');
 assert.equal((await t.crew2.call('time/entries?'+range)).body.length,0);
 assert.equal((await t.crew.call('time/approve','POST',{ids:mine.map(e=>e.id)})).status,403);

 // Owner sets a rate, sees labor cost; office approves; approved entries are locked for crew.
 await t.owner.call('users/'+t.ids.crew,'PATCH',{hourlyRateCents:2500});
 const all=(await t.owner.call('time/entries?'+range)).body;
 const clockEntry=all.find(e=>e.source==='clock');assert.ok(clockEntry.costCents>=4950&&clockEntry.costCents<=5050);
 assert.ok(!('costCents' in (await t.office.call('time/entries?'+range)).body[0]),'pay rates stay private to owners');
 const labor=(await t.owner.call('jobs/'+J(t.job)+'/labor')).body;assert.ok(labor.minutes>=119);assert.ok(labor.costCents>=4950);
 assert.equal((await t.office.call('time/approve','POST',{ids:all.map(e=>e.id)})).body.approved,3);
 assert.equal((await t.crew.call('time/entries/'+clockEntry.id,'PATCH',{note:'changed'})).status,409);
 assert.equal((await t.crew.call('time/entries/'+clockEntry.id+'/delete','POST',{})).status,409);
 assert.equal((await t.crew2.call('time/entries/'+clockEntry.id,'PATCH',{note:'x'})).status,404,'other people’s entries are invisible');
 // Office edit clears approval and is audited.
 assert.equal((await t.office.call('time/entries/'+clockEntry.id,'PATCH',{endedAt:h(0.5)})).status,200);
 assert.equal((await t.owner.call('time/entries?'+range)).body.find(e=>e.id===clockEntry.id).approved_at,null);
 assert.ok((await t.owner.call('audit')).body.some(a=>a.action==='time.edited'));

 const csv=await t.owner.raw('/api/time/export?'+range+'&tz=America/New_York');
 assert.equal(csv.status,200);assert.match(csv.headers.get('Content-Type'),/text\/csv/);
 const text=await csv.text();
 assert.match(text,/^Person,Job,Start,End,Hours,Note,Approved,Labor cost\r\n/);assert.match(text,/Carl,Garage cleanout,/);
 assert.equal((await t.crew.raw('/api/time/export?'+range)).status,403);
 assert.equal((await t.office.call('time/entries?from=x&to=y')).status,400);
});

test('formula-looking text is neutralised in the CSV export',async()=>{
 const t=await team();
 const h=n=>new Date(Date.now()-n*3600000).toISOString();
 await t.crew.call('time/entries','POST',{startedAt:h(3),endedAt:h(2),note:'=HYPERLINK("http://x")'});
 const text=await (await t.owner.raw('/api/time/export?from='+J(h(10))+'&to='+J(h(0)))).text();
 assert.match(text,/"'=HYPERLINK\(""http:\/\/x""\)"/);
});
