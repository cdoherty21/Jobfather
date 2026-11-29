// Restore testing: a backup file restores into a fresh database with every record intact, no duplicated rows,
// no automations fired, numbering continuing, and only the owner able to sign in (with the deployment secret).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {buildRestoreSql,NOT_RESTORED} from '../scripts/restore-from-export.mjs';

const PASSWORD='integration-test-password-0123456789';

test('backup → restore into a new database reproduces the business data exactly',async()=>{
 const c=makeClient();await c.signIn();
 // A realistic slice of data.
 const ann=(await c.call('customers','POST',{name:'Ann O’Brien',email:'ann@example.com',phone:'585-555-0111'})).body.id;
 const bob=(await c.call('customers','POST',{name:'Bob "Tex" Ray',email:'bob@example.com',billing_street:'PO Box 7',billing_city:'Penfield',billing_state:'NY',billing_zip:'14526'})).body.id;
 await c.call('properties','POST',{customer_id:bob,street:'88 Lake Rd',unit:'Unit B',city:'Webster',state:'NY',zip:'14580'});
 await c.call('customers/'+bob+'/preferences','POST',{referred_by:ann});
 await c.call('properties','POST',{customer_id:ann,address:"12 O'Leary Rd; Penfield"});
 await c.call('requests','POST',{customer_id:ann,description:'Line 1\nLine 2 — with “quotes” and emoji 🚚'});
 await c.call('numbering','POST',{quote:5000});
 const q=(await c.call('quotes','POST',{customer_id:ann,total_cents:0})).body.id;
 await c.call('quote_line_items','POST',{quote_id:q,description:'Couch',quantity:1,unit_price_cents:15000,position:0});
 await c.call('quote_line_items','POST',{quote_id:q,description:'Fridge',quantity:2,unit_price_cents:5000,position:1});
 await c.call('workflows/quote-recalculate','POST',{id:q});
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Garage'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 await c.call('expenses','POST',{job_id:job,category:'Dump / disposal fees',amount_cents:3900,weight_lb:500});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoices/'+encodeURIComponent(inv),'PATCH',{status:'sent'});
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:10000,provider:'check',reference:'CHK 1',key:'restore-pay-01'});
 await c.call('company','POST',{phone:'(585) 555-0100',brandColor:'#123456'});
 await c.call('users','POST',{username:'mike',password:'member-password-123456',role:'member',access:'office'});
 await c.call('automations');// installs the default (disabled) automation rules
 const exp=await c.raw('/api/admin/export');assert.equal(exp.status,200);
 const data=await exp.json();
 assert.ok(!JSON.stringify(data).includes('pbkdf2$'),'no password hashes in the backup');

 // Restore into a brand-new, migrated database.
 const r=makeClient();
 r.env.DB.raw.exec(buildRestoreSql(data));

 const tables=Object.keys(data.tables).filter(t=>t!=='settings'&&!NOT_RESTORED[t]);
 const count=async(cl,t)=>(await cl.env.DB.prepare(`SELECT count(*) n FROM "${t}"`).first()).n;
 for(const t of tables)assert.equal(await count(r,t),data.tables[t].length,'row count for '+t);
 const same=async sql=>assert.deepEqual((await r.env.DB.prepare(sql).all()).results,(await c.env.DB.prepare(sql).all()).results,sql);
 await same('SELECT id,name,email,phone,referred_by,billing_street,billing_unit,billing_city,billing_state,billing_zip,lead FROM customers ORDER BY id');
 await same('SELECT id,customer_id,address,street,unit,city,state,zip FROM properties ORDER BY id');
 await same('SELECT id,number,total_cents,status FROM quotes ORDER BY id');
 await same('SELECT invoice_id,description,quantity,unit_price_cents FROM invoice_line_items ORDER BY invoice_id,position');
 await same('SELECT id,number,total_cents,status FROM invoices ORDER BY id');
 await same('SELECT invoice_id,amount_cents,provider,reference FROM payments ORDER BY id');
 await same('SELECT description FROM requests');
 await same('SELECT kind,next FROM doc_counters ORDER BY kind');
 await same("SELECT value FROM settings WHERE key='company'");
 assert.equal(await count(r,'automation_events'),await count(c,'automation_events'),'restoring fired no automation events');
 // Triggers are back: a new quote in the restored database continues the numbering.
 assert.equal((await r.env.DB.prepare('SELECT count(*) n FROM sqlite_master WHERE type=\'trigger\'').first()).n,(await c.env.DB.prepare('SELECT count(*) n FROM sqlite_master WHERE type=\'trigger\'').first()).n);

 // Only the owner can get back in, using the deployment secret; then everything works.
 assert.equal((await r.signIn('mike','member-password-123456')).status,401,'members need a reset from the owner');
 assert.equal((await r.signIn('owner',PASSWORD)).status,200);
 const nq=(await r.call('quotes','POST',{customer_id:ann,total_cents:100})).body.id;
 assert.equal((await r.call('quotes/'+nq)).body.number,5001);
 assert.equal((await r.raw('/print/invoice/'+encodeURIComponent(inv))).status,200);
 assert.equal((await r.call('customers/'+bob)).body.name,'Bob "Tex" Ray');
 // The reclaim works once; afterwards the normal password rules apply.
 const audit=(await r.env.DB.prepare("SELECT count(*) n FROM audit_log WHERE action='account.restored'").first()).n;assert.equal(audit,1);
});

test('restore refuses files that aren’t Jobfather backups',()=>{
 assert.throws(()=>buildRestoreSql({hello:'world'}),/isn’t a Jobfather backup/);
 // Unknown tables or columns in a tampered file are ignored, never put into SQL.
 const sql=buildRestoreSql({format:'jobfather-export',tables:{'customers; DROP TABLE x':[{id:1}],customers:[{id:'a',name:"x'); DROP TABLE jobs;--",'evil"col':1}]}});
 assert.ok(!sql.includes('DROP TABLE x'));assert.ok(!sql.includes('evil'));assert.match(sql,/'x''\); DROP TABLE jobs;--'/);
});
