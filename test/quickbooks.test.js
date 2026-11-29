import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret,setPlain} from '../src/settings.js';
import {fakeQuickBooks} from './qb-helpers.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});

async function setup(){
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'quickbooks',{clientId:'id',clientSecret:'sec',environment:'sandbox',realmId:'999',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()-1,refreshExpiresAt:Date.now()+1e9}});
 await setPlain(c.env,'quickbooks_options',{itemId:'7',autoSync:true,expenseAccountId:'80',payFromAccountId:'35',payFromType:'Bank',categoryAccounts:{Labor:'81'}});
 const qb=fakeQuickBooks();globalThis.fetch=qb.fetch;
 const sync=async()=>{const r=await c.call('integrations/quickbooks/sync','POST',{});assert.equal(r.status,200,JSON.stringify(r.body));return r.body;};
 const syncAll=async()=>{let r,n=0;do{r=await sync();}while(r.more&&++n<20);return r;};
 return {c,qb,sync,syncAll};
}
async function completedJobWithInvoice(c,name,total){
 const cust=(await c.call('customers','POST',{name,email:name.split(' ')[0].toLowerCase()+'@example.test'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:total})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Cleanout for '+name})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 return {cust,job,inv};
}

test('retroactive: existing clients, invoices, payments and expenses all reach QuickBooks; QB clients come in',async()=>{
 const {c,qb,syncAll}=await setup();
 qb.addCustomer('Existing QB Customer','old@example.test');
 qb.addCustomer("Acme's Storage");                                   // already in QuickBooks: must be linked, not duplicated
 const lonely=(await c.call('customers','POST',{name:'No Invoice Yet'})).body.id;
 await c.call('customers','POST',{name:"Acme's Storage"});
 const a=await completedJobWithInvoice(c,'Jane Whitaker',42500);
 await c.call('invoices/'+encodeURIComponent(a.inv),'PATCH',{status:'sent'});
 await c.call('workflows/record-payment','POST',{id:a.inv,amount_cents:10000,provider:'check',reference:'2231',key:'check-key-0001'});
 await c.call('expenses','POST',{job_id:a.job,category:'Dump / disposal fees',amount_cents:8600,weight_lb:1200});
 await c.call('expenses','POST',{job_id:a.job,category:'Labor',amount_cents:24000});
 for(let i=0;i<30;i++)await c.call('customers','POST',{name:'Backfill '+i});  // bigger than one run's budget

 const last=await syncAll();
 assert.equal(last.more,false);
 const names=[...qb.db.Customer.values()].map(x=>x.DisplayName);
 assert.equal(names.filter(n=>n==="Acme's Storage").length,1,'no duplicate');
 for(const n of ['No Invoice Yet','Jane Whitaker','Backfill 29'])assert.ok(names.includes(n),n);
 const local=(await c.call('customers?limit=100')).body;
 assert.ok(local.some(x=>x.name==='Existing QB Customer'&&x.email==='old@example.test'),'QB client imported');
 assert.ok(local.every(x=>x.qb_id),'every client linked');
 assert.equal(local.filter(x=>x.name==="Acme's Storage").length,1,'existing app client linked to QB, not duplicated');
 assert.ok((await c.call('customers/'+lonely)).body.qb_id);
 assert.equal(qb.db.Invoice.size,1);assert.equal(qb.db.Payment.size,1);
 const purchases=[...qb.db.Purchase.values()];
 assert.equal(purchases.length,2);
 const labor=purchases.find(p=>p.Line[0].Description.startsWith('Labor'));
 assert.equal(labor.Line[0].AccountBasedExpenseLineDetail.AccountRef.value,'81','category mapped');
 const dump=purchases.find(p=>p.Line[0].Description.startsWith('Dump'));
 assert.equal(dump.Line[0].AccountBasedExpenseLineDetail.AccountRef.value,'80');assert.equal(dump.Line[0].Amount,86);assert.equal(dump.AccountRef.value,'35');assert.equal(dump.PaymentType,'Cash');
 const jane=[...qb.db.Customer.values()].find(x=>x.DisplayName==='Jane Whitaker');
 assert.equal(dump.Line[0].AccountBasedExpenseLineDetail.CustomerRef.value,jane.Id,'expense tagged to client');
 const status=(await c.call('integrations')).body.quickbooks;
 assert.deepEqual(status.pending,{customers:0,invoices:0,payments:0,expenses:0});
});

test('proactive: edits flow to QuickBooks, voids are voided, QB edits flow back, nothing re-sent',async()=>{
 const {c,qb,syncAll}=await setup();
 const a=await completedJobWithInvoice(c,'Marcus Bell',20000);
 await c.call('invoices/'+encodeURIComponent(a.inv),'PATCH',{status:'sent'});
 const exp=(await c.call('expenses','POST',{job_id:a.job,category:'Fuel',amount_cents:3000})).body.id;
 await syncAll();
 const before=qb.calls.length;
 const idle=await syncAll();
 assert.deepEqual([idle.customers,idle.invoices,idle.payments,idle.expenses,idle.imported],[0,0,0,0,0]);
 assert.ok(qb.calls.slice(before).every(([m,u])=>m==='GET'),'idle sync only reads');

 await c.call('customers/'+a.cust,'PATCH',{phone:'(555) 908-2231',email:'marcus@newmail.test'});
 await c.call('expenses/'+exp,'PATCH',{amount_cents:4500});
 await c.call('invoices/'+encodeURIComponent(a.inv),'PATCH',{total_cents:25000});
 const r=await syncAll();
 assert.equal(r.customers,1);assert.equal(r.expenses,1);assert.equal(r.invoices,1);
 const qc=[...qb.db.Customer.values()].find(x=>x.DisplayName==='Marcus Bell');
 assert.equal(qc.PrimaryPhone.FreeFormNumber,'(555) 908-2231');assert.equal(qc.PrimaryEmailAddr.Address,'marcus@newmail.test');
 assert.equal([...qb.db.Purchase.values()][0].Line[0].Amount,45);
 assert.equal([...qb.db.Invoice.values()][0].Line[0].Amount,250);
 assert.equal(qb.db.Purchase.size,1,'updated, not duplicated');

 // Edited in QuickBooks -> comes back to the app.
 qb.db.Customer.set(qc.Id,{...qc,DisplayName:'Marcus Bell Jr',SyncToken:String(Number(qc.SyncToken)+1),MetaData:{LastUpdatedTime:new Date(Date.parse('2027-01-01')).toISOString()}});
 await syncAll();
 assert.equal((await c.call('customers/'+a.cust)).body.name,'Marcus Bell Jr');
 const after=await syncAll();assert.equal(after.customers,0,'pulled change not pushed back');

 await c.call('invoices/'+encodeURIComponent(a.inv),'PATCH',{status:'void'});
 await syncAll();
 assert.equal([...qb.db.Invoice.values()][0].Voided,true);
});

test('errors are recorded per record, do not block others, and can be retried',async()=>{
 const {c,qb,syncAll}=await setup();
 await c.call('customers','POST',{name:'Good Client'});
 const bad=(await c.call('customers','POST',{name:'Bad Client'})).body.id;
 const real=qb.fetch;
 globalThis.fetch=async(url,init={})=>{if(init.body&&String(init.body).includes('"DisplayName":"Bad Client"'))return Response.json({Fault:{Error:[{code:'2010',Detail:'Request has invalid or unsupported property'}]}},{status:400});return real(url,init);};
 const r=await syncAll();
 assert.equal(r.errors,1);assert.equal(r.more,false,'errored record does not keep the queue busy');
 assert.match((await c.call('customers/'+bad)).body.qb_error,/invalid or unsupported/);
 assert.ok([...qb.db.Customer.values()].some(x=>x.DisplayName==='Good Client'));
 assert.equal((await c.call('integrations')).body.quickbooks.errors.length,1);
 globalThis.fetch=real;
 await c.call('integrations/quickbooks/retry','POST',{});
 await syncAll();
 assert.ok((await c.call('customers/'+bad)).body.qb_id,'retried successfully');
});

test('expenses wait until expense accounts are chosen; accounts list is split by type',async()=>{
 const {c,qb,syncAll}=await setup();
 await setPlain(c.env,'quickbooks_options',{itemId:'7'});
 const a=await completedJobWithInvoice(c,'Dana Ortiz',10000);
 await c.call('expenses','POST',{job_id:a.job,category:'Fuel',amount_cents:1000});
 await syncAll();
 assert.equal(qb.db.Purchase.size,0);
 const accts=(await c.call('integrations/quickbooks/accounts')).body;
 assert.deepEqual(accts.payFrom.map(x=>x.id),['35']);assert.deepEqual(accts.expense.map(x=>x.id),['80','81']);
 await c.call('integrations/quickbooks/options','POST',{expenseAccountId:'80',payFromAccountId:'35',payFromType:'Bank'});
 await syncAll();
 assert.equal(qb.db.Purchase.size,1,'backfilled once configured');
});

test('quickbooks keys and oauth state are validated',async()=>{
 const c=makeClient();await c.signIn();
 assert.equal((await c.call('integrations/quickbooks','POST',{clientId:'short',clientSecret:'x',environment:'production'})).status,400);
 assert.equal((await c.call('integrations/quickbooks','POST',{clientId:'ABcd1234ABcd1234ABcd1234ABcd',clientSecret:'secretsecretsecretsecretsecret12',environment:'sandbox'})).status,200);
 const start=await c.raw('/oauth/quickbooks/start');
 assert.equal(start.status,302);const loc=new URL(start.headers.get('Location'));
 assert.equal(loc.host,'appcenter.intuit.com');assert.equal(loc.searchParams.get('redirect_uri'),'https://jobfather.test/oauth/quickbooks/callback');
 const bad=await c.raw('/oauth/quickbooks/callback?state=wrong&code=x&realmId=123');
 assert.match(bad.headers.get('Location'),/qb_error=/);
});

test('invoice line items reach QuickBooks as separate lines that add up to the total',async()=>{
 const {c,qb,syncAll}=await setup();
 const cust=(await c.call('customers','POST',{name:'Line Items Client'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Basement cleanout'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoice_line_items','POST',{invoice_id:inv,description:'Full truck load',quantity:1,unit_price_cents:55000,position:0});
 await c.call('invoice_line_items','POST',{invoice_id:inv,description:'Mattress fee',quantity:2,unit_price_cents:2500,position:1});
 await c.call('workflows/invoice-recalculate','POST',{id:inv});
 await c.call('invoices/'+encodeURIComponent(inv),'PATCH',{status:'sent'});
 await syncAll();
 const q=[...qb.db.Invoice.values()][0];
 assert.deepEqual(q.Line.map(l=>[l.Description,l.SalesItemLineDetail.Qty,l.SalesItemLineDetail.UnitPrice,l.Amount]),[['Full truck load',1,550,550],['Mattress fee',2,25,50]]);
 assert.equal(q.Line.reduce((n,l)=>n+l.Amount,0),600);
});

test('addresses: QuickBooks billing → billing, shipping → a site; matched not duplicated; address changes update; only billing is sent; leads wait',async()=>{
 const {c,qb,syncAll}=await setup();
 let t=Date.parse('2026-06-01T00:00:00Z');
 const put=rec=>{const prev=qb.db.Customer.get(rec.Id);qb.db.Customer.set(rec.Id,{SyncToken:prev?String(Number(prev.SyncToken)+1):'0',...prev,...rec,MetaData:{LastUpdatedTime:new Date(t+=60000).toISOString()}});};
 const addr=(l1,city,st,zip,l2)=>({Line1:l1,...(l2?{Line2:l2}:{}),City:city,CountrySubDivisionCode:st,PostalCode:zip});
 // Already in Jobfather (with their own billing address and site) — must be matched, not duplicated.
 const dana=(await c.call('customers','POST',{name:'Dana Wu',billing_street:'1 Oak St',billing_city:'Penfield',billing_state:'NY',billing_zip:'14526'})).body.id;
 await c.call('properties','POST',{customer_id:dana,street:'1 Oak St',city:'Penfield',state:'NY',zip:'14526'});
 const eve=(await c.call('customers','POST',{name:'Eve Stone',email:'eve@example.com'})).body.id;
 put({Id:'501',DisplayName:'Acme Rentals',BillAddr:addr('PO Box 40','Rochester','NY','14604'),ShipAddr:addr('77 Main St','Fairport','NY','14450','Suite 3')});
 put({Id:'502',DisplayName:'Ben Hart',BillAddr:addr('12 Pine Rd','Webster','New York','14580')});
 put({Id:'503',DisplayName:'Carl Box',BillAddr:{Line1:'PO Box 9',Line2:'Penfield, NY 14526'}});
 put({Id:'504',DisplayName:'Dana Wu',BillAddr:addr('9 Other Ave','Pittsford','NY','14534'),ShipAddr:addr('1 Oak Street','Penfield','NY','14526')});
 put({Id:'505',DisplayName:'Eve M. Stone',PrimaryEmailAddr:{Address:'EVE@example.com'},BillAddr:addr('3 Elm St','Brighton','NY','14618')});
 await syncAll();
 const q=sql=>c.env.DB.prepare(sql).all().then(r=>r.results);
 const byQb=async id=>(await q(`SELECT * FROM customers WHERE qb_id='${id}'`));
 const props=async cid=>(await q(`SELECT address,qb_ship FROM properties WHERE customer_id='${cid}' ORDER BY address`));
 const [acme]=await byQb('501');
 assert.deepEqual([acme.billing_street,acme.billing_city,acme.billing_zip],['PO Box 40','Rochester','14604']);
 assert.deepEqual(await props(acme.id),[{address:'77 Main St, Suite 3, Fairport, NY 14450',qb_ship:1}],'shipping address became the site');
 const [ben]=await byQb('502');assert.equal(ben.billing_state,'NY');
 assert.deepEqual(await props(ben.id),[{address:'12 Pine Rd, Webster, NY 14580',qb_ship:0}],'no shipping address: billed where the work is');
 const [carl]=await byQb('503');assert.equal(carl.billing_street,'PO Box 9');assert.equal(carl.billing_city,'Penfield');
 assert.deepEqual(await props(carl.id),[],'a PO box is never a site');
 const [d]=await byQb('504');assert.equal(d.id,dana,'matched by name');assert.equal(d.billing_street,'1 Oak St','Jobfather’s billing address kept');
 assert.equal((await props(dana)).length,1,'same site (1 Oak St = 1 Oak Street) not duplicated');
 const [e]=await byQb('505');assert.equal(e.id,eve,'matched by email');
 const count=async()=>(await q('SELECT (SELECT count(*) FROM customers) c,(SELECT count(*) FROM properties) p'))[0];
 const before=await count();
 // Importing again changes nothing.
 for(const id of ['501','502','504'])put({Id:id});
 await syncAll();assert.deepEqual(await count(),before,'no duplicate clients or sites');
 // Address change in QuickBooks: same client, billing updated, sites untouched.
 put({Id:'502',BillAddr:addr('500 New Rd','Webster','NY','14580')});
 await syncAll();
 const [ben2]=await byQb('502');assert.equal(ben2.id,ben.id);assert.equal(ben2.billing_street,'500 New Rd');
 assert.deepEqual(await props(ben.id),[{address:'12 Pine Rd, Webster, NY 14580',qb_ship:0}]);assert.deepEqual(await count(),before);
 // Out to QuickBooks: billing address only — never a job site.
 const fay=(await c.call('customers','POST',{name:'Fay Ng',billing_street:'8 Bay St',billing_unit:'Apt 1',billing_city:'Rochester',billing_state:'NY',billing_zip:'14607'})).body.id;
 await c.call('properties','POST',{customer_id:fay,street:'20 Lake Rd',city:'Webster',state:'NY',zip:'14580'});
 const gus=(await c.call('customers','POST',{name:'Gus Site Only'})).body.id;
 await c.call('properties','POST',{customer_id:gus,street:'30 Hill Rd',city:'Penfield',state:'NY',zip:'14526'});
 await syncAll();
 const qf=[...qb.db.Customer.values()].find(x=>x.DisplayName==='Fay Ng');
 assert.deepEqual(qf.BillAddr,{Line1:'8 Bay St',Line2:'Apt 1',City:'Rochester',CountrySubDivisionCode:'NY',PostalCode:'14607'});assert.equal(qf.ShipAddr,undefined);
 assert.equal([...qb.db.Customer.values()].find(x=>x.DisplayName==='Gus Site Only').BillAddr.Line1,'30 Hill Rd','no billing address of their own: it defaults to the site');
 // A client already in QuickBooks with a real billing address: a site added in Jobfather never overwrites it.
 const [b0]=await byQb('502');
 put({Id:'506',DisplayName:'Hal Kim',BillAddr:addr('1 Billing Way','Rochester','NY','14604')});await syncAll();
 const [hal]=await byQb('506');await c.env.DB.prepare('UPDATE customers SET billing_street=NULL,billing_unit=NULL,billing_city=NULL,billing_state=NULL,billing_zip=NULL,qb_sync_needed=0 WHERE id=?').bind(hal.id).run();
 await c.call('properties','POST',{customer_id:hal.id,street:'2 Site Rd',city:'Webster',state:'NY',zip:'14580'});
 assert.equal((await c.call('customers/'+hal.id)).body.billing_street,'2 Site Rd','defaults in Jobfather');
 await syncAll();
 assert.equal(qb.db.Customer.get('506').BillAddr.Line1,'1 Billing Way','QuickBooks’ billing address untouched');
 void b0;
 // Editing the billing address syncs; editing a site doesn't.
 await c.call('customers/'+fay,'PATCH',{billing_street:'9 Bay St'});await syncAll();
 assert.equal([...qb.db.Customer.values()].find(x=>x.DisplayName==='Fay Ng').BillAddr.Line1,'9 Bay St');
 // Leads don't reach QuickBooks.
 const key=(await c.call('integrations/website')).body.key;
 await c.raw('/intake/website',{method:'POST',headers:{'Content-Type':'application/json','X-Intake-Key':key},body:JSON.stringify({entry_id:'Q1',form_id:'1',fields:[{type:'name',label:'Name',value:'Lena Lead'},{type:'email',label:'Email',value:'lena@example.com'},{type:'textarea',label:'Describe',value:'Couch'}]})});
 await syncAll();
 assert.ok(![...qb.db.Customer.values()].some(x=>x.DisplayName==='Lena Lead'));
});
