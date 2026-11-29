import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {venmoUrl} from '../src/documents.js';
const J=encodeURIComponent;

test('only real https Venmo links are used',()=>{
 assert.equal(venmoUrl('https://account.venmo.com/u/garbagegladiators'),'https://account.venmo.com/u/garbagegladiators');
 assert.equal(venmoUrl('https://venmo.com/u/x'),'https://venmo.com/u/x');
 for(const bad of ['','http://account.venmo.com/u/x','https://evil.com/venmo.com','javascript:alert(1)','https://venmo.com.evil.io/u/x'])assert.equal(venmoUrl(bad),null,bad);
});

test('invoices offer “Pay through Venmo” on the client page and printed invoice until paid; it can be turned off',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Connor Doherty',email:'c@example.com'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Hot tub',price_cents:10000})).body.id;
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 const r=(await c.call('invoices/'+J(inv)+'/send','POST',{})).body;
 const path=new URL(r.url).pathname;
 let html=await (await c.raw(path)).text();
 assert.match(html,/<a class="venmo-link" href="https:\/\/account\.venmo\.com\/u\/garbagegladiators"[^>]*>Pay through Venmo<\/a>/);
 assert.match(html,/Invoice 100\d/);// the note to put in Venmo
 const doc=await (await c.raw('/print/invoice/'+J(inv))).text();
 assert.match(doc,/>Pay through Venmo</);
 // A bad link is refused; an empty one hides Venmo.
 assert.equal((await c.call('company','POST',{venmo:'https://example.com/pay'})).status,400);
 assert.equal((await c.call('company','POST',{venmo:''})).status,200);
 html=await (await c.raw(path)).text();
 assert.ok(!/Venmo/.test(html));
 // Paid invoices don't ask for money.
 await c.call('company','POST',{venmo:'https://account.venmo.com/u/garbagegladiators'});
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:10000,provider:'other',key:'venmo-paid-1'});
 assert.ok(!/Venmo/.test(await (await c.raw(path)).text()));
 assert.ok(!/Pay through Venmo/.test(await (await c.raw('/print/invoice/'+J(inv))).text()));
});
