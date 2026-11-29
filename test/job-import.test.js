import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {parseJobDates} from '../src/jobimport.js';

const now=new Date('2026-11-29T12:00:00Z');
test('job dates: single days, ranges, “&” lists, year only at the end; bad and future dates refused',()=>{
 assert.deepEqual(parseJobDates('1/2/26',now),{start:'2026-01-02',end:'2026-01-02'});
 assert.deepEqual(parseJobDates('1/2 - 1/3 2026',now),{start:'2026-01-02',end:'2026-01-03'});
 assert.deepEqual(parseJobDates('2/11/26 & 2/14/26',now),{start:'2026-02-11',end:'2026-02-14'});
 assert.deepEqual(parseJobDates('4/22/26 - 4/26/26',now),{start:'2026-04-22',end:'2026-04-26'});
 assert.deepEqual(parseJobDates('2026-03-09',now),{start:'2026-03-09',end:'2026-03-09'});
 assert.match(parseJobDates('7/30/36',now).error,/future/);
 assert.match(parseJobDates('2/30/26',now).error,/real date/);
 assert.match(parseJobDates('',now).error,/No date/);
});

const CSV=[
 'Service,Client,Email,Phone,Street Address,City,State,Zip,Date,Price,Payment Method,Lead Source,Notes',
 'Junk,Taylor Riggins (Valet Trash of Rochester),-,(585) 764-8110,183 E Main St,Rochester,NY,14604,2/12/26,$330.00,Venmo (P),Contractor,',
 'Junk,Taylor Riggins,-,(585) 764-8110,183 E Main St,Rochester,NY,14604,2/14/26,$330.00,Venmo (P),Contractor,Labor: Zach $40',
 'Moving,Arthur Pieper,arthur@example.com,(585) 576-1089,6 High Gate Trl Apt 1,Fairport,NY,14450,1/2 - 1/3 2026,"$1,375.00",Check,Contractor,',
 'Junk,Valerie Verfuss,-,(585) 402-8392,107 Kirklees Rd,Pittsford,NY,14534,9/6/26,"$1,000.00",Not Paid,Direct Call,',
 'Junk,Taylor Riggins,-,(585) 764-8110,44 E Manitou Rd,Rochester,NY,14612,1/4/26,$0.00,Free,Family/Friend,',
 'Junk,Debbie K.,,585-469-9830,272 Electric Ave,Rochester,NY,14613,2/1/26,$360.00,Cash,Thumbtack,',
 'Junk,Bad Date,,,1 Main St,Rochester,NY,14604,7/30/36,$100.00,Cash,,',
 'Junk,Taylor Riggins,-,(585) 764-8110,183 E Main St,Rochester,NY,14604,2/12/26,$330.00,Venmo (P),Contractor,',
].join('\n');

