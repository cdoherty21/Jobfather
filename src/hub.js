// Customer Hub: a private, Garbage Gladiators-branded page per client, opened from a secure link.
// Clients can review and approve quotes (with an electronic signature), pick optional add-ons, decline or ask
// for changes, pay deposits and invoices online, see upcoming appointments and request new work.
// Links expire and can be revoked; only a hash of each link's token is stored.
import {num} from './numbers.js';
import {randomToken,sha256,escapeHtml as e} from './security.js';
import {audit} from './auth.js';
import {getCompany,brandLogo,brandStyle,venmoUrl} from './documents.js';
import {customerOrigin,stripeConnected,createCheckout} from './stripe.js';
import {notify} from './notify.js';
import {getPlain,setPlain} from './settings.js';
import {sendEmail,emailStatus,documentEmail,validEmail} from './email.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const LINK_DAYS=90,QUOTE_VALID_DAYS=30;
const money=c=>'$'+((c||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const lineTotal=i=>Math.round(i.quantity*i.unit_price_cents);
const sqlNow=()=>new Date().toISOString().replace('T',' ').slice(0,19);
const toDate=s=>s?new Date(/Z$|[+-]\d\d:?\d\d$/.test(s)?s:String(s).replace(' ','T')+'Z'):null;
const fmtDate=s=>{const d=toDate(s);return d?d.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'America/New_York'}):'';};
const enc=encodeURIComponent;
export const hubOrigin=(env,origin)=>customerOrigin(env)||origin;

// ---------- Settings ----------
const HUB_DEFAULTS={autoCreateJob:true,requireSignature:true,allowRequests:true,allowTips:true};
export async function getHubSettings(env){return {...HUB_DEFAULTS,...(await getPlain(env,'hub')||{})};}
export async function saveHubSettings(env,user,body){
 const cur=await getHubSettings(env),out={...cur};
 for(const k of Object.keys(HUB_DEFAULTS))if(k in (body||{}))out[k]=!!body[k];
 await setPlain(env,'hub',out);await audit(env.DB,user.id,'hub.settings','');return out;
}

// ---------- Links ----------
export async function createHubLink(env,user,customerId,origin){
 const c=await env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(customerId).first();
 if(!c)throw httpError(404,'Client not found');
 const token=randomToken(32),id=crypto.randomUUID();
 const expires=new Date(Date.now()+LINK_DAYS*86400000).toISOString().replace('T',' ').slice(0,19);
 await env.DB.prepare('INSERT INTO hub_links(id,customer_id,token_hash,created_by,expires_at) VALUES (?,?,?,?,?)').bind(id,customerId,await sha256(token),user?.id||null,expires).run();
 return {url:hubOrigin(env,origin)+'/hub/'+token,expiresAt:expires};
}
export async function hubLinkStatus(env,customerId){
 const r=await env.DB.prepare("SELECT count(*) n,max(last_used_at) last_used,max(expires_at) expires FROM hub_links WHERE customer_id=? AND revoked_at IS NULL AND expires_at>datetime('now')").bind(customerId).first();
 return {activeLinks:r.n,lastOpened:r.last_used,expiresAt:r.expires};
}
export async function revokeHubLinks(env,user,customerId){
 const r=await env.DB.prepare("UPDATE hub_links SET revoked_at=datetime('now') WHERE customer_id=? AND revoked_at IS NULL").bind(customerId).run();
 await audit(env.DB,user.id,'hub.links_revoked',customerId+' ('+r.meta.changes+')');
 return {revoked:r.meta.changes};
}
async function resolve(env,token){
 if(!/^[A-Za-z0-9_-]{40,64}$/.test(token))return null;
 const l=await env.DB.prepare("SELECT l.id,l.customer_id,l.last_used_at,c.name,c.email,c.phone FROM hub_links l JOIN customers c ON c.id=l.customer_id WHERE l.token_hash=? AND l.revoked_at IS NULL AND l.expires_at>datetime('now')").bind(await sha256(token)).first();
 if(l&&(!l.last_used_at||toDate(l.last_used_at)<Date.now()-3600000))await env.DB.prepare("UPDATE hub_links SET last_used_at=datetime('now') WHERE id=?").bind(l.id).run();
 return l;
}

// ---------- Quote history ----------
export const quoteEvent=(env,quoteId,kind,detail=null,actor=null)=>env.DB.prepare('INSERT INTO quote_events(quote_id,kind,detail,actor) VALUES (?,?,?,?)').bind(quoteId,kind,detail==null?null:String(detail).slice(0,500),actor).run();
export async function quoteActivity(env,quoteId){
 const [events,signatures,revisions,deposits]=await Promise.all([
  env.DB.prepare('SELECT e.kind,e.detail,e.actor,e.created_at,u.name user_name,u.username FROM quote_events e LEFT JOIN users u ON u.id=e.actor WHERE e.quote_id=? ORDER BY e.id DESC LIMIT 100').bind(quoteId).all(),
  env.DB.prepare('SELECT id,version,signer_name,signed_at,ip,user_agent,total_cents,deposit_cents,items,terms,document_hash FROM quote_signatures WHERE quote_id=? ORDER BY signed_at DESC').bind(quoteId).all(),
  env.DB.prepare('SELECT version,snapshot,created_at FROM quote_revisions WHERE quote_id=? ORDER BY version DESC').bind(quoteId).all(),
  env.DB.prepare('SELECT amount_cents,created_at,applied_invoice_id FROM quote_deposits WHERE quote_id=? ORDER BY created_at').bind(quoteId).all(),
 ]);
 return {events:events.results,signatures:signatures.results.map(s=>({...s,items:JSON.parse(s.items)})),revisions:revisions.results.map(r=>({...r,snapshot:JSON.parse(r.snapshot)})),deposits:deposits.results,
  depositPaidCents:deposits.results.reduce((n,d)=>n+d.amount_cents,0)};
}
async function quoteItems(env,quoteId){return (await env.DB.prepare('SELECT * FROM quote_line_items WHERE quote_id=? ORDER BY position,created_at,id').bind(quoteId).all()).results;}

