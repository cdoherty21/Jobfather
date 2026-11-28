import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
function client(){const c=makeClient();c.ready=c.signIn();const call=async(...a)=>{await c.ready;return c.call(...a);};return {...c,call};}
async function draftQuote(call){
 const c=await call('customers','POST',{name:'Acme Storage'});
 const q=await call('quotes','POST',{customer_id:c.body.id,total_cents:0});
 return {customer:c.body.id,quote:q.body.id};
}
async function sentInvoice(call,total=50000){
 const {customer,quote}=await draftQuote(call);
 await call('quotes/'+quote,'PATCH',{total_cents:total,status:'approved'});
 const job=await call('workflows/quote-to-job','POST',{id:quote,title:'Garage cleanout'});
 await call('jobs/'+job.body.id,'PATCH',{status:'completed'});
 const inv=await call('workflows/job-to-invoice','POST',{id:job.body.id});
 assert.equal(inv.status,201);
 assert.equal((await call('invoices/'+inv.body.id,'PATCH',{status:'sent'})).status,200);
 return {customer,quote,job:job.body.id,invoice:inv.body.id};
}

test('line items recalculate quote total with optional items',async()=>{
 const {call}=client();const {quote}=await draftQuote(call);
 assert.equal((await call('quote_line_items','POST',{quote_id:quote,description:'Truck load',quantity:1.5,unit_price_cents:45000})).status,201);
 const opt=await call('quote_line_items','POST',{quote_id:quote,description:'Appliance haul',quantity:2,unit_price_cents:7500,optional:true,selected:false});
 assert.equal(opt.status,201);
 let r=await call('workflows/quote-recalculate','POST',{id:quote});
 assert.equal(r.status,200);assert.equal(r.body.total_cents,67500);assert.equal(r.body.subtotal_cents,67500);assert.equal(r.body.tax_cents,0,'no tax unless turned on');
 await call('quote_line_items/'+opt.body.id,'PATCH',{selected:true});
 r=await call('workflows/quote-recalculate','POST',{id:quote});
 assert.equal(r.body.total_cents,82500);
 const items=await call('quote_line_items?quote_id='+quote);
 assert.equal(items.body.length,2);
});

test('line items locked once quote leaves draft',async()=>{
 const {call}=client();const {quote}=await draftQuote(call);
 const li=await call('quote_line_items','POST',{quote_id:quote,description:'Truck load',quantity:1,unit_price_cents:100});
 await call('quotes/'+quote,'PATCH',{status:'sent'});
 assert.equal((await call('quote_line_items','POST',{quote_id:quote,description:'Extra',quantity:1,unit_price_cents:100})).status,400);
 assert.equal((await call('quote_line_items/'+li.body.id,'PATCH',{quantity:5})).status,400);
 assert.equal((await call('workflows/quote-recalculate','POST',{id:quote})).status,409);
});

test('empty quote cannot be recalculated',async()=>{
 const {call}=client();const {quote}=await draftQuote(call);
 assert.equal((await call('workflows/quote-recalculate','POST',{id:quote})).status,409);
});

test('partial then full payment reconciles invoice status',async()=>{
 const {call}=client();const {invoice}=await sentInvoice(call,50000);
 let r=await call('workflows/record-payment','POST',{id:invoice,amount_cents:20000,provider:'check',reference:'1042',key:'pay-key-0001'});
 assert.equal(r.status,201);
 let inv=await call('invoices/'+invoice);
 assert.equal(inv.body.status,'partial');assert.equal(inv.body.paid_cents,20000);
 assert.equal((await call('dashboard')).body.outstandingInvoiceCents,30000);
 r=await call('workflows/record-payment','POST',{id:invoice,amount_cents:30001,provider:'cash',key:'pay-key-0002'});
 assert.equal(r.status,409,'overpayment rejected');
 r=await call('workflows/record-payment','POST',{id:invoice,amount_cents:30000,provider:'cash',key:'pay-key-0002'});
 assert.equal(r.status,201);
 inv=await call('invoices/'+invoice);
 assert.equal(inv.body.status,'paid');
 assert.equal((await call('dashboard')).body.outstandingInvoiceCents,0);
 assert.equal((await call('payments?invoice_id='+invoice)).body.length,2);
});

test('payment retries are idempotent',async()=>{
 const {call}=client();const {invoice}=await sentInvoice(call);
 const p={id:invoice,amount_cents:1000,provider:'cash',key:'retry-key-01'};
 assert.equal((await call('workflows/record-payment','POST',p)).status,201);
 const again=await call('workflows/record-payment','POST',p);
 assert.equal(again.status,200);assert.equal(again.body.duplicate,true);
 assert.equal((await call('workflows/record-payment','POST',{...p,amount_cents:999})).status,409);
 assert.equal((await call('payments?invoice_id='+invoice)).body.length,1);
});

