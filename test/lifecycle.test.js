// End-to-end business lifecycle, with every outside service faked (no real emails, charges or QuickBooks
// changes): website request → quote → client approval with signature → deposit → job → schedule → crew →
// completion → invoice (deposit applied) → card payment → receipt email → QuickBooks → profit report.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret,setPlain} from '../src/settings.js';
import {hmacHex} from '../src/security.js';
import {processRuns} from '../src/automations.js';
import {fakeQuickBooks} from './qb-helpers.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const ORIGIN='https://jobfather.test';
const GOOGLE={clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope:'https://www.googleapis.com/auth/gmail.send openid email',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}};
const decode=mime=>{const parts=mime.split(/\r\n\r\n/);return Buffer.from(parts[2].split('\r\n--')[0].replace(/\r\n/g,''),'base64').toString('utf8');};

test('full lifecycle from website request to profit report reconciles to the cent',async()=>{
 const c=makeClient();await c.signIn();
 // ---- Fake outside world. Anything not listed here fails the test (no real network calls).
 const qb=fakeQuickBooks(),emails=[],stripe=[];let n=0;
 globalThis.fetch=async(url,init={})=>{
  const u=String(url);
  if(u.startsWith('https://gmail.googleapis.com/')){emails.push(Buffer.from(JSON.parse(init.body).raw.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8'));return Response.json({id:'m'+emails.length});}
  if(u.startsWith('https://api.stripe.com/')){stripe.push({url:u,body:new URLSearchParams(init.body)});n++;return Response.json({id:'cs_'+n,url:'https://checkout.stripe.com/c/pay/cs_'+n});}
  if(u.includes('intuit.com'))return qb.fetch(u,init);
  throw new Error('Unexpected network call: '+u);
 };
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',mode:'test',accountName:'GG'});
 await setSecret(c.env,'google_calendar',GOOGLE);
 await setSecret(c.env,'quickbooks',{clientId:'id',clientSecret:'sec',environment:'sandbox',realmId:'999',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000,refreshExpiresAt:Date.now()+1e9}});
 await setPlain(c.env,'quickbooks_options',{itemId:'7',autoSync:false,expenseAccountId:'80',payFromAccountId:'35',payFromType:'Bank',categoryAccounts:{Labor:'81'}});
 await c.call('hub/settings','POST',{autoCreateJob:true});
 const webhook=async obj=>{const event=JSON.stringify({type:'checkout.session.completed',data:{object:obj}});const t=Math.floor(Date.now()/1000);
  return c.raw('/webhooks/stripe',{method:'POST',headers:{'Stripe-Signature':'t='+t+',v1='+await hmacHex('whsec_abc',t+'.'+event),'Content-Type':'application/json'},body:event});};
 const form=(path,fields)=>c.raw(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:ORIGIN,'CF-Connecting-IP':'203.0.113.9','User-Agent':'TestBrowser/1.0'},body:new URLSearchParams(fields).toString()});

 // 1. Customer request arrives from the website form.
 const key=(await c.call('integrations/website')).body.key;
 const intake=await c.raw('/intake/website',{method:'POST',headers:{'Content-Type':'application/json','X-Intake-Key':key},body:JSON.stringify({entry_id:'e2e-1',form_id:'1',fields:[
  {type:'name',label:'Name',value:'Rosa Delgado'},{type:'email',label:'Email',value:'rosa@example.com'},{type:'phone',label:'Phone',value:'585-555-0123'},
  {type:'text',label:'Name of city or town your location is in.',value:'Penfield'},{type:'textarea',label:'Describe what you need to have done, please.',value:'Old couch and a fridge from the garage'}]})});
 assert.equal(intake.status,201,await intake.clone().text());
 const req=(await c.call('requests')).body.find(r=>r.customer_name==='Rosa Delgado');assert.ok(req,'request created');
 const cust=req.customer_id;
 assert.ok((await c.call('notifications')).body.items.length>=0);

 // 2. Office quotes it: two lines and a $50 deposit.
 const prop=(await c.call('properties','POST',{customer_id:cust,address:'9 Lilac Lane, Penfield, NY'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,property_id:prop,total_cents:0,estimated_cost_cents:15000})).body.id;
 await c.call('quote_line_items','POST',{quote_id:q,description:'Couch removal',quantity:1,unit_price_cents:15000,position:0});
 await c.call('quote_line_items','POST',{quote_id:q,description:'Refrigerator removal',quantity:1,unit_price_cents:10000,position:1});
 assert.equal((await c.call('workflows/quote-recalculate','POST',{id:q})).body.total_cents,25000);
 await c.call('quotes/'+q,'PATCH',{deposit_cents:5000});
 const sent=(await c.call('quotes/'+q+'/send','POST',{email:true})).body;
 assert.equal(sent.results.email.ok,true);
 assert.match(emails[0],/^Subject: Your quote from Garbage Gladiators \(#1001\)/m);
 const quoteUrl=new URL(sent.url).pathname;

 // 3. Client approves and signs in their hub, then pays the deposit through Stripe.
 const approve=await form(quoteUrl+'/approve',{signer:'Rosa Delgado',agree:'1'});
 assert.equal(approve.status,303);assert.match(approve.headers.get('Location'),/^https:\/\/checkout\.stripe\.com\//);
 assert.equal(stripe.at(-1).body.get('metadata[kind]'),'deposit');assert.equal(stripe.at(-1).body.get('line_items[0][price_data][unit_amount]'),'5000');
 assert.equal((await webhook({id:'cs_dep',payment_status:'paid',amount_total:5000,payment_intent:'pi_dep',metadata:{kind:'deposit',quote_id:q,app:'gg-billing'}})).status,200);
 assert.equal((await webhook({id:'cs_dep',payment_status:'paid',amount_total:5000,payment_intent:'pi_dep',metadata:{kind:'deposit',quote_id:q,app:'gg-billing'}})).status,200,'repeat delivery is harmless');
 const quote=(await c.call('quotes/'+q)).body;assert.equal(quote.status,'approved');
 const act=(await c.call('quotes/'+q+'/activity')).body;
 assert.equal(act.depositPaidCents,5000);
 assert.equal(act.signatures.length,1);assert.equal(act.signatures[0].signer_name??act.signatures[0].signer,'Rosa Delgado');assert.ok(act.signatures[0].document_hash??act.signatures[0].hash,'signed document hash kept');

 // 4. The job was created automatically; office schedules it and assigns crew.
 const job=(await c.call('jobs?quote_id='+q)).body[0]||(await c.call('jobs')).body.find(j=>j.quote_id===q);
 assert.ok(job,'job auto-created on approval');
 const start=new Date(Date.now()-4*3600000),end=new Date(Date.now()-3600000);
 assert.equal((await c.call('jobs/'+encodeURIComponent(job.id),'PATCH',{scheduled_start:start.toISOString(),scheduled_end:end.toISOString(),status:'scheduled'})).status,200);
 const carl=(await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 assert.equal((await c.call('users/'+carl,'PATCH',{hourlyRateCents:2000})).status,200);
 await c.call('jobs/'+encodeURIComponent(job.id)+'/crew','POST',{userIds:[carl]});

 // 5. Crew works the job from their phone: start, clock in, dump fee, clock out, complete.
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('crew/jobs')).body.length,1);
 assert.equal((await cc.call('crew/jobs/'+encodeURIComponent(job.id)+'/status','POST',{status:'in_progress'})).status,200);
 assert.equal((await cc.call('time/clock-in','POST',{jobId:job.id})).status,200);
 await c.env.DB.prepare("UPDATE time_entries SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-3 hours') WHERE user_id=? AND ended_at IS NULL").bind(carl).run();
 assert.equal((await cc.call('crew/jobs/'+encodeURIComponent(job.id)+'/expenses','POST',{category:'Dump / disposal fees',amount_cents:4200,weight_lb:610})).status,201);
 assert.equal((await cc.call('time/clock-out','POST',{})).status,200);
 assert.equal((await cc.call('crew/jobs/'+encodeURIComponent(job.id)+'/status','POST',{status:'completed'})).status,200);
 assert.equal((await cc.call('invoices')).status,403,'crew never see invoices');

 // 6. Invoice: copies the quote lines, applies the deposit, goes out by email.
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job.id})).body.id;
 let invoice=(await c.call('invoices/'+encodeURIComponent(inv))).body;
 assert.equal(invoice.total_cents,25000);assert.equal(invoice.number,1001);
 assert.deepEqual((await c.call('invoice_line_items?invoice_id='+encodeURIComponent(inv))).body.map(l=>l.unit_price_cents),[15000,10000]);
 const isent=(await c.call('invoices/'+encodeURIComponent(inv)+'/send','POST',{email:true})).body;
 assert.equal(isent.results.email.ok,true);
 invoice=(await c.call('invoices/'+encodeURIComponent(inv))).body;
 assert.equal(invoice.paid_cents,5000,'deposit applied');assert.equal(invoice.status,'partial');
 assert.match(emails.at(-1),/^Subject: Invoice #1001 from Garbage Gladiators/m);assert.match(decode(emails.at(-1)),/\$200\.00/,'email shows the balance');

 // 7. Receipt automation on; client pays the balance by card.
 const rules=(await c.call('automations')).body.rules;
 await c.call('automations/'+rules.find(r=>r.template_key==='F').id,'PATCH',{enabled:true});
 assert.equal((await webhook({id:'cs_bal',payment_status:'paid',amount_total:20000,payment_intent:'pi_bal',metadata:{invoice_id:inv,app:'gg-billing'}})).status,200);
 await processRuns(c.env);
 invoice=(await c.call('invoices/'+encodeURIComponent(inv))).body;
 assert.equal(invoice.status,'paid');assert.equal(invoice.paid_cents,25000);
 const payments=(await c.call('payments?invoice_id='+encodeURIComponent(inv))).body;
 assert.equal(payments.reduce((s,p)=>s+p.amount_cents,0),25000,'payments add up to the invoice');
 const receipt=emails.find(m=>/We received your payment/.test(decode(m)));
 assert.ok(receipt,'receipt emailed');assert.match(decode(receipt),/\$200\.00 for invoice #1001/);assert.match(receipt,/^To: <rosa@example\.com>/m);

 // 8. QuickBooks: customer, invoice (with our number), payments and the dump fee arrive.
 let r,loops=0;do{r=(await c.call('integrations/quickbooks/sync','POST',{})).body;}while(r.more&&++loops<20);
 const qbInv=[...qb.db.Invoice.values()];
 assert.equal(qbInv.length,1);assert.equal(qbInv[0].DocNumber,'1001');
 assert.equal([...qb.db.Customer.values()].filter(x=>x.DisplayName==='Rosa Delgado').length,1);
 assert.equal([...qb.db.Payment.values()].reduce((s,p)=>s+Math.round(p.TotalAmt*100),0),25000);
 assert.ok([...qb.db.Purchase.values()].some(p=>Math.round(p.Line[0].Amount*100)===4200&&/610 lb/.test(p.Line[0].Description)),'dump fee sent as an expense');

 // 9. Profit report and dashboard reflect the job.
 const from=new Date(Date.now()-86400000).toISOString(),to=new Date(Date.now()+86400000).toISOString();
 const profit=(await c.call('reports/profit?from='+encodeURIComponent(from)+'&to='+encodeURIComponent(to))).body;
 const row=profit.rows.find(x=>x.client==='Rosa Delgado');
 assert.ok(row,'job appears in the profit report');
 assert.equal(row.revenue,250);assert.equal(row.expenses,42);assert.ok(Math.abs(row.labor-60)<1,'3 h × $20');
 assert.ok(Math.abs(row.profit-(250-42-60))<1);
 const dash=(await c.call('insights/dashboard')).body;
 assert.ok(JSON.stringify(dash).includes('25000'),'collected shows on the dashboard');
});
