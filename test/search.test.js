import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {notify} from '../src/notify.js';

test('quotes and invoices get sequential numbers; owners can move numbering forward only',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com'})).body.id;
 const q1=(await c.call('quotes','POST',{customer_id:cust,total_cents:1000})).body.id;
 const q2=(await c.call('quotes','POST',{customer_id:cust,total_cents:2000})).body.id;
 assert.equal((await c.call('quotes/'+q1)).body.number,1001);assert.equal((await c.call('quotes/'+q2)).body.number,1002);
 let n=(await c.call('numbering')).body;assert.deepEqual(n.quote,{next:1003,highest:1002});assert.equal(n.invoice.next,1001);
 assert.equal((await c.call('numbering','POST',{quote:1002})).status,400,'can’t reuse a number');
 n=(await c.call('numbering','POST',{quote:5000,invoice:2400})).body;assert.equal(n.quote.next,5000);
 const q3=(await c.call('quotes','POST',{customer_id:cust,total_cents:3000})).body.id;
 assert.equal((await c.call('quotes/'+q3)).body.number,5000);
 // The number is what customers see on the printed quote.
 const doc=await (await c.raw('/print/quote/'+q3)).text().catch(()=>'');
 if(doc)assert.match(doc,/5000/);
 const job=(await c.call('jobs','POST',{customer_id:cust,quote_id:q1,title:'Garage',status:'completed'})).body.id;
 await c.env.DB.prepare("UPDATE quotes SET status='approved' WHERE id=?").bind(q1).run();
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 assert.equal((await c.call('invoices/'+inv)).body.number,2400);
 // Office staff can't change numbering.
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('numbering','POST',{quote:9000})).status,403);
});

test('universal search finds clients, properties, requests, quotes by number, jobs, invoices, payments, team and catalog',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Margaret Hollis',email:'mh@example.com',phone:'(585) 555-0187'})).body.id;
 await c.call('properties','POST',{customer_id:cust,address:'12 Orchard Lane, Penfield NY'});
 await c.call('requests','POST',{customer_id:cust,description:'Basement piano removal'});
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:45000})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,quote_id:q,title:'Hollis basement cleanout',status:'completed'})).body.id;
 await c.env.DB.prepare("UPDATE quotes SET status='approved' WHERE id=?").bind(q).run();
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoices/'+inv,'PATCH',{status:'sent'});
 const pay=await c.call('workflows/record-payment','POST',{id:inv,amount_cents:45000,provider:'check',reference:'CHK-7781',key:'test-pay-0001'});
 assert.ok(pay.status<300,JSON.stringify(pay.body));
 await c.call('catalog','POST',{kind:'service',name:'Piano haul-away',price_cents:25000});
 const s=async q=>(await c.call('search?q='+encodeURIComponent(q))).body.groups;
 const keys=g=>g.map(x=>x.key);
 let g=await s('hollis');
 for(const k of ['clients','requests','quotes','jobs','invoices','payments'])assert.ok(keys(g).includes(k),k);
 assert.equal(g.find(x=>x.key==='clients').items[0].href,'#/clients/'+cust);
 assert.ok(keys(await s('orchard')).includes('properties'));
 assert.ok(keys(await s('555-0187')).includes('clients'),'phone digits');
 assert.ok(keys(await s('5550187')).includes('clients'),'phone without dashes');
 g=await s('1001');assert.equal(g.find(x=>x.key==='quotes').items[0].title,'Quote #1001 · Margaret Hollis');
 assert.equal(g.find(x=>x.key==='invoices').items[0].title,'Invoice #1001 · Margaret Hollis');
 assert.ok(keys(await s('CHK-7781')).includes('payments'));
 assert.ok(keys(await s('piano')).includes('catalog'));
 assert.ok(keys(await s('owner')).includes('team'));
 assert.deepEqual(await s('x'),[],'needs 2+ characters');
 assert.deepEqual(await s('%%'),[],'wildcards are literal');
 // Crew only find their own jobs.
 const carl=(await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.deepEqual((await cc.call('search?q=hollis')).body.groups,[]);
 await c.call('jobs/'+job+'/crew','POST',{userIds:[carl]});
 g=(await cc.call('search?q=hollis')).body.groups;
 assert.deepEqual(keys(g),['jobs']);assert.equal(g[0].items.length,1);
 c.logout();assert.equal((await c.call('search?q=hollis')).status,401);
});

test('notification preferences hide chosen kinds for that person only',async()=>{
 const c=makeClient();await c.signIn();
 await notify(c.env,{kind:'quote_viewed',title:'Jane opened quote #1001'});
 await notify(c.env,{kind:'payment',title:'Payment received'});
 let p=(await c.call('account/notifications')).body;
 assert.ok(p.every(x=>x.on));
 p=(await c.call('account/notifications','POST',{quote_viewed:false})).body;
 assert.equal(p.find(x=>x.key==='quote_viewed').on,false);
 const n=(await c.call('notifications')).body;
 assert.deepEqual(n.items.map(i=>i.title),['Payment received']);assert.equal(n.unread,1);
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('notifications')).body.items.length,2,'others still see it');
});
