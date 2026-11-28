// The complete client record (lifetime numbers, payments, photos across their jobs, internal notes).
import {levelOf} from './team.js';
import {audit} from './auth.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');};

export async function clientSummary(env,user,id){
 requireManager(user);
 const D=env.DB;
 const c=await D.prepare('SELECT id,notes,created_at FROM customers WHERE id=?').bind(id).first();if(!c)throw httpError(404,'Client not found');
 const [stats,payments,photos]=await Promise.all([
  D.prepare(`SELECT (SELECT count(*) FROM jobs WHERE customer_id=?1 AND status='completed') jobs_done,(SELECT min(scheduled_start) FROM jobs WHERE customer_id=?1 AND status='completed') first_job,(SELECT max(scheduled_start) FROM jobs WHERE customer_id=?1 AND status='completed') last_job,
   (SELECT coalesce(sum(i.total_cents),0) FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=?1 AND i.status IN ('sent','partial','paid')) invoiced,
   (SELECT coalesce(sum(p.amount_cents-p.refunded_cents),0) FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=?1) paid,
   (SELECT coalesce(sum(i.total_cents-(SELECT coalesce(sum(amount_cents),0) FROM payments x WHERE x.invoice_id=i.id)),0) FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=?1 AND i.status IN ('sent','partial')) balance,
   (SELECT count(*) FROM customers WHERE referred_by=?1) referrals`).bind(id).first(),
  D.prepare("SELECT p.id,p.amount_cents,p.tip_cents,p.refunded_cents,p.provider,p.reference,p.created_at,i.id invoice_id,i.number FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=? ORDER BY p.created_at DESC LIMIT 50").bind(id).all(),
  D.prepare("SELECT ph.id,ph.kind,ph.caption,ph.created_at,j.id job_id,j.title FROM job_photos ph JOIN jobs j ON j.id=ph.job_id WHERE j.customer_id=? ORDER BY ph.created_at DESC LIMIT 48").bind(id).all(),
 ]);
 return {...stats,averageJobCents:stats.jobs_done?Math.round(stats.invoiced/stats.jobs_done):null,notes:c.notes||'',payments:payments.results,photos:photos.results};
}
export async function saveClientNotes(env,user,id,b){
 requireManager(user);
 const notes=typeof b?.notes==='string'?b.notes.slice(0,5000):null;if(notes==null)throw httpError(400,'Invalid notes');
 const r=await env.DB.prepare('UPDATE customers SET notes=? WHERE id=?').bind(notes.trim()||null,id).run();if(!r.meta.changes)throw httpError(404,'Client not found');
 await audit(env.DB,user.id,'client.notes',id);
 return {notes:notes.trim()};
}
