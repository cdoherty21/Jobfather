// Reports, the Home dashboard and the daily briefing. Every number comes from recorded data; when data is
// missing (e.g. no costs on a job) results say so instead of guessing. Revenue = invoiced (sent invoices);
// cash = payments received (net of refunds, tips shown separately). Gross profit only counts jobs with costs.
import {junkAccuracy,junkVehicleReport} from './junk.js';
import {zonedToUtc} from './schedule.js';
import {getPlain,setPlain} from './settings.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const DAY=86400000;
const sql=d=>new Date(d).toISOString().replace('T',' ').slice(0,19);
const iso=d=>new Date(d).toISOString();
const parse=s=>s?new Date(/Z$|[+-]\d\d:?\d\d$/.test(s)?s:String(s).replace(' ','T')+'Z'):null;
const pct=(a,b)=>b?Math.round(a/b*1000)/10:null;
const localYmd=(d,tz)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');};
const validTz=tz=>{try{new Intl.DateTimeFormat('en-US',{timeZone:tz});return tz;}catch{return 'America/New_York';}};

// Start of today / week (Mon) / month / year in the business time zone, as UTC instants.
function periods(tz,now=new Date()){
 const [y,m,d]=localYmd(now,tz).split('-').map(Number);
 const at=(yy,mm,dd)=>zonedToUtc(new Date(Date.UTC(yy,mm-1,dd)).toISOString().slice(0,10),'00:00',tz);
 const dow=(new Date(Date.UTC(y,m-1,d)).getUTCDay()+6)%7;
 const today=at(y,m,d),week=at(y,m,d-dow),month=at(y,m,1),year=at(y,1,1);
 const daysInMonth=new Date(Date.UTC(y,m,0)).getUTCDate();
 return {today,week,month,year,prev:{today:at(y,m,d-1),week:at(y,m,d-dow-7),month:at(y,m-1,1),year:at(y-1,1,1)},
  sameTimeLast:{today:new Date(now-DAY),week:new Date(now-7*DAY),month:new Date(at(y,m-1,Math.min(d,new Date(Date.UTC(y,m-1,0)).getUTCDate())).getTime()+(now-today)),year:new Date(now-365*DAY)},
  dayOfMonth:d,daysInMonth,now};
}

// ---------- Core sums ----------
async function invoiced(env,from,to){
 return (await env.DB.prepare("SELECT coalesce(sum(total_cents),0) n,count(*) c FROM invoices WHERE status IN ('sent','partial','paid') AND coalesce(sent_at,created_at)>=? AND coalesce(sent_at,created_at)<?").bind(sql(from),sql(to)).first());
}
async function collected(env,from,to){
 return (await env.DB.prepare('SELECT coalesce(sum(amount_cents),0) n,coalesce(sum(tip_cents),0) tips,coalesce(sum(refunded_cents),0) refunds,count(*) c FROM payments WHERE created_at>=? AND created_at<?').bind(sql(from),sql(to)).first());
}

