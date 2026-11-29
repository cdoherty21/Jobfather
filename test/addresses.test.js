// Billing vs site addresses, leads, and where each address is used.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {parseAddress,formatAddress,sameAddress,stateCode} from '../src/address.js';

const B=p=>Object.fromEntries(Object.entries(p).map(([k,v])=>['billing_'+k,v]));
const HOME={street:'14 Elm St',unit:'Apt 2',city:'Penfield',state:'New York',zip:'14526'};
const SITE={street:'88 Lake Rd',city:'Webster',state:'NY',zip:'14580'};

test('address helpers: format, parse older one-line addresses, state codes, same-address check',()=>{
 assert.equal(formatAddress({...HOME,state:'NY'}),'14 Elm St, Apt 2, Penfield, NY 14526');
 assert.deepEqual(parseAddress('14 Elm St, Apt 2, Penfield, NY 14526'),{street:'14 Elm St',unit:'Apt 2',city:'Penfield',state:'NY',zip:'14526'});
 assert.deepEqual(parseAddress('9 Lilac Lane, Penfield, NY'),{street:'9 Lilac Lane',unit:null,city:'Penfield',state:'NY',zip:null});
 assert.equal(stateCode('new york'),'NY');
 assert.ok(sameAddress('14 Elm Street, Penfield, NY 14526-1234','14 elm st., penfield, ny 14526'));
 assert.ok(!sameAddress('14 Elm St, Penfield, NY','16 Elm St, Penfield, NY'));
});

test('client with the same billing and site address; with different ones; edited independently; old clients still work',async()=>{
 const c=makeClient();await c.signIn();
 // Same address: billing on the client, one property with the same address.
 const a=(await c.call('customers','POST',{name:'Ann Lee',...B(HOME)})).body.id;
 const pa=(await c.call('properties','POST',{customer_id:a,...HOME})).body.id;
 let cust=(await c.call('customers/'+a)).body;
 assert.deepEqual([cust.billing_street,cust.billing_unit,cust.billing_city,cust.billing_state,cust.billing_zip],['14 Elm St','Apt 2','Penfield','NY','14526'],'state stored as NY');
 let prop=(await c.call('properties/'+pa)).body;
 assert.equal(prop.address,'14 Elm St, Apt 2, Penfield, NY 14526');assert.equal(prop.city,'Penfield');
 // Different addresses.
 const b=(await c.call('customers','POST',{name:'Bob Ray',...B(HOME)})).body.id;
 const pb=(await c.call('properties','POST',{customer_id:b,...SITE})).body.id;
 assert.equal((await c.call('properties/'+pb)).body.address,'88 Lake Rd, Webster, NY 14580');
 // Editing billing doesn't touch the site, and the other way round.
 assert.equal((await c.call('customers/'+b,'PATCH',{billing_street:'PO Box 12',billing_unit:null})).status,200);
 assert.equal((await c.call('properties/'+pb)).body.address,'88 Lake Rd, Webster, NY 14580');
 assert.equal((await c.call('properties/'+pb,'PATCH',{street:'90 Lake Rd',unit:null,city:'Webster',state:'NY',zip:'14580'})).status,200);
 cust=(await c.call('customers/'+b)).body;assert.equal(cust.billing_street,'PO Box 12');assert.equal(cust.billing_city,'Penfield');
 assert.equal((await c.call('properties/'+pb)).body.address,'90 Lake Rd, Webster, NY 14580');
 // Validation: a partial address needs a street; bad ZIPs refused with a clear message.
 let r=await c.call('customers/'+b,'PATCH',{billing_street:null,billing_city:'Penfield'});assert.equal(r.status,400);assert.match(r.body.error,/street/);
 r=await c.call('properties','POST',{customer_id:b,street:'1 Main St',zip:'not a zip!!'});assert.equal(r.status,400);assert.match(r.body.error,/ZIP/);
 // Clearing every billing part removes the billing address.
 assert.equal((await c.call('customers/'+a,'PATCH',B({street:null,unit:null,city:null,state:null,zip:null}))).status,200);
 assert.equal((await c.call('customers/'+a)).body.billing_street,null);
 // An older client: one-line property, no billing address — still fine, and the address is split for editing.
 const old=(await c.call('customers','POST',{name:'Old Timer'})).body.id;
 const po=(await c.call('properties','POST',{customer_id:old,address:'5 Main St, Fairport, NY 14450'})).body.id;
 prop=(await c.call('properties/'+po)).body;assert.deepEqual([prop.street,prop.city,prop.state,prop.zip],['5 Main St','Fairport','NY','14450']);
});

