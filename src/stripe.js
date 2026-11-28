// Stripe: card payments through hosted Checkout, confirmed by signed webhooks.
import {getSecret,setSecret,removeSetting} from './settings.js';
import {hmacHex,safeEqual,randomToken,escapeHtml} from './security.js';
import {audit} from './auth.js';
import {notify} from './notify.js';
import {getCompany,brandLogo,brandStyle} from './documents.js';

const API='https://api.stripe.com/v1/';
const WEBHOOK_EVENTS=['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','charge.refunded','payment_intent.succeeded','payment_intent.payment_failed'];
// Customer-facing base URL (e.g. https://pay.garbagegladiators.com). Falls back to the app's own address.
export function customerOrigin(env){try{return env.CUSTOMER_URL?new URL(env.CUSTOMER_URL).origin:null;}catch{return null;}}
const httpError=(status,message)=>Object.assign(new Error(message),{status});
const KEY='stripe';

function form(obj,prefix='',out=new URLSearchParams()){
 for(const [k,v] of Object.entries(obj)){
  const name=prefix?prefix+'['+k+']':k;
  if(v==null)continue;
  if(Array.isArray(v))v.forEach((x,i)=>typeof x==='object'?form(x,name+'['+i+']',out):out.append(name+'[]',x));
  else if(typeof v==='object')form(v,name,out);
  else out.append(name,String(v));
 }
 return out;
}
// Like stripe() but returns Stripe's error body too (a declined card comes back as an error with the payment intent).
export async function stripeRaw(secretKey,method,path,body){
 const res=await fetch(API+path,{method,headers:{Authorization:'Bearer '+secretKey,'Content-Type':'application/x-www-form-urlencoded','Stripe-Version':'2024-06-20'},body:body?form(body).toString():undefined});
 return {ok:res.ok,status:res.status,data:await res.json().catch(()=>({}))};
}
export async function stripeSecret(env){return getSecret(env,KEY).catch(()=>null);}
export async function stripe(secretKey,method,path,body){
 const res=await fetch(API+path,{method,headers:{Authorization:'Bearer '+secretKey,'Content-Type':'application/x-www-form-urlencoded','Stripe-Version':'2024-06-20'},body:body?form(body).toString():undefined});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw httpError(res.status===401?400:502,'Stripe: '+(data.error?.message||'request failed ('+res.status+')'));
 return data;
}

export async function stripeStatus(env){
 const s=await getSecret(env,KEY);
 return s?{connected:true,mode:s.mode,account:s.accountName,connectedAt:s.connectedAt}:{connected:false};
}

export async function connectStripe(env,origin,user,secretKey){
 if(typeof secretKey!=='string'||!/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/.test(secretKey.trim()))throw httpError(400,'Paste a Stripe secret key — it starts with sk_live_ (or sk_test_ for testing)');
 secretKey=secretKey.trim();
 const account=await stripe(secretKey,'GET','account');
 const url=origin+'/webhooks/stripe';
 // Replace any webhook this app created before so there is exactly one.
 const existing=await stripe(secretKey,'GET','webhook_endpoints?limit=100');
 for(const w of existing.data||[])if(w.url===url||['jobfather','gg-billing'].includes(w.metadata?.app))await stripe(secretKey,'DELETE','webhook_endpoints/'+w.id).catch(()=>{});
 const hook=await stripe(secretKey,'POST','webhook_endpoints',{url,enabled_events:WEBHOOK_EVENTS,description:'Invoice payments',metadata:{app:'gg-billing'}});
 const name=account.settings?.dashboard?.display_name||account.business_profile?.name||account.email||account.id;
 await setSecret(env,KEY,{secretKey,webhookSecret:hook.secret,webhookId:hook.id,webhookVersion:3,mode:secretKey.includes('_live_')?'live':'test',accountName:name,connectedAt:new Date().toISOString()});
 await audit(env.DB,user.id,'integration.stripe.connected',name);
 return stripeStatus(env);
}

export async function disconnectStripe(env,user){
 const s=await getSecret(env,KEY);
 if(s?.webhookId)await stripe(s.secretKey,'DELETE','webhook_endpoints/'+s.webhookId).catch(()=>{});
 await removeSetting(env,KEY);
 await audit(env.DB,user.id,'integration.stripe.disconnected','');
}