// Staff: put a sent/declined quote back into draft for changes, keeping the version the client saw.
export async function reviseQuote(env,user,quoteId){
 const q=await env.DB.prepare('SELECT * FROM quotes WHERE id=?').bind(quoteId).first();
 if(!q)throw httpError(404,'Quote not found');
 if(!['sent','declined','expired'].includes(q.status))throw httpError(409,'Only sent, declined or expired quotes can be revised');
 const items=await quoteItems(env,quoteId);
 const snap={status:q.status,total_cents:q.total_cents,deposit_cents:q.deposit_cents,message:q.message,sent_at:q.sent_at,client_note:q.client_note,items:items.map(i=>({description:i.description,quantity:i.quantity,unit_price_cents:i.unit_price_cents,optional:i.optional,selected:i.selected}))};
 const r=await env.DB.batch([
  env.DB.prepare('INSERT OR IGNORE INTO quote_revisions(id,quote_id,version,snapshot) VALUES (?,?,?,?)').bind(crypto.randomUUID(),q.id,q.version,JSON.stringify(snap)),
  env.DB.prepare("UPDATE quotes SET status='draft',version=version+1,viewed_at=NULL,responded_at=NULL,changes_requested=0 WHERE id=? AND status=?").bind(q.id,q.status),
 ]);
 if(!r[1].meta.changes)throw httpError(409,'Quote changed; reload and try again');
 await quoteEvent(env,q.id,'revised','Version '+(q.version+1)+' started',user.id);
 return {version:q.version+1};
}

// Staff: send (or re-send) a quote. Creates a secure client link and delivers it by text and/or email.
// Channels that aren't set up are reported, never faked. With no channel, the link is returned to share manually.
export async function sendQuote(env,user,origin,quoteId,{sms=false,email=false,message}={}){
 // Drafts are recalculated first so sales tax and percentage deposits are current.
 {const {workflow}=await import('./workflows.js');await workflow(env.DB,'quote-recalculate',{id:quoteId}).catch(()=>{});}
 const q=await env.DB.prepare('SELECT q.*,c.name,c.email,c.phone,c.phone_e164 FROM quotes q JOIN customers c ON c.id=q.customer_id WHERE q.id=?').bind(quoteId).first();
 if(!q)throw httpError(404,'Quote not found');
 if(!['draft','sent'].includes(q.status))throw httpError(409,'Only draft or sent quotes can be sent. Revise it first.');
 if(q.total_cents<=0)throw httpError(400,'Add a price before sending the quote');
 if(q.deposit_cents>q.total_cents)throw httpError(400,'The deposit is more than the quote total');
 if(message!=null&&(typeof message!=='string'||message.length>1000))throw httpError(400,'Message is limited to 1,000 characters');
 const validUntil=new Date(Date.now()+QUOTE_VALID_DAYS*86400000).toISOString().replace('T',' ').slice(0,19);
 const r=await env.DB.prepare("UPDATE quotes SET status='sent',sent_at=datetime('now'),valid_until=?,message=coalesce(?,message),changes_requested=0 WHERE id=? AND status IN ('draft','sent')").bind(validUntil,message?.trim()||null,q.id).run();
 if(!r.meta.changes)throw httpError(409,'Quote changed; reload and try again');
 const link=await createHubLink(env,user,q.customer_id,origin);
 const url=link.url+'/quotes/'+enc(q.id);
 const co=await getCompany(env),first=String(q.name||'').split(/\s+/)[0]||'there';
 const results={};
 if(sms){
  try{
   const {enqueue,processOutbox}=await import('./comms/messaging.js');
   const body=`Hi ${first}, here’s your ${co.name} quote #${num(q)} for ${money(q.total_cents)}. Review and approve it here: ${url}`;
   // Same key the "Quote delivery" automation uses, so the client never gets the quote twice.
   const qd=await enqueue(env,{to:q.phone_e164||q.phone,body,category:'manual',userId:user.id,customerId:q.customer_id,dedupeKey:'quote_delivery:'+q.id+':v'+q.version});
   if(qd.skipped)results.sms={ok:false,reason:qd.skipped==='Invalid phone number'?'The client has no valid mobile number':qd.skipped};
   else if(qd.duplicate)results.sms={ok:false,reason:'This version was already texted'};
   else{const [o]=await processOutbox(env,{ids:[qd.id]});results.sms=o?.status==='sent'?{ok:true}:{ok:false,reason:o?.reason||'Not sent'};}
  }catch(x){results.sms={ok:false,reason:x.message};}
 }
 if(email){
  try{
   if(!validEmail(q.email))throw new Error('The client has no valid email address');
   const msg=documentEmail({company:co.name,logoUrl:hubOrigin(env,origin)+brandLogo(co),heading:'Your quote from '+co.name,
    intro:`Hi ${first},\n\n${message?.trim()||q.message||'Thanks for reaching out! Your quote is ready.'}\n\nQuote #${num(q)}: ${money(q.total_cents)}${q.deposit_cents?' (deposit '+money(q.deposit_cents)+')':''}. You can review it, choose add-ons and approve it online.`,
    buttonLabel:'View & approve quote',url,footer:[co.name,co.phone,co.website].filter(Boolean).join(' · ')});
   await sendEmail(env,{to:q.email,subject:'Your quote from '+co.name+' (#'+num(q)+')',fromName:co.name,replyTo:validEmail(co.email)?co.email:null,...msg,log:{customerId:q.customer_id,kind:'quote',userId:user?.id}});
   results.email={ok:true};
  }catch(x){results.email={ok:false,reason:x.message};}
 }
 const how=[results.sms?.ok?'text':null,results.email?.ok?'email':null].filter(Boolean);
 await quoteEvent(env,q.id,'sent',how.length?'Sent by '+how.join(' and '):'Link created to share manually',user.id);
 await audit(env.DB,user.id,'quote.sent',q.id+(how.length?' via '+how.join('+'):''));
 return {url,expiresAt:link.expiresAt,results};
}
export async function deliveryOptions(env){
 const [mail,phone]=await Promise.all([emailStatus(env),(async()=>{try{const {getConfig,getCreds}=await import('./comms/core.js');const {textingState}=await import('./comms/setup.js');return textingState(await getConfig(env),await getCreds(env));}catch(x){return {ready:false,reason:x.message};}})()]);
 return {email:mail,sms:{ready:!!phone.ready,reason:phone.ready?null:phone.reason}};
}

