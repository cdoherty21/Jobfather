// Deleting records made by mistake. Each delete refuses when the record has something worth keeping (money,
// payroll, signatures, QuickBooks, or other records built on it) and says what to do instead; otherwise it removes
// the record with the things that only belong to it. Owners and office staff only; every delete is audit-logged.
import {audit} from './auth.js';
import {levelOf} from './team.js';
const httpError=(status,message)=>Object.assign(new Error(message),{status});
const requireOffice=user=>{if(levelOf(user)==='crew')throw httpError(403,'Ask an owner or office manager to do this');};
const skipRuns=(D,ids)=>ids.map(id=>D.prepare("UPDATE automation_runs SET status='skipped',error='Record deleted',finished_at=CURRENT_TIMESTAMP WHERE entity_id=? AND status IN ('scheduled','waiting_approval')").bind(id));
async function removePhotoFiles(env,rows,prefix){
 for(const p of rows){
  if(p.storage==='r2')await env.PHOTOS?.delete(prefix+p.id).catch(()=>{});
  if(p.drive_id){const {remove}=await import('./drive.js');await remove(env,p.drive_id).catch(()=>{});}
 }
}
// Deletes a job made by mistake, with its costs, photos, checklists, crew assignments and calendar event.
// Refused when it has an invoice or logged crew time (records to keep — cancel the job instead), or when it's a
// visit of a recurring schedule (the schedule would just make it again). The quote it came from stays approved,
// so it can be converted again.
export async function deleteJob(env,user,id){
 requireOffice(user);
 const D=env.DB;
 const j=await D.prepare('SELECT id,title,series_id,gcal_event FROM jobs WHERE id=?').bind(id).first();
 if(!j)throw httpError(404,'Job not found');
 const b=await D.prepare('SELECT (SELECT count(*) FROM invoices WHERE job_id=?1) invoices,(SELECT count(*) FROM time_entries WHERE job_id=?1) time').bind(id).first();
 if(b.invoices)throw httpError(409,'This job has an invoice, so it’s kept for your records. Cancel the job instead.');
 if(b.time)throw httpError(409,'Crew time is logged on this job, so it’s kept for payroll. Cancel the job instead.');
 if(j.series_id)throw httpError(409,'This visit is part of a recurring schedule. Cancel this visit, or stop the schedule from the job page.');
 // Photo files live outside the database (R2 or Google Drive).
 for(const p of (await D.prepare('SELECT id,storage,drive_id FROM job_photos WHERE job_id=?').bind(id).all()).results){
  await removePhotoFiles(env,[p],'jobs/');
 }
 if(j.gcal_event){const {removeJobEvent}=await import('./google.js');await removeJobEvent(env,id).catch(()=>{});}
 await D.batch([
  D.prepare('DELETE FROM expenses WHERE job_id=?').bind(id),
  D.prepare('DELETE FROM job_income WHERE job_id=?').bind(id),
  D.prepare('DELETE FROM job_routes WHERE job_id=?').bind(id),
  D.prepare('DELETE FROM job_visits WHERE job_id=?').bind(id),
  D.prepare('DELETE FROM job_photos WHERE job_id=?').bind(id),
  D.prepare('DELETE FROM job_forms WHERE job_id=?').bind(id),
  D.prepare('DELETE FROM job_assignments WHERE job_id=?').bind(id),
  D.prepare('UPDATE review_requests SET job_id=NULL WHERE job_id=?').bind(id),
  D.prepare("DELETE FROM custom_values WHERE record_id=? AND field_id IN (SELECT id FROM custom_fields WHERE entity='job')").bind(id),
  ...skipRuns(D,[id]),
  D.prepare('DELETE FROM jobs WHERE id=?').bind(id),
 ]);
 await audit(D,user.id,'job.deleted',j.title||id);
 return {ok:true};
}

// A request: its photos go with it. A quote made from it is kept (it just no longer links back).
export async function deleteRequest(env,user,id){
 requireOffice(user);const D=env.DB;
 const r=await D.prepare('SELECT id,customer_id FROM requests WHERE id=?').bind(id).first();
 if(!r)throw httpError(404,'Request not found');
 await removePhotoFiles(env,(await D.prepare("SELECT id,drive_id FROM request_photos WHERE request_id=? AND source='drive'").bind(id).all()).results,'');
 await D.batch([
  D.prepare('UPDATE quotes SET request_id=NULL WHERE request_id=?').bind(id),
  D.prepare('DELETE FROM request_photos WHERE request_id=?').bind(id),
  ...skipRuns(D,[id]),
  D.prepare('DELETE FROM requests WHERE id=?').bind(id),
 ]);
 await audit(D,user.id,'request.deleted',id);
 return {ok:true,customerId:r.customer_id};
}

