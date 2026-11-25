import {test} from 'node:test';import assert from 'node:assert/strict';import {workflow} from '../src/workflows.js';
function mock(changes){const seen={};return {seen,prepare(sql){seen.sql=sql;return {bind(...args){seen.args=args;return {async run(){return {meta:{changes}}}}}}}}}
test('approved quote conversion copies server side values',async()=>{const db=mock(1);const r=await workflow(db,'quote-to-job',{id:'q1',title:'Office cleanout'});assert.equal(r.status,201);assert.equal(r.body.id,'quote-job:q1');assert.match(db.seen.sql,/q.status='approved'/);assert.match(db.seen.sql,/NOT EXISTS/);assert.deepEqual(db.seen.args,['quote-job:q1','Office cleanout','q1']);});
test('repeat conversion rejected',async()=>assert.equal((await workflow(mock(0),'quote-to-job',{id:'q1',title:'Test'})).status,409));
test('invoice conversion requires completed job',async()=>{const db=mock(1);assert.equal((await workflow(db,'job-to-invoice',{id:'j1'})).status,201);assert.match(db.seen.sql,/j.status='completed'/);assert.match(db.seen.sql,/q.total_cents/);});
test('invalid input rejected',async()=>assert.equal((await workflow(mock(1),'quote-to-job',{id:'q1'})).status,400));