// Permanent customer-facing link for an invoice. The token is random and unguessable.
// Returns a Stripe-hosted payment link (buy.stripe.com) for the invoice balance. Customers only see Stripe
// with the business's own branding. A link is reused while the balance is unchanged; otherwise the old
// link is deactivated and a new one is created. Each link accepts one completed payment.
// Switches off an invoice's Stripe link (after an offline payment, edit or void) so the old amount can't be paid.
export async function retirePayLink(env,invoiceId){
 const inv=await env.DB.prepare('SELECT stripe_link_id FROM invoices WHERE id=?').bind(invoiceId).first();
 if(!inv?.stripe_link_id)return;
 const s=await getSecret(env,KEY).catch(()=>null);
 if(s)await stripe(s.secretKey,'POST','payment_links/'+inv.stripe_link_id,{active:false}).catch(()=>{});
 await env.DB.prepare('UPDATE invoices SET stripe_link_id=NULL,stripe_link_url=NULL,stripe_link_amount=NULL WHERE id=?').bind(invoiceId).run();
}
export async function payLink(env,origin,invoiceId){
 const inv=await env.DB.prepare("SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.title job_title FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE i.id=?").bind(invoiceId).first();
 if(!inv)throw httpError(404,'Invoice not found');
 if(!['sent','partial'].includes(inv.status))throw httpError(409,'Mark the invoice as sent before sharing a payment link');
 const s=await getSecret(env,KEY);
 if(!s)throw httpError(400,'Connect Stripe in Settings → Integrations first');
 const balance=inv.total_cents-inv.paid_cents;
 if(balance<=0)throw httpError(409,'This invoice has no balance due');
 if(inv.stripe_link_url&&inv.stripe_link_amount===balance)return {url:inv.stripe_link_url,amount:balance};
 if(inv.stripe_link_id)await stripe(s.secretKey,'POST','payment_links/'+inv.stripe_link_id,{active:false}).catch(()=>{});
 const price=await stripe(s.secretKey,'POST','prices',{currency:'usd',unit_amount:balance,product_data:{name:'Invoice #'+shortId(inv.id)+' — '+inv.job_title.slice(0,200)}});
 const meta={invoice_id:inv.id,app:'gg-billing'};
 const link=await stripe(s.secretKey,'POST','payment_links',{
  line_items:[{price:price.id,quantity:1}],metadata:meta,payment_intent_data:{metadata:meta},
  restrictions:{completed_sessions:{limit:1}},
  after_completion:{type:'hosted_confirmation',hosted_confirmation:{custom_message:'Thank you! Your payment was received.'}},
 });
 await env.DB.prepare('UPDATE invoices SET stripe_link_id=?,stripe_link_url=?,stripe_link_amount=? WHERE id=?').bind(link.id,link.url,balance,inv.id).run();
 return {url:link.url,amount:balance};
}