test('several sites per client; the same address twice is not duplicated; jobs use the chosen site',async()=>{
 const c=makeClient();await c.signIn();
 const id=(await c.call('customers','POST',{name:'Acme Storage',...B(HOME)})).body.id;
 const p1=(await c.call('properties','POST',{customer_id:id,...SITE})).body.id;
 const p2=(await c.call('properties','POST',{customer_id:id,street:'3 Mill St',city:'Fairport',state:'NY',zip:'14450'})).body.id;
 const dup=await c.call('properties','POST',{customer_id:id,street:'88 Lake Road',city:'webster',state:'new york',zip:'14580'});
 assert.equal(dup.status,200);assert.equal(dup.body.id,p1);assert.equal(dup.body.existing,true);
 assert.equal((await c.call('properties?customer_id='+id)).body.length,2);
 const other=(await c.call('customers','POST',{name:'Other'})).body.id;
 assert.equal((await c.call('jobs','POST',{customer_id:other,property_id:p2})).status,400,'another client’s site is refused');
 const job=(await c.call('jobs','POST',{customer_id:id,property_id:p2,instructions:'Back shed, key under the mat'})).body.id;
 const j=(await c.call('jobs/'+encodeURIComponent(job))).body;
 assert.equal(j.property_address,'3 Mill St, Fairport, NY 14450');assert.equal(j.instructions,'Back shed, key under the mat');
 assert.equal((await c.call('jobs/'+encodeURIComponent(job),'PATCH',{instructions:'Front porch'})).status,200);
 assert.equal((await c.call('jobs/'+encodeURIComponent(job))).body.instructions,'Front porch','job description saves');
});

test('documents: billing address under Bill to; the service location shown only when different',async()=>{
 const c=makeClient();await c.signIn();
 const mk=async(name,bill,site)=>{const id=(await c.call('customers','POST',{name,...(bill?B(bill):{})})).body.id;const p=(await c.call('properties','POST',{customer_id:id,...site})).body.id;
  const q=(await c.call('quotes','POST',{customer_id:id,property_id:p,total_cents:20000,status:'approved'})).body.id;
  const j=(await c.call('workflows/quote-to-job','POST',{id:q})).body.id;await c.call('jobs/'+encodeURIComponent(j),'PATCH',{status:'completed'});
  const i=(await c.call('workflows/job-to-invoice','POST',{id:j})).body.id;
  return {quote:await (await c.raw('/print/quote/'+q)).text(),invoice:await (await c.raw('/print/invoice/'+encodeURIComponent(i))).text()};};
 const diff=await mk('Bob Ray',HOME,SITE);
 for(const doc of [diff.quote,diff.invoice]){assert.match(doc,/14 Elm St, Apt 2, Penfield, NY 14526/);assert.match(doc,/Service location/);assert.match(doc,/88 Lake Rd, Webster, NY 14580/);}
 assert.match(diff.invoice,/Bill to/);
 const same=await mk('Ann Lee',HOME,HOME);
 assert.doesNotMatch(same.invoice,/Service location/);assert.equal(same.invoice.split('14 Elm St, Apt 2, Penfield, NY 14526').length,2,'shown once');
 const legacy=await mk('Old Timer',null,{address:'5 Main St, Fairport, NY 14450'});
 assert.match(legacy.invoice,/5 Main St, Fairport, NY 14450/);assert.doesNotMatch(legacy.invoice,/Service location/);
});

