// Sales tax, percentage deposits, progress billing, refunds, saved-card autopay, payment failures, receipts and
// reconciliation. Stripe and QuickBooks are faked; nothing real is charged or sent.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret,setPlain} from '../src/settings.js';
import {hmacHex} from '../src/security.js';
import {fakeQuickBooks} from './qb-helpers.js';
import {processRuns} from '../src/automations.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const ORIGIN='https://jobfather.test',J=encodeURIComponent;
const webhook=async(c,type,obj,id='evt_'+Math.random())=>{const event=JSON.stringify({id,type,data:{object:obj}});const t=Math.floor(Date.now()/1000);
 return c.raw('/webhooks/stripe',{method:'POST',headers:{'Stripe-Signature':'t='+t+',v1='+await hmacHex('whsec_abc',t+'.'+event),'Content-Type':'application/json'},body:event});};
const form=(c,path,fields)=>{const b=new URLSearchParams();for(const [k,v] of Object.entries(fields))for(const x of [].concat(v))b.append(k,x);return c.raw(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:ORIGIN},body:b.toString()});};

async function quote(c,cust,lines,extra={}){
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0,...extra})).body.id;
 for(const [i,l] of lines.entries())await c.call('quote_line_items','POST',{quote_id:q,position:i,quantity:1,...l});
 return {q,r:(await c.call('workflows/quote-recalculate','POST',{id:q})).body};
}
async function completedJob(c,q){
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Garage cleanout'})).body.id;
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 return job;
}

test('sales tax: off by default; on, it taxes taxable lines, skips exempt clients, flows to invoices, documents, QuickBooks and the tax report',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 let {r}=await quote(c,cust,[{description:'Haul away',unit_price_cents:20000},{description:'Disposal fee',unit_price_cents:5000,taxable:false}]);
 assert.equal(r.total_cents,25000);assert.equal(r.tax_cents,0,'no tax until turned on');
 assert.equal((await c.call('billing/tax','POST',{enabled:true,rateBps:0})).status,400,'needs a rate');
 assert.equal((await c.call('billing/tax','POST',{enabled:true,rateBps:800,name:'NY sales tax',qbTaxCodeId:'3'})).status,200);
 const {q,r:r2}=await quote(c,cust,[{description:'Haul away',unit_price_cents:20000},{description:'Disposal fee',unit_price_cents:5000,taxable:false}]);
 assert.deepEqual([r2.subtotal_cents,r2.tax_cents,r2.total_cents],[25000,1600,26600],'8% of the $200 taxable line only');
 // Exempt client: no tax.
 const church=(await c.call('customers','POST',{name:'Grace Church',tax_exempt:true,tax_exempt_id:'ST-119-0001'})).body.id;
 assert.equal((await quote(c,church,[{description:'Haul away',unit_price_cents:20000}])).r.tax_cents,0);
 // Invoice copies lines (with taxable flags) and the tax.
 const job=await completedJob(c,q);
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 let i=(await c.call('invoices/'+J(inv))).body;
 assert.deepEqual([i.subtotal_cents,i.tax_cents,i.total_cents,i.tax_rate_bps],[25000,1600,26600,800]);
 const lines=(await c.call('invoice_line_items?invoice_id='+J(inv))).body;
 assert.deepEqual(lines.map(l=>[l.description,l.taxable]),[['Haul away',1],['Disposal fee',0]]);
 assert.equal((await c.call('workflows/invoice-recalculate','POST',{id:inv})).body.total_cents,26600,'recalculation agrees');
 const doc=await (await c.raw('/print/invoice/'+J(inv))).text();
 assert.match(doc,/Subtotal/);assert.match(doc,/Sales tax \(8%\)/);assert.match(doc,/\$16\.00/);assert.match(doc,/\$266\.00/);
 // QuickBooks gets tax codes per line and the tax total.
 await setSecret(c.env,'quickbooks',{clientId:'id',clientSecret:'sec',environment:'sandbox',realmId:'999',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000,refreshExpiresAt:Date.now()+1e9}});
 await setPlain(c.env,'quickbooks_options',{itemId:'7',autoSync:false});
 await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});
 const qb=fakeQuickBooks();globalThis.fetch=qb.fetch;
 let s,n=0;do{s=(await c.call('integrations/quickbooks/sync','POST',{})).body;}while(s.more&&++n<10);
 const qi=[...qb.db.Invoice.values()][0];
 assert.deepEqual(qi.Line.map(l=>l.SalesItemLineDetail.TaxCodeRef.value),['TAX','NON']);
 assert.deepEqual(qi.TxnTaxDetail,{TxnTaxCodeRef:{value:'3'},TotalTax:16});
 globalThis.fetch=realFetch;
 const from=new Date(Date.now()-86400000).toISOString(),to=new Date(Date.now()+86400000).toISOString();
 const rep=(await c.call('reports/tax?from='+J(from)+'&to='+J(to))).body;
 assert.equal(rep.totals.tax,16);assert.equal(rep.totals.taxable,200);assert.equal(rep.totals.sales,250);
 // Only owners change tax settings.
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('billing/tax','POST',{rateBps:0})).status,403);
});

