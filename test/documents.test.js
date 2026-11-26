import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
async function signedIn(){const c=makeClient();await c.signIn();return c;}

test('printed quote is Garbage Gladiators-branded with line items, add-ons and total',async()=>{
 const c=await signedIn();
 await c.call('company','POST',{phone:'(207) 555-0142',email:'info@garbagegladiators.org'});
 const cust=(await c.call('customers','POST',{name:'Jane <Whitaker>',email:'jane@example.test'})).body.id;
 const prop=(await c.call('properties','POST',{customer_id:cust,address:'14 Elm St, Portland, ME 04101'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,property_id:prop,total_cents:0})).body.id;
 await c.call('quote_line_items','POST',{quote_id:q,description:'Full truck load',quantity:1.5,unit_price_cents:45000});
 await c.call('quote_line_items','POST',{quote_id:q,description:'Hot tub removal',quantity:1,unit_price_cents:30000,optional:true,selected:false});
 await c.call('workflows/quote-recalculate','POST',{id:q});
 const res=await c.raw('/print/quote/'+q);const html=await res.text();
 assert.equal(res.status,200);
 assert.match(html,/gg-logo\.png/);assert.match(html,/Garbage Gladiators/);assert.doesNotMatch(html,/jobfather/i);
 assert.match(html,/Jane &lt;Whitaker&gt;/,'escaped');assert.match(html,/14 Elm St/);assert.match(html,/\(207\) 555-0142/);
 assert.match(html,/Full truck load/);assert.match(html,/\$675\.00/);
 assert.match(html,/Optional add-ons/);assert.match(html,/Hot tub removal/);
 assert.match(html,/Valid until/);assert.match(html,/Accepted by/);
});

test('printed invoice shows payments and balance; documents need sign-in',async()=>{
 const c=await signedIn();
 const cust=(await c.call('customers','POST',{name:'Marcus Bell'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:40000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Basement cleanout'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoices/'+encodeURIComponent(inv),'PATCH',{status:'sent'});
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:15000,provider:'cash',key:'cash-key-0001'});
 const html=await (await c.raw('/print/invoice/'+encodeURIComponent(inv))).text();
 assert.match(html,/INVOICE|Invoice/);assert.match(html,/Basement cleanout/);assert.match(html,/\$150\.00/);assert.match(html,/Balance due/);assert.match(html,/\$250\.00/);
 assert.doesNotMatch(html,/jobfather/i);
 c.logout();
 assert.equal((await c.raw('/print/invoice/'+encodeURIComponent(inv))).status,302);
 assert.equal((await c.raw('/print/quote/'+q)).status,302);
});

test('company details: defaults, save, validation',async()=>{
 const c=await signedIn();
 const d=(await c.call('company')).body;assert.equal(d.name,'Garbage Gladiators');assert.equal(d.website,'garbagegladiators.org');
 assert.equal((await c.call('company','POST',{name:''})).status,400);
 assert.equal((await c.call('company','POST',{phone:'x'.repeat(41)})).status,400);
 assert.equal((await c.call('company','POST',{tagline:'Junk removal & hauling'})).body.tagline,'Junk removal & hauling');
});

test('address search formats US street addresses and tolerates failures',async()=>{
 const c=await signedIn();let asked;
 globalThis.fetch=async url=>{asked=String(url);return Response.json({features:[
  {properties:{housenumber:'14',street:'Elm Street',city:'Portland',state:'Maine',postcode:'04101',countrycode:'US'}},
  {properties:{housenumber:'14',street:'Elm Street',city:'Portland',state:'Maine',postcode:'04101',countrycode:'US'}},
  {properties:{name:'Elm Street',osm_key:'highway',city:'Westbrook',state:'Maine',countrycode:'US'}},
  {properties:{name:'Elmwood Park',osm_key:'leisure',city:'Portland',countrycode:'US'}},
  {properties:{housenumber:'14',street:'Elm St',city:'Toronto',countrycode:'CA'}}]});};
 const r=(await c.call('address-search?q=14%20elm%20st')).body;
 assert.deepEqual(r.map(x=>x.label),['14 Elm Street, Portland, Maine 04101','Elm Street, Westbrook, Maine']);
 assert.match(asked,/^https:\/\/photon\.komoot\.io\/api\/\?q=14\+elm\+st/);
 assert.deepEqual((await c.call('address-search?q=ab')).body,[],'too short: no lookup');
 globalThis.fetch=async()=>{throw new Error('down');};
 assert.deepEqual((await c.call('address-search?q=14%20elm')).body,[]);
 c.logout();assert.equal((await c.call('address-search?q=14%20elm')).status,401);
});