// ---------- Public pages ----------
const CSP="default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'self' https://checkout.stripe.com https://buy.stripe.com; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
function page(co,title,body,{status=200,token=null}={}){
 const nav=token?`<nav class="hub-nav"><a href="/hub/${e(token)}">Overview</a><a href="/hub/${e(token)}#quotes">Quotes</a><a href="/hub/${e(token)}#invoices">Invoices</a><a href="/hub/${e(token)}#request">Request work</a></nav>`:'';
 const contact=[co.phone?`<a href="tel:${e(co.phone.replace(/[^+0-9]/g,''))}">${e(co.phone)}</a>`:'',co.email?`<a href="mailto:${e(co.email)}">${e(co.email)}</a>`:'',co.website?e(co.website):''].filter(Boolean).join(' · ');
 return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e(title)} · ${e(co.name)}</title><link rel="icon" href="/gg-favicon.ico"><link rel="apple-touch-icon" href="/gg-touch-icon.png"><link rel="stylesheet" href="/style.css"><script src="/hub.js" defer></script>${brandStyle(co)}</head>
<body class="hub-body"><header class="hub-head"><a class="hub-brand" href="${token?'/hub/'+e(token):'#'}"><img src="${e(brandLogo(co))}" alt="" width="44" height="44"><span><strong>${e(co.name)}</strong><small>${e(co.tagline||'')}</small></span></a>${nav}</header>
<main class="hub-main">${body}</main><footer class="hub-foot">${contact}</footer></body></html>`,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex','Content-Security-Policy':CSP}});
}
const notice=(kind,text)=>`<div class="hub-notice ${kind}">${e(text)}</div>`;
const statusLabel={sent:['Awaiting your approval','amber'],approved:['Approved','green'],declined:['Declined','gray'],expired:['Expired','gray'],draft:['Being updated','gray']};
const invLabel={sent:['Payment due','amber'],partial:['Partially paid','blue'],paid:['Paid','green']};
const pill=([t,c])=>`<span class="badge b-${c}">${e(t)}</span>`;
const expired=q=>q.status==='sent'&&q.valid_until&&toDate(q.valid_until)<Date.now();

async function invalid(env){const co=await getCompany(env);return page(co,'Link expired',`<section class="hub-card"><h1>This link has expired</h1><p class="muted">For your security, client links expire. Please contact us and we’ll send you a new one.</p></section>`,{status:404});}

export async function hubRequest(request,env,url){
 const parts=url.pathname.split('/').filter(Boolean).map(p=>{try{return decodeURIComponent(p);}catch{return '';}});
 const token=parts[1],method=request.method;
 const link=await resolve(env,token);
 if(!link)return invalid(env);
 if(method==='POST'&&request.headers.get('Origin')!==url.origin)return new Response('Forbidden',{status:403});
 const form=method==='POST'?await request.formData().catch(()=>new FormData()):null;
 const [section,id,action]=parts.slice(2);
 if(!section&&method==='GET')return overview(env,link,token,url);
 if(section==='quotes'&&id){
  const q=await env.DB.prepare('SELECT q.*,p.address FROM quotes q LEFT JOIN properties p ON p.id=q.property_id WHERE q.id=? AND q.customer_id=?').bind(id,link.customer_id).first();
  if(!q||q.status==='draft'&&!q.sent_at)return invalid(env);
  if(!action&&method==='GET')return quotePage(env,link,token,q,url);
  if(method==='POST'&&action==='approve')return approveQuote(env,request,link,token,q,form,url);
  if(method==='POST'&&action==='decline')return respond(env,link,token,q,form,'declined');
  if(method==='POST'&&action==='changes')return respond(env,link,token,q,form,'changes');
  if(method==='POST'&&action==='deposit')return depositCheckout(env,link,token,q,url);
 }
 if(section==='invoices'&&id){
  const inv=await env.DB.prepare("SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.title job_title,j.scheduled_start,p.address FROM invoices i JOIN jobs j ON j.id=i.job_id LEFT JOIN properties p ON p.id=j.property_id WHERE i.id=? AND j.customer_id=? AND i.status IN ('sent','partial','paid')").bind(id,link.customer_id).first();
  if(!inv)return invalid(env);
  if(!action&&method==='GET')return invoicePage(env,link,token,inv,url);
  if(action==='pay'&&method==='POST')return invoiceCheckout(env,link,token,inv,form,url);
 }
 // Online booking.
 if(section==='book'&&method==='GET')return bookPage(env,link,token,url);
 if(section==='book'&&method==='POST')return bookSubmit(env,link,token,form,url);
 // A job photo the business shared with this client.
 if(section==='photos'&&id&&method==='GET'){
  const ph=await env.DB.prepare('SELECT p.content_type,p.storage,p.data,p.id,p.drive_id FROM job_photos p JOIN jobs j ON j.id=p.job_id WHERE p.id=? AND j.customer_id=? AND p.shared=1').bind(id,link.customer_id).first();
  if(!ph)return new Response('Not found',{status:404});
  let body=ph.drive_id?await (await import('./drive.js')).download(env,ph.drive_id).catch(()=>null):ph.storage==='r2'?(await env.PHOTOS?.get('jobs/'+ph.id))?.body:new Uint8Array(ph.data);
  if(!body)return new Response('Not found',{status:404});
  return new Response(body,{headers:{'Content-Type':ph.content_type,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}});
 }
 // Printable receipt for one of this client's payments.
 if(section==='receipts'&&id&&method==='GET'){const {receiptDocument}=await import('./payments.js');return receiptDocument(env,id,{forCustomerId:link.customer_id});}
 if(section==='request'&&method==='POST')return newRequest(env,link,token,form,url);
 return invalid(env);
}

async function overview(env,link,token,url){
 const co=await getCompany(env),settings=await getHubSettings(env);
 const [quotes,invoices,visits]=await Promise.all([
  env.DB.prepare("SELECT id,number,status,total_cents,sent_at,valid_until,created_at FROM quotes WHERE customer_id=? AND status IN ('sent','approved','declined','expired') ORDER BY coalesce(sent_at,created_at) DESC LIMIT 20").bind(link.customer_id).all(),
  env.DB.prepare("SELECT i.id,i.number,i.status,i.total_cents,i.created_at,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.title FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=? AND i.status IN ('sent','partial','paid') ORDER BY i.created_at DESC LIMIT 20").bind(link.customer_id).all(),
  env.DB.prepare("SELECT j.title,j.scheduled_start,j.scheduled_end,j.all_day,p.address FROM jobs j LEFT JOIN properties p ON p.id=j.property_id WHERE j.customer_id=? AND j.status IN ('scheduled','in_progress') AND coalesce(j.scheduled_end,j.scheduled_start)>=? ORDER BY j.scheduled_start LIMIT 10").bind(link.customer_id,new Date(Date.now()-86400000).toISOString()).all(),
 ]);
 const first=String(link.name||'').split(/\s+/)[0];
 let body='';
 const flash=url.searchParams.get('sent')==='1'?notice('ok','Thanks! Your request was sent. We’ll be in touch shortly.'):url.searchParams.get('pay')==='unavailable'?notice('warn','Online payment isn’t available right now. Please contact us to pay.'):'';
 body+=`${flash}<section class="hub-hero"><h1>Hi ${e(first||'there')}</h1><p class="muted">Here you can review quotes, see upcoming appointments and pay invoices from ${e(co.name)}.</p></section>`;
 const fmtVisit=v=>{const d=toDate(v.scheduled_start);if(!d)return '';const date=d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:v.all_day?'UTC':'America/New_York'});return v.all_day?date:date+' at '+d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/New_York'});};
 body+=`<section class="hub-card"><h2>Upcoming appointments</h2>${visits.results.length?`<ul class="hub-list">${visits.results.map(v=>`<li><div><strong>${e(fmtVisit(v))}</strong><small>${e(v.title)}${v.address?' · '+e(v.address):''}</small></div></li>`).join('')}</ul>`:'<p class="muted">No upcoming appointments.</p>'}</section>`;
 body+=`<section class="hub-card" id="quotes"><h2>Quotes</h2>${quotes.results.length?`<ul class="hub-list">${quotes.results.map(q=>`<li><a href="/hub/${e(token)}/quotes/${enc(q.id)}"><div><strong>Quote #${e(num(q))}</strong><small>${e(fmtDate(q.sent_at||q.created_at))}</small></div><div class="hub-right"><span class="mono">${money(q.total_cents)}</span>${pill(expired(q)?statusLabel.expired:statusLabel[q.status]||[q.status,'gray'])}</div></a></li>`).join('')}</ul>`:'<p class="muted">No quotes yet.</p>'}</section>`;
 const payable=await stripeConnected(env);
 body+=`<section class="hub-card" id="invoices"><h2>Invoices</h2>${invoices.results.length?`<ul class="hub-list">${invoices.results.map(i=>{const bal=i.total_cents-i.paid_cents;return `<li><a href="/hub/${e(token)}/invoices/${enc(i.id)}"><div><strong>Invoice #${e(num(i))}</strong><small>${e(i.title)} · ${e(fmtDate(i.created_at))}</small></div><div class="hub-right"><span class="mono">${money(bal>0?bal:i.total_cents)}</span>${pill(invLabel[i.status]||[i.status,'gray'])}${bal>0&&payable?'<span class="btn primary sm">Pay</span>':''}</div></a></li>`;}).join('')}</ul>`:'<p class="muted">No invoices yet.</p>'}${invoices.results.some(i=>i.total_cents>i.paid_cents)&&!payable?'<p class="muted small">To pay, please contact us.</p>':''}</section>`;
 const {bookingSettings}=await import('./booking.js');const bk=await bookingSettings(env);
 if(bk.enabled&&bk.services.length)body+=`<section class="hub-card" id="book"><h2>Book a visit</h2><p class="muted">Pick a service and a time that suits you.</p><ul class="hub-list">${bk.services.map(x=>`<li><a href="/hub/${e(token)}/book?service=${enc(x.id)}"><div><strong>${e(x.name)}</strong><small>${x.mode==='estimate'?'Free estimate visit':'About '+(x.durationMinutes>=60?Math.round(x.durationMinutes/6)/10+' hours':x.durationMinutes+' minutes')}${x.note?' · '+e(x.note):''}</small></div><span class="pill blue">Choose a time</span></a></li>`).join('')}</ul></section>`;
 const photos=(await env.DB.prepare("SELECT p.id,p.kind,p.caption,j.title FROM job_photos p JOIN jobs j ON j.id=p.job_id WHERE j.customer_id=? AND p.shared=1 ORDER BY p.created_at DESC LIMIT 24").bind(link.customer_id).all()).results;
 if(photos.length)body+=`<section class="hub-card" id="photos"><h2>Photos from your jobs</h2><div class="hub-photos">${photos.map(p=>`<a href="/hub/${e(token)}/photos/${enc(p.id)}" target="_blank" rel="noopener"><img src="/hub/${e(token)}/photos/${enc(p.id)}" alt="${e((p.kind==='before'?'Before':p.kind==='after'?'After':'Photo')+' · '+p.title)}" loading="lazy"><small>${e(p.kind==='before'?'Before':p.kind==='after'?'After':'')} ${e(p.title)}</small></a>`).join('')}</div></section>`;
 if(settings.allowRequests)body+=`<section class="hub-card" id="request"><h2>Request more work</h2><form method="post" action="/hub/${e(token)}/request" class="hub-form"><label for="desc">What do you need removed?</label><textarea id="desc" name="description" required maxlength="2000" rows="4" placeholder="Items, rough volume, stairs or access notes, preferred dates…"></textarea><button class="btn primary" type="submit">Send request</button></form></section>`;
 return page(co,'Your account',body,{token});
}

