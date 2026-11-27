import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const J=encodeURIComponent,TZ='America/New_York';
const range=(days=40)=>'from='+J(new Date(Date.now()-days*86400000).toISOString())+'&to='+J(new Date(Date.now()+86400000).toISOString())+'&tz='+TZ;

// Two clients, a catalog item, one fully-costed paid job, one job with no costs, one overdue unpaid invoice.
async function data(){
 const c=makeClient();await c.signIn();
 const crew=(await c.call('users','POST',{username:'carl',name:'Carl',password:'crew-password-123456',role:'member',access:'crew'})).body.id;
 await c.call('users/'+crew,'PATCH',{hourlyRateCents:2000});
 const load=(await c.call('catalog','POST',{name:'Full truck load',price_cents:50000,cost_cents:15000})).body.id;
 const mk=async(name,{withCosts,pay,source})=>{
  const cust=(await c.call('customers','POST',{name})).body.id;
  if(source)await c.env.DB.prepare("INSERT INTO requests(id,customer_id,description,status,source,referral) VALUES (?,?,?,'quoted','website',?)").bind(crypto.randomUUID(),cust,'x',source).run();
  const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0})).body.id;
  await c.call('catalog/add-lines','POST',{quote_id:q,item_id:load});
  await c.call('quotes/'+q+'/send','POST',{});await c.call('quotes/'+q,'PATCH',{status:'approved'});
  const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Cleanout '+name})).body.id;
  const start=new Date(Date.now()-2*86400000);
  await c.call('jobs/'+J(job),'PATCH',{scheduled_start:start.toISOString(),scheduled_end:new Date(start.getTime()+3*3600000).toISOString(),status:'completed'});
  if(withCosts){
   await c.call('jobs/'+J(job)+'/crew','POST',{userIds:[crew]});
   await c.call('expenses','POST',{job_id:job,category:'Dump / disposal fees',amount_cents:9000,weight_lb:1500});
   await c.env.DB.prepare("INSERT INTO time_entries(id,user_id,job_id,started_at,ended_at) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),crew,job,start.toISOString(),new Date(start.getTime()+3*3600000).toISOString()).run();
  }
  const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
  await c.call('invoices/'+J(inv)+'/send','POST',{});
  if(pay)await c.call('workflows/record-payment','POST',{id:inv,amount_cents:50000,provider:'check',key:'pay-'+name.replace(/\W/g,'')});
  return {cust,q,job,inv};
 };
 const a=await mk('Alice Paid',{withCosts:true,pay:true,source:'Google'});
 const b=await mk('Bob Owes',{withCosts:false,pay:false,source:'Facebook'});
 await c.env.DB.prepare("UPDATE invoices SET due_date=date('now','-45 days') WHERE id=?").bind(b.inv).run();
 // A declined quote for conversion stats.
 const q3=(await c.call('quotes','POST',{customer_id:b.cust,total_cents:20000})).body.id;await c.call('quotes/'+q3+'/send','POST',{});await c.call('quotes/'+q3,'PATCH',{status:'declined'});
 return {c,crew,load,a,b};
}

test('revenue vs cash, profitability with incomplete costs flagged, sales by service',async()=>{
 const {c}=await data();
 const rev=(await c.call('reports/revenue?'+range())).body;
 assert.equal(rev.totals.invoiced,1000);assert.equal(rev.totals.collected,500);assert.equal(rev.totals.invoices,2);
 assert.ok(rev.notes[0].includes('Cash collected'));
 const p=(await c.call('reports/profit?'+range())).body;
 const alice=p.rows.find(r=>r.client==='Alice Paid'),bob=p.rows.find(r=>r.client==='Bob Owes');
 assert.equal(alice.revenue,500);assert.equal(alice.expenses,90);assert.equal(alice.labor,60);assert.equal(alice.profit,350);assert.equal(alice.margin,70);
 assert.equal(bob.profit,null,'no costs → no profit claimed');assert.equal(alice.note,'');assert.equal(bob.note,'No costs recorded');
 assert.equal(p.totals.profit,350,'only jobs with costs count');assert.equal(p.totals.job,'1 of 2 jobs have costs');
 assert.ok(p.notes[0].includes('Net profit'));
 const s=(await c.call('reports/services?'+range())).body;
 assert.deepEqual(s.rows.map(r=>[r.service,r.quantity,r.sales,r.cost,r.margin]),[['Full truck load',2,1000,300,70]]);
});

