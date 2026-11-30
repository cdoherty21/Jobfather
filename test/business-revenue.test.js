import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('business revenue: clients + scrap metal for this month, year to date, last year to date and by month',async()=>{
 const c=makeClient();await c.signIn();
 const tz='America/New_York',now=new Date();
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
 const Y=+p.year,M=+p.month,D=+p.day,d=(y,m,dd)=>m+'/'+dd+'/'+y;
 const rows=['Client,Phone,Date,Price,Payment Method,Scrap Income',
  'This Month,585-100-0001,'+d(Y,M,Math.min(D,1))+',$500,Cash,$40',
  ...(M>1?['Earlier,585-100-0002,'+d(Y,1,2)+',$300,Check,$100']:[]),
  'Owes,585-100-0003,'+d(Y,M,Math.min(D,1))+',$200,Not paid,',
  'Last Year,585-100-0004,'+d(Y-1,1,5)+',$1000,Cash,$60',
  'Last Year Late,585-100-0005,'+d(Y-1,12,30)+',$700,Cash,'];
 const imp=await c.call('jobs/import','POST',{csv:rows.join('\n'),commit:true});
 assert.equal(imp.body.errors,0,JSON.stringify(imp.body.rows));
 const r=(await c.call('business/revenue?tz='+tz)).body;
 const earlier=M>1?30000:0,earlierScrap=M>1?10000:0;
 assert.equal(r.year,Y);
 assert.deepEqual([r.month.clientCents,r.month.scrapCents,r.month.totalCents],[70000,4000,74000],'unpaid invoices count as revenue (invoiced)');
 assert.deepEqual([r.yearToDate.clientCents,r.yearToDate.scrapCents,r.yearToDate.totalCents],[70000+earlier,4000+earlierScrap,74000+earlier+earlierScrap]);
 assert.equal(r.yearToDate.collectedCents,50000+earlier,'collected = client payments only');
 assert.equal(r.lastYearToDate.totalCents,M===12&&D>=30?177000+6000:106000,'same part of last year');
 assert.equal(r.months.reduce((n,x)=>n+x.totalCents,0),r.yearToDate.totalCents);
 // Crew can't see money.
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('business/revenue')).status,403);
});