async function quotePage(env,link,token,q,url){
 const co=await getCompany(env),items=await quoteItems(env,q.id);
 // View tracking: the first view notifies the team; every view is timestamped in the history.
 if(q.status==='sent'){
  if(!q.viewed_at){
   const r=await env.DB.prepare("UPDATE quotes SET viewed_at=datetime('now') WHERE id=? AND viewed_at IS NULL").bind(q.id).run();
   if(r.meta.changes){await quoteEvent(env,q.id,'viewed','First viewed by the client','customer');await notify(env,{kind:'quote_viewed',title:link.name+' viewed quote #'+num(q),link:'#/quotes/'+enc(q.id),dedupeKey:'viewed:'+q.id+':'+q.version});}
  }
 }
 const activity=await quoteActivity(env,q.id);
 const sig=activity.signatures.find(s=>s.version===q.version);
 const isOpen=q.status==='sent'&&!expired(q);
 const required=items.filter(i=>!i.optional),optional=items.filter(i=>i.optional);
 const flash=url.searchParams.get('approved')==='1'?notice('ok','Thank you! Your quote is approved. We’ll contact you to schedule.')
  :url.searchParams.get('deposit')==='paid'?notice('ok','Thank you! Your deposit payment is processing. It will show here shortly.')
  :url.searchParams.get('deposit')==='cancelled'?notice('warn','Deposit payment was cancelled. You can pay it below whenever you’re ready.')
  :url.searchParams.get('done')==='changes'?notice('ok','Thanks — we got your note and will send an updated quote.')
  :url.searchParams.get('done')==='declined'?notice('ok','Thanks for letting us know.')
  :url.searchParams.get('error')?notice('warn',url.searchParams.get('error').slice(0,200)):'';
 const row=(i,check)=>`<tr${i.optional?' class="hub-opt"':''}><td>${check}<span>${e(i.description)}</span>${i.optional?'<small class="tag">Optional</small>':''}</td><td class="num">${e(String(i.quantity))}</td><td class="num">${money(i.unit_price_cents)}</td><td class="num" data-line="${lineTotal(i)}">${money(lineTotal(i))}</td></tr>`;
 const checkbox=i=>isOpen?`<input type="checkbox" name="item" value="${e(i.id)}" form="approve-form" data-amount="${lineTotal(i)}" data-taxable="${i.taxable?1:0}"${i.selected?' checked':''} aria-label="Include ${e(i.description)}"> `:'';
 const rows=items.length?required.map(i=>row(i,'')).join('')+optional.filter(i=>isOpen||i.selected).map(i=>row(i,checkbox(i))).join('')
  :`<tr><td>${e(co.defaultServiceName||"Services")}</td><td class="num">1</td><td class="num">${money(q.total_cents)}</td><td class="num">${money(q.total_cents)}</td></tr>`;
 const base=required.reduce((n,i)=>n+lineTotal(i),0),taxBase=required.filter(i=>i.taxable).reduce((n,i)=>n+lineTotal(i),0);
 const status=expired(q)?statusLabel.expired:statusLabel[q.status]||[q.status,'gray'];
 let body=`${flash}<p><a class="hub-back" href="/hub/${e(token)}">← Back to your account</a></p><section class="hub-card"><div class="hub-title"><div><h1>Quote #${e(num(q))}</h1><p class="muted">${e(fmtDate(q.sent_at||q.created_at))}${q.address?' · '+e(q.address):''}</p></div>${pill(status)}</div>`;
 if(q.message)body+=`<p class="hub-message">${e(q.message)}</p>`;
 body+=`<div class="table-wrap"><table class="hub-table"><thead><tr><th>Service</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th></tr></thead><tbody>${rows}</tbody></table></div>`;
 body+=`<dl class="pay-lines">${q.tax_cents?`<div><dt>Subtotal</dt><dd class="mono" id="hub-sub">${money(q.total_cents-q.tax_cents)}</dd></div><div><dt>Sales tax</dt><dd class="mono" id="hub-tax">${money(q.tax_cents)}</dd></div>`:''}<div class="grand"><dt>Total</dt><dd class="mono" id="hub-total" data-base="${items.length?base:q.total_cents-q.tax_cents}" data-taxbase="${items.length?taxBase:q.total_cents-q.tax_cents}" data-rate="${q.tax_rate_bps||0}">${money(q.total_cents)}</dd></div>${q.deposit_cents?`<div><dt>Deposit due on approval</dt><dd class="mono">${money(q.deposit_cents)}</dd></div>`:''}${activity.depositPaidCents?`<div><dt>Deposit paid</dt><dd class="mono">${money(activity.depositPaidCents)}</dd></div>`:''}</dl>`;
 if(isOpen&&optional.length)body+=`<p class="muted small">Tick any optional add-ons you’d like included. The total updates as you choose.</p>`;
 if(q.valid_until&&q.status==='sent')body+=`<p class="muted small">${expired(q)?'This quote expired on ':'Valid until '}${e(fmtDate(q.valid_until))}.</p>`;
 body+=`</section>`;
 if(isOpen){
  body+=`<section class="hub-card"><h2>Approve this quote</h2><form method="post" action="/hub/${e(token)}/quotes/${enc(q.id)}/approve" id="approve-form" class="hub-form">
<label for="signer">Type your full name to sign</label><input id="signer" name="signer" required maxlength="100" autocomplete="name" value="${e(link.name||'')}">
<label class="hub-check"><input type="checkbox" name="agree" value="1" required> <span>I approve this quote and agree to the terms below. Typing my name counts as my electronic signature.</span></label>
${co.quoteTerms?`<details class="hub-terms"><summary>Terms</summary><p>${e(co.quoteTerms)}</p></details>`:''}
<button class="btn primary pay-btn" type="submit">${q.deposit_cents&&await stripeConnected(env)?'Approve and pay '+money(q.deposit_cents)+' deposit':'Approve quote'}</button></form></section>`;
  body+=`<section class="hub-card hub-secondary"><details><summary>Need changes?</summary><form method="post" action="/hub/${e(token)}/quotes/${enc(q.id)}/changes" class="hub-form"><label for="chg">What would you like changed?</label><textarea id="chg" name="note" required maxlength="1000" rows="3"></textarea><button class="btn" type="submit">Request changes</button></form></details>
<details><summary>Decline this quote</summary><form method="post" action="/hub/${e(token)}/quotes/${enc(q.id)}/decline" class="hub-form"><label for="why">Anything we should know? (optional)</label><textarea id="why" name="note" maxlength="1000" rows="2"></textarea><button class="btn danger" type="submit">Decline quote</button></form></details></section>`;
 }
 if(q.status==='approved'){
  if(sig)body+=`<section class="hub-card"><h2>Approved</h2><p>Signed electronically by <strong>${e(sig.signer_name)}</strong> on ${e(fmtDate(sig.signed_at))}.</p></section>`;
  const owed=q.deposit_cents-activity.depositPaidCents;
  if(owed>0&&await stripeConnected(env)&&url.searchParams.get('deposit')!=='paid')body+=`<section class="hub-card"><h2>Deposit</h2><p class="muted">A ${money(q.deposit_cents)} deposit holds your spot on the schedule.</p><form method="post" action="/hub/${e(token)}/quotes/${enc(q.id)}/deposit"><button class="btn primary pay-btn" type="submit">Pay ${money(owed)} deposit</button></form><p class="muted small">Secure payment by Stripe.</p></section>`;
 }
 if(q.changes_requested&&q.status==='sent')body+=notice('ok','You asked for changes. We’re preparing an updated quote.');
 return page(co,'Quote #'+num(q),body,{token});
}

