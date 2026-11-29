import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret} from '../src/settings.js';
import {hmacHex} from '../src/security.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const J=encodeURIComponent,ORIGIN='https://jobfather.test';

async function quotedJob(c,{total=60000,items=[['Full truck load',1,50000],['Mattress',2,5000]]}={}){
 const cust=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com',phone:'585-555-0199'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0})).body.id;
 for(const [i,[d,qty,p]] of items.entries())await c.call('quote_line_items','POST',{quote_id:q,description:d,quantity:qty,unit_price_cents:p,position:i});
 await c.call('quote_line_items','POST',{quote_id:q,description:'Unchosen add-on',quantity:1,unit_price_cents:9900,optional:true,selected:false});
 await c.call('workflows/quote-recalculate','POST',{id:q});
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Garage cleanout'})).body.id;
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 return {cust,q,job};
}
const form=(c,path,fields)=>c.raw(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:ORIGIN},body:new URLSearchParams(fields).toString()});
async function signedWebhook(c,obj,type='checkout.session.completed'){
 const event=JSON.stringify({type,data:{object:obj}});const t=Math.floor(Date.now()/1000),sig=await hmacHex('whsec_abc',t+'.'+event);
 return c.raw('/webhooks/stripe',{method:'POST',headers:{'Stripe-Signature':'t='+t+',v1='+sig,'Content-Type':'application/json'},body:event});
}

test('invoices copy the approved quote’s chosen items; drafts are editable, sent invoices are locked',async()=>{
 const c=makeClient();await c.signIn();
 const {job}=await quotedJob(c);
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 let items=(await c.call('invoice_line_items?invoice_id='+J(inv))).body;
 assert.deepEqual(items.map(i=>[i.description,i.quantity,i.unit_price_cents]),[['Full truck load',1,50000],['Mattress',2,5000]],'optional items the client didn’t pick are left out');
 const extra=(await c.call('invoice_line_items','POST',{invoice_id:inv,description:'Extra stairs',quantity:1,unit_price_cents:4000,position:2})).body.id;
 assert.equal((await c.call('workflows/invoice-recalculate','POST',{id:inv})).body.total_cents,64000);
 assert.equal((await c.call('invoice_line_items/'+J(extra)+'/delete','POST',{})).body.total_cents,60000);
 await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});
 assert.equal((await c.call('invoice_line_items','POST',{invoice_id:inv,description:'Late add',quantity:1,unit_price_cents:100})).status,400);
 assert.equal((await c.call('invoice_line_items/'+J(items[0].id),'PATCH',{unit_price_cents:1})).status,400);
 assert.equal((await c.call('invoice_line_items/'+J(items[0].id)+'/delete','POST',{})).status,409);
 assert.equal((await c.call('workflows/invoice-recalculate','POST',{id:inv})).status,409);
 const doc=await (await c.raw('/print/invoice/'+J(inv))).text();
 assert.match(doc,/Mattress/);assert.ok(!doc.includes('Unchosen add-on'));
});

test('jobs without a quote can be invoiced: $0 draft, add lines, then send',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Walk-in'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Couch pickup'})).body.id;
 assert.equal((await c.call('workflows/job-to-invoice','POST',{id:job})).status,409,'job must be completed');
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 assert.equal((await c.call('invoices/'+J(inv))).body.total_cents,0);
 assert.equal((await c.call('invoices/'+J(inv)+'/send','POST',{})).status,400,'can’t send a $0 invoice');
 await c.call('invoice_line_items','POST',{invoice_id:inv,description:'Couch',quantity:1,unit_price_cents:12500});
 await c.call('workflows/invoice-recalculate','POST',{id:inv});
 assert.equal((await c.call('invoices/'+J(inv)+'/send','POST',{})).status,200);
 // A quoted job whose quote isn't approved still can't be invoiced.
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:500})).body.id;
 const j2=(await c.call('jobs','POST',{customer_id:cust,quote_id:q,title:'Quoted'})).body.id;
 await c.call('jobs/'+J(j2),'PATCH',{status:'completed'});
 assert.equal((await c.call('workflows/job-to-invoice','POST',{id:j2})).status,409);
});

