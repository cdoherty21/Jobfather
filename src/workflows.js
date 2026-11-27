// Development workflow actions. No external payments or accounting calls.
export async function workflow(db,action,input){
 if(!input||typeof input!=='object'||Array.isArray(input))return {status:400,body:{error:'Invalid input'}};
 const sourceId=input.id;
 if(typeof sourceId!=='string'||sourceId.length>200||!sourceId.trim())return {status:400,body:{error:'Source ID required'}};
 if(action==='quote-to-job'){
 const title=typeof input.title==='string'?input.title.trim():'';
 if(!title||title.length>200)return {status:400,body:{error:'Job title required'}};
 const id='quote-job:'+sourceId;
 // Single conditional write prevents repeat conversion and copies customer/property server-side.
 const result=await db.prepare("INSERT INTO jobs(id,customer_id,quote_id,property_id,title,status) SELECT ?,q.customer_id,q.id,q.property_id,?,'unscheduled' FROM quotes q WHERE q.id=? AND q.status='approved' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.quote_id=q.id)").bind(id,title,sourceId).run();
 if(!result.meta.changes)return {status:409,body:{error:'Quote must be approved and not already linked to a job'}};
 return {status:201,body:{id}};
 }
 if(action==='job-to-invoice'){
 const id='job-invoice:'+sourceId;
 // Jobs without a quote get a $0 draft to add line items to; quoted jobs start from the approved quote total.
 const result=await db.prepare("INSERT INTO invoices(id,job_id,total_cents,status) SELECT ?,j.id,coalesce(q.total_cents,0),'draft' FROM jobs j LEFT JOIN quotes q ON q.id=j.quote_id AND q.customer_id=j.customer_id WHERE j.id=? AND j.status='completed' AND (j.quote_id IS NULL OR q.status='approved') AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id)").bind(id,sourceId).run();
 if(!result.meta.changes)return {status:409,body:{error:'Job must be completed, its quote (if any) approved, and not already invoiced'}};
 return {status:201,body:{id}};
 }
 if(action==='quote-recalculate'){
 // Sums required items plus selected optional items; only draft quotes with at least one line item.
 const sum="(SELECT coalesce(sum(CAST(round(li.quantity*li.unit_price_cents) AS INTEGER)),0) FROM quote_line_items li WHERE li.quote_id=quotes.id AND (li.optional=0 OR li.selected=1))";
 const result=await db.prepare("UPDATE quotes SET total_cents="+sum+" WHERE id=? AND status='draft' AND EXISTS (SELECT 1 FROM quote_line_items li WHERE li.quote_id=quotes.id)").bind(sourceId).run();
 if(!result.meta.changes)return {status:409,body:{error:'Quote must be a draft with at least one line item'}};
 const row=await db.prepare('SELECT total_cents FROM quotes WHERE id=?').bind(sourceId).first();
 return {status:200,body:{id:sourceId,total_cents:row?.total_cents??null}};
 }
 if(action==='invoice-recalculate'){
 // Draft invoices only: total = sum of line items.
 const sum="(SELECT coalesce(sum(CAST(round(li.quantity*li.unit_price_cents) AS INTEGER)),0) FROM invoice_line_items li WHERE li.invoice_id=invoices.id)";
 const result=await db.prepare("UPDATE invoices SET total_cents="+sum+" WHERE id=? AND status='draft'").bind(sourceId).run();
 if(!result.meta.changes)return {status:409,body:{error:'Only draft invoices can be changed'}};
 const row=await db.prepare('SELECT total_cents FROM invoices WHERE id=?').bind(sourceId).first();
 return {status:200,body:{id:sourceId,total_cents:row?.total_cents??null}};
 }
 if(action==='record-payment'){
 // Manual (cash/check/other) payments only. Stripe payments must come from verified webhooks.
 const {amount_cents:amount,provider,key}=input;const reference=input.reference==null||input.reference===''?null:input.reference;
 if(!Number.isSafeInteger(amount)||amount<=0)return {status:400,body:{error:'Payment amount must be a positive whole number of cents'}};
 if(!['cash','check','other'].includes(provider))return {status:400,body:{error:'Provider must be cash, check or other'}};
 if(typeof key!=='string'||!/^[A-Za-z0-9-]{8,100}$/.test(key))return {status:400,body:{error:'Idempotency key required'}};
 if(reference!==null&&(typeof reference!=='string'||reference.length>200||!reference.trim()))return {status:400,body:{error:'Invalid reference'}};
 const id='manual:'+key;
 const paid="(SELECT coalesce(sum(p.amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)";
 // Batch runs as one transaction: insert only if the invoice is open and not overpaid, then derive status from the ledger.
 const [insert]=await db.batch([
 db.prepare("INSERT OR IGNORE INTO payments(id,invoice_id,amount_cents,provider,reference) SELECT ?,i.id,?,?,? FROM invoices i WHERE i.id=? AND i.status IN ('sent','partial') AND ?<=i.total_cents-"+paid).bind(id,amount,provider,reference,sourceId,amount),
 db.prepare("UPDATE invoices SET status=CASE WHEN (SELECT sum(p.amount_cents) FROM payments p WHERE p.invoice_id=invoices.id)>=total_cents THEN 'paid' ELSE 'partial' END WHERE id=? AND status IN ('sent','partial') AND EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id=invoices.id)").bind(sourceId)
 ]);
 if(insert.meta.changes)return {status:201,body:{id}};
 const prior=await db.prepare('SELECT invoice_id,amount_cents FROM payments WHERE id=?').bind(id).first();
 if(prior&&prior.invoice_id===sourceId&&prior.amount_cents===amount)return {status:200,body:{id,duplicate:true}};
 if(prior)return {status:409,body:{error:'Idempotency key already used for a different payment'}};
 return {status:409,body:{error:'Invoice must be sent or partially paid, and the amount cannot exceed the balance'}};
 }
 return {status:404,body:{error:'Unknown workflow'}};
}
