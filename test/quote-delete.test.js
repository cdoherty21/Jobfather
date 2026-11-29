import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('a quote can be deleted with its lines and history; quotes with a job or signature are kept',async()=>{
 const c=makeClient();await c.signIn();const D=c.env.DB;
 const cust=(await c.call('customers','POST',{name:'Jane Smith'})).body.id;
 const req=(await c.call('requests','POST',{customer_id:cust,description:'Couch and fridge'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,request_id:req,total_cents:0})).body.id;
 await c.call('requests/'+req,'PATCH',{status:'quoted'});
 await c.call('quote_line_items','POST',{quote_id:q,description:'Couch',quantity:1,unit_price_cents:5000,position:0});
 await D.prepare("INSERT INTO quote_events(quote_id,kind) VALUES (?,'sent')").bind(q).run();
 const r=await c.call('quotes/'+q+'/delete','POST',{});
 assert.equal(r.status,200);assert.equal(r.body.requestId,req);
 assert.equal((await c.call('quotes/'+q)).status,404);
 for(const t of ['quote_line_items','quote_events'])assert.equal((await D.prepare(`SELECT count(*) n FROM ${t} WHERE quote_id=?`).bind(q).first()).n,0,t);
 assert.equal((await c.call('requests/'+req)).body.status,'reviewing');// back to Assessment, ready to quote again
 assert.equal((await c.call('quotes/'+q+'/delete','POST',{})).status,404);

 // A quote that became a job stays.
 const q2=(await c.call('quotes','POST',{customer_id:cust,total_cents:1000})).body.id;
 await c.call('quotes/'+q2,'PATCH',{status:'approved'});
 await c.call('workflows/quote-to-job','POST',{id:q2});
 const r2=await c.call('quotes/'+q2+'/delete','POST',{});
 assert.equal(r2.status,409);assert.match(r2.body.error,/job/);
 // So does one the client signed.
 const q3=(await c.call('quotes','POST',{customer_id:cust,total_cents:1000})).body.id;
 await D.prepare("INSERT INTO quote_signatures(id,quote_id,version,signer_name,total_cents,document_hash,items) VALUES ('s1',?,1,'Jane',1000,'abc','[]')").bind(q3).run();
 const r3=await c.call('quotes/'+q3+'/delete','POST',{});
 assert.equal(r3.status,409);assert.match(r3.body.error,/signed/);
});