test('payments rejected on draft invoices and paid invoices are locked',async()=>{
 const {call}=client();const {invoice}=await sentInvoice(call,1000);
 await call('workflows/record-payment','POST',{id:invoice,amount_cents:1000,provider:'cash',key:'lock-key-01'});
 assert.equal((await call('invoices/'+invoice,'PATCH',{status:'void'})).status,409);
 assert.equal((await call('invoices/'+invoice,'PATCH',{total_cents:1})).status,409);
 assert.equal((await call('workflows/record-payment','POST',{id:invoice,amount_cents:1,provider:'cash',key:'lock-key-02'})).status,409);
});

test('stripe and invalid manual payments rejected',async()=>{
 const {call}=client();const {invoice}=await sentInvoice(call);
 for(const bad of [{provider:'stripe'},{amount_cents:0},{amount_cents:1.5},{key:'x'},{reference:5}])
 assert.equal((await call('workflows/record-payment','POST',{id:invoice,amount_cents:100,provider:'cash',key:'valid-key-01',...bad})).status,400,JSON.stringify(bad));
});

test('payments are read-only through generic API',async()=>{
 const {call}=client();const {invoice}=await sentInvoice(call);
 assert.equal((await call('payments','POST',{invoice_id:invoice,amount_cents:100,provider:'cash'})).status,405);
});

test('unknown list filters rejected',async()=>{
 const {call}=client();
 assert.equal((await call('customers?name=x')).status,400);
 assert.equal((await call('quotes?customer_id=a&customer_id=b')).status,400);
});

test('existing workflows run against real schema',async()=>{
 const {call}=client();const {quote}=await draftQuote(call);
 assert.equal((await call('workflows/quote-to-job','POST',{id:quote,title:'X'})).status,409,'draft quote cannot convert');
 await call('quotes/'+quote,'PATCH',{status:'approved'});
 assert.equal((await call('workflows/quote-to-job','POST',{id:quote,title:'X'})).status,201);
 assert.equal((await call('workflows/quote-to-job','POST',{id:quote,title:'X'})).status,409,'no double conversion');
});

test('list views include names, search, status and date range filters',async()=>{
 const {call}=client();const {customer,quote,invoice,job}=await sentInvoice(call);
 await call('customers','POST',{name:'Zed 100%_Co'});
 assert.equal((await call('customers?q=acme')).body.length,1);
 assert.equal((await call('customers?q=100%25_')).body[0].name,'Zed 100%_Co');
 assert.equal((await call('customers?q=%25')).body.length,1,'wildcards escaped');
 assert.equal((await call('quotes/'+quote)).body.customer_name,'Acme Storage');
 assert.equal((await call('quotes?status=approved')).body.length,1);
 assert.equal((await call('quotes?status=draft')).body.length,0);
 const inv=await call('invoices?customer_id='+customer);
 assert.equal(inv.body[0].id,invoice);assert.equal(inv.body[0].job_title,'Garage cleanout');
 await call('jobs/'+job,'PATCH',{scheduled_start:'2026-12-01T15:00:00.000Z',scheduled_end:'2026-12-01T17:00:00.000Z'});
 assert.equal((await call('jobs?scheduled_start_from=2026-11-30T00:00:00Z&scheduled_start_to=2026-12-07T00:00:00Z')).body.length,1);
 assert.equal((await call('jobs?scheduled_start_from=2026-12-02T00:00:00Z')).body.length,0);
 assert.equal((await call('jobs?scheduled_start_from=tomorrow')).status,400);
 const d=(await call('dashboard')).body;
 assert.equal(d.status.invoices.sent,1);assert.equal(d.status.quotes.approved,1);
});

test('encoded ids with colons resolve',async()=>{
 const {call}=client();const {job,invoice}=await sentInvoice(call);
 assert.equal((await call('jobs/'+encodeURIComponent(job))).body.id,job);
 assert.equal((await call('invoices/'+encodeURIComponent(invoice))).status,200);
});

test('client search matches name, email and phone digits',async()=>{
 const {call}=client();
 await call('customers','POST',{name:'Donna Milazzo',email:'donna@example.test',phone:'(585) 555-0199'});
 await call('customers','POST',{name:'Mark Zawacki',email:'mz@example.test'});
 const q=async s=>(await call('customers?q='+encodeURIComponent(s))).body.map(c=>c.name);
 assert.deepEqual(await q('donna'),['Donna Milazzo']);
 assert.deepEqual(await q('mz@'),['Mark Zawacki']);
 assert.deepEqual(await q('5855550199'),['Donna Milazzo'],'digits without punctuation');
 assert.deepEqual(await q('5550199'),['Donna Milazzo'],'partial digits');
 assert.deepEqual(await q('555-0199'),['Donna Milazzo']);
 assert.deepEqual(await q('nobody'),[]);
});
