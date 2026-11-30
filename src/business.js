// Business center overview: plain-English insights built from the existing reports (no separate number-crunching),
// for a small-business owner. Each insight says what's happening and links to the full report.
import {runReport} from './reports.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const usd=d=>d==null?'—':'$'+Math.round(d).toLocaleString('en-US');
const DAY=86400000;

// Midnight at the start of a local calendar day in time zone tz, as a UTC instant (DST-safe to the hour).
function localMidnight(y,m,d,tz){
 const guess=Date.UTC(y,m-1,d);
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date(guess)).map(x=>[x.type,x.value]));
 const asLocal=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);
 return guess-(asLocal-guess);
}
const validTz=tz=>{try{new Intl.DateTimeFormat('en-US',{timeZone:tz});return tz;}catch{return 'America/New_York';}};

// Revenue for the Business page: what clients were invoiced plus scrap metal/recycling income (never billed to
// clients), for this month, this year so far, the same part of last year, and month by month this year. In cents.
export async function revenueStats(env,user,{tz='America/New_York',now=Date.now()}={}){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 tz=validTz(tz);
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 const Y=+p.year,M=+p.month,D=+p.day;
 const url=(from,to)=>new URL('https://x/?'+new URLSearchParams({from:new Date(from).toISOString(),to:new Date(to).toISOString(),tz}));
 const sum=async(from,to)=>{
  const r=await runReport(env,user,'revenue',url(from,to));const t=r.totals||{};
  const c=v=>Math.round((v||0)*100);
  return {clientCents:c(t.invoiced),scrapCents:c(t.scrap),totalCents:c(t.total_revenue),collectedCents:c(t.collected),
   months:(r.rows||[]).map(x=>({month:x.month,clientCents:c(x.invoiced),scrapCents:c(x.scrap),totalCents:c(x.total_revenue)}))};
 };
 const tomorrow=localMidnight(Y,M,D,tz)+DAY+3600000;// end of today (an hour's slack for DST)
 // Same part of last year: Jan 1 to this calendar day last year (Feb 29 → Feb 28).
 const lastYearDay=Math.min(D,new Date(Date.UTC(Y-1,M,0)).getUTCDate());
 const [month,year,prevYear]=await Promise.all([
  sum(localMidnight(Y,M,1,tz),tomorrow),
  sum(localMidnight(Y,1,1,tz),tomorrow),
  sum(localMidnight(Y-1,1,1,tz),localMidnight(Y-1,M,lastYearDay,tz)+DAY),
 ]);
 const strip=({months,...x})=>x;
 return {year:Y,month:strip(month),yearToDate:strip(year),lastYearToDate:strip(prevYear),months:year.months};
}

