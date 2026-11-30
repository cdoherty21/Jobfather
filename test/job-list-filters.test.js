import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const CSV=['Client,Phone,Date,Price,Payment Method','Ann Alpha,585-111-0001,1/5/26,$100,Cash','Bob Beta,585-111-0002,3/9/26,$900,Cash','Cy Gamma,585-111-0003,2/2/26,$50,Cash'].join('\n');
const names=r=>r.body.map(j=>j.customer_name);

test('jobs list has the Quotes page sorts and filters, with newest/oldest and dates going by the job date',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('jobs/import','POST',{csv:CSV,commit:true});
 const d=(await c.call('customers','POST',{name:'Dee Delta'})).body.id;
 await c.call('jobs','POST',{customer_id:d,title:'Garage'});
 const L=q=>c.call('jobs?limit=50&'+q);
 for(const s of ['newest','oldest','name_asc','name_desc','price_high','price_low'])assert.equal((await L('sort='+s)).status,200,s);
 assert.deepEqual(names(await L('sort=newest')),['Bob Beta','Cy Gamma','Ann Alpha','Dee Delta'],'newest job date first, unscheduled last');
 assert.deepEqual(names(await L('sort=oldest')),['Ann Alpha','Cy Gamma','Bob Beta','Dee Delta']);
 assert.deepEqual(names(await L('sort=name_desc')),['Dee Delta','Cy Gamma','Bob Beta','Ann Alpha']);
 assert.deepEqual(names(await L('sort=price_high')).slice(0,3),['Bob Beta','Ann Alpha','Cy Gamma']);
 assert.deepEqual(names(await L('sort=newest&date_from=2026-02-01&date_to=2026-02-28')),['Cy Gamma']);
 assert.deepEqual(names(await L('sort=newest&customer=gam')),['Cy Gamma']);
 assert.deepEqual(names(await L('sort=newest&min_price=10000&max_price=50000')),['Ann Alpha']);
 assert.deepEqual(names(await L('sort=newest&status=completed&max_price=10000')),['Cy Gamma','Ann Alpha'],'filters combine with the status tabs');
});
