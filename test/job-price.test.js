import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('a job without a quote has its own price; the invoice starts from it (with tax); crew never see it',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('billing/tax','POST',{enabled:true,rateBps:800});
 const cust=(await c.call('customers','POST',{name:'Jane Smith'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Garage cleanout — full truck',price_cents:45000,status:'unscheduled'})).body.id,J=encodeURIComponent(job);
 assert.equal((await c.call('jobs/'+J)).body.price_cents,45000);
 assert.equal((await c.call('jobs/'+J,'PATCH',{price_cents:-5})).status,400);
 assert.equal((await c.call('jobs/'+J,'PATCH',{price_cents:50000})).status,200,'price can be changed');
 assert.equal((await c.call('jobs?limit=10')).body[0].price_cents,50000);
 // Crew assigned to the job don't get the price.
 const carl=(await c.call('users','POST',{username:'carlcrew',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 await c.call('jobs/'+J+'/crew','POST',{userIds:[carl]});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carlcrew','crew-password-123456');
 const cj=(await cc.call('crew/jobs/'+J)).body;assert.equal(cj.title,'Garage cleanout — full truck');assert.equal(cj.price_cents,undefined);
 assert.equal((await cc.call('jobs/'+J)).status,403);
 // Invoice: $500 + 8% tax, one line with the job title.
 await c.call('jobs/'+J,'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 const i=(await c.call('invoices/'+encodeURIComponent(inv))).body;
 assert.deepEqual([i.subtotal_cents,i.tax_cents,i.total_cents],[50000,4000,54000]);
 const lines=(await c.call('invoice_line_items?invoice_id='+encodeURIComponent(inv))).body;
 assert.deepEqual(lines.map(l=>[l.description,l.unit_price_cents,l.taxable]),[['Garage cleanout — full truck',50000,1]]);
 assert.equal((await c.call('workflows/invoice-recalculate','POST',{id:inv})).body.total_cents,54000,'recalculation agrees');
});

test('a job without a price still invoices as before ($0 draft to fill in)',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Bob'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Pickup',status:'completed'})).body.id;
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 assert.equal((await c.call('invoices/'+encodeURIComponent(inv))).body.total_cents,0);
});

test('jobs are named after the client: no title needed, renaming the client renames them, calendar shows the name, invoice line says the service',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Maria Lopez'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,price_cents:30000,status:'scheduled',scheduled_start:'2027-01-05T15:00:00.000Z'})).body.id;
 assert.equal((await c.call('jobs/'+encodeURIComponent(job))).body.title,'Maria Lopez');
 const titled=(await c.call('jobs','POST',{customer_id:cust,title:'Shed teardown'})).body.id;
 await c.call('customers/'+cust,'PATCH',{name:'Maria Lopez-Garcia'});
 assert.equal((await c.call('jobs/'+encodeURIComponent(job))).body.title,'Maria Lopez-Garcia','follows the client');
 assert.equal((await c.call('jobs/'+encodeURIComponent(titled))).body.title,'Shed teardown','a written description is kept');
 assert.equal((await c.env.DB.prepare('SELECT gcal_sync_needed n FROM jobs WHERE id=?').bind(job).first()).n,1,'calendar event refreshed');
 const {eventBody}=await import('../src/google.js');
 assert.equal(eventBody({id:job,title:'Maria Lopez-Garcia',customer_name:'Maria Lopez-Garcia',status:'scheduled',scheduled_start:'2027-01-05T15:00:00.000Z'},'').summary,'Maria Lopez-Garcia');
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 assert.deepEqual((await c.call('invoice_line_items?invoice_id='+encodeURIComponent(inv))).body.map(l=>[l.description,l.unit_price_cents]),[['Junk removal',30000]]);
 // Quote → job: named after the client too.
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:10000,status:'approved'})).body.id;
 const qj=(await c.call('workflows/quote-to-job','POST',{id:q})).body.id;
 assert.equal((await c.call('jobs/'+encodeURIComponent(qj))).body.title,'Maria Lopez-Garcia');
});

test('changing the job price updates its draft invoice (with tax); sent invoices and hand-edited ones are left alone',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('billing/tax','POST',{enabled:true,rateBps:800});
 const cust=(await c.call('customers','POST',{name:'Adam P'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,price_cents:50000,status:'completed'})).body.id,J=encodeURIComponent(job);
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id,I=encodeURIComponent(inv);
 assert.equal((await c.call('invoices/'+I)).body.total_cents,54000);
 let r=(await c.call('jobs/'+J,'PATCH',{price_cents:45000})).body;
 assert.deepEqual(r.invoiceUpdated,[{id:inv,total_cents:48600}]);
 let i=(await c.call('invoices/'+I)).body;assert.deepEqual([i.subtotal_cents,i.tax_cents,i.total_cents],[45000,3600,48600]);
 assert.deepEqual((await c.call('invoice_line_items?invoice_id='+I)).body.map(l=>[l.description,l.unit_price_cents]),[['Junk removal',45000]]);
 // A $0 draft (made before a price was set) gets its line when the price is set.
 const job2=(await c.call('jobs','POST',{customer_id:cust,status:'completed'})).body.id;
 const inv2=(await c.call('workflows/job-to-invoice','POST',{id:job2})).body.id;
 assert.equal((await c.call('jobs/'+encodeURIComponent(job2),'PATCH',{price_cents:20000})).body.invoiceUpdated[0].total_cents,21600);
 assert.equal((await c.call('invoice_line_items?invoice_id='+encodeURIComponent(inv2))).body.length,1);
 // Hand-edited invoice (two lines): not changed, reported.
 await c.call('invoice_line_items','POST',{invoice_id:inv,description:'Mattress fee',quantity:1,unit_price_cents:2500,position:1});
 r=(await c.call('jobs/'+J,'PATCH',{price_cents:40000})).body;assert.deepEqual(r.invoiceManual,[inv]);
 // Sent invoice: locked, reported.
 await c.call('invoice_line_items/'+encodeURIComponent(inv)+'%3A1','PATCH',{unit_price_cents:40000}).catch(()=>{});
 await c.call('workflows/invoice-recalculate','POST',{id:inv});
 await c.call('invoices/'+I,'PATCH',{status:'sent'});
 const before=(await c.call('invoices/'+I)).body.total_cents;
 r=(await c.call('jobs/'+J,'PATCH',{price_cents:99900})).body;assert.deepEqual(r.invoiceLocked,[inv]);
 assert.equal((await c.call('invoices/'+I)).body.total_cents,before,'a sent invoice never changes on its own');
});
