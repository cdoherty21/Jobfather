import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {sweep,processEvents,processRuns,listRules} from '../src/automations.js';
import {businessSummary} from '../src/reports.js';

async function enable(c,key,extra={}){
 const r=(await listRules(c.env)).rules.find(x=>x.template_key===key);
 await c.env.DB.prepare('UPDATE automation_rules SET enabled=1,test_mode=? WHERE id=?').bind(extra.test?1:0,r.id).run();
 return r;
}
const runAll=async env=>{await processEvents(env,{limit:100});await processRuns(env,{limit:50});};

test('new default workflows are listed and start switched off',async()=>{
 const c=makeClient();await c.signIn();
 const rules=(await c.call('automations')).body.rules;
 for(const k of ['L','M','N','O'])assert.equal(rules.find(r=>r.template_key===k)?.enabled,0,k);
});

test('vehicle maintenance due → alert and owner task, once per due date',async()=>{
 const c=makeClient();await c.signIn();
 await enable(c,'M');
 const today=new Date().toISOString().slice(0,10),due=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
 await c.env.DB.prepare(`INSERT INTO vehicles(id,name,kind) VALUES ('v1','Big Red','truck')`).run();
 await c.env.DB.prepare(`INSERT INTO vehicle_maintenance(id,vehicle_id,date,description,next_due_date) VALUES ('m1','v1','${today}','Oil change','${due}')`).run();
 await sweep(c.env);await runAll(c.env);await sweep(c.env);await runAll(c.env);
 const tasks=(await c.call('tasks')).body.filter(t=>/Book service for Big Red/.test(t.title));
 assert.equal(tasks.length,1);
 assert.ok((await c.call('notifications')).body.items.some(n=>n.title==='Big Red service due '+due));
});

test('daily briefing / weekly summary: only when on, once a day, test mode sends nothing',async()=>{
 const c=makeClient();await c.signIn();
 const count=async t=>(await c.env.DB.prepare('SELECT count(*) n FROM automation_events WHERE type=?').bind(t).first()).n;
 const monday9=Date.parse('2027-03-01T14:00:00Z');// 9 AM New York, Monday
 await sweep(c.env,monday9);assert.equal(await count('briefing.daily'),0,'off: no events');
 const n=await enable(c,'N',{test:true});await enable(c,'O',{test:true});
 await sweep(c.env,monday9);await sweep(c.env,monday9+600000);
 assert.equal(await count('briefing.daily'),1);assert.equal(await count('summary.weekly'),1);
 await runAll(c.env);
 const runs=(await c.call('automations/runs?rule_id='+n.id)).body;
 assert.equal(runs[0].status,'done');
 assert.ok(runs[0].log.some(l=>/\[test\] Would: (Email|No company email)/.test(l.msg)),JSON.stringify(runs[0].log));
 const before4=Date.parse('2027-03-02T09:00:00Z');// 4 AM: too early
 await sweep(c.env,before4);assert.equal(await count('briefing.daily'),1);
});

test('summaries use recorded data only',async()=>{
 const c=makeClient();await c.signIn();
 const d=await businessSummary(c.env,'day'),w=await businessSummary(c.env,'week');
 assert.match(d.title,/^Your day/);assert.ok(d.lines.some(l=>/No jobs on the schedule today/.test(l)));
 assert.match(w.title,/^Your week/);assert.ok(w.lines.some(l=>/Invoiced \$0 across 0 invoices/.test(l)));
});

test('repeat customer check-in creates a task, never a message',async()=>{
 const c=makeClient();await c.signIn();
 const r=await enable(c,'L');
 assert.deepEqual(r.actions.map(a=>a.type),['create_task']);
 const cust=(await c.call('customers','POST',{name:'Old Friend',email:'old@example.com'})).body.id;
 await c.call('jobs','POST',{customer_id:cust,title:'Garage',status:'completed',scheduled_start:new Date(Date.now()-400*86400000).toISOString()});
 await sweep(c.env);await runAll(c.env);
 assert.ok((await c.call('tasks')).body.some(t=>/Check in with Old Friend/.test(t.title)));
 assert.equal((await c.env.DB.prepare('SELECT count(*) n FROM email_log').first()).n,0);
});
