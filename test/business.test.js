import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('Business overview gives plain-English insights from real data; crew can’t see it',async()=>{
 const c=makeClient();await c.signIn();
 let b=(await c.call('business/insights')).body;
 const keys=b.insights.map(i=>i.key);
 for(const k of ['growth','jobs','services','clients','quotes','sources','utilization','disposal'])assert.ok(keys.includes(k),k);
 assert.match(b.insights.find(i=>i.key==='growth').headline,/No invoices yet/);
 // Some real activity.
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:40000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Garage'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed',scheduled_start:new Date(Date.now()-86400000).toISOString()});
 await c.call('expenses','POST',{job_id:job,category:'Dump / disposal fees',amount_cents:8000,weight_lb:2000});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoices/'+encodeURIComponent(inv),'PATCH',{status:'sent'});
 b=(await c.call('business/insights')).body;
 const by=Object.fromEntries(b.insights.map(i=>[i.key,i]));
 assert.match(by.growth.headline,/\$400 invoiced in the last 90 days/);
 assert.match(by.disposal.headline,/\$80 in dump fees this year for 1 ton \(about \$80 per ton\)/);
 assert.match(by.jobs.headline,/made \$320 gross profit \(80% margin\)/);
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('business/insights')).status,403);
});

test('Home data: jobs ready to invoice and the phone inbox (only for people with phone access)',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:25000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Garage'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 let d=(await c.call('insights/dashboard')).body;
 assert.deepEqual(d.readyToInvoice,{count:1,cents:25000});
 assert.ok(d.inbox&&d.inbox.unread===0&&d.inbox.missed===0,'owner sees the inbox counts');
 const conv=crypto.randomUUID();
 await c.env.DB.prepare("INSERT INTO comm_conversations(id,phone,unread) VALUES (?,'+15855550111',2)").bind(conv).run();
 await c.env.DB.prepare("INSERT INTO comm_calls(id,conversation_id,direction,outcome,from_number) VALUES (?,?,'in','missed','+15855550111')").bind(crypto.randomUUID(),conv).run();
 d=(await c.call('insights/dashboard')).body;
 assert.equal(d.inbox.unread,1);assert.equal(d.inbox.missed,1);
 await c.call('workflows/job-to-invoice','POST',{id:job});
 assert.equal((await c.call('insights/dashboard')).body.readyToInvoice.count,0);
});
