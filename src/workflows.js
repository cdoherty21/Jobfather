// Development workflow actions. No external payments or accounting calls.
// Sales tax rate (basis points) for a client: 0 when tax is off in settings or the client is tax-exempt.
export async function taxFor(db,customerId){
 const row=await db.prepare("SELECT value FROM settings WHERE key='tax'").first();
 let t=null;try{t=row?JSON.parse(row.value):null;}catch{}
 if(!t?.enabled||!(t.rateBps>0))return 0;
 const c=customerId?await db.prepare('SELECT tax_exempt FROM customers WHERE id=?').bind(customerId).first():null;
 return c?.tax_exempt?0:t.rateBps;
}
// A quote can be changed while it's a draft, and after approval until its job is billed (an invoice sent or paid).
// Pass the quotes table alias; the SQL is true when that quote is editable.
export const editableQuote=a=>`(${a}.status='draft' OR (${a}.status='approved' AND NOT EXISTS (SELECT 1 FROM jobs jx JOIN invoices ix ON ix.job_id=jx.id WHERE jx.quote_id=${a}.id AND ix.status IN ('sent','partial','paid'))))`;
// After an approved quote changes, its job's draft invoice is rebuilt from the quote's chosen lines. (The job's
// value is read from the quote, so it follows on its own.) Progress invoices are left alone.
async function refreshDraftInvoices(db,quoteId){
 const invs=(await db.prepare("SELECT i.id FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.quote_id=? AND i.status='draft' AND i.kind<>'progress'").bind(quoteId).all()).results;
 for(const {id} of invs){
  await db.batch([
   db.prepare('DELETE FROM invoice_line_items WHERE invoice_id=?').bind(id),
   db.prepare("INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position,catalog_item_id,unit_cost_cents,taxable) SELECT ?||':'||li.id,?,li.description,li.quantity,li.unit_price_cents,li.position,li.catalog_item_id,li.unit_cost_cents,li.taxable FROM quote_line_items li WHERE li.quote_id=? AND (li.optional=0 OR li.selected=1)").bind(id,id,quoteId),
  ]);
  await workflow(db,'invoice-recalculate',{id});
 }
 return invs.length;
}
export async function workflow(db,action,input){
 if(!input||typeof input!=='object'||Array.isArray(input))return {status:400,body:{error:'Invalid input'}};
 const sourceId=input.id;
 if(typeof sourceId!=='string'||sourceId.length>200||!sourceId.trim())return {status:400,body:{error:'Source ID required'}};
 if(action==='quote-to-job'){
 const title=typeof input.title==='string'?input.title.trim():'';
 if(title.length>200)return {status:400,body:{error:'Job title is too long'}};// empty: named after the client
 const id='quote-job:'+sourceId;
 // Single conditional write prevents repeat conversion and copies customer/property server-side.
 const result=await db.prepare("INSERT INTO jobs(id,customer_id,quote_id,property_id,title,status) SELECT ?,q.customer_id,q.id,q.property_id,coalesce(nullif(?,''),(SELECT c.name FROM customers c WHERE c.id=q.customer_id),'Job'),'unscheduled' FROM quotes q WHERE q.id=? AND q.status='approved' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.quote_id=q.id)").bind(id,title,sourceId).run();
 if(!result.meta.changes)return {status:409,body:{error:'Quote must be approved and not already linked to a job'}};
 return {status:201,body:{id}};
 }
 if(action==='job-to-invoice'){
 const id='job-invoice:'+sourceId;
 const j=await db.prepare("SELECT j.id,j.status,j.customer_id,j.quote_id,j.price_cents,q.status qstatus,q.total_cents,q.subtotal_cents,q.tax_cents,q.tax_rate_bps FROM jobs j LEFT JOIN quotes q ON q.id=j.quote_id AND q.customer_id=j.customer_id WHERE j.id=?").bind(sourceId).first();
 if(!j||j.status!=='completed'||(j.quote_id&&j.qstatus!=='approved'))return {status:409,body:{error:'Job must be completed, its quote (if any) approved, and not already invoiced'}};
 // Progress invoices already billed part of the job; the final invoice subtracts them.
 const prog=await db.prepare("SELECT count(*) n,coalesce(sum(coalesce(subtotal_cents,total_cents-tax_cents)),0) sub,coalesce(sum(tax_cents),0) tax,coalesce(sum(total_cents),0) total FROM invoices WHERE job_id=? AND kind='progress' AND status<>'void'").bind(sourceId).first();
 let total,sub,tax,rate;
 if(j.quote_id){sub=j.subtotal_cents??(j.total_cents-j.tax_cents);tax=j.tax_cents;rate=j.tax_rate_bps;total=j.total_cents-prog.total;}
 else{rate=await taxFor(db,j.customer_id);sub=j.price_cents||0;tax=Math.round(sub*rate/10000);total=sub+tax;}// no quote: the job's own price (plus tax)
 if(total<0)total=0;
 const result=await db.prepare("INSERT INTO invoices(id,job_id,total_cents,subtotal_cents,tax_cents,tax_rate_bps,kind,credit_cents,credit_tax_cents,status) SELECT ?,?,?,?,?,?,?,?,?,'draft' WHERE NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=? AND i.kind<>'progress' AND i.status<>'void')")
  .bind(id,sourceId,total,sub,prog.n?tax-Math.min(prog.tax,tax):tax,rate,prog.n?'final':'standard',prog.n?prog.sub:0,prog.n?Math.min(prog.tax,tax):0,sourceId).run().catch(e=>{if(/UNIQUE/.test(e.message))return {meta:{changes:0}};throw e;});
 if(!result.meta.changes)return {status:409,body:{error:'Job must be completed, its quote (if any) approved, and not already invoiced'}};
 return {status:201,body:{id}};
 }
 if(action==='progress-invoice'){
 // Bill part of an approved job before it's finished: a percentage of the quote, or an amount.
 const j=await db.prepare("SELECT j.id,j.status,q.id qid,q.number,q.status qstatus,q.total_cents,q.subtotal_cents,q.tax_cents,q.tax_rate_bps FROM jobs j JOIN quotes q ON q.id=j.quote_id WHERE j.id=?").bind(sourceId).first();
 if(!j||j.qstatus!=='approved'||['completed','cancelled'].includes(j.status))return {status:409,body:{error:'Progress billing needs an approved quote and a job that isn’t finished yet'}};
 if(await db.prepare("SELECT 1 FROM invoices WHERE job_id=? AND kind<>'progress' AND status<>'void'").bind(sourceId).first())return {status:409,body:{error:'This job already has its final invoice'}};
 const billed=(await db.prepare("SELECT coalesce(sum(total_cents),0) n FROM invoices WHERE job_id=? AND kind='progress' AND status<>'void'").bind(sourceId).first()).n;
 let bps=Number(input.percent_bps),amount=Number(input.amount_cents);
 if(Number.isInteger(amount)&&amount>0)bps=Math.round(amount/j.total_cents*10000);
 if(!Number.isInteger(bps)||bps<=0||bps>=10000)return {status:400,body:{error:'Enter a percentage between 1 and 99, or an amount less than the quote'}};
 const sub0=j.subtotal_cents??(j.total_cents-j.tax_cents);
 const sub=Number.isInteger(amount)&&amount>0?Math.round(amount*sub0/j.total_cents):Math.round(sub0*bps/10000);
 const tax=Number.isInteger(amount)&&amount>0?amount-sub:Math.round(j.tax_cents*bps/10000);
 if(billed+sub+tax>=j.total_cents)return {status:400,body:{error:'That would bill the whole job. Use the final invoice instead.'}};
 const id='progress:'+crypto.randomUUID();
 await db.batch([
  db.prepare("INSERT INTO invoices(id,job_id,total_cents,subtotal_cents,tax_cents,tax_rate_bps,kind,status) VALUES (?,?,?,?,?,?,'progress','draft')").bind(id,sourceId,sub+tax,sub,tax,j.tax_rate_bps),
  db.prepare("INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position,taxable) VALUES (?,?,?,1,?,0,?)").bind(id+':1',id,'Progress billing: '+Math.round(bps/100)+'% of quote #'+(j.number??String(j.qid).slice(0,6).toUpperCase()),sub,j.tax_cents>0?1:0),
 ]);
 return {status:201,body:{id,total_cents:sub+tax}};
 }
 if(action==='quote-recalculate'){
 // Sums required items plus selected optional items, adds sales tax on taxable items, and works out a
 // percentage deposit. Only draft quotes with at least one line item.
 const q=await db.prepare("SELECT id,customer_id,deposit_pct_bps,status,total_cents FROM quotes WHERE id=? AND "+editableQuote('quotes')+" AND EXISTS (SELECT 1 FROM quote_line_items li WHERE li.quote_id=quotes.id)").bind(sourceId).first();
 if(!q)return {status:409,body:{error:'Quote must be a draft (or approved and not billed yet) with at least one line item'}};
 const t=await db.prepare("SELECT coalesce(sum(CAST(round(quantity*unit_price_cents) AS INTEGER)),0) sub,coalesce(sum(CASE WHEN taxable=1 THEN CAST(round(quantity*unit_price_cents) AS INTEGER) ELSE 0 END),0) taxable FROM quote_line_items WHERE quote_id=? AND (optional=0 OR selected=1)").bind(sourceId).first();
 const rate=await taxFor(db,q.customer_id),tax=Math.round(t.taxable*rate/10000),total=t.sub+tax;
 const dep=q.deposit_pct_bps>0?Math.round(total*q.deposit_pct_bps/10000):null;
 await db.prepare("UPDATE quotes SET subtotal_cents=?,tax_rate_bps=?,tax_cents=?,total_cents=?,deposit_cents=coalesce(?,deposit_cents) WHERE id=? AND "+editableQuote('quotes')).bind(t.sub,rate,tax,total,dep,sourceId).run();
 let invoices=0;
 if(q.status==='approved'){
  invoices=await refreshDraftInvoices(db,sourceId);
  if(total!==q.total_cents)await db.prepare("INSERT INTO quote_events(quote_id,kind,detail,actor) VALUES (?,'edited',?,'staff')").bind(sourceId,'Total '+(q.total_cents/100).toFixed(2)+' → '+(total/100).toFixed(2)).run();
 }
 return {status:200,body:{id:sourceId,total_cents:total,subtotal_cents:t.sub,tax_cents:tax,deposit_cents:dep,invoicesUpdated:invoices}};
 }
 if(action==='invoice-recalculate'){
 // Draft invoices only: subtotal of lines, less anything billed on progress invoices, plus sales tax.
 const inv=await db.prepare("SELECT i.id,i.credit_cents,i.credit_tax_cents,j.customer_id FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE i.id=? AND i.status='draft'").bind(sourceId).first();
 if(!inv)return {status:409,body:{error:'Only draft invoices can be changed'}};
 const t=await db.prepare("SELECT coalesce(sum(CAST(round(quantity*unit_price_cents) AS INTEGER)),0) sub,coalesce(sum(CASE WHEN taxable=1 THEN CAST(round(quantity*unit_price_cents) AS INTEGER) ELSE 0 END),0) taxable FROM invoice_line_items WHERE invoice_id=?").bind(sourceId).first();
 const rate=await taxFor(db,inv.customer_id),tax=Math.max(0,Math.round(t.taxable*rate/10000)-inv.credit_tax_cents),total=Math.max(0,t.sub-inv.credit_cents+tax);
 await db.prepare("UPDATE invoices SET subtotal_cents=?,tax_rate_bps=?,tax_cents=?,total_cents=? WHERE id=? AND status='draft'").bind(t.sub,rate,tax,total,sourceId).run();
 return {status:200,body:{id:sourceId,total_cents:total,subtotal_cents:t.sub,tax_cents:tax}};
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