// A client (or lead) entered by mistake or twice. Refused once there's a quote, job or recurring schedule for them,
// or they're linked to QuickBooks. Their requests, service addresses and client hub links go with them; texts, calls
// and emails stay in Communications, unassigned.
export async function deleteClient(env,user,id){
 requireOffice(user);const D=env.DB;
 const c=await D.prepare('SELECT id,name,qb_id FROM customers WHERE id=?').bind(id).first();
 if(!c)throw httpError(404,'Client not found');
 const b=await D.prepare('SELECT (SELECT count(*) FROM quotes WHERE customer_id=?1) quotes,(SELECT count(*) FROM jobs WHERE customer_id=?1) jobs,(SELECT count(*) FROM job_series WHERE customer_id=?1) series').bind(id).first();
 if(b.jobs||b.series)throw httpError(409,c.name+' has jobs, so the client is kept for your records. Delete those first if they were mistakes.');
 if(b.quotes)throw httpError(409,c.name+' has quotes. Delete those first if they were mistakes.');
 if(c.qb_id)throw httpError(409,c.name+' is linked to QuickBooks, so they would come back on the next sync. Make them inactive in QuickBooks instead.');
 const reqs=(await D.prepare('SELECT id FROM requests WHERE customer_id=?').bind(id).all()).results.map(x=>x.id);
 for(const rid of reqs)await removePhotoFiles(env,(await D.prepare("SELECT id,drive_id FROM request_photos WHERE request_id=? AND source='drive'").bind(rid).all()).results,'');
 await D.batch([
  D.prepare('DELETE FROM request_photos WHERE request_id IN (SELECT id FROM requests WHERE customer_id=?)').bind(id),
  D.prepare('DELETE FROM requests WHERE customer_id=?').bind(id),
  D.prepare('DELETE FROM properties WHERE customer_id=?').bind(id),
  D.prepare('DELETE FROM hub_links WHERE customer_id=?').bind(id),
  D.prepare('DELETE FROM campaign_recipients WHERE customer_id=?').bind(id),
  D.prepare('DELETE FROM email_consent_log WHERE customer_id=?').bind(id),
  D.prepare('DELETE FROM review_requests WHERE customer_id=?').bind(id),
  D.prepare('DELETE FROM comm_exceptions WHERE customer_id=?').bind(id),
  D.prepare('UPDATE comm_conversations SET customer_id=NULL WHERE customer_id=?').bind(id),
  D.prepare('UPDATE email_log SET customer_id=NULL WHERE customer_id=?').bind(id),
  D.prepare('UPDATE payment_failures SET customer_id=NULL WHERE customer_id=?').bind(id),
  D.prepare('UPDATE customers SET referred_by=NULL WHERE referred_by=?').bind(id),
  D.prepare("DELETE FROM custom_values WHERE record_id=? AND field_id IN (SELECT id FROM custom_fields WHERE entity='customer')").bind(id),
  ...skipRuns(D,[id,...reqs]),
  D.prepare('DELETE FROM customers WHERE id=?').bind(id),
 ]);
 await audit(D,user.id,'client.deleted',c.name);
 return {ok:true};
}

// A service address nobody's using (no quote, job or recurring schedule points to it).
export async function deleteProperty(env,user,id){
 requireOffice(user);const D=env.DB;
 const p=await D.prepare('SELECT id,customer_id,address FROM properties WHERE id=?').bind(id).first();
 if(!p)throw httpError(404,'Address not found');
 const b=await D.prepare('SELECT (SELECT count(*) FROM quotes WHERE property_id=?1)+(SELECT count(*) FROM jobs WHERE property_id=?1)+(SELECT count(*) FROM job_series WHERE property_id=?1) n').bind(id).first();
 if(b.n)throw httpError(409,'A quote or job uses this address. Change it on those first, or keep the address.');
 await D.prepare('DELETE FROM properties WHERE id=?').bind(id).run();
 await audit(D,user.id,'property.deleted',p.address);
 return {ok:true,customerId:p.customer_id};
}

// An invoice made by mistake — draft, sent or void — as long as no payment was recorded on it and it isn't in
// QuickBooks. The job can then be invoiced again; a deposit that was applied to it goes back to the quote; a Stripe
// payment link for it is switched off so nobody can pay a deleted invoice.
export async function deleteInvoice(env,user,id){
 requireOffice(user);const D=env.DB;
 const i=await D.prepare('SELECT id,number,job_id,status,kind,qb_id,stripe_link_id FROM invoices WHERE id=?').bind(id).first();
 if(!i)throw httpError(404,'Invoice not found');
 const paid=await D.prepare("SELECT count(*) n FROM payments WHERE invoice_id=? AND id NOT LIKE 'deposit:%'").bind(id).first();
 if(paid.n||['partial','paid'].includes(i.status))throw httpError(409,'A payment is recorded on this invoice, so it’s kept for your records. Refund the payment first if it was a mistake, or void the invoice.');
 if(i.qb_id)throw httpError(409,'This invoice is already in QuickBooks. Void it here instead, so QuickBooks stays in step.');
 if(i.kind==='progress'&&await D.prepare("SELECT 1 FROM invoices WHERE job_id=? AND kind<>'progress' AND status<>'void'").bind(i.job_id).first())
  throw httpError(409,'The job’s final invoice already subtracts this progress payment. Delete the final invoice first.');
 if(i.stripe_link_id){const {retirePayLink}=await import('./stripe.js');await retirePayLink(env,id).catch(()=>{});}
 await D.batch([
  D.prepare("DELETE FROM payments WHERE invoice_id=? AND id LIKE 'deposit:%'").bind(id),
  D.prepare('UPDATE quote_deposits SET applied_invoice_id=NULL WHERE applied_invoice_id=?').bind(id),
  D.prepare('UPDATE payment_failures SET invoice_id=NULL WHERE invoice_id=?').bind(id),
  D.prepare('DELETE FROM invoice_line_items WHERE invoice_id=?').bind(id),
  D.prepare("DELETE FROM custom_values WHERE record_id=? AND field_id IN (SELECT id FROM custom_fields WHERE entity='invoice')").bind(id),
  ...skipRuns(D,[id]),
  D.prepare('DELETE FROM invoices WHERE id=?').bind(id),
 ]);
 await audit(D,user.id,'invoice.deleted','#'+(i.number??id)+' ('+i.status+')');
 return {ok:true,jobId:i.job_id};
}