test('percentage deposits follow the total, including add-ons the client picks in the hub (with tax)',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('billing/tax','POST',{enabled:true,rateBps:1000});
 const cust=(await c.call('customers','POST',{name:'Jane',email:'jane@example.com'})).body.id;
 const {q,r}=await quote(c,cust,[{description:'Truck load',unit_price_cents:40000},{description:'Hot tub',unit_price_cents:20000,optional:true,selected:false}],{deposit_pct_bps:2500});
 assert.equal(r.total_cents,44000);assert.equal(r.deposit_cents,11000,'25% of $440');
 assert.equal((await c.call('quotes/'+q,'PATCH',{deposit_pct_bps:12000})).status,400);
 const sent=(await c.call('quotes/'+q+'/send','POST',{})).body;
 const items=(await c.call('quote_line_items?quote_id='+q)).body;
 const res=await form(c,new URL(sent.url).pathname+'/approve',{signer:'Jane Doe',agree:'1',item:items.find(i=>i.description==='Hot tub').id});
 assert.equal(res.status,303);
 const after=(await c.call('quotes/'+q)).body;
 assert.deepEqual([after.status,after.subtotal_cents,after.tax_cents,after.total_cents,after.deposit_cents],['approved',60000,6000,66000,16500]);
 const sig=(await c.call('quotes/'+q+'/activity')).body.signatures[0];
 assert.equal(sig.total_cents,66000);
});

test('progress billing: part now, final invoice subtracts it; totals reconcile to the quote',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('billing/tax','POST',{enabled:true,rateBps:800});
 const cust=(await c.call('customers','POST',{name:'Acme Storage'})).body.id;
 const {q}=await quote(c,cust,[{description:'Warehouse cleanout',unit_price_cents:100000}]);
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Warehouse'})).body.id;
 assert.equal((await c.call('workflows/progress-invoice','POST',{id:job,percent_bps:10000})).status,400,'can’t bill 100% as progress');
 const p1=(await c.call('workflows/progress-invoice','POST',{id:job,percent_bps:3000})).body;
 assert.equal(p1.total_cents,32400,'30% of $1,080');
 const p1i=(await c.call('invoices/'+J(p1.id))).body;assert.equal(p1i.kind,'progress');assert.equal(p1i.tax_cents,2400);
 const items=(await c.call('invoice_line_items?invoice_id='+J(p1.id))).body;assert.match(items[0].description,/Progress billing: 30% of quote #1001/);
 assert.equal((await c.call('workflows/progress-invoice','POST',{id:job,amount_cents:100000})).status,400,'can’t go over the quote');
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 const fin=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 const f=(await c.call('invoices/'+J(fin))).body;
 assert.equal(f.kind,'final');assert.equal(f.credit_cents,30000);assert.equal(f.total_cents,108000-32400);
 assert.equal(f.tax_cents,8000-2400,'tax on the remaining part');assert.equal(f.total_cents-f.tax_cents+f.credit_cents,100000,'subtotal shows the full job');
 assert.equal((await c.call('workflows/invoice-recalculate','POST',{id:fin})).body.total_cents,75600,'recalculation agrees');
 assert.equal((await c.call('workflows/job-to-invoice','POST',{id:job})).status,409,'only one final invoice');
 const doc=await (await c.raw('/print/invoice/'+J(fin))).text();assert.match(doc,/Less progress billed/);
 const rec=(await c.call('billing/reconcile')).body;assert.equal(rec.ok,true,JSON.stringify(rec.issues));
});