export async function businessInsights(env,user,{tz='America/New_York'}={}){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 const now=Date.now(),range=(fromMs,toMs)=>new URL('https://x/?'+new URLSearchParams({from:new Date(fromMs).toISOString(),to:new Date(toMs).toISOString(),tz}));
 const year=range(now-365*DAY,now+60000),q=range(now-90*DAY,now+60000),prevQ=range(now-180*DAY,now-90*DAY);
 const run=async(name,url)=>{try{return await runReport(env,user,name,url);}catch{return null;}};
 const [rev,revQ,revPrevQ,profit,services,clients,sources,quotes,labor,expenses,accuracy,vehicles]=await Promise.all([
  run('revenue',year),run('revenue',q),run('revenue',prevQ),run('profit',year),run('services',year),run('clients',year),run('sources',year),run('quotes',q),run('labor',q),run('expenses',year),run('accuracy',year),run('vehicles',year)]);
 const out=[];
 const add=(key,title,headline,detail,link)=>out.push({key,title,headline,detail:detail||[],link});

 // Revenue growth
 if(rev){
  const a=revQ?.totals?.invoiced||0,b=revPrevQ?.totals?.invoiced||0;
  const growth=b?Math.round((a-b)/b*100):null;
  add('growth','Revenue growth',a||b?(growth==null?usd(a)+' invoiced in the last 90 days.':usd(a)+' invoiced in the last 90 days, '+(growth>=0?'up ':'down ')+Math.abs(growth)+'% from the 90 days before.'):'No invoices yet. Revenue shows here once you send invoices.',
   (rev.rows||[]).slice(-6).map(r=>[r.month,usd(r.invoiced)]),'#/reports?r=revenue');
 }
 // Most profitable jobs
 if(profit){
  const jobs=(profit.rows||[]).filter(r=>r.profit!=null).sort((x,y)=>y.profit-x.profit);
  add('jobs','Most profitable jobs',jobs.length?'Your best job this year made '+usd(jobs[0].profit)+' gross profit ('+jobs[0].margin+'% margin). Average margin: '+(profit.totals?.margin??'—')+'%.':'Record dump fees and crew hours on jobs to see which ones make the most money.',
   jobs.slice(0,5).map(r=>[r.job+' · '+r.client,usd(r.profit)+' · '+r.margin+'%']),'#/reports?r=profit');
 }
 // Services
 if(services){
  const rows=(services.rows||[]).slice().sort((x,y)=>(y.sales||0)-(x.sales||0));
  const withMargin=rows.filter(r=>r.margin!=null).sort((x,y)=>y.margin-x.margin);
  add('services','Top services',rows.length?rows[0].service+' brought in the most: '+usd(rows[0].sales)+'.'+(withMargin.length?' Best margin: '+withMargin[0].service+' ('+withMargin[0].margin+'%).':''):'Services appear once invoices use line items from your price list.',
   rows.slice(0,5).map(r=>[r.service,usd(r.sales)+(r.margin!=null?' · '+r.margin+'%':'')]),'#/reports?r=services');
 }
 // Customer lifetime value
 if(clients){
  const rows=(clients.rows||[]).filter(r=>r.sales>0);
  const avg=rows.length?rows.reduce((n,r)=>n+r.sales,0)/rows.length:null;
  add('clients','Customer value',rows.length?rows.length+' paying clients this year, averaging '+usd(avg)+' each.':'Client value shows once invoices are sent.',
   rows.slice(0,5).map(r=>[r.client,usd(r.sales)]),'#/reports?r=retention');
 }
 // Quote conversion
 if(quotes){
  const st=Object.fromEntries((quotes.rows||[]).map(r=>[r.stage,r]));
  const won=st.Approved?.quotes||st.approved?.quotes||0,lost=st.Declined?.quotes||st.declined?.quotes||0;
  add('quotes','Quote conversion',won+lost?Math.round(won/(won+lost)*100)+'% of decided quotes were approved in the last 90 days ('+won+' of '+(won+lost)+').':'Not enough decided quotes yet.',
   (quotes.rows||[]).filter(r=>typeof r.quotes==='number').map(r=>[r.stage,r.quotes+' · '+usd(r.value)]),'#/reports?r=quotes');
 }
 // Lead sources
 if(sources){
  const rows=(sources.rows||[]).filter(r=>r.requests>0).sort((x,y)=>(y.sales||0)-(x.sales||0));
  const byCount=rows.slice().sort((x,y)=>y.requests-x.requests);
  add('sources','Lead sources',!rows.length?'Record where requests come from to see which marketing works.':rows[0].sales>0?rows[0].source+' is your best source: '+usd(rows[0].sales)+' invoiced'+(rows[0].win_rate!=null?', '+rows[0].win_rate+'% become paying clients':'')+'.':'Most requests come from '+byCount[0].source+' ('+byCount[0].requests+'). Sales by source show once those clients are invoiced.',
   rows.slice(0,5).map(r=>[r.source,r.requests+' requests · '+usd(r.sales)]),'#/reports?r=sources');
 }
 // Employee utilization
 if(labor){
  const t=labor.totals||{};const util=t.hours?Math.round((t.job_hours||0)/t.hours*100):null;
  add('utilization','Crew utilization',util==null?'No hours logged in the last 90 days.':util+'% of logged hours were spent on jobs in the last 90 days.'+(util<60?' A lot of time is going to travel, shop or idle time.':''),
   (labor.rows||[]).slice(0,6).map(r=>[r.employee,r.hours+' h · '+(r.utilization??'—')+'% on jobs']),'#/reports?r=labor');
 }
 // Disposal
 if(expenses){
  const dump=(expenses.rows||[]).filter(r=>/dump|dispos/i.test(r.category));
  const amt=dump.reduce((n,r)=>n+(r.amount||0),0),lb=dump.reduce((n,r)=>n+(r.weight_lb||0),0);
  add('disposal','Disposal costs',amt?usd(amt)+' in dump fees this year'+(lb?' for '+Math.round(lb/2000*10)/10+(Math.round(lb/2000*10)/10===1?' ton':' tons')+' (about '+usd(amt/(lb/2000))+' per ton).':'.'):'No dump fees recorded yet.',
   dump.map(r=>[r.category,usd(r.amount)]),'#/reports?r=expenses');
 }
 // Estimate accuracy
 if(accuracy&&(accuracy.rows||[]).length){
  const w=accuracy.rows.filter(r=>r.weight_diff!=null);
  const avg=w.length?Math.round(w.reduce((n,r)=>n+r.weight_diff,0)/w.length):null;
  add('accuracy','Estimate accuracy',avg==null?'Weigh dump tickets on estimated jobs to check your estimates.':'Actual weights have been '+Math.abs(avg)+'% '+(avg>=0?'heavier':'lighter')+' than estimated on average.'+(Math.abs(avg)>=15?' Adjust your item weights in Settings → Junk removal.':''),
   w.slice(-5).map(r=>[r.job,(r.weight_diff>0?'+':'')+r.weight_diff+'%']),'#/reports?r=accuracy');
 }
 // Trucks
 if(vehicles&&(vehicles.rows||[]).length){
  const rows=vehicles.rows.slice().sort((x,y)=>(y.profit||0)-(x.profit||0));
  add('trucks','Truck profitability',rows[0].jobs?rows[0].vehicle+' earned the most: '+usd(rows[0].profit)+' after its own costs.':'Choose the truck on each job to see what each one earns.',
   rows.map(r=>[r.vehicle,r.jobs+' jobs · '+usd(r.profit)]),'#/reports?r=vehicles');
 }
 return {generatedAt:new Date().toISOString(),insights:out};
}
