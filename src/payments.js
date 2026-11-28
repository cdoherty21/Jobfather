// Payments beyond the basics: sales tax settings, saved-card automatic payments (Stripe keeps the card; we keep only
// Stripe's ids and brand/last 4), charging a saved card, in-app refunds, payment-failure records, receipts and a
// reconciliation check. Card numbers never touch Jobfather.
import {stripeRaw,stripeSecret,recordStripePayment} from './stripe.js';
import {getPlain,setPlain} from './settings.js';
import {audit} from './auth.js';
import {notify} from './notify.js';
import {levelOf} from './team.js';
import {num} from './numbers.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const money=c=>'$'+(Number(c||0)/100).toFixed(2);
const requireOwner=user=>{if(user.role!=='owner')throw httpError(403,'Only an owner can do this');};
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');};

/* ---------- Sales tax ---------- */
export const TAX_DEFAULTS={enabled:false,name:'Sales tax',rateBps:0,qbTaxCodeId:''};
export async function taxSettings(env){return {...TAX_DEFAULTS,...(await getPlain(env,'tax')||{})};}
export async function saveTaxSettings(env,user,b){
 requireOwner(user);
 const out=await taxSettings(env);
 if('enabled' in b)out.enabled=!!b.enabled;
 if('name' in b){const n=String(b.name||'').trim();if(!n||n.length>60)throw httpError(400,'Enter a name for the tax');out.name=n;}
 if('rateBps' in b){const r=Number(b.rateBps);if(!Number.isInteger(r)||r<0||r>3000)throw httpError(400,'Tax rate must be between 0% and 30%');out.rateBps=r;}
 if('qbTaxCodeId' in b){const q=String(b.qbTaxCodeId||'').trim();if(q.length>20||!/^[A-Za-z0-9_-]*$/.test(q))throw httpError(400,'Invalid QuickBooks tax code');out.qbTaxCodeId=q;}
 if(out.enabled&&!out.rateBps)throw httpError(400,'Enter the tax rate before turning sales tax on');
 await setPlain(env,'tax',out);await audit(env.DB,user.id,'tax.settings',JSON.stringify(out));
 return out;
}