// ---------- Dashboard ----------
export async function dashboard(env,user,url){
 requireManager(user);
 const tz=validTz(url.searchParams.get('tz')||'America/New_York');
 const P=periods(tz),now=P.now,D=env.DB;
 const rev={},cash={};
 for(const k of ['today','week','month','year']){
  // Stored times are to the second, so “up to now” allows a minute of slack.
  const end=new Date(now.getTime()+60000);
  const [a,b,pa,pb]=await Promise.all([invoiced(env,P[k],end),collected(env,P[k],end),invoiced(env,P.prev[k],P.sameTimeLast[k]),collected(env,P.prev[k],P.sameTimeLast[k])]);
  rev[k]={cents:a.n,prevCents:pa.n};cash[k]={cents:b.n-b.refunds,prevCents:pb.n-pb.refunds};
 }
 const goals=await getPlain(env,'goals')||{};
 const monthRev=rev.month.cents;
 // Projection = month-to-date pace × days in month. Only shown once a few days of data exist.
 const projection=P.dayOfMonth>=3?Math.round(monthRev/P.dayOfMonth*P.daysInMonth):null;
 const today=localYmd(now,tz);
 const r=await D.batch([
  D.prepare("SELECT coalesce(sum(i.total_cents-(SELECT coalesce(sum(p.amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)),0) bal,count(*) n FROM invoices i WHERE i.status IN ('sent','partial')"),
  D.prepare("SELECT coalesce(sum(i.total_cents-(SELECT coalesce(sum(p.amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)),0) bal,count(*) n FROM invoices i WHERE i.status IN ('sent','partial') AND i.due_date IS NOT NULL AND i.due_date<?").bind(today),
  D.prepare("SELECT count(*) n,coalesce(sum(total_cents),0) v FROM quotes WHERE status='sent'"),
  D.prepare("SELECT sum(CASE WHEN status='approved' THEN 1 ELSE 0 END) a,sum(CASE WHEN status='declined' THEN 1 ELSE 0 END) d FROM quotes WHERE status IN ('approved','declined') AND coalesce(responded_at,created_at)>=?").bind(sql(now-90*DAY)),
  D.prepare("SELECT count(*) n FROM requests WHERE status='new'"),
  D.prepare("SELECT count(*) n,sum(CASE WHEN status IN ('quoted','closed') OR EXISTS (SELECT 1 FROM quotes q WHERE q.customer_id=requests.customer_id AND q.created_at>=requests.created_at) THEN 1 ELSE 0 END) conv FROM requests WHERE created_at>=?").bind(sql(now-90*DAY)),
  D.prepare("SELECT count(*) n,coalesce(avg(total_cents),0) avg FROM invoices WHERE status IN ('sent','partial','paid') AND coalesce(sent_at,created_at)>=?").bind(sql(now-90*DAY)),
  D.prepare("SELECT sum(CASE WHEN status='completed' THEN 1 ELSE 0 END) done,count(*) n FROM jobs WHERE scheduled_start>=? AND scheduled_start<? AND status<>'cancelled'").bind(iso(now-30*DAY),iso(now)),
 ]);
 const one=i=>r[i].results[0];
 const profit=await jobProfit(env,P.month,now);
 // Team availability today: who is on a job today.
 const dayStart=P.today,dayEnd=new Date(P.today.getTime()+DAY);
 const team=(await D.prepare(`SELECT u.id,coalesce(u.name,u.username) name,(SELECT count(*) FROM job_assignments a JOIN jobs j ON j.id=a.job_id WHERE a.user_id=u.id AND j.status<>'cancelled' AND j.scheduled_start<? AND coalesce(j.scheduled_end,j.scheduled_start)>=?) jobs,
  (SELECT 1 FROM time_entries t WHERE t.user_id=u.id AND t.ended_at IS NULL) clocked FROM users u WHERE u.disabled=0 AND (u.access='crew' OR u.id IN (SELECT user_id FROM job_assignments)) ORDER BY name`).bind(iso(dayEnd),iso(dayStart)).all()).results;
 const acc=one(3),conv=one(5),comp=one(7);
 // Calls and texts waiting for someone (only for people who can use the phone system).
 let inbox=null;
 try{const {requireComm}=await import('./comms/core.js');await requireComm(env,user,'agent');
  const ib=await D.prepare("SELECT (SELECT count(*) FROM comm_conversations WHERE unread>0) unread,(SELECT count(*) FROM comm_calls WHERE direction='in' AND outcome='missed' AND seen=0) missed,(SELECT count(*) FROM comm_calls WHERE direction='in' AND outcome='voicemail' AND seen=0) voicemails").first();
  inbox={unread:ib.unread,missed:ib.missed,voicemails:ib.voicemails};}catch{}
 const emailsUnread=(await D.prepare("SELECT count(*) n FROM email_log WHERE direction='in' AND read_at IS NULL").first()).n;
 const ready=await D.prepare("SELECT count(*) n,coalesce(sum((SELECT total_cents FROM quotes q WHERE q.id=j.quote_id)),0) v FROM jobs j WHERE j.status='completed' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id)").first();
 return {tz,revenue:rev,cash,goal:goals.monthlyRevenueCents||null,projection,inbox,emailsUnread,readyToInvoice:{count:ready.n,cents:ready.v},
  outstanding:{cents:one(0).bal,count:one(0).n},overdue:{cents:one(1).bal,count:one(1).n},pendingQuotes:{count:one(2).n,cents:one(2).v},
  acceptanceRate:(acc.a||0)+(acc.d||0)>=3?pct(acc.a||0,(acc.a||0)+(acc.d||0)):null,acceptanceSample:(acc.a||0)+(acc.d||0),
  newRequests:one(4).n,leadConversion:conv.n>=3?pct(conv.conv||0,conv.n):null,leadSample:conv.n,
  averageJob:one(6).n>=3?Math.round(one(6).avg):null,averageSample:one(6).n,
  completionRate:comp.n>=3?pct(comp.done||0,comp.n):null,completionSample:comp.n,
  grossProfit:profit.summary,team,actions:await actionRequired(env,tz),activity:await recentActivity(env),
  openTasks:(await D.prepare("SELECT count(*) n,sum(CASE WHEN due_at<? THEN 1 ELSE 0 END) late FROM tasks WHERE status='open'").bind(iso(now)).first())};
}
export async function saveGoals(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can set goals');
 const v=b?.monthlyRevenueCents;if(v!=null&&(!Number.isSafeInteger(v)||v<0||v>1e11))throw httpError(400,'Invalid goal');
 await setPlain(env,'goals',{monthlyRevenueCents:v||null});return {ok:true};
}

// Things that need someone's attention, most important first.
export async function actionRequired(env,tz){
 const D=env.DB,now=Date.now(),today=localYmd(new Date(),tz),out=[];
 const add=(kind,label,count,link,urgent=false)=>{if(count)out.push({kind,label,count,link,urgent});};
 const n=async(q,...a)=>(await D.prepare(q).bind(...a).first()).n;
 add('overdue','Overdue invoices',await n("SELECT count(*) n FROM invoices i WHERE i.status IN ('sent','partial') AND i.due_date<? AND i.total_cents>(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)",today),'#/invoices?status=sent',true);
 add('approvals','Automations waiting for your approval',await n("SELECT count(*) n FROM automation_runs WHERE status='waiting_approval'"),'#/automations?tab=approvals',true);
 add('requests','Requests not answered in 24 hours',await n("SELECT count(*) n FROM requests WHERE status='new' AND created_at<?",sql(now-DAY)),'#/requests?status=new',true);
 add('approved_no_job','Approved quotes without a job',await n("SELECT count(*) n FROM quotes q WHERE q.status='approved' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.quote_id=q.id)"),'#/quotes?status=approved');
 add('changes','Clients asked for quote changes',await n("SELECT count(*) n FROM quotes WHERE status='sent' AND changes_requested=1"),'#/quotes?status=sent');
 add('unscheduled','Jobs waiting to be scheduled',await n("SELECT count(*) n FROM jobs WHERE status='unscheduled' AND scheduled_start IS NULL"),'#/schedule');
 add('no_crew','Jobs in the next 7 days with no crew',await n("SELECT count(*) n FROM jobs j WHERE j.status='scheduled' AND j.scheduled_start>=? AND j.scheduled_start<? AND NOT EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id=j.id)",iso(now),iso(now+7*DAY)),'#/schedule');
 add('not_invoiced','Completed jobs not invoiced',await n("SELECT count(*) n FROM jobs j WHERE j.status='completed' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id)"),'#/invoices');
 add('drafts','Draft invoices not sent',await n("SELECT count(*) n FROM invoices WHERE status='draft'"),'#/invoices?status=draft');
 add('stale_quotes','Quotes waiting over 7 days',await n("SELECT count(*) n FROM quotes WHERE status='sent' AND coalesce(sent_at,created_at)<?",sql(now-7*DAY)),'#/quotes?status=sent');
 add('timesheets','Timesheet entries to approve',await n("SELECT count(*) n FROM time_entries WHERE ended_at IS NOT NULL AND approved_at IS NULL"),'#/time');
 add('tasks','Overdue tasks',await n("SELECT count(*) n FROM tasks WHERE status='open' AND due_at<?",iso(now)),'#/tasks',true);
 add('sync','Records that failed to sync to QuickBooks',await n("SELECT (SELECT count(*) FROM invoices WHERE qb_error IS NOT NULL)+(SELECT count(*) FROM payments WHERE qb_error IS NOT NULL)+(SELECT count(*) FROM customers WHERE qb_error IS NOT NULL)+(SELECT count(*) FROM expenses WHERE qb_error IS NOT NULL) n"),'#/settings/integrations',true);
 return out.sort((a,b)=>b.urgent-a.urgent);
}
async function recentActivity(env){
 const D=env.DB;
 const rows=(await D.prepare(`SELECT * FROM (
  SELECT 'payment' kind,p.created_at at,'Payment '||printf('$%.2f',p.amount_cents/100.0)||' from '||coalesce(c.name,'a client') label,'#/invoices/'||p.invoice_id link FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id
  UNION ALL SELECT 'request',r.created_at,'New request from '||coalesce(c.name,'a client'),'#/requests/'||r.id FROM requests r LEFT JOIN customers c ON c.id=r.customer_id
  UNION ALL SELECT 'quote',e.created_at,CASE e.kind WHEN 'approved' THEN 'Quote approved by ' WHEN 'declined' THEN 'Quote declined by ' WHEN 'viewed' THEN 'Quote viewed by ' ELSE 'Quote sent to ' END||coalesce(c.name,'a client'),'#/quotes/'||e.quote_id FROM quote_events e JOIN quotes q ON q.id=e.quote_id JOIN customers c ON c.id=q.customer_id WHERE e.kind IN ('approved','declined','viewed','sent')
  UNION ALL SELECT 'job',coalesce(j.scheduled_end,j.scheduled_start),'Job done: '||j.title,'#/jobs/'||j.id FROM jobs j WHERE j.status='completed' AND j.scheduled_start IS NOT NULL
 ) ORDER BY replace(replace(at,'T',' '),'Z','') DESC LIMIT 12`).all()).results;
 return rows.filter(r=>parse(r.at)<=new Date(Date.now()+60000));
}