test('A/R aging, conversion, lead sources, payments, labor, retention',async()=>{
 const {c}=await data();
 const ag=(await c.call('reports/aging?tz='+TZ)).body;
 assert.equal(ag.rows.find(r=>r.bucket==='31–60 days overdue').balance,500);assert.equal(ag.totals.balance,500);
 const q=(await c.call('reports/quotes?'+range())).body;
 assert.equal(q.rows.find(r=>r.stage==='Sent').quotes,3);assert.equal(q.rows.find(r=>r.stage==='Approved').quotes,2);
 assert.equal(q.rows.find(r=>r.stage.startsWith('Approval rate')).quotes,'66.7%');
 const src=(await c.call('reports/sources?'+range())).body;
 assert.deepEqual(src.rows.map(r=>[r.source,r.requests,r.clients_won]).sort(),[['Website · Facebook',1,1],['Website · Google',1,1]]);
 const pay=(await c.call('reports/payments?'+range())).body;
 assert.deepEqual(pay.rows.map(r=>[r.method,r.amount,r.est_fees]),[['Check',500,null]],'fees only estimated for card payments');
 const lab=(await c.call('reports/labor?'+range())).body;
 assert.deepEqual(lab.rows.map(r=>[r.employee,r.hours,r.utilization,r.cost]),[['Carl',3,100,60]]);
 const ret=(await c.call('reports/retention?'+range())).body;
 assert.equal(ret.rows.find(r=>r.metric.startsWith('Paying clients')).value,2);
 assert.equal(ret.rows.find(r=>r.metric.startsWith('Average lifetime')).value,'$500.00');
 assert.equal((await c.call('reports/revenue')).status,400,'date range required');
 assert.equal((await c.call('reports/nope?'+range())).status,404);
});

test('CSV export and crew restrictions',async()=>{
 const {c}=await data();
 const r=await c.raw('/api/reports/services.csv?'+range());
 assert.equal(r.status,200);assert.match(r.headers.get('Content-Type'),/text\/csv/);
 const text=await r.text();
 assert.match(text,/^Service,Category,Qty,Invoices,Sales,Catalog cost,Margin %\r\n/);assert.match(text,/Full truck load,,2,2,1000,300,70/);assert.match(text,/Total,/);
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('reports/revenue?'+range())).status,403);
 assert.equal((await cc.call('insights/dashboard?tz='+TZ)).status,403);
});

test('dashboard: real numbers, empty states for thin data, action required, goal and briefing',async()=>{
 const empty=makeClient();await empty.signIn();
 let d=(await empty.call('insights/dashboard?tz='+TZ)).body;
 assert.equal(d.revenue.month.cents,0);assert.equal(d.acceptanceRate,null);assert.equal(d.averageJob,null);assert.equal(d.grossProfit.profitCents,null);assert.deepEqual(d.actions,[]);
 const {c}=await data();
 d=(await c.call('insights/dashboard?tz='+TZ)).body;
 assert.equal(d.revenue.year.cents,100000);assert.equal(d.cash.year.cents,50000);
 assert.equal(d.outstanding.cents,50000);assert.equal(d.overdue.count,1);
 assert.equal(d.acceptanceRate,66.7);
 assert.equal(d.grossProfit.jobsWithCosts,1);
 const kinds=d.actions.map(a=>a.kind);
 assert.ok(kinds.includes('overdue'));assert.equal(kinds[0],'overdue','urgent items first');
 assert.equal((await c.call('insights/goals','POST',{monthlyRevenueCents:1500000})).status,200);
 assert.equal((await c.call('insights/dashboard?tz='+TZ)).body.goal,1500000);
 const b=(await c.call('insights/briefing?tz='+TZ)).body;
 assert.ok(b.lines.some(l=>/1 overdue invoice totaling \$500/.test(l)),JSON.stringify(b.lines));
 assert.ok(b.lines.some(l=>/This month: \$1,000 invoiced/.test(l)||/This month: \$/.test(l)));
 assert.ok(b.lines.some(l=>/no costs recorded/.test(l)));
});
