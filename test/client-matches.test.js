import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('finds clients already on file by email (any capitals) or phone (any formatting, with or without +1)',async()=>{
 const c=makeClient();await c.signIn();
 const jess=(await c.call('customers','POST',{name:'Jessica Lucas',email:'LucasJes@Example.com',phone:'(917) 374-0185'})).body.id;
 await c.call('customers','POST',{name:'Other',phone:'585-555-0100'});
 const m=q=>c.call('customers/matches?'+new URLSearchParams(q)).then(r=>r.body);
 assert.deepEqual((await m({phone:'+1 917.374.0185'})).map(x=>[x.name,x.match]),[['Jessica Lucas',['phone']]]);
 assert.deepEqual((await m({email:'lucasjes@example.com',phone:'9173740185'}))[0].match,['email','phone']);
 assert.equal((await m({phone:'917-374-0186'})).length,0);
 assert.equal((await m({email:'nobody@example.com'})).length,0);
 assert.equal((await m({phone:'9173740185',exclude:jess})).length,0);// editing Jessica herself
});
