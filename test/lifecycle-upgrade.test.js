// The upgraded lifecycle end to end, every outside service faked (nothing real is sent, charged or synced):
// client books an estimate visit in their hub → office estimates (truck + disposal site) → taxed quote with a
// 25% deposit → client approves, signs and pays the deposit → job → whole crew booked → progress invoice →
// crew finishes (location stamp with consent, dump fee) → final invoice (progress credited, deposit applied) →
// card payments → reconciliation → QuickBooks (tax) → tax and profit reports → owner's weekly summary.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret,setPlain} from '../src/settings.js';
import {hmacHex} from '../src/security.js';
import {fakeQuickBooks} from './qb-helpers.js';
import {businessSummary} from '../src/reports.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const ORIGIN='https://jobfather.test',J=encodeURIComponent;
const GOOGLE={clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope:'https://www.googleapis.com/auth/gmail.send openid email',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}};

test('upgraded lifecycle: booking → estimate → taxed quote → deposit → crew → progress + final invoices → payments → QuickBooks → reports reconcile',async()=>{
 const c=makeClient();await c.signIn();
 const qb=fakeQuickBooks(),emails=[],stripe=[];
 globalThis.fetch=async(url,init={})=>{
  const u=String(url);
  if(u.startsWith('https://gmail.googleapis.com/')){emails.push(Buffer.from(JSON.parse(init.body).raw.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8'));return Response.json({id:'m'+emails.length,threadId:'t'+emails.length});}
  if(u.startsWith('https://api.stripe.com/')){stripe.push(new URLSearchParams(init.body));return Response.json({id:'cs_'+stripe.length,url:'https://checkout.stripe.com/c/pay/cs_'+stripe.length});}
  if(u.includes('intuit.com'))return qb.fetch(u,init);
  throw new Error('Unexpected network call: '+u);
 };
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',mode:'test',accountName:'GG'});
 await setSecret(c.env,'google_calendar',GOOGLE);
 await setSecret(c.env,'quickbooks',{clientId:'id',clientSecret:'sec',environment:'sandbox',realmId:'999',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000,refreshExpiresAt:Date.now()+1e9}});
 await setPlain(c.env,'quickbooks_options',{itemId:'7',autoSync:false,expenseAccountId:'80',payFromAccountId:'35',payFromType:'Bank'});
 await c.call('hub/settings','POST',{autoCreateJob:true});
 assert.equal((await c.call('billing/tax','POST',{enabled:true,rateBps:800,name:'NY sales tax',qbTaxCodeId:'3'})).status,200);
 const webhook=async obj=>{const event=JSON.stringify({id:'evt_'+Math.random(),type:'checkout.session.completed',data:{object:obj}});const t=Math.floor(Date.now()/1000);
  return c.raw('/webhooks/stripe',{method:'POST',headers:{'Stripe-Signature':'t='+t+',v1='+await hmacHex('whsec_abc',t+'.'+event),'Content-Type':'application/json'},body:event});};
 const form=(path,fields)=>c.raw(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:ORIGIN},body:new URLSearchParams(fields).toString()});

 // 1. A client (added after a phone call) books a free estimate visit from their hub.
 const cust=(await c.call('customers','POST',{name:'Maria Lopez',email:'maria@example.com',phone:'585-555-0177'})).body.id;
 await c.call('properties','POST',{customer_id:cust,address:'14 Elm St, Penfield, NY'});
 const svc=(await c.call('booking','POST',{enabled:true,noticeHours:0,daysAhead:7,services:[{name:'Garage cleanout',durationMinutes:60,mode:'estimate'}]})).body.services[0];
 const hub=new URL((await c.call('customers/'+cust+'/hub-link','POST',{})).body.url).pathname.replace(/\/$/,'');
 const slot=/name="start" value="([^"]+)"/.exec(await (await c.raw(hub+'/book?service='+svc.id)).text())[1];
 assert.equal((await form(hub+'/book',{service:svc.id,start:slot,notes:'Side door is open'})).status,200);
 const visit=(await c.call('jobs?limit=50')).body.find(j=>j.booked_online&&j.customer_id===cust);
 assert.equal(visit.title,'Estimate visit — Garage cleanout');assert.equal(visit.status,'scheduled');
 assert.ok((await c.call('requests?limit=50')).body.some(r=>r.customer_id===cust&&/Booked an estimate visit/.test(r.description)));

 // 2. After the visit: estimator with the truck and the landfill, then the quote (labor taxable, dump fee not).
 const truck=(await c.call('junk/vehicles','POST',{name:'Box truck',kind:'truck',capacity_cu_yd:15,capacity_lb:4000,cost_per_mile_cents:60})).body.id;
 await c.call('junk/sites','POST',{name:'Mill Seat Landfill',rate_per_ton_cents:6500,min_fee_cents:5000,miles_from_shop:22,is_default:true});
 const est=(await c.call('junk/estimate','POST',{vehicleIds:[truck],crew:2,hours:3,extraVolume:12,extraWeight:2000})).body;
 assert.equal(est.input.site.name,'Mill Seat Landfill');assert.ok(est.result.costCents>0);
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0,deposit_pct_bps:2500})).body.id;
 await c.call('quote_line_items','POST',{quote_id:q,position:0,quantity:1,description:'Garage cleanout — labor and hauling',unit_price_cents:60000});
 await c.call('quote_line_items','POST',{quote_id:q,position:1,quantity:1,description:'Disposal fee',unit_price_cents:10000,taxable:false});
 assert.equal((await c.call('quotes/'+q+'/estimate','POST',{estimate:est})).status,200);
 const sent=(await c.call('quotes/'+q+'/send','POST',{email:true})).body;
 let quote=(await c.call('quotes/'+q)).body;
 assert.deepEqual([quote.subtotal_cents,quote.tax_cents,quote.total_cents,quote.deposit_cents],[70000,4800,74800,18700],'8% on $600 only; 25% deposit of $748');
 assert.match(emails.at(-1),/^Subject: Your quote from Garbage Gladiators/m);

 // 3. Client approves, signs and pays the deposit.
 const ok=await form(new URL(sent.url).pathname+'/approve',{signer:'Maria Lopez',agree:'1'});
 assert.equal(ok.status,303);assert.equal(stripe.at(-1).get('line_items[0][price_data][unit_amount]'),'18700');
 assert.equal((await webhook({id:'cs_dep',payment_status:'paid',amount_total:18700,payment_intent:'pi_dep',metadata:{kind:'deposit',quote_id:q,app:'gg-billing'}})).status,200);
 quote=(await c.call('quotes/'+q)).body;assert.equal(quote.status,'approved');
 const job=(await c.call('jobs?limit=50')).body.find(j=>j.quote_id===q);assert.ok(job,'job created on approval');

 // 4. Schedule and book a whole crew; the crew member opted in to location stamps.
 const carl=(await c.call('users','POST',{username:'carlcrew',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 await c.call('users/'+carl,'PATCH',{hourlyRateCents:2500});
 const crew=(await c.call('crews','POST',{name:'Truck 1',userIds:[carl]})).body.id;
 const start=new Date(Date.now()-4*3600000),end=new Date(Date.now()-3600000);
 assert.equal((await c.call('jobs/'+J(job.id),'PATCH',{scheduled_start:start.toISOString(),scheduled_end:end.toISOString(),status:'scheduled'})).status,200);
 assert.equal((await c.call('jobs/'+J(job.id)+'/assign-crew','POST',{crewId:crew})).status,200);

 // 5. Progress invoice for 40% before the work is done; the client pays it by card.
 const p=(await c.call('workflows/progress-invoice','POST',{id:job.id,percent_bps:4000})).body;
 assert.equal(p.total_cents,29920,'40% of $748');
 await c.call('invoices/'+J(p.id)+'/send','POST',{email:true});

 // 6. Crew does the job from their phone.
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carlcrew','crew-password-123456');
 await cc.call('time/location-consent','POST',{on:true});
 assert.equal((await cc.call('crew/jobs/'+J(job.id)+'/status','POST',{status:'in_progress'})).status,200);
 await cc.call('time/clock-in','POST',{jobId:job.id,location:{lat:43.1301,lng:-77.4612,accuracy:9}});
 await c.env.DB.prepare("UPDATE time_entries SET started_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours') WHERE user_id=? AND ended_at IS NULL").bind(carl).run();
 assert.equal((await cc.call('crew/jobs/'+J(job.id)+'/expenses','POST',{category:'Dump / disposal fees',amount_cents:6500,weight_lb:2000})).status,201);
 await cc.call('time/clock-out','POST',{location:{lat:43.1302,lng:-77.4611,accuracy:11}});
 assert.equal((await cc.call('crew/jobs/'+J(job.id)+'/status','POST',{status:'completed'})).status,200);
 assert.equal((await cc.call('quotes/'+q)).status,403,'crew never see prices or costs');

 // 7. Final invoice: progress credited; deposit applied; the client pays the rest by card.
 const fin=(await c.call('workflows/job-to-invoice','POST',{id:job.id})).body.id;
 let f=(await c.call('invoices/'+J(fin))).body;
 assert.equal(f.kind,'final');assert.equal(f.total_cents,74800-29920);
 assert.equal(f.total_cents-f.tax_cents+f.credit_cents,70000,'subtotal shows the whole job');
 await c.call('invoices/'+J(fin)+'/send','POST',{email:true});
 const invs=[(await c.call('invoices/'+J(p.id))).body,(await c.call('invoices/'+J(fin))).body];
 const depositApplied=invs.reduce((s,i)=>s+i.paid_cents,0);
 assert.equal(depositApplied,18700,'the deposit is applied once, across the invoices');
 for(const i of invs){const due=i.total_cents-i.paid_cents;if(due>0)assert.equal((await webhook({id:'cs_'+i.id,payment_status:'paid',amount_total:due,payment_intent:'pi_'+i.id,metadata:{invoice_id:i.id,app:'gg-billing'}})).status,200);}
 for(const id of [p.id,fin]){const i=(await c.call('invoices/'+J(id))).body;assert.equal(i.status,'paid');assert.equal(i.paid_cents,i.total_cents);}
 const paidTotal=(await c.call('payments?limit=50')).body.reduce((s,x)=>s+x.amount_cents,0);
 assert.equal(paidTotal,74800,'every cent of the quote collected, nothing twice');
 const rec=(await c.call('billing/reconcile')).body;assert.equal(rec.ok,true,JSON.stringify(rec.issues));

 // 8. QuickBooks: both invoices with tax, payments add up, dump fee as an expense.
 let r,n=0;do{r=(await c.call('integrations/quickbooks/sync','POST',{})).body;}while(r.more&&++n<20);
 const qbInv=[...qb.db.Invoice.values()];
 assert.equal(qbInv.length,2);
 assert.equal(Math.round(qbInv.reduce((s,i)=>s+(i.TxnTaxDetail?.TotalTax||0),0)*100),4800,'tax in QuickBooks matches the quote');
 assert.equal([...qb.db.Payment.values()].reduce((s,x)=>s+Math.round(x.TotalAmt*100),0),74800);
 assert.ok([...qb.db.Purchase.values()].some(x=>Math.round(x.Line[0].Amount*100)===6500));

 // 9. Reports: tax charged and profit for the job; location stamped on the timesheet; weekly summary is real data.
 const from=new Date(Date.now()-86400000).toISOString(),to=new Date(Date.now()+86400000).toISOString();
 const tax=(await c.call('reports/tax?from='+J(from)+'&to='+J(to))).body;
 assert.equal(Math.round(tax.totals.tax*100),4800);
 const profit=(await c.call('reports/profit?from='+J(from)+'&to='+J(to))).body.rows.find(x=>x.client==='Maria Lopez'&&x.revenue>0);
 assert.ok(profit,'job in the profit report');assert.equal(profit.expenses,65);assert.ok(Math.abs(profit.labor-50)<1,'2 h × $25');
 const t=(await c.call('time/entries?from='+J(from)+'&to='+J(to)+'&user_id='+carl)).body[0];
 assert.deepEqual([t.start_lat,t.end_lat],[43.1301,43.1302]);
 const day=await businessSummary(c.env,'day');assert.ok(day.lines.length>0);
 assert.equal(emails.filter(m=>/^To: <maria@example\.com>/m.test(m)).length>=3,true,'quote and both invoices emailed (faked)');
});