test('job import: preview saves nothing; commit adds completed jobs, invoices and payments silently, creating missing clients',async()=>{
 const c=makeClient();await c.signIn();const db=c.env.DB;
 // Debbie is already a client (matched by phone).
 const debbie=(await c.call('customers','POST',{name:'Debbie Kernoski',phone:'(585) 469-9830'})).body.id;
 await db.prepare('DELETE FROM automation_events').run();await db.prepare('DELETE FROM comm_events').run();
 const p=await c.call('jobs/import','POST',{csv:CSV});
 assert.equal(p.status,200);
 assert.deepEqual([p.body.total,p.body.new,p.body.duplicates,p.body.errors,p.body.newClients],[8,6,1,1,3]);
 assert.equal(p.body.paidCents,33000+33000+137500+36000);assert.equal(p.body.unpaidCents,100000);
 assert.equal(p.body.rows[5].clientMatch,'On file as Debbie Kernoski');
 assert.match(p.body.rows[7].reason,/Same job as row 2/);
 assert.match(p.body.rows[6].reason,/future/);
 assert.equal((await db.prepare('SELECT count(*) n FROM jobs').first()).n,0,'preview saves nothing');

 const r=await c.call('jobs/import','POST',{csv:CSV,commit:true});
 assert.equal(r.status,200);assert.equal(r.body.added,6);
 const taylor=await db.prepare("SELECT * FROM customers WHERE phone_e164='+15857648110'").all();
 assert.equal(taylor.results.length,1,'one client for all of Taylor’s rows');
 const t=taylor.results[0];
 assert.equal(t.name,'Taylor Riggins (Valet Trash of Rochester)');assert.equal(t.created_at,'2026-01-04 12:00:00');assert.equal(t.qb_sync_needed,0);assert.equal(t.lead,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM properties WHERE customer_id=?').bind(t.id).first()).n,2,'two different addresses');
 const jobs=(await db.prepare("SELECT * FROM jobs WHERE customer_id=? ORDER BY scheduled_start").bind(t.id).all()).results;
 assert.deepEqual(jobs.map(j=>[j.status,j.imported,j.all_day,j.gcal_sync_needed,j.scheduled_start.slice(0,10),j.price_cents]),[['completed',1,1,0,'2026-01-04',0],['completed',1,1,0,'2026-02-12',33000],['completed',1,1,0,'2026-02-14',33000]]);
 assert.match(jobs[2].instructions,/Labor: Zach \$40\nLead source: Contractor\nPayment: Venmo \(P\)/);
 // Free job: no invoice. Paid: invoice paid + payment on the job day, kept out of QuickBooks.
 assert.equal((await db.prepare('SELECT count(*) n FROM invoices WHERE job_id=?').bind(jobs[0].id).first()).n,0);
 const inv=await db.prepare('SELECT * FROM invoices WHERE job_id=?').bind(jobs[1].id).first();
 assert.deepEqual([inv.status,inv.total_cents,inv.imported,inv.qb_skip,inv.created_at],['paid',33000,1,1,'2026-02-12 12:00:00']);
 const pay=await db.prepare('SELECT * FROM payments WHERE invoice_id=?').bind(inv.id).first();
 assert.deepEqual([pay.amount_cents,pay.provider,pay.reference,pay.qb_skip,pay.created_at],[33000,'other','Venmo (P)',1,'2026-02-12 12:00:00']);
 assert.equal((await db.prepare('SELECT count(*) n FROM invoice_line_items WHERE invoice_id=?').bind(inv.id).first()).n,1);
 // Multi-day job spans both days; check payment recorded as a check.
 const arthur=await db.prepare("SELECT j.scheduled_start s,j.scheduled_end e,p.provider FROM jobs j JOIN invoices i ON i.job_id=j.id JOIN payments p ON p.invoice_id=i.id WHERE j.title='Moving'").first();
 assert.deepEqual([arthur.s,arthur.e,arthur.provider],['2026-01-02T00:00:00.000Z','2026-01-04T00:00:00.000Z','check']);
 // Not paid: an open invoice with no due date (no reminders).
 const v=await db.prepare("SELECT i.status,i.due_date,(SELECT count(*) FROM payments p WHERE p.invoice_id=i.id) n FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE c.name='Valerie Verfuss'").first();
 assert.deepEqual([v.status,v.due_date,v.n],['sent',null,0]);
 // Existing client used, not duplicated.
 assert.equal((await db.prepare('SELECT count(*) n FROM jobs WHERE customer_id=?').bind(debbie).first()).n,1);
 // Silent: no events for automations or texts, nothing queued, nothing for Google Calendar or QuickBooks.
 assert.equal((await db.prepare('SELECT count(*) n FROM automation_events').first()).n,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM comm_events').first()).n,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM comm_outbox').first()).n,0);
 assert.equal((await db.prepare('SELECT count(*) n FROM jobs WHERE gcal_sync_needed=1').first()).n,0);
 const qb=(await c.call('quickbooks')).body;
 if(qb.pending)assert.equal(qb.pending.invoices,0);
 // Revenue counts: the payments are in the books on their dates.
 assert.equal((await db.prepare("SELECT sum(amount_cents) n FROM payments WHERE imported=1").first()).n,33000*2+137500+36000);
 // Importing the same file again adds nothing.
 const again=await c.call('jobs/import','POST',{csv:CSV,commit:true});
 assert.equal(again.body.added,0);assert.equal(again.body.duplicates,7);
});

test('job import: QuickBooks opt-in; imported unpaid invoices get no reminders; crew refused; bad files explained',async()=>{
 const c=makeClient();await c.signIn();const db=c.env.DB;
 await c.call('jobs/import','POST',{csv:'Client,Phone,Date,Price,Payment Method\nQ Person,585-222-1111,3/3/26,$50,Cash\nOwes Money,585-222-2222,3/3/26,$80,Not paid',commit:true,quickbooks:true});
 assert.equal((await db.prepare("SELECT qb_sync_needed q FROM customers WHERE name='Q Person'").first()).q,1);
 assert.equal((await db.prepare("SELECT count(*) n FROM invoices WHERE qb_skip=0").first()).n,2);
 assert.equal((await db.prepare("SELECT count(*) n FROM payments WHERE qb_skip=0").first()).n,1);
 assert.equal((await c.call('jobs/import','POST',{csv:'Client,Price\nX,$5'})).body.error.includes('date column'),true);
 assert.equal((await c.call('jobs/import','POST',{csv:'Date,Price\n1/1/26,$5'})).body.error.includes('client name'),true);
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('jobs/import','POST',{csv:'Client,Date\nX,1/1/26'})).status,403);
});

test('job import: a unit typed with the street or in its own column is the same address',async()=>{
 const c=makeClient();await c.signIn();const db=c.env.DB;
 await c.call('customers/import','POST',{csv:'Name,Phone,Street Address,City,State,Zip\nAlan Jaindl,585-362-7462,"409 LaGrange Ave, Unit 208",Rochester,NY,14615',commit:true});
 const p=await db.prepare('SELECT street,unit FROM properties').first();
 assert.deepEqual([p.street,p.unit],['409 LaGrange Ave','Unit 208']);
 await c.call('jobs/import','POST',{csv:'Client,Phone,Address,Date,Price,Payment Method\nAlan Jaindl,585-362-7462,"409 LaGrange Ave Unit 208, Rochester, NY 14615",3/7/26,$100,Cash',commit:true});
 assert.equal((await db.prepare('SELECT count(*) n FROM properties').first()).n,1);
 assert.equal((await db.prepare('SELECT count(*) n FROM jobs WHERE property_id IS NOT NULL').first()).n,1);
});
