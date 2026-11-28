import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {processRuns,processEvents,sweep,conditionsPass,render} from '../src/automations.js';

const J=encodeURIComponent;
async function setup(){
 const c=makeClient();await c.signIn();
 const list=(await c.call('automations')).body;
 const rule=key=>list.rules.find(r=>r.template_key===key);
 const enable=async key=>{assert.equal((await c.call('automations/'+rule(key).id,'PATCH',{enabled:true})).status,200);return rule(key);};
 return {c,list,rule,enable};
}
const runs=async(c,ruleId)=>(await c.call('automations/runs'+(ruleId?'?rule_id='+ruleId:''))).body;
const dueNow=(c,id)=>c.env.DB.prepare("UPDATE automation_runs SET run_at=datetime('now','-1 minute') WHERE rule_id=?").bind(id).run();

test('conditions and templates',()=>{
 assert.deepEqual(conditionsPass([{field:'total_cents',op:'gt',value:'100'}],{total_cents:500}),{ok:true});
 assert.equal(conditionsPass([{field:'status',op:'equals',value:'sent'}],{status:'approved'}).ok,false);
 assert.equal(conditionsPass([{field:'has_email',op:'is_true'}],{has_email:false}).ok,false);
 assert.equal(render('Hi {{first_name}}, {{missing}}!',{first_name:'Jane'}),'Hi Jane, !');
});

test('default workflows A–J are installed switched off, and nothing runs until enabled',async()=>{
 const {c,list}=await setup();
 const keys=list.rules.map(r=>r.template_key);
 for(const k of ['A','B','C','D1','D2','E','F','G1','G2','H','I','J'])assert.ok(keys.includes(k),k);
 assert.ok(list.rules.every(r=>r.enabled===0));
 await c.call('automations');assert.equal((await c.call('automations')).body.rules.length,list.rules.length,'installed once');
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 await c.call('requests','POST',{customer_id:cust,description:'Couch'});
 assert.equal((await runs(c)).length,0);
});