async function invoiceByToken(env,token){
 if(!/^[A-Za-z0-9_-]{20,64}$/.test(token))return null;
 return env.DB.prepare("SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.title job_title,c.name customer_name,c.email customer_email FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.pay_token=?").bind(token).first();
}
const money=c=>'$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const shortId=id=>String(id).replace(/^([a-z-]+:)+/,'').slice(0,6).toUpperCase();
function page(co,title,body,status=200){
 return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><link rel="icon" href="/gg-favicon.ico"><link rel="apple-touch-icon" href="/gg-touch-icon.png"><link rel="stylesheet" href="/style.css">${brandStyle(co)}</head><body class="auth-body pay-body"><main class="auth-card pay-card"><div class="pay-brand"><img src="${escapeHtml(brandLogo(co))}" alt="${escapeHtml(co.name)}" width="96" height="96"><div><strong>${escapeHtml(co.name)}</strong><small>Junk removal</small></div></div>${body}</main></body></html>`,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'; base-uri 'none'"}});
}

export async function payPage(env,token,url){
 const co=await getCompany(env);
 const inv=await invoiceByToken(env,token);
 if(!inv||inv.status==='void'||inv.status==='draft')return page(co,'Invoice not found','<h1>Invoice not available</h1><p class="muted">This payment link is no longer valid. Please contact us.</p>',404);
 const balance=Math.max(0,inv.total_cents-inv.paid_cents),connected=!!(await getSecret(env,KEY));
 const just=url.searchParams.get('paid')==='1';
 let action;
 if(balance===0)action='<p class="pay-done">Paid in full — thank you!</p>';
 else if(just)action='<p class="pay-done">Thank you! Your payment is processing and will appear here shortly.</p>';
 else if(connected)action=`<form method="post" action="/pay/${escapeHtml(token)}/checkout"><button class="btn primary pay-btn" type="submit">Pay ${money(balance)} by card</button></form><p class="muted small">Secure payment by Stripe.</p>`;
 else action='<p class="muted">Online card payment isn’t available yet. Please contact us to pay.</p>';
 return page(co,'Invoice #'+shortId(inv.id),`<h1>Invoice #${escapeHtml(shortId(inv.id))}</h1><p class="muted">For ${escapeHtml(inv.customer_name)} · ${escapeHtml(inv.job_title)}</p><dl class="pay-lines"><div><dt>Total</dt><dd>${money(inv.total_cents)}</dd></div><div><dt>Paid</dt><dd>${money(inv.paid_cents)}</dd></div><div class="grand"><dt>Balance due</dt><dd>${money(balance)}</dd></div></dl>${action}`);
}

export async function payCheckout(env,token,origin){
 const inv=await invoiceByToken(env,token),s=await getSecret(env,KEY);
 if(!inv||!s||!['sent','partial'].includes(inv.status))return Response.redirect(origin+'/pay/'+token,303);
 const balance=inv.total_cents-inv.paid_cents;
 if(balance<=0)return Response.redirect(origin+'/pay/'+token,303);
 const session=await stripe(s.secretKey,'POST','checkout/sessions',{
  mode:'payment',success_url:origin+'/pay/'+token+'?paid=1',cancel_url:origin+'/pay/'+token,
  customer_email:inv.customer_email&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(inv.customer_email)?inv.customer_email:null,
  line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:balance,product_data:{name:'Invoice #'+shortId(inv.id)+' — '+inv.job_title.slice(0,200)}}}],
  metadata:{invoice_id:inv.id,app:'gg-billing'},payment_intent_data:{metadata:{invoice_id:inv.id,app:'gg-billing'}},
 });
 return Response.redirect(session.url,303);
}

export async function stripeConnected(env){return !!(await getSecret(env,KEY).catch(()=>null));}
// Hosted Checkout for a one-off amount (used for quote deposits). Confirmed only by the signed webhook.
// saveCard: the client agreed to keep the card on file for automatic payments. Stripe stores the card; we keep only
// Stripe's customer and payment-method ids plus brand/last 4.
export async function createCheckout(env,{amount,name,metadata,successUrl,cancelUrl,email,saveCard=false,stripeCustomerId=null}){
 const s=await getSecret(env,KEY);
 if(!s)throw httpError(400,'Online payment isn’t available yet');
 const meta={...metadata,app:'gg-billing',...(saveCard?{autopay:'1'}:{})};
 const validEmail=email&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)?email:null;
 const session=await stripe(s.secretKey,'POST','checkout/sessions',{
  mode:'payment',success_url:successUrl,cancel_url:cancelUrl,
  ...(stripeCustomerId?{customer:stripeCustomerId}:{customer_email:validEmail,...(saveCard?{customer_creation:'always'}:{})}),
  line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:amount,product_data:{name:String(name).slice(0,250)}}}],
  metadata:meta,payment_intent_data:{metadata:meta,...(saveCard?{setup_future_usage:'off_session'}:{})}});
 return session.url;
}
// Records an online deposit exactly once. If the job is already invoiced, it's applied to that invoice now;
// otherwise the database applies it automatically when the invoice is created.
export async function recordDeposit(env,quoteId,amount,externalId){
 const db=env.DB;
 const ins=await db.prepare("INSERT OR IGNORE INTO quote_deposits(id,quote_id,amount_cents,provider,external_id) SELECT ?,q.id,?,'stripe',? FROM quotes q WHERE q.id=?").bind('dep:'+externalId,amount,externalId,quoteId).run();
 if(!ins.meta.changes)return false;
 const inv=await db.prepare('SELECT i.id,i.status FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.quote_id=? ORDER BY i.created_at LIMIT 1').bind(quoteId).first();
 if(inv){
  await db.batch([
   db.prepare("INSERT OR IGNORE INTO payments(id,invoice_id,amount_cents,provider,external_id,reference) VALUES (?,?,?,'stripe',?,'Deposit')").bind('deposit:dep:'+externalId,inv.id,amount,externalId),
   db.prepare('UPDATE quote_deposits SET applied_invoice_id=? WHERE id=?').bind(inv.id,'dep:'+externalId),
   db.prepare("UPDATE invoices SET status=CASE WHEN (SELECT sum(p.amount_cents) FROM payments p WHERE p.invoice_id=invoices.id)>=total_cents THEN 'paid' ELSE 'partial' END WHERE id=? AND status IN ('sent','partial','paid')").bind(inv.id),
  ]);
 }
 await db.prepare("INSERT INTO quote_events(quote_id,kind,detail,actor) VALUES (?,'deposit_paid',?,'customer')").bind(quoteId,money(amount)).run();
 const q=await db.prepare('SELECT c.name FROM quotes q JOIN customers c ON c.id=q.customer_id WHERE q.id=?').bind(quoteId).first();
 await notify(env,{kind:'deposit',title:(q?.name||'A client')+' paid a '+money(amount)+' deposit',link:'#/quotes/'+encodeURIComponent(quoteId),dedupeKey:'deposit:'+externalId});
 return true;
}