test('leads: website requests stay off the client list and out of QuickBooks until quoted; then they are clients',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('customers','POST',{name:'Real Client'});
 const key=(await c.call('integrations/website')).body.key;
 const res=await c.raw('/intake/website',{method:'POST',headers:{'Content-Type':'application/json','X-Intake-Key':key},body:JSON.stringify({entry_id:'L1',form_id:'1',fields:[{type:'name',label:'Name',value:'Lena Lead'},{type:'email',label:'Email',value:'lena@example.com'},{type:'textarea',label:'Describe',value:'A couch'}]})});
 const lead=(await res.json()).customerId;
 assert.deepEqual((await c.call('customers?lead=0')).body.map(x=>x.name),['Real Client']);
 assert.deepEqual((await c.call('customers?lead=1')).body.map(x=>x.name),['Lena Lead']);
 assert.equal((await c.call('customers?q=Lena')).body.length,1,'still found by search (to quote them)');
 assert.equal((await c.env.DB.prepare('SELECT count(*) n FROM customers WHERE qb_sync_needed=1 AND lead=0 AND name=?').bind('Lena Lead').first()).n,0,'not queued for QuickBooks');
 await c.call('quotes','POST',{customer_id:lead,total_cents:5000});
 assert.equal((await c.call('customers/'+lead)).body.lead,0,'a quote makes them a client');
 assert.ok((await c.call('customers?lead=0')).body.some(x=>x.name==='Lena Lead'));
});

test('backup export includes billing and site address fields',async()=>{
 const c=makeClient();await c.signIn();
 const id=(await c.call('customers','POST',{name:'Ann Lee',...B(HOME)})).body.id;
 await c.call('properties','POST',{customer_id:id,...SITE});
 const out=await (await c.raw('/api/admin/export')).json();
 const cu=out.tables.customers.find(x=>x.id===id);assert.equal(cu.billing_street,'14 Elm St');assert.equal(cu.billing_state,'NY');
 const pr=out.tables.properties.find(x=>x.customer_id===id);assert.equal(pr.street,'88 Lake Rd');assert.equal(pr.zip,'14580');
});

test('billing defaults to the site when the client has no billing address of their own',async()=>{
 const c=makeClient();await c.signIn();
 // A site added to a client without a billing address becomes their billing address too.
 const a=(await c.call('customers','POST',{name:'Ann Lee'})).body.id;
 await c.call('properties','POST',{customer_id:a,...SITE});
 let x=(await c.call('customers/'+a)).body;assert.deepEqual([x.billing_street,x.billing_city,x.billing_state,x.billing_zip,x.billing_from_site],['88 Lake Rd','Webster','NY','14580',1]);
 // A second site doesn't change it; editing the site later doesn't either (they're independent from now on).
 const p2=(await c.call('properties','POST',{customer_id:a,street:'3 Mill St',city:'Fairport',state:'NY',zip:'14450'})).body.id;
 await c.call('properties/'+p2,'PATCH',{street:'5 Mill St',unit:null,city:'Fairport',state:'NY',zip:'14450'});
 assert.equal((await c.call('customers/'+a)).body.billing_street,'88 Lake Rd');
 // Typing a billing address makes it their own.
 await c.call('customers/'+a,'PATCH',{billing_street:'PO Box 1'});x=(await c.call('customers/'+a)).body;assert.equal(x.billing_street,'PO Box 1');assert.equal(x.billing_from_site,0);
 // A separately entered billing address is never replaced by a site.
 const b=(await c.call('customers','POST',{name:'Bob Ray',...B(HOME)})).body.id;
 await c.call('properties','POST',{customer_id:b,...SITE});
 assert.equal((await c.call('customers/'+b)).body.billing_street,'14 Elm St');
 // Existing clients (one-line site, no billing) are filled in by the background task.
 const {backfillAddresses}=await import('../src/address.js');
 const old=crypto.randomUUID(),pid=crypto.randomUUID();
 await c.env.DB.prepare("INSERT INTO customers(id,name) VALUES (?,'Adam Paulson')").bind(old).run();
 await c.env.DB.prepare("INSERT INTO properties(id,customer_id,address) VALUES (?,?,'393 High Street Extension, Fairport, New York 14450')").bind(pid,old).run();
 assert.deepEqual(await backfillAddresses(c.env),{split:1,billed:1});
 x=(await c.call('customers/'+old)).body;assert.deepEqual([x.billing_street,x.billing_city,x.billing_state,x.billing_zip],['393 High Street Extension','Fairport','NY','14450']);
 const p=(await c.call('properties/'+pid)).body;assert.equal(p.address,'393 High Street Extension, Fairport, New York 14450','the site line itself is unchanged');assert.equal(p.state,'NY');
 assert.deepEqual(await backfillAddresses(c.env),{split:0,billed:0},'nothing left to do');
});