/* ---------- Saved cards & automatic payments ---------- */
export async function saveAutopayCard(env,session){
 const s=await stripeSecret(env);if(!s)return;
 const inv=await env.DB.prepare('SELECT j.customer_id FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE i.id=?').bind(session.metadata.invoice_id).first();
 if(!inv||!session.payment_intent)return;
 const pi=await stripeRaw(s.secretKey,'GET','payment_intents/'+encodeURIComponent(session.payment_intent)+'?expand[]=payment_method');
 const pm=pi.data?.payment_method;if(!pi.ok||!pm?.id)return;
 const card=pm.card?(pm.card.brand[0].toUpperCase()+pm.card.brand.slice(1))+' •••• '+pm.card.last4:'Saved payment method';
 await env.DB.prepare("UPDATE customers SET stripe_customer_id=?,autopay=1,autopay_pm=?,autopay_card=?,autopay_authorized_at=datetime('now') WHERE id=?").bind(session.customer||pi.data.customer,pm.id,card,inv.customer_id).run();
 await audit(env.DB,null,'autopay.enabled',inv.customer_id+' '+card);
 await notify(env,{kind:'payment',title:'A client saved a card for automatic payments ('+card+')',link:'#/clients/'+encodeURIComponent(inv.customer_id),dedupeKey:'autopay:'+pm.id});
}
// Staff can stop automatic payments (and forget the card) but can't turn them on: only the client can, at checkout.
export async function setAutopay(env,user,customerId,b){
 requireManager(user);
 if(b?.enabled)throw httpError(400,'Only the client can turn on automatic payments, by ticking the box when they pay online');
 const r=await env.DB.prepare('UPDATE customers SET autopay=0,autopay_pm=NULL,autopay_card=NULL WHERE id=?').bind(customerId).run();
 if(!r.meta.changes)throw httpError(404,'Client not found');
 await audit(env.DB,user.id,'autopay.disabled',customerId);
 return {autopay:false};
}
// Charges the client's saved card for the invoice balance. Idempotent per invoice balance (Stripe idempotency key).
export async function chargeSavedCard(env,user,invoiceId,{automatic=false}={}){
 if(user)requireManager(user);
 const s=await stripeSecret(env);if(!s)throw httpError(400,'Connect Stripe first');
 const inv=await env.DB.prepare("SELECT i.id,i.number,i.status,i.total_cents,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid,c.id customer_id,c.autopay,c.autopay_pm,c.stripe_customer_id FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.id=?").bind(invoiceId).first();
 if(!inv)throw httpError(404,'Invoice not found');
 if(!inv.autopay||!inv.autopay_pm||!inv.stripe_customer_id)throw httpError(400,'This client hasn’t saved a card for automatic payments');
 if(!['sent','partial'].includes(inv.status))throw httpError(409,'Only sent invoices with a balance can be charged');
 const balance=inv.total_cents-inv.paid;if(balance<=0)throw httpError(409,'Nothing left to pay');
 const body={amount:balance,currency:'usd',customer:inv.stripe_customer_id,payment_method:inv.autopay_pm,off_session:'true',confirm:'true',
  description:'Invoice #'+num(inv),metadata:{invoice_id:inv.id,kind:'autopay',app:'gg-billing'}};
 const res=await fetchIdem(s.secretKey,'payment_intents',body,'autopay-'+inv.id+'-'+balance+'-'+inv.paid);
 const pi=res.ok?res.data:res.data?.error?.payment_intent;
 if(res.ok&&pi?.status==='succeeded'){
  await recordStripePayment(env.DB,inv.id,pi.amount_received??balance,pi.id);
  await audit(env.DB,user?.id||null,'payment.autopay',inv.id+' '+balance);
  return {ok:true,amount:balance};
 }
 if(res.ok&&['processing','requires_capture'].includes(pi?.status))return {ok:true,pending:true};
 const reason=res.data?.error?.message||'The card was declined';
 await recordPaymentFailure(env,{invoiceId:inv.id,amount:balance,reason,externalId:'autopay:'+(pi?.id||inv.id+':'+Date.now())});
 if(automatic)return {ok:false,reason};
 throw httpError(402,'Card not charged: '+reason);
}
async function fetchIdem(secretKey,path,body,key){
 const res=await fetch('https://api.stripe.com/v1/'+path,{method:'POST',headers:{Authorization:'Bearer '+secretKey,'Content-Type':'application/x-www-form-urlencoded','Stripe-Version':'2024-06-20','Idempotency-Key':key},body:new URLSearchParams(flat(body)).toString()});
 return {ok:res.ok,status:res.status,data:await res.json().catch(()=>({}))};
}
const flat=(o,p='',out=[])=>{for(const [k,v] of Object.entries(o)){const n=p?p+'['+k+']':k;if(v==null)continue;if(typeof v==='object')flat(v,n,out);else out.push([n,String(v)]);}return out;};

/* ---------- Payment failures ---------- */
export async function recordPaymentFailure(env,{invoiceId,amount,reason,externalId}){
 const inv=await env.DB.prepare('SELECT i.id,i.number,j.customer_id,c.name FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.id=?').bind(invoiceId).first();
 if(!inv)return false;
 const id=crypto.randomUUID();
 const r=await env.DB.prepare('INSERT OR IGNORE INTO payment_failures(id,invoice_id,customer_id,amount_cents,reason,external_id) VALUES (?,?,?,?,?,?)').bind(id,inv.id,inv.customer_id,amount,String(reason||'').slice(0,300),externalId).run();
 if(!r.meta.changes)return false;
 await notify(env,{kind:'payment',title:'Payment failed: '+inv.name+' · invoice #'+num(inv)+(amount?' ('+money(amount)+')':''),body:String(reason||'').slice(0,200),link:'#/invoices/'+encodeURIComponent(inv.id),dedupeKey:'payfail:'+externalId});
 await audit(env.DB,null,'payment.failed',inv.id+' '+(reason||''));
 return true;
}

