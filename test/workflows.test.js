import {test} from 'node:test';import assert from 'node:assert/strict';import {workflow} from '../src/workflows.js';
function mock(changes){const seen={};return {seen,prepare(sql){seen.sql=sql;return {bind(...args){seen.args=args;return {async run(){return {meta:{changes}}}}}}}}}
test('approved quote conversion copies server side values',async()=>{const db=mock(1);const r=await workflow(db,'quote-to-job',{id:'q1',title:'Office cleanout'});assert.equal(r.status,201);assert.equal(r.body.id,'quote-job:q1');assert.match(db.seen.sql,/q.status='approved'/);assert.match(db.seen.sql,/NOT EXISTS/);assert.deepEqual(db.seen.args,['quote-job:q1','Office cleanout','q1']);});
test('repeat conversion rejected',async()=>assert.equal((await workflow(mock(0),'quote-to-job',{id:'q1',title:'Test'})).status,409));
test('invoice conversion requires completed job',async()=>{
 const job=status=>({id:'j1',status,customer_id:'c1',quote_id:null});
 const mk=status=>{const seen={};return {seen,prepare(sql){return {async first(){return null;},bind(...args){return {async first(){return /FROM jobs j/.test(sql)?job(status):{n:0,sub:0,tax:0,total:0};},async run(){seen.sql=sql;seen.args=args;return {meta:{changes:1}};}};}};}};};
 const db=mk('completed');assert.equal((await workflow(db,'job-to-invoice',{id:'j1'})).status,201);assert.match(db.seen.sql,/INSERT INTO invoices/);
 assert.equal((await workflow(mk('scheduled'),'job-to-invoice',{id:'j1'})).status,409);
});
test('invalid input rejected',async()=>assert.equal((await workflow(mock(1),'quote-to-job',{id:'q1',title:'x'.repeat(201)})).status,400));
