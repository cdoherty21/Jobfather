import {test} from 'node:test';
import assert from 'node:assert/strict';
import {estimate} from '../src/costing.js';
const input={workers:3,hours:8,days:4,wageCents:2000,weightLb:10000,disposalCentsPerLb:5.2,mileageCents:40000,marginBps:4500};
test('commercial cleanout costing',()=>{const x=estimate(input);assert.equal(x.costCents,284000);assert.equal(x.quoteCents,516364);});
test('reject impossible margin',()=>assert.throws(()=>estimate({...input,marginBps:10000}))); 
