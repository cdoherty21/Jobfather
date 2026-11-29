// Invoice delivery (client hub link by text and/or Gmail), due dates from payment terms, and batch invoicing.
import {num} from './numbers.js';
import {audit} from './auth.js';
import {levelOf} from './team.js';
import {getCompany,brandLogo,venmoUrl} from './documents.js';
import {createHubLink,hubOrigin} from './hub.js';
import {sendEmail,documentEmail,validEmail} from './email.js';
import {workflow,editableQuote} from './workflows.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const money=c=>'$'+((c||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const enc=encodeURIComponent;
export async function termsDays(env){const n=parseInt((await getCompany(env)).paymentTermsDays||'0',10);return Number.isFinite(n)&&n>=0&&n<=120?n:0;}
const dueFrom=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);

export async function sendInvoice(env,user,origin,invoiceId,{sms=false,email=false,message}={}){
 const inv=await env.DB.prepare("SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.title job_title,c.id customer_id,c.name,c.email,c.phone,c.phone_e164 FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.id=?").bind(invoiceId).first();
 if(!inv)throw httpError(404,'Invoice not found');
 if(!['draft','sent','partial'].includes(inv.status))throw httpError(409,inv.status==='paid'?'This invoice is already paid':'Void invoices can’t be sent');
 if(inv.total_cents<=0)throw httpError(400,'Add line items before sending the invoice');
 if(message!=null&&(typeof message!=='string'||message.length>1000))throw httpError(400,'Message is limited to 1,000 characters');
 const due=inv.due_date||dueFrom(await termsDays(env));
 await env.DB.prepare("UPDATE invoices SET status=CASE WHEN status='draft' THEN 'sent' ELSE status END,sent_at=datetime('now'),due_date=?,message=coalesce(?,message) WHERE id=?").bind(due,message?.trim()||null,inv.id).run();
 const link=await createHubLink(env,user,inv.customer_id,origin);
 const url=link.url+'/invoices/'+enc(inv.id);
 const co=await getCompany(env),first=String(inv.name||'').split(/\s+/)[0]||'there',balance=inv.total_cents-inv.paid_cents;
 const dueText=due<=new Date().toISOString().slice(0,10)?'due on receipt':'due '+new Date(due+'T12:00:00Z').toLocaleDateString('en-US',{month:'long',day:'numeric',timeZone:'UTC'});
 const results={};
 if(sms){
  try{
   const {enqueue,processOutbox}=await import('./comms/messaging.js');
   const body=`Hi ${first}, here’s your ${co.name} invoice #${num(inv)} for ${money(balance)} (${dueText}). View and pay here: ${url}`;
   // Same key as the "Invoice delivery" automation, so the client is never texted twice for the same send.
   const q=await enqueue(env,{to:inv.phone_e164||inv.phone,body,category:'manual',userId:user.id,customerId:inv.customer_id,dedupeKey:'invoice_delivery:'+inv.id+':'+Date.now()});
   if(q.skipped)results.sms={ok:false,reason:q.skipped==='Invalid phone number'?'The client has no valid mobile number':q.skipped};
   else{const [o]=await processOutbox(env,{ids:[q.id]});results.sms=o?.status==='sent'?{ok:true}:{ok:false,reason:o?.reason||'Not sent'};}
  }catch(x){results.sms={ok:false,reason:x.message};}
 }
 if(email){
  try{
   if(!validEmail(inv.email))throw new Error('The client has no valid email address');
   const msg=documentEmail({company:co.name,logoUrl:hubOrigin(env,origin)+brandLogo(co),heading:'Invoice from '+co.name,
    intro:`Hi ${first},\n\n${message?.trim()||inv.message||'Thank you for your business!'}\n\nInvoice #${num(inv)} for ${inv.job_title}: ${money(balance)}, ${dueText}.`,
    buttonLabel:'View & pay invoice',url,footer:[co.name,co.phone,co.website].filter(Boolean).join(' · '),
    extraLink:balance>0&&venmoUrl(co.venmo)?{label:'Pay through Venmo',url:venmoUrl(co.venmo),note:'Please put “Invoice '+num(inv)+'” in the Venmo note.'}:null});
   await sendEmail(env,{to:inv.email,subject:'Invoice #'+num(inv)+' from '+co.name,fromName:co.name,replyTo:validEmail(co.email)?co.email:null,...msg,log:{customerId:inv.customer_id,kind:'invoice',userId:user?.id}});
   results.email={ok:true};
  }catch(x){results.email={ok:false,reason:x.message};}
 }
 const how=[results.sms?.ok?'text':null,results.email?.ok?'email':null].filter(Boolean);
 await audit(env.DB,user.id,'invoice.sent',inv.id+(how.length?' via '+how.join('+'):' (link only)'));
 // Clients who authorized automatic payments are charged the balance when the invoice goes out.
 const ap=await env.DB.prepare('SELECT c.autopay FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.id=?').bind(inv.id).first();
 if(ap?.autopay){const {chargeSavedCard}=await import('./payments.js');results.autopay=await chargeSavedCard(env,null,inv.id,{automatic:true}).catch(e=>({ok:false,reason:e.message}));}
 return {url,dueDate:due,results};
}