test('sending an invoice sets the due date from payment terms; the client views it and pays with a tip',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('company','POST',{paymentTermsDays:'15'});
 assert.equal((await c.call('company','POST',{paymentTermsDays:'abc'})).status,400);
 const {job}=await quotedJob(c);
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 const r=(await c.call('invoices/'+J(inv)+'/send','POST',{message:'Thanks for choosing us!'})).body;
 const expectDue=new Date(Date.now()+15*86400000).toISOString().slice(0,10);
 assert.equal(r.dueDate,expectDue);
 let invoice=(await c.call('invoices/'+J(inv))).body;
 assert.equal(invoice.status,'sent');assert.equal(invoice.due_date,expectDue);assert.ok(invoice.sent_at);
 const path=new URL(r.url).pathname;
 assert.match(path,/^\/hub\/[A-Za-z0-9_-]{43}\/invoices\//);
 // Hub page: no online payment until Stripe is connected.
 let html=await (await c.raw(path)).text();
 assert.match(html,/Mattress/);assert.match(html,/Thanks for choosing us!/);assert.match(html,/\$600\.00/);assert.match(html,/Pay through Venmo/);assert.ok(!/please contact us/.test(html),'Venmo shown instead of “contact us”');
 assert.ok((await c.call('invoices/'+J(inv))).body.viewed_at);
 assert.ok((await c.call('notifications')).body.items.some(n=>n.kind==='invoice_viewed'));
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',webhookId:'we_1',webhookVersion:2,mode:'test',accountName:'GG'});
 html=await (await c.raw(path)).text();
 assert.match(html,/Add a tip for the crew/);assert.match(html,/15%<small>\$90\.00/);
 const calls=[];
 globalThis.fetch=async(url,init)=>{url=String(url);if(url.startsWith('https://api.stripe.com/')){calls.push(new URLSearchParams(init.body));return Response.json({id:'cs_1',url:'https://checkout.stripe.com/c/pay/cs_1'});}return realFetch(url,init);};
 const res=await form(c,path+'/pay',{tip:'15'});
 assert.equal(res.status,303);assert.equal(res.headers.get('Location'),'https://checkout.stripe.com/c/pay/cs_1');
 assert.equal(calls[0].get('line_items[0][price_data][unit_amount]'),'69000');assert.equal(calls[0].get('metadata[tip_cents]'),'9000');assert.equal(calls[0].get('metadata[invoice_id]'),inv);
 // Custom tips are capped; tips can be switched off.
 await form(c,path+'/pay',{tip:'custom',tip_custom:'5000'});
 assert.equal(calls[1].get('metadata[tip_cents]'),'60000','capped at the larger of the balance or $100');
 await c.call('hub/settings','POST',{allowTips:false});
 await form(c,path+'/pay',{tip:'20'});assert.equal(calls[2].get('metadata[tip_cents]'),'0');
 // Stripe confirms: invoice paid, tip kept separately, team notified.
 assert.equal((await signedWebhook(c,{id:'cs_1',payment_status:'paid',amount_total:69000,payment_intent:'pi_tip',metadata:{invoice_id:inv,tip_cents:'9000',app:'gg-billing'}})).status,200);
 invoice=(await c.call('invoices/'+J(inv))).body;
 assert.equal(invoice.status,'paid');assert.equal(invoice.paid_cents,60000);
 const [p]=(await c.call('payments?invoice_id='+J(inv))).body;
 assert.equal(p.amount_cents,60000);assert.equal(p.tip_cents,9000);
 assert.ok((await c.call('notifications')).body.items.some(n=>n.kind==='payment'&&/\$90\.00 tip/.test(n.title)));
 // Refunded in Stripe: recorded on the payment, invoice not reopened.
 assert.equal((await signedWebhook(c,{id:'ch_1',payment_intent:'pi_tip',amount_refunded:20000},'charge.refunded')).status,200);
 assert.equal((await c.call('payments?invoice_id='+J(inv))).body[0].refunded_cents,20000);
 assert.equal((await c.call('invoices/'+J(inv))).body.status,'paid');
 assert.ok((await c.call('notifications')).body.items.some(n=>n.kind==='refund'));
});

test('existing Stripe connections get the refund event added once',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',webhookId:'we_old',mode:'test',accountName:'GG'});
 const calls=[];globalThis.fetch=async(url,init)=>{calls.push({url:String(url),body:new URLSearchParams(init?.body||'')});return Response.json({id:'we_old'});};
 const {stripeMaintenance}=await import('../src/stripe.js');
 await stripeMaintenance(c.env);await stripeMaintenance(c.env);
 assert.equal(calls.length,1);assert.match(calls[0].url,/webhook_endpoints\/we_old$/);
 assert.deepEqual(calls[0].body.getAll('enabled_events[]'),['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','charge.refunded','payment_intent.succeeded','payment_intent.payment_failed']);
});

test('batch invoicing: completed jobs ready to bill, skips unapproved quotes and $0 sends',async()=>{
 const c=makeClient();await c.signIn();
 const a=await quotedJob(c);
 const cust=(await c.call('customers','POST',{name:'No Quote Co'})).body.id;
 const b=(await c.call('jobs','POST',{customer_id:cust,title:'Unpriced job'})).body.id;await c.call('jobs/'+J(b),'PATCH',{status:'completed'});
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:500})).body.id;
 const d=(await c.call('jobs','POST',{customer_id:cust,quote_id:q,title:'Pending quote'})).body.id;await c.call('jobs/'+J(d),'PATCH',{status:'completed'});
 const list=(await c.call('billing/uninvoiced')).body;
 assert.equal(list.length,3);assert.equal(list.find(j=>j.id===d).ready,false);
 const r=(await c.call('billing/batch','POST',{jobIds:[a.job,b,d],send:true})).body;
 assert.equal(r.created.length,2);
 assert.equal(r.skipped.length,2);assert.ok(r.skipped.some(s=>/approved/.test(s.reason)));assert.ok(r.skipped.some(s=>/add line items/.test(s.reason)));
 assert.equal(r.sent.length,1);
 assert.equal((await c.call('billing/uninvoiced')).body.length,1);
 assert.equal((await c.call('billing/batch','POST',{jobIds:[]})).status,400);
});

test('quote line items can be removed on drafts',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Q'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0})).body.id;
 const a=(await c.call('quote_line_items','POST',{quote_id:q,description:'A',quantity:1,unit_price_cents:1000})).body.id;
 await c.call('quote_line_items','POST',{quote_id:q,description:'B',quantity:1,unit_price_cents:500});
 assert.equal((await c.call('quote_line_items/'+a+'/delete','POST',{})).body.total_cents,500);
 await c.call('quotes/'+q,'PATCH',{status:'sent'});
 const rest=(await c.call('quote_line_items?quote_id='+q)).body[0].id;
 assert.equal((await c.call('quote_line_items/'+rest+'/delete','POST',{})).status,409);
});