test('refunds: owners only, never more than was paid, no double refunds; card refunds go through Stripe',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const {q}=await quote(c,cust,[{description:'Load',unit_price_cents:30000}]);
 const job=await completedJob(c,q);
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:10000,provider:'check',reference:'1042',key:'refund-test-0001'});
 const pay=(await c.call('payments?invoice_id='+J(inv))).body[0].id;
 assert.equal((await c.call('payments/'+J(pay)+'/refund','POST',{amount_cents:20000})).status,400);
 assert.equal((await c.call('payments/'+J(pay)+'/refund','POST',{amount_cents:4000,reason:'Missed an item'})).body.refunded_cents,4000);
 assert.equal((await c.call('payments/'+J(pay)+'/refund','POST',{})).body.refunded_cents,10000,'refund the rest');
 assert.equal((await c.call('payments/'+J(pay)+'/refund','POST',{})).status,400,'nothing left');
 // Card payment → Stripe refund with an idempotency key.
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',mode:'test',accountName:'GG'});
 await webhook(c,'checkout.session.completed',{id:'cs_1',payment_status:'paid',amount_total:20000,payment_intent:'pi_card1',metadata:{invoice_id:inv,app:'gg-billing'}});
 const calls=[];globalThis.fetch=async(url,init)=>{calls.push({url:String(url),headers:init.headers,body:new URLSearchParams(init.body)});return Response.json({id:'re_1',status:'succeeded'});};
 const card=(await c.call('payments?invoice_id='+J(inv))).body.find(p=>p.provider==='stripe').id;
 assert.equal((await c.call('payments/'+J(card)+'/refund','POST',{amount_cents:5000})).status,200);
 assert.equal(calls[0].url,'https://api.stripe.com/v1/refunds');assert.equal(calls[0].body.get('payment_intent'),'pi_card1');assert.equal(calls[0].body.get('amount'),'5000');assert.ok(calls[0].headers['Idempotency-Key']);
 globalThis.fetch=realFetch;
 // The later Stripe webhook confirms the same total (no double count).
 await webhook(c,'charge.refunded',{id:'ch_1',payment_intent:'pi_card1',amount_refunded:5000});
 assert.equal((await c.call('payments?invoice_id='+J(inv))).body.find(p=>p.id===card).refunded_cents,5000);
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('payments/'+J(card)+'/refund','POST',{})).status,403);
});