// Completed jobs that haven't been invoiced yet (skips jobs whose quote isn't approved).
export async function uninvoicedJobs(env){
 return (await env.DB.prepare(`SELECT j.id,j.title,j.scheduled_start,j.quote_id,c.name customer_name,q.total_cents quote_total_cents,q.status quote_status
  FROM jobs j JOIN customers c ON c.id=j.customer_id LEFT JOIN quotes q ON q.id=j.quote_id
  WHERE j.status='completed' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id) ORDER BY coalesce(j.scheduled_start,'') DESC LIMIT 200`).all()).results
  .map(j=>({...j,ready:!j.quote_id||j.quote_status==='approved'}));
}
export async function batchInvoice(env,user,origin,body){
 const ids=Array.isArray(body?.jobIds)?[...new Set(body.jobIds.filter(x=>typeof x==='string'))].slice(0,100):[];
 if(!ids.length)throw httpError(400,'Choose at least one job');
 const out={created:[],skipped:[],sent:[]};
 for(const id of ids){
  const r=await workflow(env.DB,'job-to-invoice',{id});
  if(r.status!==201){out.skipped.push({jobId:id,reason:r.body.error});continue;}
  out.created.push(r.body.id);
 }
 if(body.send){
  for(const inv of out.created){
   const total=(await env.DB.prepare('SELECT total_cents FROM invoices WHERE id=?').bind(inv).first()).total_cents;
   if(total<=0){out.skipped.push({invoiceId:inv,reason:'No price yet — add line items, then send'});continue;}
   const r=await sendInvoice(env,user,origin,inv,{sms:!!body.sms,email:!!body.email});
   out.sent.push({invoiceId:inv,results:r.results});
  }
 }
 await audit(env.DB,user.id,'invoice.batch',out.created.length+' created'+(body.send?', '+out.sent.length+' sent':''));
 return out;
}
// Line items can be removed only while the invoice/quote is a draft; the total is recalculated.
export async function deleteLineItem(env,table,id){
 if(table==='invoice'){
  const li=await env.DB.prepare("SELECT li.invoice_id FROM invoice_line_items li JOIN invoices i ON i.id=li.invoice_id WHERE li.id=? AND i.status='draft'").bind(id).first();
  if(!li)throw httpError(409,'Only draft invoices can be changed');
  await env.DB.prepare('DELETE FROM invoice_line_items WHERE id=?').bind(id).run();
  return (await workflow(env.DB,'invoice-recalculate',{id:li.invoice_id})).body;
 }
 const li=await env.DB.prepare("SELECT li.quote_id FROM quote_line_items li JOIN quotes q ON q.id=li.quote_id WHERE li.id=? AND "+editableQuote('q')).bind(id).first();
 if(!li)throw httpError(409,'Only draft quotes, or approved quotes not billed yet, can be changed');
 await env.DB.prepare('DELETE FROM quote_line_items WHERE id=?').bind(id).run();
 const r=await workflow(env.DB,'quote-recalculate',{id:li.quote_id});
 return r.status===200?r.body:{id:li.quote_id};
}

// Deletes a quote with its line items and history. Refused when other records depend on it: a job or recurring
// schedule made from it, a deposit taken, or the client's electronic signature (keep those for the record —
// decline the quote instead). A request it was made from goes back to Assessment when no other quote is left.
export async function deleteQuote(env,user,id){
 if(levelOf(user)==='crew')throw httpError(403,'Ask an owner or office manager to do this');
 const D=env.DB;
 const q=await D.prepare('SELECT id,number,request_id FROM quotes WHERE id=?').bind(id).first();
 if(!q)throw httpError(404,'Quote not found');
 const b=await D.prepare(`SELECT (SELECT count(*) FROM jobs WHERE quote_id=?1) jobs,(SELECT count(*) FROM job_series WHERE quote_id=?1) series,
  (SELECT count(*) FROM quote_deposits WHERE quote_id=?1) deposits,(SELECT count(*) FROM quote_signatures WHERE quote_id=?1) signatures`).bind(id).first();
 if(b.jobs||b.series)throw httpError(409,'This quote has a job. Delete or cancel the job first, or keep the quote.');
 if(b.deposits)throw httpError(409,'A deposit was paid on this quote, so it can’t be deleted. Mark it declined instead.');
 if(b.signatures)throw httpError(409,'The client signed this quote, so it’s kept for your records. Mark it declined instead.');
 const stmts=[
  D.prepare('DELETE FROM quote_line_items WHERE quote_id=?').bind(id),
  D.prepare('DELETE FROM quote_events WHERE quote_id=?').bind(id),
  D.prepare('DELETE FROM quote_revisions WHERE quote_id=?').bind(id),
  D.prepare("DELETE FROM custom_values WHERE record_id=? AND field_id IN (SELECT id FROM custom_fields WHERE entity='quote')").bind(id),
  D.prepare('DELETE FROM quotes WHERE id=?').bind(id),
 ];
 if(q.request_id)stmts.push(D.prepare("UPDATE requests SET status='reviewing' WHERE id=? AND status='quoted' AND NOT EXISTS (SELECT 1 FROM quotes WHERE request_id=requests.id)").bind(q.request_id));
 await D.batch(stmts);
 await audit(D,user.id,'quote.deleted','#'+(q.number??id));
 return {ok:true,requestId:q.request_id||null};
}