async function approveQuote(env,request,link,token,q,form,url){
 const back=(params)=>Response.redirect(url.origin+'/hub/'+token+'/quotes/'+enc(q.id)+'?'+new URLSearchParams(params),303);
 if(q.status!=='sent')return back({error:'This quote can no longer be approved online. Please contact us.'});
 if(expired(q))return back({error:'This quote has expired. Please contact us for an updated quote.'});
 const signer=String(form.get('signer')||'').replace(/\s+/g,' ').trim();
 if(signer.length<2||signer.length>100)return back({error:'Please type your full name to sign.'});
 if(form.get('agree')!=='1')return back({error:'Please tick the box to agree to the quote.'});
 const items=await quoteItems(env,q.id);
 const chosen=new Set(form.getAll('item').map(String));
 const final=items.map(i=>({...i,selected:i.optional?(chosen.has(i.id)?1:0):1}));
 // Subtotal of what the client chose, plus sales tax at the rate set when the quote was sent.
 const kept=final.filter(i=>!i.optional||i.selected);
 const sub=items.length?kept.reduce((n,i)=>n+lineTotal(i),0):q.total_cents-(q.tax_cents||0);
 const tax=items.length?Math.round(kept.filter(i=>i.taxable).reduce((n,i)=>n+lineTotal(i),0)*(q.tax_rate_bps||0)/10000):(q.tax_cents||0);
 const total=sub+tax;
 if(total<=0)return back({error:'Please include at least one service.'});
 const deposit=q.deposit_pct_bps>0?Math.round(total*q.deposit_pct_bps/10000):Math.min(q.deposit_cents,total);
 const co=await getCompany(env);
 const snapshot={quote:q.id,version:q.version,total_cents:total,subtotal_cents:sub,tax_cents:tax,deposit_cents:deposit,items:final.filter(i=>!i.optional||i.selected).map(i=>({description:i.description,quantity:i.quantity,unit_price_cents:i.unit_price_cents,optional:i.optional})),terms:co.quoteTerms||''};
 const hash=await sha256(JSON.stringify(snapshot));
 const db=env.DB;
 const stmts=final.filter(i=>i.optional).map(i=>db.prepare("UPDATE quote_line_items SET selected=? WHERE id=? AND EXISTS (SELECT 1 FROM quotes WHERE id=? AND status='sent')").bind(i.selected,i.id,q.id));
 stmts.push(db.prepare("UPDATE quotes SET status='approved',total_cents=?,subtotal_cents=?,tax_cents=?,deposit_cents=?,responded_at=datetime('now'),changes_requested=0 WHERE id=? AND status='sent' AND version=?").bind(total,sub,tax,deposit,q.id,q.version));
 const res=await db.batch(stmts);
 if(!res[res.length-1].meta.changes)return back({error:'This quote was just updated. Please review it again.'});
 await db.prepare('INSERT INTO quote_signatures(id,quote_id,version,signer_name,ip,user_agent,terms,total_cents,deposit_cents,items,document_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  .bind(crypto.randomUUID(),q.id,q.version,signer,request.headers.get('CF-Connecting-IP')||null,(request.headers.get('User-Agent')||'').slice(0,300),snapshot.terms,total,snapshot.deposit_cents,JSON.stringify(snapshot.items),hash).run();
 await quoteEvent(env,q.id,'approved','Signed by '+signer+' · '+money(total),'customer');
 await notify(env,{kind:'quote_approved',title:link.name+' approved quote #'+num(q)+' ('+money(total)+')',body:'Signed by '+signer,link:'#/quotes/'+enc(q.id),dedupeKey:'approved:'+q.id+':'+q.version});
 // Approval rule: create the job so it's ready to schedule (no duplicates if one already exists).
 const settings=await getHubSettings(env);
 if(settings.autoCreateJob){
  const title=link.name||'Job';// jobs are named after the client
  const j=await db.prepare("INSERT INTO jobs(id,customer_id,quote_id,property_id,title,status) SELECT ?,q.customer_id,q.id,q.property_id,?,'unscheduled' FROM quotes q WHERE q.id=? AND q.status='approved' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.quote_id=q.id)").bind('quote-job:'+q.id,title.slice(0,200),q.id).run();
  if(j.meta.changes)await quoteEvent(env,q.id,'job_created','Job created automatically, ready to schedule',null);
 }
 if(snapshot.deposit_cents>0&&await stripeConnected(env))return depositCheckout(env,link,token,{...q,status:'approved',deposit_cents:snapshot.deposit_cents},url);
 return back({approved:'1'});
}

async function depositCheckout(env,link,token,q,url){
 const back=url.origin+'/hub/'+token+'/quotes/'+enc(q.id);
 if(q.status!=='approved'||!q.deposit_cents)return Response.redirect(back,303);
 const paid=(await env.DB.prepare('SELECT coalesce(sum(amount_cents),0) n FROM quote_deposits WHERE quote_id=?').bind(q.id).first()).n;
 const owed=q.deposit_cents-paid;
 if(owed<=0)return Response.redirect(back,303);
 try{
  const co=await getCompany(env);
  const to=await createCheckout(env,{amount:owed,name:'Deposit — '+co.name+' quote #'+num(q),metadata:{kind:'deposit',quote_id:q.id},successUrl:back+'?deposit=paid',cancelUrl:back+'?deposit=cancelled',email:link.email});
  return Response.redirect(to,303);
 }catch{return Response.redirect(back+'?'+new URLSearchParams({error:'Online deposit payment isn’t available right now. Please contact us.'}),303);}
}

async function respond(env,link,token,q,form,kind){
 const note=String(form.get('note')||'').trim().slice(0,1000);
 if(q.status!=='sent')return redirectTo(env,token,q,{error:'This quote can no longer be changed online. Please contact us.'});
 if(kind==='changes'&&!note)return redirectTo(env,token,q,{error:'Please tell us what you’d like changed.'});
 if(kind==='declined'){
  const r=await env.DB.prepare("UPDATE quotes SET status='declined',responded_at=datetime('now'),client_note=? WHERE id=? AND status='sent'").bind(note||null,q.id).run();
  if(r.meta.changes){await quoteEvent(env,q.id,'declined',note||null,'customer');await notify(env,{kind:'quote_declined',title:link.name+' declined quote #'+num(q),body:note||null,link:'#/quotes/'+enc(q.id),dedupeKey:'declined:'+q.id+':'+q.version});}
 }else{
  await env.DB.prepare("UPDATE quotes SET changes_requested=1,responded_at=datetime('now'),client_note=? WHERE id=? AND status='sent'").bind(note,q.id).run();
  await quoteEvent(env,q.id,'changes_requested',note,'customer');
  await notify(env,{kind:'quote_changes',title:link.name+' asked for changes to quote #'+num(q),body:note,link:'#/quotes/'+enc(q.id)});
 }
 return redirectTo(env,token,q,{done:kind});
}
// Relative redirect keeps the client on whichever domain they used (customer domain or app domain).
const redirectTo=(env,token,q,params)=>new Response(null,{status:303,headers:{Location:'/hub/'+token+'/quotes/'+enc(q.id)+'?'+new URLSearchParams(params),'Cache-Control':'no-store'}});

async function bookPage(env,link,token,url){
 const co=await getCompany(env);const {bookingSettings,availableSlots}=await import('./booking.js');
 const bk=await bookingSettings(env);
 const back=`<p><a class="hub-back" href="/hub/${e(token)}">← Back to your account</a></p>`;
 if(!bk.enabled)return page(co,'Book a visit',back+`<section class="hub-card"><h1>Online booking isn’t available</h1><p class="muted">Please contact us${co.phone?' at '+e(co.phone):''} to schedule.</p></section>`,{token});
 const sid=url.searchParams.get('service');
 if(!sid)return Response.redirect(url.origin+'/hub/'+token+'#book',303);
 let r;try{r=await availableSlots(env,sid);}catch{return Response.redirect(url.origin+'/hub/'+token+'#book',303);}
 const err=url.searchParams.get('error')?notice('warn',url.searchParams.get('error').slice(0,200)):'';
 const days=r.days.map(d=>`<fieldset class="slot-day"><legend>${e(d.label)}</legend><div class="slot-row">${d.slots.map(x=>`<label class="slot"><input type="radio" name="start" value="${e(x.start)}" required><span>${e(x.label)}</span></label>`).join('')}</div></fieldset>`).join('');
 const body=`${err}${back}<section class="hub-card"><h1>${e(r.service.name)}</h1><p class="muted">${r.service.mode==='estimate'?'We’ll come out, look at what needs to go and give you a price on the spot.':'Choose a start time. We’ll confirm by text or email.'}${r.service.note?' '+e(r.service.note):''}</p>
${r.days.length?`<form method="post" action="/hub/${e(token)}/book" class="hub-form"><input type="hidden" name="service" value="${e(r.service.id)}">${days}<label for="notes">Anything we should know? (optional)</label><textarea id="notes" name="notes" rows="3" maxlength="1000" placeholder="What’s going, stairs, gate code…"></textarea><button class="btn primary pay-btn" type="submit">Book this time</button></form>`:`<p>No open times in the next ${bk.daysAhead} days. Please contact us${co.phone?' at '+e(co.phone):''}.</p>`}</section>`;
 return page(co,'Book '+r.service.name,body,{token});
}
async function bookSubmit(env,link,token,form,url){
 const {book}=await import('./booking.js');
 const sid=String(form.get('service')||''),start=String(form.get('start')||'');
 try{const r=await book(env,link,{serviceId:sid,start,notes:form.get('notes')});
  const co=await getCompany(env);
  return page(co,'Booked',`<p><a class="hub-back" href="/hub/${e(token)}">← Back to your account</a></p><section class="hub-card"><h1>You’re booked</h1><p><strong>${e(r.title)}</strong><br>${e(r.when)}</p><p class="muted">We’ll be in touch to confirm. If you need to change it, just reply or call us${co.phone?' at '+e(co.phone):''}.</p></section>`,{token});}
 catch(x){return Response.redirect(url.origin+'/hub/'+token+'/book?'+new URLSearchParams({service:sid,error:x.message||'Please pick another time.'}),303);}
}
async function newRequest(env,link,token,form,url){
 const settings=await getHubSettings(env);
 const desc=String(form.get('description')||'').trim();
 if(!settings.allowRequests||!desc)return Response.redirect(url.origin+'/hub/'+token+'#request',303);
 const id=crypto.randomUUID();
 await env.DB.prepare("INSERT INTO requests(id,customer_id,description,status,source) VALUES (?,?,?,'new','hub')").bind(id,link.customer_id,desc.slice(0,2000)).run();
 await notify(env,{kind:'request',title:'New request from '+link.name,body:desc.slice(0,200),link:'#/requests/'+enc(id)});
 return Response.redirect(url.origin+'/hub/'+token+'?sent=1',303);
}

// ---------- Invoices in the hub ----------
async function invoicePage(env,link,token,inv,url){
 const co=await getCompany(env),settings=await getHubSettings(env);
 if(!inv.viewed_at){
  const r=await env.DB.prepare("UPDATE invoices SET viewed_at=datetime('now') WHERE id=? AND viewed_at IS NULL").bind(inv.id).run();
  if(r.meta.changes)await notify(env,{kind:'invoice_viewed',title:link.name+' viewed invoice #'+num(inv),link:'#/invoices/'+enc(inv.id),dedupeKey:'inv-viewed:'+inv.id});
 }
 const items=(await env.DB.prepare('SELECT * FROM invoice_line_items WHERE invoice_id=? ORDER BY position,created_at,id').bind(inv.id).all()).results;
 const pays=(await env.DB.prepare('SELECT id,amount_cents,tip_cents,refunded_cents,provider,created_at FROM payments WHERE invoice_id=? ORDER BY created_at').bind(inv.id).all()).results;
 const cust=await env.DB.prepare('SELECT autopay,autopay_card FROM customers WHERE id=?').bind(link.customer_id).first();
 const balance=Math.max(0,inv.total_cents-inv.paid_cents),payable=balance>0&&await stripeConnected(env);
 const overdue=balance>0&&inv.due_date&&inv.due_date<new Date().toISOString().slice(0,10);
 const flash=url.searchParams.get('paid')==='1'?notice('ok','Thank you! Your payment is processing and will show here shortly.'):url.searchParams.get('pay')==='unavailable'?notice('warn','Online payment isn’t available right now. Please contact us to pay.'):'';
 const rows=(items.length?items:[{description:inv.job_title,quantity:1,unit_price_cents:inv.total_cents}]).map(i=>`<tr><td>${e(i.description)}</td><td class="num">${e(String(i.quantity))}</td><td class="num">${money(i.unit_price_cents)}</td><td class="num">${money(lineTotal(i))}</td></tr>`).join('');
 let body=`${flash}<p><a class="hub-back" href="/hub/${e(token)}">← Back to your account</a></p><section class="hub-card"><div class="hub-title"><div><h1>Invoice #${e(num(inv))}</h1><p class="muted">${e(inv.job_title)}${inv.address?' · '+e(inv.address):''}</p></div>${pill(balance===0?['Paid','green']:overdue?['Overdue','red']:invLabel[inv.status]||[inv.status,'gray'])}</div>`;
 if(inv.message)body+=`<p class="hub-message">${e(inv.message)}</p>`;
 body+=`<div class="table-wrap"><table class="hub-table"><thead><tr><th>Service</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Total</th></tr></thead><tbody>${rows}</tbody></table></div>`;
 const sub=inv.total_cents-(inv.tax_cents||0)+(inv.credit_cents||0);
 const extra=(inv.tax_cents||inv.credit_cents)?`<div><dt>Subtotal</dt><dd class="mono">${money(sub)}</dd></div>${inv.credit_cents?`<div><dt>Less progress billed</dt><dd class="mono">−${money(inv.credit_cents)}</dd></div>`:''}${inv.tax_cents?`<div><dt>Sales tax</dt><dd class="mono">${money(inv.tax_cents)}</dd></div>`:''}`:'';
 body+=`<dl class="pay-lines">${extra}<div><dt>Total</dt><dd class="mono">${money(inv.total_cents)}</dd></div>${pays.map(p=>`<div><dt>Paid ${e(fmtDate(p.created_at))} · <a href="/hub/${e(token)}/receipts/${enc(p.id)}" target="_blank" rel="noopener">Receipt</a></dt><dd class="mono">−${money(p.amount_cents)}</dd></div>`).join('')}<div class="grand"><dt>Balance due</dt><dd class="mono">${money(balance)}</dd></div></dl>`;
 if(inv.due_date&&balance>0)body+=`<p class="muted small">${overdue?'Was due':'Due'} ${e(fmtDate(inv.due_date+' 12:00:00'))}.</p>`;
 body+='</section>';
 if(payable){
  const tips=settings.allowTips?[0,10,15,20].map(p=>{const amt=Math.round(balance*p/100);return `<label class="tip-opt"><input type="radio" name="tip" value="${p}"${p===0?' checked':''}><span>${p?p+'%<small>'+money(amt)+'</small>':'No tip'}</span></label>`;}).join(''):'';
  body+=`<section class="hub-card"><h2>Pay online</h2><form method="post" action="/hub/${e(token)}/invoices/${enc(inv.id)}/pay" class="hub-form" id="pay-form" data-balance="${balance}">
${tips?`<label>Add a tip for the crew?</label><div class="tip-row">${tips}<label class="tip-opt"><input type="radio" name="tip" value="custom"><span>Other</span></label></div><input type="number" name="tip_custom" min="0" step="1" inputmode="numeric" placeholder="Tip amount in dollars" class="tip-custom" hidden>`:''}
${cust?.autopay?`<p class="muted small">Automatic payments are on with ${e(cust.autopay_card||'your saved card')}.</p>`:`<label class="hub-check"><input type="checkbox" name="autopay" value="1"><span>Save this card and let ${e(co.name)} charge it automatically for future invoices when they’re sent. You can ask us to stop at any time.</span></label>`}
<button class="btn primary pay-btn" type="submit" id="pay-btn">Pay ${money(balance)} by card</button><p class="muted small">Secure payment by Stripe.${tips?' Tips go to the crew.':''}</p></form></section>`;
 }
 const venmo=balance>0&&venmoUrl(co.venmo);
 if(venmo)body+=`<section class="hub-card venmo-card">${payable?'<h2>Or pay through Venmo</h2>':''}<a class="venmo-link" href="${e(venmo)}" target="_blank" rel="noopener">Pay through Venmo</a><p class="muted small">Send ${money(balance)} and put “Invoice ${e(num(inv))}” in the Venmo note. We’ll mark the invoice paid when it arrives.</p></section>`;
 else if(!payable&&balance>0)body+=`<section class="hub-card"><p class="muted">To pay, please contact us${co.phone?' at '+e(co.phone):''}.</p></section>`;
 return page(co,'Invoice #'+num(inv),body,{token});
}
async function invoiceCheckout(env,link,token,inv,form,url){
 const back=url.origin+'/hub/'+token+'/invoices/'+enc(inv.id);
 const balance=inv.total_cents-inv.paid_cents;
 if(!['sent','partial'].includes(inv.status)||balance<=0)return Response.redirect(back,303);
 const settings=await getHubSettings(env);
 let tip=0;const t=String(form.get('tip')||'0');
 if(settings.allowTips){
  if(t==='custom'){const d=Number(form.get('tip_custom'));if(Number.isFinite(d)&&d>0)tip=Math.round(d*100);}
  else if(['10','15','20'].includes(t))tip=Math.round(balance*Number(t)/100);
  tip=Math.min(tip,Math.max(balance,10000));
 }
 try{
  const co=await getCompany(env);
  const to=await createCheckout(env,{amount:balance+tip,name:co.name+' invoice #'+num(inv)+(tip?' (incl. '+money(tip)+' tip)':''),metadata:{invoice_id:inv.id,tip_cents:String(tip)},successUrl:back+'?paid=1',cancelUrl:back,email:link.email,saveCard:form.get('autopay')==='1'});
  return Response.redirect(to,303);
 }catch{return Response.redirect(back+'?pay=unavailable',303);}
}