/* ---------- Refunds ---------- */
// Card payments are refunded through Stripe (the webhook later confirms the same total); cash/check refunds are
// recorded here. The refund never exceeds what was paid, and repeat clicks can't double-refund.
export async function refundPayment(env,user,paymentId,b){
 requireOwner(user);
 const p=await env.DB.prepare('SELECT * FROM payments WHERE id=?').bind(paymentId).first();
 if(!p)throw httpError(404,'Payment not found');
 const left=p.amount_cents+p.tip_cents-p.refunded_cents;
 const amount=b?.amount_cents==null?left:Number(b.amount_cents);
 if(!Number.isSafeInteger(amount)||amount<=0)throw httpError(400,'Enter the amount to refund');
 if(amount>left)throw httpError(400,'You can refund at most '+money(left));
 const reason=typeof b?.reason==='string'?b.reason.trim().slice(0,200):'';
 if(p.provider==='stripe'){
  const s=await stripeSecret(env);if(!s)throw httpError(400,'Connect Stripe first');
  if(!p.external_id||!/^pi_/.test(p.external_id))throw httpError(400,'This card payment can only be refunded from the Stripe dashboard');
  const res=await fetchIdem(s.secretKey,'refunds',{payment_intent:p.external_id,amount,metadata:{payment_id:p.id,app:'gg-billing'}},'refund-'+p.id+'-'+p.refunded_cents+'-'+amount);
  if(!res.ok)throw httpError(502,'Stripe: '+(res.data?.error?.message||'refund failed'));
 }
 const r=await env.DB.prepare('UPDATE payments SET refunded_cents=refunded_cents+? WHERE id=? AND refunded_cents=?').bind(amount,p.id,p.refunded_cents).run();
 if(!r.meta.changes)throw httpError(409,'This payment changed; refresh and try again');
 await audit(env.DB,user.id,'payment.refunded',p.invoice_id+' '+amount+(reason?' · '+reason:''));
 await notify(env,{kind:'refund',title:'Refund of '+money(amount)+' issued',body:reason||null,link:'#/invoices/'+encodeURIComponent(p.invoice_id),dedupeKey:'refund-app:'+p.id+':'+p.refunded_cents});
 return {refunded_cents:p.refunded_cents+amount};
}

/* ---------- Reconciliation ---------- */
// Checks that money records agree with each other. Anything listed needs a look; an empty list means all is well.
export async function reconcile(env,user){
 requireManager(user);
 const D=env.DB,out=[];
 const add=(kind,label,rows)=>{if(rows.length)out.push({kind,label,count:rows.length,items:rows.slice(0,20)});};
 add('overpaid','Invoices paid more than their total',(await D.prepare("SELECT i.id,i.number,i.total_cents,(SELECT sum(amount_cents) FROM payments p WHERE p.invoice_id=i.id) paid FROM invoices i WHERE (SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)>i.total_cents").all()).results);
 add('status','Invoice status doesn’t match payments',(await D.prepare("SELECT i.id,i.number,i.status,i.total_cents,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid FROM invoices i WHERE i.status IN ('sent','partial','paid') AND ((i.status='paid' AND (SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)<i.total_cents) OR (i.status<>'paid' AND i.total_cents>0 AND (SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)>=i.total_cents))").all()).results);
 add('lines','Draft invoices whose total doesn’t match their lines and tax',(await D.prepare("SELECT i.id,i.number,i.total_cents,i.tax_cents,i.credit_cents,(SELECT coalesce(sum(CAST(round(quantity*unit_price_cents) AS INTEGER)),0) FROM invoice_line_items l WHERE l.invoice_id=i.id) lines FROM invoices i WHERE i.status='draft' AND EXISTS (SELECT 1 FROM invoice_line_items l WHERE l.invoice_id=i.id) AND i.total_cents<>max(0,(SELECT coalesce(sum(CAST(round(quantity*unit_price_cents) AS INTEGER)),0) FROM invoice_line_items l WHERE l.invoice_id=i.id)-i.credit_cents+i.tax_cents)").all()).results);
 add('deposits','Deposits paid for a job that was invoiced but not applied',(await D.prepare("SELECT d.id,d.quote_id,d.amount_cents FROM quote_deposits d JOIN jobs j ON j.quote_id=d.quote_id WHERE d.applied_invoice_id IS NULL AND EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id AND i.status<>'void')").all()).results);
 add('refunds','Refunds larger than the payment',(await D.prepare('SELECT id,invoice_id,amount_cents,tip_cents,refunded_cents FROM payments WHERE refunded_cents>amount_cents+tip_cents').all()).results);
 add('progress','Jobs billed more than their quote',(await D.prepare("SELECT j.id,j.title,q.total_cents quoted,(SELECT sum(total_cents+credit_cents+credit_tax_cents) FROM invoices i WHERE i.job_id=j.id AND i.status<>'void' AND i.kind='final') final,(SELECT coalesce(sum(total_cents),0) FROM invoices i WHERE i.job_id=j.id AND i.status<>'void' AND i.kind='progress') progress FROM jobs j JOIN quotes q ON q.id=j.quote_id WHERE (SELECT coalesce(sum(total_cents),0) FROM invoices i WHERE i.job_id=j.id AND i.status<>'void')>q.total_cents AND EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id AND i.kind<>'standard')").all()).results);
 const totals=await D.prepare("SELECT (SELECT coalesce(sum(total_cents),0) FROM invoices WHERE status IN ('sent','partial','paid')) invoiced,(SELECT coalesce(sum(amount_cents),0) FROM payments) paid,(SELECT coalesce(sum(refunded_cents),0) FROM payments) refunded,(SELECT coalesce(sum(tax_cents),0) FROM invoices WHERE status IN ('sent','partial','paid')) tax").first();
 return {ok:!out.length,issues:out,totals};
}

