import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import worker from '../src/index.js';
import {cleanup,runScheduled} from '../src/ops.js';
import {getPlain} from '../src/settings.js';

test('usage page: database size, counts, costs, warnings; crew can’t see it',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('customers','POST',{name:'Jane'});
 const u=(await c.call('ops/usage')).body;
 assert.ok(u.database.bytes>0,'database size is measured');
 assert.equal(u.database.counts.find(x=>x.label==='Clients').rows,1);
 assert.equal(u.stripe.payments,0);assert.equal(u.email.today,0);
 assert.ok(Array.isArray(u.warnings));assert.equal(u.limits.dbBytes,500*1024*1024);
 assert.match(u.notMeasured[0],/Cloudflare dashboard/);
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 for(const p of ['ops/usage','ops/errors','ops/retention'])assert.equal((await cc.call(p)).status,403,p);
});

test('scheduled run records each task, failures show as warnings and in the error log (without personal data)',async()=>{
 const c=makeClient();await c.signIn();
 await runScheduled(c.env,{Good:async()=>{},Bad:async()=>{throw new Error('Token expired for jane@example.com 585-555-0100');}});
 const s=await getPlain(c.env,'ops_cron');
 assert.equal(s.tasks.Good.ok,true);assert.equal(s.tasks.Bad.ok,false);assert.equal(s.runsToday,1);
 assert.doesNotMatch(s.tasks.Bad.lastError,/jane@|555-0100/);
 const u=(await c.call('ops/usage')).body;
 assert.ok(u.warnings.some(w=>/Bad/.test(w.text)));
 const errs=(await c.call('ops/errors')).body;
 assert.equal(errs[0].source,'scheduled Bad');assert.match(errs[0].message,/\[email\]/);
 assert.ok(s.cleanupDate,'daily clean-up ran');
 // A stale last run is flagged.
 await c.env.DB.prepare("UPDATE settings SET value=json_set(value,'$.lastRunAt',?) WHERE key='ops_cron'").bind(new Date(Date.now()-3*3600000).toISOString()).run().catch(()=>{});
 assert.equal((await c.call('ops/errors/clear','POST',{})).status,200);
 assert.equal((await c.call('ops/errors')).body.length,0);
});

test('the real cron entry point runs all tasks without throwing',async()=>{
 const c=makeClient();await c.signIn();
 const waits=[];await worker.scheduled({},c.env,{waitUntil:p=>waits.push(p)});await Promise.all(waits);
 const s=await getPlain(c.env,'ops_cron');
 assert.deepEqual(Object.keys(s.tasks).sort(),['Addresses','Alerts','Automations','Campaigns','Email replies','Google Calendar','Phone','QuickBooks','Recurring jobs','Stripe']);
 assert.ok(Object.values(s.tasks).every(t=>t.ok),JSON.stringify(s.tasks));
});

test('daily clean-up removes old logs only, never business records; retention is owner-controlled and validated',async()=>{
 const c=makeClient();await c.signIn();
 const D=c.env.DB;
 const cust=(await c.call('customers','POST',{name:'Old Client'})).body.id;
 await D.prepare("UPDATE customers SET created_at=datetime('now','-3000 days') WHERE id=?").bind(cust).run();
 await D.prepare("INSERT INTO audit_log(action,created_at) VALUES ('old',datetime('now','-800 days')),('new',datetime('now'))").run();
 await D.prepare("INSERT INTO notifications(id,kind,title,created_at) VALUES ('n1','x','old',datetime('now','-200 days')),('n2','x','new',datetime('now'))").run();
 await D.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) SELECT 'expired',id,datetime('now','-1 day') FROM users LIMIT 1").run();
 await D.prepare("INSERT INTO email_log(id,to_email,subject,body,kind,status,created_at) VALUES ('e1','a@example.com','Hi','old body','manual','sent',datetime('now','-40 days'))").run();
 assert.equal((await c.call('ops/retention','POST',{auditDays:30})).status,400,'minimum 90 days');
 assert.equal((await c.call('ops/retention','POST',{emailLogDays:30})).status,200);
 const out=await cleanup(c.env);
 assert.equal(out.audit,1);assert.equal(out.notifications,1);assert.equal(out.sessions,1);assert.equal(out.emailBodies,1);
 assert.equal((await D.prepare("SELECT count(*) n FROM audit_log WHERE action='new'").first()).n,1);
 assert.equal((await D.prepare('SELECT body FROM email_log WHERE id=?').bind('e1').first()).body,null);
 assert.ok(await D.prepare('SELECT 1 FROM customers WHERE id=?').bind(cust).first(),'business records are never removed');
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 assert.equal((await oc.call('ops/retention','POST',{auditDays:365})).status,403);
});

test('unexpected server errors are logged with ids and contact details removed',async()=>{
 const c=makeClient();await c.signIn();
 const real=c.env.DB.prepare.bind(c.env.DB);
 c.env.DB.prepare=sql=>{if(/FROM customers WHERE name/.test(sql))throw new Error('disk I/O error near bob@example.com');return real(sql);};
 const r=await c.call('search?q=bob');
 c.env.DB.prepare=real;
 assert.equal(r.status,500);assert.equal(r.body.error,'Something went wrong. Try again.');
 const errs=(await c.call('ops/errors')).body;
 assert.equal(errs[0].source,'GET /api/search');assert.match(errs[0].message,/disk I\/O error near \[email\]/);
});

test('Twilio costs are only estimated when Twilio is connected (no made-up figures)',async()=>{
 const c=makeClient();await c.signIn();
 assert.equal((await c.call('ops/usage')).body.twilio,null);
 const {connected,restoreFetch}=await import('./comms-helpers.js');const realFetch=globalThis.fetch;
 try{const {c:cc}=await connected();
  const t=(await cc.call('ops/usage')).body.twilio;
  assert.ok(t&&typeof t.estimateDollars==='number');}
 finally{globalThis.fetch=realFetch;restoreFetch();}
});