test('A · new lead: notification + follow-up task; email skipped cleanly when Gmail isn’t connected; no duplicates',async()=>{
 const {c,enable}=await setup();
 const A=await enable('A');
 const cust=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com'})).body.id;
 await c.call('requests','POST',{customer_id:cust,description:'Old couch and two mattresses'});
 const [run]=await runs(c,A.id);
 assert.equal(run.status,'done');
 assert.ok(run.log.some(l=>/Email .*not done: Connect Google/.test(l.msg)),JSON.stringify(run.log));
 const tasks=(await c.call('tasks')).body;
 assert.equal(tasks.length,1);assert.equal(tasks[0].title,'Follow up on request from Jane Smith');assert.ok(tasks[0].due_at);assert.match(tasks[0].link,/^#\/requests\//);
 assert.ok((await c.call('notifications')).body.items.some(n=>n.title==='New request from Jane Smith'&&/Old couch/.test(n.body)));
 // Re-processing the same event can't act twice.
 await c.env.DB.prepare('UPDATE automation_events SET processed_at=NULL').run();
 await processEvents(c.env);await processRuns(c.env);
 assert.equal((await runs(c,A.id)).length,1);assert.equal((await c.call('tasks')).body.length,1);
 // Tasks can be completed.
 await c.call('tasks/'+tasks[0].id,'PATCH',{status:'done'});
 assert.equal((await c.call('tasks')).body.length,0);assert.equal((await c.call('tasks?status=done')).body.length,1);
});

test('B · delayed follow-up re-checks the quote when it’s due',async()=>{
 const {c,enable}=await setup();
 const B=await enable('B');
 await c.call('automations/'+B.id,'PATCH',{...B,business_hours:false,enabled:true});
 const cust=(await c.call('customers','POST',{name:'Bob'})).body.id;
 const q1=(await c.call('quotes','POST',{customer_id:cust,total_cents:40000})).body.id;
 const q2=(await c.call('quotes','POST',{customer_id:cust,total_cents:50000})).body.id;
 await c.call('quotes/'+q1+'/send','POST',{});await c.call('quotes/'+q2+'/send','POST',{});
 let r=await runs(c,B.id);
 assert.equal(r.length,2);assert.ok(r.every(x=>x.status==='scheduled'));
 assert.ok(Date.parse(r[0].run_at.replace(' ','T')+'Z')>Date.now()+2.9*86400000,'waits 3 days');
 await c.call('quotes/'+q2,'PATCH',{status:'approved'});
 await dueNow(c,B.id);await processRuns(c.env);
 r=await runs(c,B.id);
 assert.equal(r.find(x=>x.entity_id===q1).status,'done');
 const skipped=r.find(x=>x.entity_id===q2);assert.equal(skipped.status,'skipped');assert.match(skipped.log.at(-1).msg,/Conditions not met: status equals sent/);
 assert.deepEqual((await c.call('tasks')).body.map(t=>t.title),['Call Bob about quote #1001 ($400.00)'],'tasks use the sequential quote number');
});

test('C · approved quote creates the job and a deposit task when the deposit is unpaid',async()=>{
 const {c,enable}=await setup();
 await enable('C');
 const cust=(await c.call('customers','POST',{name:'Cara'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:80000,deposit_cents:20000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 assert.equal((await c.call('jobs?quote_id='+q)).body.length,1);
 assert.ok((await c.call('tasks')).body.some(t=>/Collect the deposit from Cara/.test(t.title)));
});

test('E · approval required: invoice is created and sent only after the owner approves',async()=>{
 const {c,enable}=await setup();
 const E=await enable('E');
 const cust=(await c.call('customers','POST',{name:'Ed'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:30000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Cleanout'})).body.id;
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 let [run]=await runs(c,E.id);
 assert.equal(run.status,'waiting_approval');
 assert.equal((await c.call('invoices')).body.length,0,'nothing happens before approval');
 assert.ok((await c.call('notifications')).body.items.some(n=>n.kind==='approval'));
 assert.equal((await c.call('automations/runs/'+run.id+'/approve','POST',{})).status,200);
 [run]=await runs(c,E.id);
 assert.equal(run.status,'done');
 const [inv]=(await c.call('invoices')).body;
 assert.equal(inv.status,'sent');assert.equal(inv.total_cents,30000);
 assert.ok(run.log.some(l=>/email not sent \(The client has no valid email/.test(l.msg)),JSON.stringify(run.log));
 assert.equal((await c.call('automations/runs/'+run.id+'/approve','POST',{})).status,409);
});

test('test mode logs what would happen without doing it; switched-off rules skip queued runs',async()=>{
 const {c,rule}=await setup();
 const A=rule('A');
 await c.call('automations/'+A.id,'PATCH',{...A,test_mode:true,enabled:true});
 const cust=(await c.call('customers','POST',{name:'Tess',email:'t@example.com'})).body.id;
 await c.call('requests','POST',{customer_id:cust,description:'x'});
 const [run]=await runs(c,A.id);
 assert.equal(run.test,1);assert.ok(run.log.every(l=>l.msg.startsWith('[test] Would')),JSON.stringify(run.log));
 assert.equal((await c.call('tasks')).body.length,0);
 assert.ok(!(await c.call('notifications')).body.items.some(n=>n.kind==='automation'));
 // A rule switched off after a run was queued doesn't act.
 const B=rule('B');await c.call('automations/'+B.id,'PATCH',{enabled:true});
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:100})).body.id;await c.call('quotes/'+q+'/send','POST',{});
 await c.call('automations/'+B.id,'PATCH',{enabled:false});
 await dueNow(c,B.id);await processRuns(c.env);
 const [b]=await runs(c,B.id);assert.equal(b.status,'skipped');assert.match(b.error,/switched off/);
});

test('failures retry, then stop; owners can retry or skip',async()=>{
 const {c}=await setup();
 const cust=(await c.call('customers','POST',{name:'Fay'})).body.id;
 const id=(await c.call('automations','POST',{name:'Sync on payment',trigger:'customer.created',actions:[{type:'sync_quickbooks',params:{}}],enabled:true})).body.id;
 // QuickBooks "connected" but the API is broken: a real failure (not a missing setup).
 const {setSecret}=await import('../src/settings.js');
 await setSecret(c.env,'quickbooks',{clientId:'x',clientSecret:'y',realmId:'1',tokens:{accessToken:'a',refreshToken:'r',expiresAt:Date.now()+1e7,refreshExpiresAt:Date.now()+1e9}});
 const {setPlain}=await import('../src/settings.js');await setPlain(c.env,'quickbooks_options',{itemId:'7'});
 const real=globalThis.fetch;globalThis.fetch=async()=>{throw new Error('network down');};
 try{
  await c.call('customers','POST',{name:'Gus'});
  let [run]=await runs(c,id);
  assert.equal(run.status,'scheduled');assert.match(run.error,/network down/);
  for(let i=0;i<3;i++){await dueNow(c,id);await processRuns(c.env);}
  [run]=await runs(c,id);assert.equal(run.status,'failed');
  assert.equal((await c.call('automations')).body.rules.find(r=>r.id===id).failed,1);
  globalThis.fetch=async(url)=>Response.json(String(url).includes('query')?{QueryResponse:{}}:{});
  assert.equal((await c.call('automations/runs/'+run.id+'/retry','POST',{})).status,200);
  [run]=await runs(c,id);assert.equal(run.status,'done');
 }finally{globalThis.fetch=real;}
 void cust;
});

test('time-based sweeps: overdue invoice reminder once, escalation a week later if still unpaid',async()=>{
 const {c,enable}=await setup();
 await enable('G1');const G2=await enable('G2');
 const cust=(await c.call('customers','POST',{name:'Olive'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Shed'})).body.id;
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoice_line_items','POST',{invoice_id:inv,description:'Shed',quantity:1,unit_price_cents:20000});
 await c.call('workflows/invoice-recalculate','POST',{id:inv});
 await c.call('invoices/'+J(inv)+'/send','POST',{});
 await c.env.DB.prepare("UPDATE invoices SET due_date=date('now','-3 days') WHERE id=?").bind(inv).run();
 await sweep(c.env);await sweep(c.env);await processEvents(c.env);await processRuns(c.env);
 const ev=(await c.env.DB.prepare("SELECT count(*) n FROM automation_events WHERE type='invoice.overdue'").first()).n;
 assert.equal(ev,1,'one overdue event per due date');
 const g2=(await runs(c,G2.id))[0];assert.equal(g2.status,'scheduled');
 await dueNow(c,G2.id);await processRuns(c.env);
 const esc=(await c.call('tasks')).body.find(t=>t.priority===1);
 assert.match(esc.title,/Invoice #.* for Olive is 3 days overdue \(\$200\.00\)/);
});

test('integration failures escalate; crew can’t manage automations but see their own tasks',async()=>{
 const {c,enable}=await setup();
 await enable('SYNC');
 const cust=(await c.call('customers','POST',{name:'Sam'})).body.id;
 await c.env.DB.prepare("UPDATE customers SET qb_error='Duplicate name' WHERE id=?").bind(cust).run();
 await processEvents(c.env);await processRuns(c.env);
 assert.ok((await c.call('tasks')).body.some(t=>t.title==='QuickBooks sync failed: Duplicate name'));
 const crewId=(await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('automations')).status,403);
 assert.equal((await cc.call('tasks')).body.length,0,'crew only see tasks assigned to them');
 const t=(await c.call('tasks','POST',{title:'Pick up dumpster key',assigned_to:crewId})).body.id;
 assert.equal((await cc.call('tasks')).body.length,1);
 assert.equal((await cc.call('tasks/'+t,'PATCH',{status:'done'})).status,200);
});

test('custom rules are validated',async()=>{
 const {c}=await setup();
 assert.equal((await c.call('automations','POST',{name:'x',trigger:'nope',actions:[{type:'notify',params:{title:'t'}}]})).status,400);
 assert.equal((await c.call('automations','POST',{name:'x',trigger:'quote.sent',actions:[]})).status,400);
 assert.equal((await c.call('automations','POST',{name:'x',trigger:'quote.sent',conditions:[{field:'balance_cents',op:'gt',value:'1'}],actions:[{type:'notify',params:{title:'t'}}]})).status,400,'field must belong to the trigger');
 assert.equal((await c.call('automations','POST',{name:'x',trigger:'quote.sent',actions:[{type:'send_email',params:{subject:'s'}}]})).status,400);
 assert.equal((await c.call('automations','POST',{name:'Big quote alert',trigger:'quote.sent',conditions:[{field:'total_cents',op:'gt',value:'100000'}],actions:[{type:'notify',params:{title:'Big quote: {{quote_total}}'}}],enabled:true})).status,201);
});
