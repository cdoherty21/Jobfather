import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
const del=(c,what,id)=>c.call(what+'/'+encodeURIComponent(id)+'/delete','POST',{});

async function setup(){
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com'})).body.id;
 return {c,D:c.env.DB,cust};
}

test('a job made by mistake is deleted with its costs, checklists and crew; its quote can be converted again',async()=>{
 const {c,D,cust}=await setup();
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:5000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q})).body.id;
 await c.call('expenses','POST',{job_id:job,category:'Fuel',amount_cents:1200});
 const r=await del(c,'jobs',job);
 assert.equal(r.status,200);
 assert.equal((await c.call('jobs/'+encodeURIComponent(job))).status,404);
 assert.equal((await D.prepare('SELECT count(*) n FROM expenses WHERE job_id=?').bind(job).first()).n,0);
 assert.equal((await c.call('workflows/quote-to-job','POST',{id:q})).status,201);// convert again
});

test('jobs with an invoice or logged crew time are kept',async()=>{
 const {c,D,cust}=await setup();
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Cleanout',price_cents:1000})).body.id;
 await c.call('jobs/'+job,'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 const r=await del(c,'jobs',job);
 assert.equal(r.status,409);assert.match(r.body.error,/invoice/);
 // Deleting the draft invoice frees the job, and it can be invoiced again.
 assert.equal((await del(c,'invoices',inv)).status,200);
 assert.equal((await D.prepare('SELECT count(*) n FROM invoice_line_items WHERE invoice_id=?').bind(inv).first()).n,0);
 assert.equal((await c.call('workflows/job-to-invoice','POST',{id:job})).status,201);
 const job2=(await c.call('jobs','POST',{customer_id:cust,title:'Other'})).body.id;
 const owner=(await D.prepare('SELECT id FROM users LIMIT 1').first()).id;
 await D.prepare("INSERT INTO time_entries(id,user_id,job_id,started_at,ended_at,source,created_by) VALUES ('t1',?,?,'2026-11-01T10:00:00Z','2026-11-01T11:00:00Z','manual',?)").bind(owner,job2,owner).run();
 const r2=await del(c,'jobs',job2);
 assert.equal(r2.status,409);assert.match(r2.body.error,/time/);
});

test('sent and void invoices can be deleted; paid or QuickBooks ones are kept',async()=>{
 const {c,D,cust}=await setup();
 const invoiced=async title=>{const job=(await c.call('jobs','POST',{customer_id:cust,title,price_cents:1000})).body.id;await c.call('jobs/'+job,'PATCH',{status:'completed'});return {job,inv:(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id};};
 const a=await invoiced('Sent one');
 await c.call('invoices/'+encodeURIComponent(a.inv),'PATCH',{status:'sent'});
 assert.equal((await del(c,'invoices',a.inv)).status,200);
 assert.equal((await c.call('workflows/job-to-invoice','POST',{id:a.job})).status,201);// job can be invoiced again
 const b=await invoiced('Voided one');
 await c.call('invoices/'+encodeURIComponent(b.inv),'PATCH',{status:'void'});
 assert.equal((await del(c,'invoices',b.inv)).status,200);
 const p=await invoiced('Paid one');
 await c.call('invoices/'+encodeURIComponent(p.inv),'PATCH',{status:'sent'});
 assert.equal((await c.call('workflows/record-payment','POST',{id:p.inv,amount_cents:500,provider:'cash',key:'pay-12345678'})).status,201);
 const r=await del(c,'invoices',p.inv);
 assert.equal(r.status,409);assert.match(r.body.error,/payment/);
 const q=await invoiced('In QuickBooks');
 await D.prepare("UPDATE invoices SET qb_id='77' WHERE id=?").bind(q.inv).run();
 const r2=await del(c,'invoices',q.inv);
 assert.equal(r2.status,409);assert.match(r2.body.error,/QuickBooks/);
});

test('a request is deleted with its photos; a quote made from it is kept',async()=>{
 const {c,D,cust}=await setup();
 const req=(await c.call('requests','POST',{customer_id:cust,description:'Couch'})).body.id;
 await D.prepare("INSERT INTO request_photos(id,request_id,source,url) VALUES ('p1',?,'url','https://example.com/a.jpg')").bind(req).run();
 const q=(await c.call('quotes','POST',{customer_id:cust,request_id:req,total_cents:0})).body.id;
 assert.equal((await del(c,'requests',req)).status,200);
 assert.equal((await c.call('requests/'+req)).status,404);
 assert.equal((await D.prepare('SELECT count(*) n FROM request_photos').first()).n,0);
 const kept=(await c.call('quotes/'+q)).body;
 assert.equal(kept.id,q);assert.equal(kept.request_id,null);
});

test('a client with only requests and addresses can be deleted; one with quotes or jobs is kept',async()=>{
 const {c,D,cust}=await setup();
 await c.call('requests','POST',{customer_id:cust,description:'Couch'});
 await c.call('properties','POST',{customer_id:cust,street:'12 Elm St',city:'Penfield',state:'NY'});
 assert.equal((await del(c,'customers',cust)).status,200);
 assert.equal((await c.call('customers/'+cust)).status,404);
 for(const t of ['requests','properties'])assert.equal((await D.prepare(`SELECT count(*) n FROM ${t} WHERE customer_id=?`).bind(cust).first()).n,0,t);
 const other=(await c.call('customers','POST',{name:'Bob'})).body.id;
 await c.call('quotes','POST',{customer_id:other,total_cents:0});
 const r=await del(c,'customers',other);
 assert.equal(r.status,409);assert.match(r.body.error,/quotes/);
});

test('an unused service address can be removed; one on a job is kept',async()=>{
 const {c,cust}=await setup();
 const p1=(await c.call('properties','POST',{customer_id:cust,street:'1 A St',city:'Webster',state:'NY'})).body.id;
 const p2=(await c.call('properties','POST',{customer_id:cust,street:'2 B St',city:'Webster',state:'NY'})).body.id;
 await c.call('jobs','POST',{customer_id:cust,property_id:p2,title:'Cleanout'});
 assert.equal((await del(c,'properties',p1)).status,200);
 assert.equal((await del(c,'properties',p2)).status,409);
});

test('a job cost can be removed',async()=>{
 const {c,cust}=await setup();
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Cleanout'})).body.id;
 const e=(await c.call('expenses','POST',{job_id:job,category:'Fuel',amount_cents:1200})).body.id;
 assert.equal((await del(c,'expenses',e)).status,200);
 assert.equal((await c.call('expenses?job_id='+job)).body.length,0);
});