test('autopay: client opts in at checkout, card saved by Stripe (only ids kept), charged when the next invoice is sent; declines notify and trigger the automation',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',mode:'test',accountName:'GG'});
 await setSecret(c.env,'google_calendar',{clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope:'https://www.googleapis.com/auth/gmail.send',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}});
 const cust=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com'})).body.id;
 const mk=async price=>{const {q}=await quote(c,cust,[{description:'Monthly pickup',unit_price_cents:price}]);const job=await completedJob(c,q);return (await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;};
 const inv1=await mk(15000);
 let stripeMode='ok';const calls=[],emails=[];
 globalThis.fetch=async(url,init={})=>{const u=String(url);
  if(u.startsWith('https://gmail.googleapis.com/')){emails.push(Buffer.from(JSON.parse(init.body).raw.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8'));return Response.json({id:'m'});}
  calls.push({url:u,method:init.method||'GET',body:new URLSearchParams(init.body||'')});
  if(u.includes('/checkout/sessions'))return Response.json({id:'cs_x',url:'https://checkout.stripe.com/c/pay/cs_x'});
  if(u.includes('/payment_intents/pi_first'))return Response.json({id:'pi_first',customer:'cus_1',payment_method:{id:'pm_1',card:{brand:'visa',last4:'4242'}}});
  if(u.endsWith('/payment_intents')&&stripeMode==='ok')return Response.json({id:'pi_auto',status:'succeeded',amount_received:Number(new URLSearchParams(init.body).get('amount'))});
  if(u.endsWith('/payment_intents'))return Response.json({error:{type:'card_error',message:'Your card was declined.',payment_intent:{id:'pi_dec',status:'requires_payment_method'}}},{status:402});
  return Response.json({});};
 const sent=(await c.call('invoices/'+J(inv1)+'/send','POST',{})).body;
 const pay=await form(c,new URL(sent.url).pathname+'/pay',{autopay:'1'});
 assert.equal(pay.status,303);
 const co=calls.find(x=>x.url.includes('/checkout/sessions'));
 assert.equal(co.body.get('payment_intent_data[setup_future_usage]'),'off_session');assert.equal(co.body.get('customer_creation'),'always');assert.equal(co.body.get('metadata[autopay]'),'1');
 await webhook(c,'checkout.session.completed',{id:'cs_x',payment_status:'paid',amount_total:15000,payment_intent:'pi_first',customer:'cus_1',metadata:{invoice_id:inv1,autopay:'1',app:'gg-billing'}});
 const row=await c.env.DB.prepare('SELECT autopay,autopay_pm,autopay_card,stripe_customer_id FROM customers WHERE id=?').bind(cust).first();
 assert.deepEqual({...row},{autopay:1,autopay_pm:'pm_1',autopay_card:'Visa •••• 4242',stripe_customer_id:'cus_1'});
 assert.equal((await c.call('invoices/'+J(inv1))).body.status,'paid');
 // Next invoice is charged automatically when sent.
 const inv2=await mk(9000);
 const r2=(await c.call('invoices/'+J(inv2)+'/send','POST',{})).body;
 assert.deepEqual(r2.results.autopay,{ok:true,amount:9000});
 const pi=calls.filter(x=>x.url.endsWith('/payment_intents')).at(-1);
 assert.equal(pi.body.get('off_session'),'true');assert.equal(pi.body.get('payment_method'),'pm_1');assert.equal(pi.body.get('customer'),'cus_1');
 assert.equal((await c.call('invoices/'+J(inv2))).body.status,'paid');
 // A decline: recorded once, owner notified, automation K emails the client a retry link.
 const rules=(await c.call('automations')).body.rules;await c.call('automations/'+rules.find(r=>r.template_key==='K').id,'PATCH',{enabled:true});
 stripeMode='decline';
 const inv3=await mk(7000);
 const r3=(await c.call('invoices/'+J(inv3)+'/send','POST',{})).body;
 assert.equal(r3.results.autopay.ok,false);assert.match(r3.results.autopay.reason,/declined/);
 assert.equal((await c.env.DB.prepare('SELECT count(*) n FROM payment_failures WHERE invoice_id=?').bind(inv3).first()).n,1);
 assert.ok((await c.call('notifications')).body.items.some(n=>/Payment failed: Jane Smith/.test(n.title)));
 await processRuns(c.env);
 const decode=m=>{const p=m.split(/\r\n\r\n/);return Buffer.from(p[2].split('\r\n--')[0].replace(/\r\n/g,''),'base64').toString('utf8');};
 assert.ok(emails.some(m=>/didn’t go through/.test(decode(m))&&/\/hub\//.test(decode(m))),'client gets a retry link');
 assert.equal((await c.call('invoices/'+J(inv3)+'/charge-card','POST',{})).status,402);
 // Staff can switch it off but never on.
 assert.equal((await c.call('customers/'+cust+'/autopay','POST',{enabled:true})).status,400);
 assert.equal((await c.call('customers/'+cust+'/autopay','POST',{enabled:false})).status,200);
 assert.equal((await c.env.DB.prepare('SELECT autopay,autopay_pm FROM customers WHERE id=?').bind(cust).first()).autopay_pm,null);
 assert.ok(!JSON.stringify(await c.env.DB.prepare('SELECT * FROM customers').all()).includes('4242 4242'),'no card numbers stored');
});

test('receipts: staff can print any; a client hub link only opens that client’s receipts',async()=>{
 const c=makeClient();await c.signIn();
 const mkPaid=async name=>{const cust=(await c.call('customers','POST',{name,email:name.toLowerCase()+'@example.com'})).body.id;const {q}=await quote(c,cust,[{description:'Load',unit_price_cents:12000}]);const job=await completedJob(c,q);const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});await c.call('workflows/record-payment','POST',{id:inv,amount_cents:12000,provider:'cash',key:'rcpt-'+name.toLowerCase()+'-0001'});return {cust,pay:(await c.call('payments?invoice_id='+J(inv))).body[0].id};};
 const a=await mkPaid('Ann'),b=await mkPaid('Bob');
 const doc=await c.raw('/print/receipt/'+J(a.pay));assert.equal(doc.status,200);const html=await doc.text();
 assert.match(html,/RECEIPT/);assert.match(html,/\$120\.00/);assert.match(html,/Garbage Gladiators/);assert.doesNotMatch(html,/Jobfather/);
 const link=(await c.call('customers/'+a.cust+'/hub-link','POST',{})).body.url;const tok=new URL(link).pathname.split('/')[2];
 c.logout();
 assert.equal((await c.raw('/hub/'+tok+'/receipts/'+J(a.pay))).status,200);
 assert.equal((await c.raw('/hub/'+tok+'/receipts/'+J(b.pay))).status,404,'another client’s receipt');
 assert.equal((await c.raw('/print/receipt/'+J(a.pay))).status,302,'staff print needs sign-in');
});
