import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
const J=encodeURIComponent;

test('an approved quote can be edited until its job is billed; the job and its draft invoice follow',async()=>{
 const c=makeClient();await c.signIn();const D=c.env.DB;
 const cust=(await c.call('customers','POST',{name:'Connor'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0})).body.id;
 const li=(await c.call('quote_line_items','POST',{quote_id:q,description:'Hot tub',quantity:1,unit_price_cents:10000,position:0})).body.id;
 await c.call('workflows/quote-recalculate','POST',{id:q});
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q})).body.id;
 const jobValue=async()=>(await c.call('jobs/'+J(job))).body.quote_total_cents;
 assert.equal(await jobValue(),10000);

 // Change the price and add a line on the approved quote.
 assert.equal((await c.call('quote_line_items/'+li,'PATCH',{unit_price_cents:15000})).status,200);
 assert.equal((await c.call('quote_line_items','POST',{quote_id:q,description:'Deck boards',quantity:2,unit_price_cents:2500,position:1})).status,201);
 const r=await c.call('workflows/quote-recalculate','POST',{id:q});
 assert.equal(r.status,200);assert.equal(r.body.total_cents,20000);
 assert.equal(await jobValue(),20000);
 assert.equal((await c.call('quotes/'+q)).body.status,'approved');// still approved
 assert.ok((await D.prepare("SELECT 1 FROM quote_events WHERE quote_id=? AND kind='edited'").bind(q).first()));

 // A draft invoice is rebuilt from the quote when it changes.
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 const extra=(await c.call('quote_line_items','POST',{quote_id:q,description:'Haul-away fee',quantity:1,unit_price_cents:5000,position:2})).body.id;
 const r2=await c.call('workflows/quote-recalculate','POST',{id:q});
 assert.equal(r2.body.invoicesUpdated,1);
 const lines=(await c.call('invoice_line_items?invoice_id='+J(inv))).body;
 assert.deepEqual(lines.map(l=>l.description),['Hot tub','Deck boards','Haul-away fee']);
 assert.equal((await c.call('invoices/'+J(inv))).body.total_cents,25000);
 // Removing a line works too.
 assert.equal((await c.call('quote_line_items/'+extra+'/delete','POST',{})).status,200);
 assert.equal((await c.call('invoices/'+J(inv))).body.total_cents,20000);

 // Once the invoice is sent, the quote is locked.
 await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});
 assert.notEqual((await c.call('quote_line_items/'+li,'PATCH',{unit_price_cents:1})).status,200);
 assert.equal((await c.call('workflows/quote-recalculate','POST',{id:q})).status,409);
 assert.equal((await c.call('quote_line_items','POST',{quote_id:q,description:'Late add',quantity:1,unit_price_cents:100})).status,400);
});

test('sent and declined quotes still can’t be edited directly',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Ann'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0})).body.id;
 await c.call('quote_line_items','POST',{quote_id:q,description:'Couch',quantity:1,unit_price_cents:100,position:0});
 await c.call('quotes/'+q,'PATCH',{status:'sent'});
 assert.equal((await c.call('quote_line_items','POST',{quote_id:q,description:'X',quantity:1,unit_price_cents:1})).status,400);
});
