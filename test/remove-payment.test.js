import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

test('a payment recorded by mistake can be removed: invoice back to unpaid, nothing sent; card, refunded and crew cases refused',async()=>{
 const c=makeClient();await c.signIn();const db=c.env.DB;
 // Imported as paid by mistake (like Valerie's $1,000).
 await c.call('jobs/import','POST',{csv:'Client,Phone,Date,Price,Payment Method\nValerie Verfuss,585-402-8392,9/6/26,"$1,000.00",Cash',commit:true});
 const inv=await db.prepare('SELECT id,status FROM invoices').first();assert.equal(inv.status,'paid');
 const pay=await db.prepare('SELECT id FROM payments').first();
 await db.prepare('DELETE FROM automation_events').run();await db.prepare('DELETE FROM comm_events').run();
 const r=await c.call('payments/'+encodeURIComponent(pay.id)+'/delete','POST',{});
 assert.equal(r.status,200);assert.equal(r.body.status,'sent');
 assert.equal((await db.prepare('SELECT status FROM invoices WHERE id=?').bind(inv.id).first()).status,'sent');
 assert.equal((await db.prepare('SELECT count(*) n FROM payments').first()).n,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM automation_events').first()).n,0,'no "invoice sent" event, so nothing goes to the client');
 assert.equal((await db.prepare('SELECT count(*) n FROM comm_events').first()).n,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM comm_outbox').first()).n,0);
 assert.match((await db.prepare("SELECT detail FROM audit_log WHERE action='payment.deleted'").first()).detail,/1000.00 other|1000.00 cash/);
 // Partly paid after removing one of two payments.
 await c.call('workflows/record-payment','POST',{id:inv.id,amount_cents:30000,provider:'check',key:'key-aaaa-1'});
 await c.call('workflows/record-payment','POST',{id:inv.id,amount_cents:70000,provider:'cash',key:'key-aaaa-2'});
 assert.equal((await db.prepare('SELECT status FROM invoices WHERE id=?').bind(inv.id).first()).status,'paid');
 assert.equal((await c.call('payments/manual:key-aaaa-2/delete','POST',{})).body.status,'partial');
 // Refused: card payments, refunded payments, crew.
 await db.prepare("INSERT INTO payments(id,invoice_id,amount_cents,provider,external_id) VALUES ('stripe:x',?,100,'stripe','pi_x')").bind(inv.id).run();
 assert.equal((await c.call('payments/stripe:x/delete','POST',{})).status,409);
 await db.prepare("UPDATE payments SET refunded_cents=100 WHERE id='manual:key-aaaa-1'").run();
 assert.equal((await c.call('payments/manual:key-aaaa-1/delete','POST',{})).status,409);
 assert.equal((await c.call('payments/nope/delete','POST',{})).status,404);
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('payments/manual:key-aaaa-1/delete','POST',{})).status,403);
});
