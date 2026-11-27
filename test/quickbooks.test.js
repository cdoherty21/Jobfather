import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret,setPlain} from '../src/settings.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});

// In-memory stand-in for the QuickBooks Online API: stores entities, tracks SyncTokens, answers the queries the app uses.
function fakeQuickBooks(){
 const db={Customer:new Map(),Invoice:new Map(),Payment:new Map(),Purchase:new Map()};let seq=100,clock=Date.parse('2026-01-01T00:00:00Z');
 const calls=[];
 const save=(type,obj)=>{const id=obj.Id||String(++seq);const prev=db[type].get(id);
  if(prev&&String(obj.SyncToken)!==String(prev.SyncToken))return {error:{code:'5010',Message:'Stale Object Error'}};
  const rec={...(obj.sparse&&prev?prev:{}),...obj,Id:id,SyncToken:String(prev?Number(prev.SyncToken)+1:0),MetaData:{LastUpdatedTime:new Date(clock+=1000).toISOString()}};delete rec.sparse;
  db[type].set(id,rec);return {rec};};
 const fetch=async(url,init={})=>{
  url=String(url);calls.push([init.method||'GET',url]);
  if(url.includes('oauth2/v1/tokens'))return Response.json({access_token:'at2',refresh_token:'rt2',expires_in:3600,x_refresh_token_expires_in:8640000});
  const m=/\/v3\/company\/999\/([a-z]+)(?:\/(\d+))?\?(.*)$/.exec(url);if(!m)throw new Error('unexpected '+url);
  const [,entity,id,qs]=m,params=new URLSearchParams(qs);
  if(entity==='query'){
   const q=params.get('query');
   let r;
   if((r=/from Customer where DisplayName = '(.*)'$/.exec(q))){const name=r[1].replace(/\\'/g,"'");return Response.json({QueryResponse:{Customer:[...db.Customer.values()].filter(c=>c.DisplayName===name)}});}
   if((r=/from Customer where Metadata.LastUpdatedTime >= '(.+?)' orderby .* startposition (\d+) maxresults (\d+)/.exec(q))){
    const list=[...db.Customer.values()].filter(c=>c.MetaData.LastUpdatedTime>=new Date(r[1]).toISOString()).sort((a,b)=>a.MetaData.LastUpdatedTime.localeCompare(b.MetaData.LastUpdatedTime));
    return Response.json({QueryResponse:{Customer:list.slice(Number(r[2])-1,Number(r[2])-1+Number(r[3]))}});}
   if(/from Account/.test(q))return Response.json({QueryResponse:{Account:[{Id:'35',Name:'Checking',AccountType:'Bank'},{Id:'80',Name:'Dump Fees',AccountType:'Expense'},{Id:'81',Name:'Labor',AccountType:'Cost of Goods Sold'}]}});
   if(/from Item/.test(q))return Response.json({QueryResponse:{Item:[{Id:'7',Name:'Junk Removal'}]}});
   throw new Error('query '+q);
  }
  const type=entity[0].toUpperCase()+entity.slice(1);
  if(init.method==='GET'||!init.method){const rec=db[type].get(id);return rec?Response.json({[type]:rec}):Response.json({Fault:{Error:[{code:'610',Message:'Not found'}]}},{status:400});}
  const body=JSON.parse(init.body);
  if(params.get('operation')==='void'){const prev=db[type].get(body.Id);db[type].set(body.Id,{...prev,Voided:true,SyncToken:String(Number(prev.SyncToken)+1)});return Response.json({[type]:db[type].get(body.Id)});}
  if(type==='Customer'&&!body.Id&&[...db.Customer.values()].some(c=>c.DisplayName===body.DisplayName))return Response.json({Fault:{Error:[{code:'6240',Message:'Duplicate Name Exists Error'}]}},{status:400});
  const r=save(type,body);
  if(r.error)return Response.json({Fault:{Error:[r.error]}},{status:400});
  return Response.json({[type]:r.rec});
 };
 return {db,calls,fetch,addCustomer:(name,email)=>save('Customer',{DisplayName:name,PrimaryEmailAddr:email?{Address:email}:undefined}).rec};
}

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