// ---------- Job profitability ----------
export async function jobProfit(env,from,to){
 const rows=(await env.DB.prepare(`SELECT j.id,j.title,j.scheduled_start,c.name customer_name,
   (SELECT coalesce(sum(i.total_cents),0) FROM invoices i WHERE i.job_id=j.id AND i.status IN ('sent','partial','paid')) invoiced,
   (SELECT total_cents FROM quotes q WHERE q.id=j.quote_id) quoted,(SELECT estimated_cost_cents FROM quotes q WHERE q.id=j.quote_id) est_cost,
   (SELECT coalesce(sum(amount_cents),0) FROM expenses e WHERE e.job_id=j.id AND coalesce(e.source,'')<>'labor') expenses,(SELECT coalesce(sum(amount_cents),0) FROM job_income x WHERE x.job_id=j.id) scrap,(SELECT count(*) FROM expenses e WHERE e.job_id=j.id AND coalesce(e.source,'')<>'labor') n_exp,
   (SELECT coalesce(sum((julianday(t.ended_at)-julianday(t.started_at))*1440*u.hourly_rate_cents/60.0),0) FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.job_id=j.id AND t.ended_at IS NOT NULL) labor,
   (SELECT count(*) FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.job_id=j.id AND u.hourly_rate_cents=0) unrated
  FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.status='completed' AND j.scheduled_start>=? AND j.scheduled_start<? ORDER BY j.scheduled_start`).bind(iso(from),iso(to)).all()).results;
 const jobs=rows.map(r=>{
  // Revenue = what the client pays (invoice, else quote) + scrap/recycling income from the job.
  const revenue=(r.invoiced||r.quoted||0)+r.scrap,cost=r.expenses+Math.round(r.labor);
  const complete=(r.n_exp>0||r.labor>0)&&!r.unrated;
  return {id:r.id,title:r.title,date:r.scheduled_start,customer:r.customer_name,revenueCents:revenue,scrapCents:r.scrap,invoiced:!!r.invoiced,expensesCents:r.expenses,laborCents:Math.round(r.labor),costCents:cost,
   estimatedCostCents:r.est_cost||null,profitCents:complete?revenue-cost:null,marginPct:complete&&revenue?pct(revenue-cost,revenue):null,costsComplete:complete,
   note:!complete?(r.unrated?'Labor logged by someone without an hourly rate':'No costs recorded'):r.labor>0?null:'No labor hours recorded — margin may be high'};
 });
 const known=jobs.filter(j=>j.costsComplete);
 const rev=known.reduce((n,j)=>n+j.revenueCents,0),cost=known.reduce((n,j)=>n+j.costCents,0);
 return {jobs,summary:{jobs:jobs.length,jobsWithCosts:known.length,revenueCents:rev,costCents:cost,profitCents:known.length?rev-cost:null,marginPct:known.length&&rev?pct(rev-cost,rev):null}};
}