/* ---------- Receipt (printable) ---------- */
export async function receiptDocument(env,paymentId,{forCustomerId=null}={}){
 const p=await env.DB.prepare("SELECT p.*,i.id invoice_id,i.number invoice_number,i.total_cents,(SELECT coalesce(sum(amount_cents),0) FROM payments x WHERE x.invoice_id=i.id) paid,j.title job_title,c.id customer_id,c.name,c.email FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE p.id=?").bind(paymentId).first();
 if(!p||(forCustomerId&&p.customer_id!==forCustomerId))return new Response('Not found',{status:404});
 const {getCompany,brandLogo,brandStyle}=await import('./documents.js');const {escapeHtml:e}=await import('./security.js');
 const co=await getCompany(env);
 const method=p.provider==='stripe'?'Card':p.provider[0].toUpperCase()+p.provider.slice(1);
 const when=new Date(/Z$/.test(p.created_at)?p.created_at:p.created_at.replace(' ','T')+'Z').toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});
 const rows=[['Date',when],['Invoice','#'+num({id:p.invoice_id,number:p.invoice_number})],['For',p.job_title],['Method',method+(p.reference?' · '+p.reference:'')],['Amount paid',money(p.amount_cents)],...(p.tip_cents?[['Tip',money(p.tip_cents)]]:[]),...(p.refunded_cents?[['Refunded',money(p.refunded_cents)]]:[]),['Invoice balance',money(Math.max(0,p.total_cents-p.paid))]];
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Receipt — ${e(co.name)}</title><link rel="icon" href="/gg-favicon.ico"><link rel="stylesheet" href="/style.css">${brandStyle(co)}</head>
<body class="doc-body"><div class="doc-toolbar"><button class="btn primary" id="print-btn" type="button">Print / Save as PDF</button></div><article class="doc"><header class="doc-head"><div class="doc-brand"><img src="${e(brandLogo(co))}" alt="" width="88" height="88"><div><strong>${e(co.name)}</strong>${co.tagline?`<span>${e(co.tagline)}</span>`:''}</div></div><div class="doc-title"><h1>RECEIPT</h1></div></header>
<p class="doc-party"><strong>${e(p.name)}</strong>${p.email?'<br>'+e(p.email):''}</p>
<table class="doc-kv"><tbody>${rows.map(([a,b])=>`<tr><th scope="row">${e(a)}</th><td>${e(b)}</td></tr>`).join('')}</tbody></table>
<p class="doc-terms">Thank you for your payment!${co.phone?' Questions? Call '+e(co.phone)+'.':''}</p></article><script type="module" src="/print.js"></script></body></html>`;
 return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
}
export {requireOwner};