// Records a card payment exactly once (payment intent id is unique) and updates invoice status from the ledger.
// tip is extra on top of the invoice; it's kept separately so the invoice balance stays right.
export async function recordStripePayment(db,invoiceId,amount,externalId,tip=0){
 const [ins]=await db.batch([
  db.prepare("INSERT OR IGNORE INTO payments(id,invoice_id,amount_cents,tip_cents,provider,external_id) SELECT ?,i.id,?,?,'stripe',? FROM invoices i WHERE i.id=?").bind('stripe:'+externalId,amount,tip,externalId,invoiceId),
  db.prepare("UPDATE invoices SET status=CASE WHEN (SELECT sum(p.amount_cents) FROM payments p WHERE p.invoice_id=invoices.id)>=total_cents THEN 'paid' ELSE 'partial' END WHERE id=? AND status IN ('sent','partial','paid') AND EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id=invoices.id)").bind(invoiceId),
 ]);
 return ins.meta.changes>0;
}

export async function stripeWebhook(request,env){
 const s=await getSecret(env,KEY).catch(()=>null);
 if(!s)return new Response('Not configured',{status:400});
 const payload=await request.text(),header=request.headers.get('Stripe-Signature')||'';
 const parts=Object.groupBy?Object.groupBy(header.split(','),p=>p.split('=')[0]):header.split(',').reduce((a,p)=>((a[p.split('=')[0]]??=[]).push(p),a),{});
 const t=parts.t?.[0]?.slice(2),sigs=(parts.v1||[]).map(p=>p.slice(3));
 if(!t||!sigs.length||Math.abs(Date.now()/1000-Number(t))>300)return new Response('Bad signature',{status:400});
 const expected=await hmacHex(s.webhookSecret,t+'.'+payload);
 if(!sigs.some(v=>safeEqual(v,expected)))return new Response('Bad signature',{status:400});
 const event=JSON.parse(payload),obj=event.data?.object||{};
 if((event.type==='checkout.session.completed'&&obj.payment_status==='paid')||event.type==='checkout.session.async_payment_succeeded'){
  const ref=obj.payment_intent||obj.id;
  if(obj.metadata?.kind==='deposit'&&obj.metadata?.quote_id){
   if(Number.isSafeInteger(obj.amount_total)&&obj.amount_total>0&&await recordDeposit(env,obj.metadata.quote_id,obj.amount_total,ref))await audit(env.DB,null,'payment.deposit',obj.metadata.quote_id+' '+obj.amount_total);
   return new Response(JSON.stringify({received:true}),{headers:{'Content-Type':'application/json'}});
  }
  let invoiceId=obj.metadata?.invoice_id;
  if(!invoiceId&&obj.payment_link)invoiceId=(await env.DB.prepare('SELECT id FROM invoices WHERE stripe_link_id=?').bind(obj.payment_link).first())?.id;
  if(invoiceId&&Number.isSafeInteger(obj.amount_total)&&obj.amount_total>0){
   const tip=Math.min(Math.max(0,parseInt(obj.metadata?.tip_cents||'0',10)||0),obj.amount_total-1);
   if(await recordStripePayment(env.DB,invoiceId,obj.amount_total-tip,ref,tip)){
    await audit(env.DB,null,'payment.stripe',invoiceId+' '+obj.amount_total+(tip?' incl. tip '+tip:''));
    const c=await env.DB.prepare('SELECT c.name FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.id=?').bind(invoiceId).first();
    await notify(env,{kind:'payment',title:(c?.name||'A client')+' paid '+money(obj.amount_total-tip)+' by card'+(tip?' + '+money(tip)+' tip':''),link:'#/invoices/'+encodeURIComponent(invoiceId),dedupeKey:'pay:'+ref});
   }
  }
 }
 // Card saved for automatic payments (the client ticked the authorization box at checkout).
 if(event.type==='checkout.session.completed'&&obj.metadata?.autopay==='1'&&obj.metadata?.invoice_id){
  const {saveAutopayCard}=await import('./payments.js');await saveAutopayCard(env,obj).catch(e=>console.error('autopay save',e));
 }
 // Automatic (off-session) charges are confirmed here; checkout payments were recorded above.
 if(event.type==='payment_intent.succeeded'&&obj.metadata?.kind==='autopay'&&obj.metadata?.invoice_id&&Number.isSafeInteger(obj.amount_received)){
  if(await recordStripePayment(env.DB,obj.metadata.invoice_id,obj.amount_received,obj.id))await notify(env,{kind:'payment',title:'Automatic payment of '+money(obj.amount_received)+' received',link:'#/invoices/'+encodeURIComponent(obj.metadata.invoice_id),dedupeKey:'pay:'+obj.id});
 }
 if(event.type==='payment_intent.payment_failed'||event.type==='checkout.session.async_payment_failed'){
  const invoiceId=obj.metadata?.invoice_id;
  if(invoiceId){const {recordPaymentFailure}=await import('./payments.js');await recordPaymentFailure(env,{invoiceId,amount:obj.amount||obj.amount_total||null,reason:obj.last_payment_error?.message||'The payment didn’t go through',externalId:event.id||obj.id});}
 }
 // Refunds made in Stripe are recorded against the payment (the invoice itself isn't reopened).
 if(event.type==='charge.refunded'&&obj.payment_intent&&Number.isSafeInteger(obj.amount_refunded)){
  const p=await env.DB.prepare('SELECT id,invoice_id,amount_cents,tip_cents FROM payments WHERE external_id=?').bind(obj.payment_intent).first();
  if(p){
   const refunded=Math.min(obj.amount_refunded,p.amount_cents+p.tip_cents);
   const r=await env.DB.prepare('UPDATE payments SET refunded_cents=? WHERE id=? AND refunded_cents<>?').bind(refunded,p.id,refunded).run();
   if(r.meta.changes){await audit(env.DB,null,'payment.refunded',p.invoice_id+' '+refunded);await notify(env,{kind:'refund',title:'Refund of '+money(refunded)+' recorded from Stripe',link:'#/invoices/'+encodeURIComponent(p.invoice_id),dedupeKey:'refund:'+obj.id+':'+refunded});}
  }
 }
 return new Response(JSON.stringify({received:true}),{headers:{'Content-Type':'application/json'}});
}

// One-time upgrade for connections made before refunds were tracked: add the refund event to our webhook.
export async function stripeMaintenance(env){
 const s=await getSecret(env,KEY).catch(()=>null);
 if(!s?.webhookId||s.webhookVersion>=3)return;
 await stripe(s.secretKey,'POST','webhook_endpoints/'+s.webhookId,{enabled_events:WEBHOOK_EVENTS});
 await setSecret(env,KEY,{...s,webhookVersion:3});
}