// A job cost (dump ticket, fuel…) entered wrong, with its receipt photo.
export async function deleteExpense(env,user,id){
 requireOffice(user);const D=env.DB;
 const e=await D.prepare('SELECT id,job_id,category,amount_cents,qb_id FROM expenses WHERE id=?').bind(id).first();
 if(!e)throw httpError(404,'Cost not found');
 if(e.qb_id)throw httpError(409,'This cost is already in QuickBooks. Delete it there, then here.');
 const r=await D.prepare('SELECT drive_id FROM expense_receipts WHERE expense_id=?').bind(id).first();
 if(r?.drive_id){const {remove}=await import('./drive.js');await remove(env,r.drive_id).catch(()=>{});}
 await D.batch([D.prepare('DELETE FROM expense_receipts WHERE expense_id=?').bind(id),D.prepare('DELETE FROM expenses WHERE id=?').bind(id)]);
 await audit(D,user.id,'expense.deleted',e.category+' '+(e.amount_cents/100).toFixed(2));
 return {ok:true,jobId:e.job_id};
}

// Scrap/recycling income entered wrong.
export async function deleteJobIncome(env,user,id){
 requireOffice(user);const D=env.DB;
 const x=await D.prepare('SELECT id,job_id,amount_cents FROM job_income WHERE id=?').bind(id).first();
 if(!x)throw httpError(404,'Income not found');
 await D.prepare('DELETE FROM job_income WHERE id=?').bind(id).run();
 await audit(D,user.id,'job_income.deleted',(x.amount_cents/100).toFixed(2));
 return {ok:true,jobId:x.job_id};
}

// A cash/check/other payment recorded by mistake (e.g. marked paid when the client hasn't paid). The invoice goes
// back to unpaid or partly paid. Card payments are refunded through Stripe instead; payments already in QuickBooks
// or already refunded are kept. Changing the invoice's status queues an "invoice sent" event; it's removed in the
// same transaction, so the client isn't sent their invoice again.
export async function deletePayment(env,user,id){
 requireOffice(user);const D=env.DB;
 const p=await D.prepare('SELECT p.*,i.status inv_status,i.total_cents FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.id=?').bind(id).first();
 if(!p)throw httpError(404,'Payment not found');
 if(p.provider==='stripe'||String(p.id).startsWith('deposit:'))throw httpError(409,'Card payments and deposits can’t be removed. Refund the payment instead.');
 if(p.qb_id)throw httpError(409,'This payment is already in QuickBooks. Delete it there first.');
 if(p.refunded_cents)throw httpError(409,'This payment has a refund recorded, so it’s kept for your records.');
 await D.batch([
  D.prepare('DELETE FROM payments WHERE id=?').bind(id),
  D.prepare("UPDATE invoices SET status=CASE WHEN (SELECT coalesce(sum(amount_cents),0) FROM payments WHERE invoice_id=invoices.id)>=total_cents AND total_cents>0 THEN 'paid' WHEN (SELECT coalesce(sum(amount_cents),0) FROM payments WHERE invoice_id=invoices.id)>0 THEN 'partial' ELSE 'sent' END WHERE id=? AND status IN ('paid','partial')").bind(p.invoice_id),
  D.prepare("DELETE FROM automation_events WHERE entity_id=? AND type IN ('invoice.sent','invoice.partial','invoice.paid') AND processed_at IS NULL").bind(p.invoice_id),
  D.prepare("DELETE FROM comm_events WHERE entity_id=? AND type IN ('invoice.sent','invoice.partial','invoice.paid') AND processed_at IS NULL").bind(p.invoice_id),
 ]);
 await audit(D,user.id,'payment.deleted',(p.amount_cents/100).toFixed(2)+' '+p.provider+' on invoice '+p.invoice_id);
 const inv=await D.prepare('SELECT status FROM invoices WHERE id=?').bind(p.invoice_id).first();
 return {ok:true,invoiceId:p.invoice_id,status:inv?.status};
}