// ---------- Reports ----------
const money=c=>c==null?null:Math.round(c)/100;
export const REPORTS={
 revenue:'Revenue vs cash collected',profit:'Job profitability',services:'Sales by service',clients:'Sales by client',employees:'Sales by employee',sources:'Lead sources',
 quotes:'Quote conversion',requests:'Request conversion',aging:'Accounts receivable aging',payments:'Payments & fees',expenses:'Expenses',labor:'Labor',retention:'Client retention & lifetime value',recurring:'Recurring revenue',
 tax:'Sales tax',accuracy:'Estimate accuracy (junk removal)',vehicles:'Truck & trailer profitability',
};
function monthKey(d,tz){return localYmd(d,tz).slice(0,7);}
export async function runReport(env,user,name,url){
 requireManager(user);
 if(!REPORTS[name])throw httpError(404,'Unknown report');
 const tz=validTz(url.searchParams.get('tz')||'America/New_York');
 const from=parse(url.searchParams.get('from')),to=parse(url.searchParams.get('to'));
 if(name!=='aging'&&(!from||!to||isNaN(from)||isNaN(to)||to<=from||to-from>3*366*DAY))throw httpError(400,'Choose a date range (up to 3 years)');
 const D=env.DB,F=from&&sql(from),T=to&&sql(to),notes=[];
 let columns,rows,totals=null;
 if(name==='revenue'){
  const inv=(await D.prepare("SELECT coalesce(sent_at,created_at) at,total_cents FROM invoices WHERE status IN ('sent','partial','paid') AND coalesce(sent_at,created_at)>=? AND coalesce(sent_at,created_at)<?").bind(F,T).all()).results;
  const pay=(await D.prepare('SELECT created_at at,amount_cents,tip_cents,refunded_cents FROM payments WHERE created_at>=? AND created_at<?').bind(F,T).all()).results;
  const scrap=(await D.prepare('SELECT created_at at,amount_cents FROM job_income WHERE created_at>=? AND created_at<?').bind(F,T).all()).results;
  const m={};const b=k=>m[k]??={month:k,invoiced:0,invoices:0,collected:0,tips:0,refunds:0,scrap:0};
  for(const i of inv){const x=b(monthKey(parse(i.at),tz));x.invoiced+=i.total_cents;x.invoices++;}
  for(const p of pay){const x=b(monthKey(parse(p.at),tz));x.collected+=p.amount_cents;x.tips+=p.tip_cents;x.refunds+=p.refunded_cents;}
  for(const s of scrap){b(monthKey(parse(s.at),tz)).scrap+=s.amount_cents;}
  rows=Object.values(m).sort((a,b)=>a.month.localeCompare(b.month)).map(x=>({month:x.month,invoices:x.invoices,invoiced:money(x.invoiced),scrap:money(x.scrap),total_revenue:money(x.invoiced+x.scrap),collected:money(x.collected),refunds:money(x.refunds),net_collected:money(x.collected-x.refunds),tips:money(x.tips)}));
  columns=[['month','Month'],['invoices','Invoices sent'],['invoiced','Revenue (invoiced)','money'],['scrap','Scrap income','money'],['total_revenue','Total revenue','money'],['collected','Cash collected','money'],['refunds','Refunds','money'],['net_collected','Net cash','money'],['tips','Tips (not revenue)','money']];
  totals=sumRows(rows,['invoices','invoiced','scrap','total_revenue','collected','refunds','net_collected','tips']);
  notes.push('Scrap income is money from scrap and recycling sold after jobs; it isn’t charged to clients, so it isn’t in invoices or cash collected. Revenue is the value of invoices sent in the period. Cash collected is money actually received in the period. They differ when clients pay later or pay deposits early.');
 }else if(name==='profit'){
  const p=await jobProfit(env,from,to);
  rows=p.jobs.map(j=>({date:localYmd(parse(j.date),tz),job:j.title,client:j.customer,revenue:money(j.revenueCents),scrap:money(j.scrapCents),expenses:money(j.expensesCents),labor:money(j.laborCents),estimated_cost:money(j.estimatedCostCents),profit:money(j.profitCents),margin:j.marginPct,note:j.note||(j.invoiced?'':'Not invoiced yet — using quote total')}));
  columns=[['date','Date'],['job','Job'],['client','Client'],['revenue','Revenue','money'],['scrap','Of which scrap income','money'],['expenses','Expenses','money'],['labor','Labor','money'],['estimated_cost','Estimated cost','money'],['profit','Gross profit','money'],['margin','Margin %','pct'],['note','Note']];
  const s=p.summary;
  totals={revenue:money(s.revenueCents),profit:money(s.profitCents),margin:s.marginPct,job:s.jobsWithCosts+' of '+s.jobs+' jobs have costs'};
  notes.push('Revenue includes scrap and recycling income from the job. Gross profit = revenue − job expenses − labor (hours × hourly rate). Jobs with no costs recorded show no profit and are left out of the totals. Net profit (after overhead like insurance, truck payments and rent) isn’t shown because those costs aren’t tracked here — QuickBooks is the source for that.');
 }else if(name==='services'){
  rows=(await D.prepare(`SELECT coalesce(c.name,'Other (typed lines)') service,coalesce(c.category,'') category,sum(li.quantity) qty,sum(CAST(round(li.quantity*li.unit_price_cents) AS INTEGER)) sales,
    sum(CASE WHEN li.unit_cost_cents IS NULL THEN NULL ELSE CAST(round(li.quantity*li.unit_cost_cents) AS INTEGER) END) cost,count(DISTINCT i.id) invoices
   FROM invoice_line_items li JOIN invoices i ON i.id=li.invoice_id LEFT JOIN catalog_items c ON c.id=li.catalog_item_id
   WHERE i.status IN ('sent','partial','paid') AND coalesce(i.sent_at,i.created_at)>=? AND coalesce(i.sent_at,i.created_at)<? GROUP BY coalesce(c.id,'other') ORDER BY sales DESC`).bind(F,T).all()).results
   .map(r=>({service:r.service,category:r.category,quantity:Math.round(r.qty*100)/100,invoices:r.invoices,sales:money(r.sales),cost:money(r.cost),margin:r.cost==null?null:pct(r.sales-r.cost,r.sales)}));
  columns=[['service','Service'],['category','Category'],['quantity','Qty'],['invoices','Invoices'],['sales','Sales','money'],['cost','Catalog cost','money'],['margin','Margin %','pct']];
  totals=sumRows(rows,['sales','invoices']);
  notes.push('Based on invoice lines. Lines picked from Products & services are grouped by item; typed lines are grouped as “Other”.');
 }else if(name==='clients'){
  rows=(await D.prepare(`SELECT c.name client,count(i.id) invoices,sum(i.total_cents) sales,sum((SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)) paid
   FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.status IN ('sent','partial','paid') AND coalesce(i.sent_at,i.created_at)>=? AND coalesce(i.sent_at,i.created_at)<? GROUP BY c.id ORDER BY sales DESC LIMIT 500`).bind(F,T).all()).results
   .map(r=>({client:r.client,invoices:r.invoices,sales:money(r.sales),paid:money(r.paid),balance:money(r.sales-r.paid)}));
  columns=[['client','Client'],['invoices','Invoices'],['sales','Invoiced','money'],['paid','Paid','money'],['balance','Balance','money']];
  totals=sumRows(rows,['invoices','sales','paid','balance']);
 }else if(name==='employees'){
  rows=(await D.prepare(`SELECT coalesce(u.name,u.username) employee,count(DISTINCT j.id) jobs,coalesce(sum((SELECT coalesce(sum(i.total_cents),0) FROM invoices i WHERE i.job_id=j.id AND i.status IN ('sent','partial','paid'))),0) sales,
    (SELECT coalesce(sum((julianday(t.ended_at)-julianday(t.started_at))*24),0) FROM time_entries t WHERE t.user_id=u.id AND t.ended_at IS NOT NULL AND t.started_at>=? AND t.started_at<?) hours
   FROM users u JOIN job_assignments a ON a.user_id=u.id JOIN jobs j ON j.id=a.job_id WHERE j.status='completed' AND j.scheduled_start>=? AND j.scheduled_start<? GROUP BY u.id ORDER BY sales DESC`).bind(iso(from),iso(to),iso(from),iso(to)).all()).results
   .map(r=>({employee:r.employee,jobs:r.jobs,sales:money(r.sales),hours:Math.round(r.hours*10)/10,sales_per_hour:r.hours>0?money(r.sales/r.hours):null}));
  columns=[['employee','Employee'],['jobs','Completed jobs'],['sales','Invoiced on their jobs','money'],['hours','Hours logged'],['sales_per_hour','Invoiced per hour','money']];
  notes.push('A job’s full invoice counts for each person on it, so totals across employees are larger than total revenue.');
 }else if(name==='sources'){
  const reqs=(await D.prepare(`SELECT r.id,r.customer_id,r.source,coalesce(nullif(r.referral,''),'') referral,r.created_at FROM requests r WHERE r.created_at>=? AND r.created_at<?`).bind(F,T).all()).results;
  const g={};
  for(const r of reqs){
   const key=r.source==='website'?'Website'+(r.referral?' · '+r.referral:''):r.source==='hub'?'Client hub (repeat client)':'Entered in Jobfather';
   const x=g[key]??={source:key,requests:0,customers:new Set()};x.requests++;x.customers.add(r.customer_id);
  }
  rows=[];
  for(const x of Object.values(g)){
   const ids=[...x.customers];let won=0,sales=0;
   for(const cid of ids){const s=(await D.prepare("SELECT coalesce(sum(i.total_cents),0) n FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=? AND i.status IN ('sent','partial','paid')").bind(cid).first()).n;if(s>0){won++;sales+=s;}}
   rows.push({source:x.source,requests:x.requests,clients:ids.length,clients_won:won,win_rate:pct(won,ids.length),sales:money(sales)});
  }
  rows.sort((a,b)=>b.sales-a.sales);
  columns=[['source','Lead source'],['requests','Requests'],['clients','Clients'],['clients_won','Became paying clients'],['win_rate','Win rate %','pct'],['sales','Invoiced (all time)','money']];
  notes.push('Website leads use the “How did you hear about us” answer from the form. Phone and Thumbtack leads entered by hand show as “Entered in Jobfather” — add a client custom field to track those sources.');
 }else if(name==='quotes'){
  const q=(await D.prepare("SELECT status,count(*) n,coalesce(sum(total_cents),0) v FROM quotes WHERE status<>'draft' AND coalesce(sent_at,created_at)>=? AND coalesce(sent_at,created_at)<? GROUP BY status").bind(F,T).all()).results;
  const by=Object.fromEntries(q.map(x=>[x.status,x]));const sent=q.reduce((n,x)=>n+x.n,0),decided=(by.approved?.n||0)+(by.declined?.n||0);
  rows=[['Sent',sent,q.reduce((n,x)=>n+x.v,0)],['Approved',by.approved?.n||0,by.approved?.v||0],['Declined',by.declined?.n||0,by.declined?.v||0],['Still waiting',by.sent?.n||0,by.sent?.v||0],['Expired',by.expired?.n||0,by.expired?.v||0]].map(([s,n,v])=>({stage:s,quotes:n,value:money(v)}));
  rows.push({stage:'Approval rate (of decided quotes)',quotes:decided?pct(by.approved?.n||0,decided)+'%':'—',value:null});
  columns=[['stage','Stage'],['quotes','Quotes'],['value','Value','money']];
 }else if(name==='requests'){
  const r=(await D.prepare(`SELECT count(*) n,sum(CASE WHEN EXISTS (SELECT 1 FROM quotes q WHERE q.customer_id=r.customer_id AND q.created_at>=r.created_at) THEN 1 ELSE 0 END) quoted,
   sum(CASE WHEN EXISTS (SELECT 1 FROM jobs j WHERE j.customer_id=r.customer_id AND j.status<>'cancelled' AND EXISTS (SELECT 1 FROM quotes q WHERE q.id=j.quote_id AND q.created_at>=r.created_at)) THEN 1 ELSE 0 END) booked FROM requests r WHERE r.created_at>=? AND r.created_at<?`).bind(F,T).first());
  rows=[{stage:'Requests received',count:r.n,rate:null},{stage:'Quoted',count:r.quoted||0,rate:pct(r.quoted||0,r.n)},{stage:'Booked as a job',count:r.booked||0,rate:pct(r.booked||0,r.n)}];
  columns=[['stage','Stage'],['count','Count'],['rate','% of requests','pct']];
 }else if(name==='aging'){
  const today=localYmd(new Date(),tz);
  const inv=(await D.prepare("SELECT i.id,i.due_date,coalesce(i.sent_at,i.created_at) sent,i.total_cents-(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) bal,c.name FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.status IN ('sent','partial')").all()).results.filter(i=>i.bal>0);
  const bucket=i=>{const due=i.due_date||String(i.sent).slice(0,10);const days=Math.floor((Date.parse(today)-Date.parse(due))/DAY);return days<=0?'Not yet due':days<=30?'1–30 days overdue':days<=60?'31–60 days overdue':days<=90?'61–90 days overdue':'Over 90 days overdue';};
  const order=['Not yet due','1–30 days overdue','31–60 days overdue','61–90 days overdue','Over 90 days overdue'];
  const g=Object.fromEntries(order.map(k=>[k,{bucket:k,invoices:0,balance:0,clients:new Set()}]));
  for(const i of inv){const x=g[bucket(i)];x.invoices++;x.balance+=i.bal;x.clients.add(i.name);}
  rows=order.map(k=>({bucket:k,invoices:g[k].invoices,balance:money(g[k].balance),clients:[...g[k].clients].slice(0,5).join(', ')}));
  columns=[['bucket','Age'],['invoices','Invoices'],['balance','Balance','money'],['clients','Clients']];
  totals=sumRows(rows,['invoices','balance']);
  notes.push('As of today. Invoices without a due date are aged from the date they were sent.');
 }else if(name==='payments'){
  rows=(await D.prepare('SELECT provider,count(*) n,sum(amount_cents) amt,sum(tip_cents) tips,sum(refunded_cents) refunds FROM payments WHERE created_at>=? AND created_at<? GROUP BY provider ORDER BY amt DESC').bind(F,T).all()).results
   .map(r=>{const fee=r.provider==='stripe'?Math.round((r.amt+r.tips)*0.029+30*r.n):null;return {method:r.provider[0].toUpperCase()+r.provider.slice(1),payments:r.n,amount:money(r.amt),tips:money(r.tips),refunds:money(r.refunds),est_fees:money(fee)};});
  columns=[['method','Method'],['payments','Payments'],['amount','Amount','money'],['tips','Tips','money'],['refunds','Refunds','money'],['est_fees','Card fees (estimate)','money']];
  totals=sumRows(rows,['payments','amount','tips','refunds','est_fees']);
  notes.push('Card fees are an estimate at Stripe’s standard 2.9% + 30¢; your Stripe dashboard shows the exact fees.');
 }else if(name==='expenses'){
  rows=(await D.prepare('SELECT category,count(*) n,sum(amount_cents) amt,sum(weight_lb) w FROM expenses WHERE created_at>=? AND created_at<? AND (source IS NULL OR source<>\'labor\') GROUP BY category ORDER BY amt DESC').bind(F,T).all()).results
   .map(r=>({category:r.category,entries:r.n,amount:money(r.amt),weight_lb:r.w?Math.round(r.w):null}));
  columns=[['category','Category'],['entries','Entries'],['amount','Amount','money'],['weight_lb','Disposal weight (lb)']];
  totals=sumRows(rows,['entries','amount','weight_lb']);
  notes.push('Job expenses recorded in Jobfather only. Overhead entered directly in QuickBooks isn’t included.');
 }else if(name==='labor'){
  rows=(await D.prepare(`SELECT coalesce(u.name,u.username) employee,u.hourly_rate_cents rate,sum((julianday(t.ended_at)-julianday(t.started_at))*24) hours,sum(CASE WHEN t.job_id IS NOT NULL THEN (julianday(t.ended_at)-julianday(t.started_at))*24 ELSE 0 END) job_hours,count(DISTINCT t.job_id) jobs
   FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.ended_at IS NOT NULL AND t.started_at>=? AND t.started_at<? GROUP BY u.id ORDER BY hours DESC`).bind(iso(from),iso(to)).all()).results
   .map(r=>({employee:r.employee,hours:Math.round(r.hours*10)/10,job_hours:Math.round(r.job_hours*10)/10,utilization:pct(r.job_hours,r.hours),jobs:r.jobs,cost:user.role==='owner'?(r.rate?money(r.hours*r.rate):null):undefined}));
  columns=[['employee','Employee'],['hours','Hours'],['job_hours','Hours on jobs'],['utilization','On-job %','pct'],['jobs','Jobs'],...(user.role==='owner'?[['cost','Labor cost','money']]:[])];
  totals=sumRows(rows,['hours','job_hours','jobs',...(user.role==='owner'?['cost']:[])]);
  if(user.role==='owner'&&rows.some(r=>r.cost==null))notes.push('Some people have no hourly rate set (Settings → Team → Edit), so their labor cost is blank.');
 }else if(name==='retention'){
  const c=(await D.prepare(`SELECT c.id,c.created_at,(SELECT count(*) FROM jobs j WHERE j.customer_id=c.id AND j.status='completed') jobs,
   (SELECT coalesce(sum(i.total_cents),0) FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=c.id AND i.status IN ('sent','partial','paid')) sales,
   (SELECT count(*) FROM jobs j WHERE j.customer_id=c.id AND j.status='completed' AND j.scheduled_start>=? AND j.scheduled_start<?) jobs_in_range FROM customers c`).bind(iso(from),iso(to)).all()).results;
  const paying=c.filter(x=>x.sales>0),repeat=paying.filter(x=>x.jobs>1),active=c.filter(x=>x.jobs_in_range>0);
  const newIn=c.filter(x=>parse(x.created_at)>=from&&parse(x.created_at)<to).length;
  rows=[{metric:'Clients served in this period',value:active.length},{metric:'New clients added in this period',value:newIn},{metric:'Paying clients (all time)',value:paying.length},
   {metric:'Repeat clients (more than one job)',value:repeat.length+(paying.length?' ('+pct(repeat.length,paying.length)+'%)':'')},
   {metric:'Average lifetime value per paying client',value:paying.length?'$'+(paying.reduce((n,x)=>n+x.sales,0)/paying.length/100).toFixed(2):'—'}];
  columns=[['metric','Measure'],['value','Value']];
 }else if(name==='tax'){
  const inv=(await D.prepare(`SELECT coalesce(i.sent_at,i.created_at) at,i.total_cents,i.tax_cents,i.credit_cents,c.tax_exempt,
    (SELECT coalesce(sum(CASE WHEN l.taxable=1 THEN CAST(round(l.quantity*l.unit_price_cents) AS INTEGER) ELSE 0 END),0) FROM invoice_line_items l WHERE l.invoice_id=i.id) taxable
   FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.status IN ('sent','partial','paid') AND coalesce(i.sent_at,i.created_at)>=? AND coalesce(i.sent_at,i.created_at)<?`).bind(F,T).all()).results;
  const m={};const b=k=>m[k]??={month:k,invoices:0,sales:0,taxable:0,exempt:0,tax:0};
  for(const i of inv){const x=b(monthKey(parse(i.at),tz)),sub=i.total_cents-i.tax_cents+i.credit_cents;x.invoices++;x.sales+=sub;x.tax+=i.tax_cents;if(i.tax_exempt)x.exempt+=sub;else if(i.tax_cents>0)x.taxable+=i.taxable;}
  rows=Object.values(m).sort((a,b)=>a.month.localeCompare(b.month)).map(x=>({month:x.month,invoices:x.invoices,sales:money(x.sales),taxable:money(x.taxable),exempt:money(x.exempt),tax:money(x.tax)}));
  columns=[['month','Month'],['invoices','Invoices'],['sales','Sales before tax','money'],['taxable','Taxable sales','money'],['exempt','Tax-exempt clients','money'],['tax','Sales tax charged','money']];
  totals=sumRows(rows,['invoices','sales','taxable','exempt','tax']);
  notes.push('Based on invoices sent in the period. Sales tax is set in Settings → Company → Sales tax. Check amounts with your accountant before filing.');
 }else if(name==='accuracy'){
  const r=await junkAccuracy(env,iso(from),iso(to));rows=r.rows.map(x=>({...x,est_disposal:money(x.est_disposal),act_disposal:money(x.act_disposal),est_price:money(x.est_price),invoiced:money(x.invoiced)}));
  columns=[['date','Date'],['job','Job'],['est_lb','Est. weight (lb)'],['act_lb','Actual weight (lb)'],['weight_diff','Weight diff %','pct'],['est_disposal','Est. disposal','money'],['act_disposal','Actual disposal','money'],['est_hours','Est. crew hours'],['act_hours','Actual crew hours'],['est_price','Estimated price','money'],['invoiced','Invoiced','money']];
  totals=sumRows(rows,['est_lb','act_lb','est_disposal','act_disposal','est_hours','act_hours','est_price','invoiced']);
  notes.push('Completed jobs whose quote came from the job estimator. Actual weight and disposal come from dump-fee expenses recorded on the job; actual hours from timesheets. Blank means nothing was recorded.');
 }else if(name==='vehicles'){
  rows=(await junkVehicleReport(env,iso(from),iso(to))).map(x=>({...x,revenue:money(x.revenue),direct:money(x.direct),maintenance:money(x.maintenance),fixed:money(x.fixed),profit:money(x.profit)}));
  columns=[['vehicle','Truck / trailer'],['jobs','Jobs'],['revenue','Invoiced','money'],['direct','Job expenses','money'],['maintenance','Maintenance','money'],['fixed','Fixed costs','money'],['profit','Contribution','money'],['margin','Margin %','pct']];
  totals=sumRows(rows,['jobs','revenue','direct','maintenance','fixed','profit']);
  notes.push('Jobs count toward the truck chosen on the job. Fixed costs are the monthly cost you entered for the truck × months in the range. Labor isn’t included, so this is a contribution figure, not net profit.');
 }else if(name==='recurring'){
  rows=(await D.prepare(`SELECT s.title,c.name client,s.frequency,s.active,count(DISTINCT i.id) invoices,coalesce(sum(i.total_cents),0) sales FROM job_series s JOIN customers c ON c.id=s.customer_id LEFT JOIN jobs j ON j.series_id=s.id
   LEFT JOIN invoices i ON i.job_id=j.id AND i.status IN ('sent','partial','paid') AND coalesce(i.sent_at,i.created_at)>=? AND coalesce(i.sent_at,i.created_at)<? GROUP BY s.id ORDER BY sales DESC`).bind(F,T).all()).results
   .map(r=>({series:r.title,client:r.client,frequency:{weekly:'Weekly',biweekly:'Every 2 weeks',monthly:'Monthly'}[r.frequency],status:r.active?'Active':'Stopped',invoices:r.invoices,sales:money(r.sales)}));
  columns=[['series','Recurring work'],['client','Client'],['frequency','How often'],['status','Status'],['invoices','Invoices'],['sales','Invoiced','money']];
  totals=sumRows(rows,['invoices','sales']);
 }
 return {name,title:REPORTS[name],from:from&&iso(from),to:to&&iso(to),columns:columns.map(([key,label,type])=>({key,label,type:type||null})),rows,totals,notes};
}
function sumRows(rows,keys){const t={};for(const k of keys)t[k]=Math.round(rows.reduce((n,r)=>n+(Number(r[k])||0),0)*100)/100;return t;}
const csvCell=v=>{let s=v==null?'':String(v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
export async function reportCsv(env,user,name,url){
 const r=await runReport(env,user,name,url);
 const lines=[r.columns.map(c=>c.label),...r.rows.map(row=>r.columns.map(c=>row[c.key]??'')),...(r.totals?[r.columns.map((c,i)=>i===0?'Total':r.totals[c.key]??'')]:[])];
 return new Response(lines.map(l=>l.map(csvCell).join(',')).join('\r\n')+'\r\n',{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${name}-${(r.from||'').slice(0,10)||'today'}.csv"`,'Cache-Control':'no-store'}});
}

// ---------- Daily briefing ----------
const $=c=>'$'+Math.round((c||0)/100).toLocaleString('en-US');
export async function briefing(env,user,url){
 const d=await dashboard(env,user,url),tz=d.tz;
 const P=periods(tz),D=env.DB,lines=[];
 const todays=(await D.prepare("SELECT count(*) n,sum(CASE WHEN NOT EXISTS (SELECT 1 FROM job_assignments a WHERE a.job_id=j.id) THEN 1 ELSE 0 END) nocrew FROM jobs j WHERE j.status IN ('scheduled','in_progress') AND j.scheduled_start>=? AND j.scheduled_start<?").bind(iso(P.today),iso(P.today.getTime()+DAY)).first());
 lines.push(todays.n?`${todays.n} job${todays.n===1?'':'s'} on the schedule today${todays.nocrew?` (${todays.nocrew} without crew)`:''}.`:'No jobs on the schedule today.');
 const y=await collected(env,P.prev.today,P.today);
 if(y.c)lines.push(`Yesterday you collected ${$(y.n-y.refunds)} from ${y.c} payment${y.c===1?'':'s'}.`);
 lines.push(`This month: ${$(d.revenue.month.cents)} invoiced and ${$(d.cash.month.cents)} collected${d.goal?` — ${Math.round(d.revenue.month.cents/d.goal*100)}% of your ${$(d.goal)} goal`:''}.`);
 if(d.overdue.count)lines.push(`${d.overdue.count} overdue invoice${d.overdue.count===1?'':'s'} totaling ${$(d.overdue.cents)}.`);
 if(d.pendingQuotes.count)lines.push(`${d.pendingQuotes.count} quote${d.pendingQuotes.count===1?'':'s'} waiting on clients (${$(d.pendingQuotes.cents)}).`);
 if(d.newRequests)lines.push(`${d.newRequests} new request${d.newRequests===1?'':'s'} to answer.`);
 if(d.grossProfit.jobs&&d.grossProfit.jobsWithCosts<d.grossProfit.jobs)lines.push(`${d.grossProfit.jobs-d.grossProfit.jobsWithCosts} completed job${d.grossProfit.jobs-d.grossProfit.jobsWithCosts===1?' has':'s have'} no costs recorded this month, so profit figures are incomplete.`);
 // Insight: lowest-margin service with enough volume (from catalog costs).
 const weak=(await D.prepare(`SELECT c.name,sum(CAST(round(li.quantity*li.unit_price_cents) AS INTEGER)) s,sum(CAST(round(li.quantity*li.unit_cost_cents) AS INTEGER)) k,count(*) n FROM invoice_line_items li JOIN invoices i ON i.id=li.invoice_id JOIN catalog_items c ON c.id=li.catalog_item_id
  WHERE li.unit_cost_cents IS NOT NULL AND i.status IN ('sent','partial','paid') AND coalesce(i.sent_at,i.created_at)>=? GROUP BY c.id HAVING n>=3 ORDER BY (s-k)*1.0/s LIMIT 1`).bind(sql(Date.now()-90*DAY)).first());
 if(weak&&weak.s>0&&(weak.s-weak.k)/weak.s<0.3)lines.push(`“${weak.name}” has your thinnest margin over the last 90 days (${Math.round((weak.s-weak.k)/weak.s*100)}%). Worth checking its price.`);
 return {date:localYmd(new Date(),tz),lines,actions:d.actions};
}

// ---------- Owner emails (daily briefing / weekly summary) ----------
// Plain-text lines for the "Daily owner briefing" and "Weekly summary" automations. Only recorded data.
export async function businessSummary(env,kind){
 const tz=validTz((await (await import('./comms/core.js')).getConfig(env).catch(()=>null))?.hours?.tz||'America/New_York');
 const owner={id:null,role:'owner',access:'office',comm_access:'manager',name:'Automation'};
 const url=new URL('https://x/?'+new URLSearchParams({tz}));
 const today=localYmd(new Date(),tz),nice=new Date(today+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'});
 if(kind!=='week'){
  const b=await briefing(env,owner,url);
  return {title:'Your day — '+nice,lines:b.lines};
 }
 const P=periods(tz),from=P.prev.week,to=P.week,D=env.DB;
 const inv=await invoiced(env,from,to),col=await collected(env,from,to);
 const jobs=(await D.prepare("SELECT count(*) n FROM jobs WHERE status='completed' AND coalesce(scheduled_end,scheduled_start)>=? AND coalesce(scheduled_end,scheduled_start)<?").bind(iso(from),iso(to)).first()).n;
 const reqs=(await D.prepare('SELECT count(*) n FROM requests WHERE created_at>=? AND created_at<?').bind(sql(from),sql(to)).first()).n;
 const won=(await D.prepare("SELECT count(*) n,coalesce(sum(total_cents),0) c FROM quotes WHERE status IN ('approved','converted') AND responded_at>=? AND responded_at<?").bind(sql(from),sql(to)).first());
 const prevInv=await invoiced(env,P.prev.week.getTime()-7*DAY,from);
 const lines=[
  `Invoiced ${$(inv.n)} across ${inv.c} invoice${inv.c===1?'':'s'}${prevInv.n?` (${inv.n>=prevInv.n?'up':'down'} from ${$(prevInv.n)} the week before)`:''}.`,
  `Collected ${$(col.n-col.refunds)} from ${col.c} payment${col.c===1?'':'s'}.`,
  `${jobs} job${jobs===1?'':'s'} completed, ${reqs} new request${reqs===1?'':'s'}, ${won.n} quote${won.n===1?'':'s'} won (${$(won.c)}).`,
 ];
 const d=await dashboard(env,owner,url);
 if(d.overdue.count)lines.push(`${d.overdue.count} overdue invoice${d.overdue.count===1?'':'s'} totaling ${$(d.overdue.cents)}.`);
 if(d.pendingQuotes.count)lines.push(`${d.pendingQuotes.count} quote${d.pendingQuotes.count===1?'':'s'} still waiting on clients (${$(d.pendingQuotes.cents)}).`);
 return {title:'Your week — '+new Date(iso(from)).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:tz})+' to '+new Date(iso(to-1)).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:tz}),lines};
}
