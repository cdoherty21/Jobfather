// Customer-facing documents (quotes and invoices) branded as Garbage Gladiators, plus company details and
// address suggestions. Documents are printed or saved as PDF by staff and sent to customers, so customers
// never see the app's address.
import {stateCode,billingOf,formatAddress,sameAddress} from './address.js';
import {num} from './numbers.js';
import {getPlain,setPlain} from './settings.js';
import {escapeHtml as e,randomToken} from './security.js';
import {audit} from './auth.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const COMPANY_DEFAULTS={name:'Garbage Gladiators',tagline:'Junk removal',phone:'',email:'',website:'garbagegladiators.org',address:'',homeBase:'',quoteTerms:'This quote is valid for 30 days. Final price may change if the volume or type of items differs from what was described. Payment is due on completion.',invoiceTerms:'Thank you for your business! Payment is due upon receipt.',reviewLink:'',venmo:'https://account.venmo.com/u/garbagegladiators',paymentTermsDays:'0',defaultServiceName:'Junk removal services',serviceAreas:'',brandColor:'',logoVersion:''};
const LIMITS={name:100,tagline:100,phone:40,email:200,website:200,address:300,homeBase:300,quoteTerms:1500,invoiceTerms:1500,reviewLink:300,venmo:300,paymentTermsDays:3,defaultServiceName:100,serviceAreas:2000,brandColor:7};

const taxLabel=r=>'Sales tax'+(r.tax_rate_bps?' ('+(r.tax_rate_bps/100)+'%)':'');
// The business's Venmo page, or null. Only real Venmo https links are used, so a typo can't send clients elsewhere.
export function venmoUrl(v){try{const u=new URL(String(v||'').trim());return u.protocol==='https:'&&/(^|\.)venmo\.com$/i.test(u.hostname)?u.href:null;}catch{return null;}}
export async function getCompany(env){return {...COMPANY_DEFAULTS,...(await getPlain(env,'company')||{})};}
// Branding shown to customers. Without an uploaded logo the built-in one (/gg-logo.png) is used.
export const brandLogo=co=>co?.logoVersion?'/brand/logo?v='+encodeURIComponent(co.logoVersion):'/gg-logo.png';
// CSS that applies the brand color to customer pages; empty when no color is set (keeps the default look).
// (Served as a stylesheet so customer pages keep a strict content security policy with no inline styles.)
export const brandStyle=co=>/^#[0-9a-fA-F]{6}$/.test(co?.brandColor||'')?`<link rel="stylesheet" href="/brand/theme.css?c=${co.brandColor.slice(1)}">`:'';
export async function themeResponse(env){
 const co=await getCompany(env),c=/^#[0-9a-fA-F]{6}$/.test(co.brandColor||'')?co.brandColor:null;
 return new Response(c?`:root{--brand:${c}}`:'',{headers:{'Content-Type':'text/css; charset=utf-8','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'}});
}
export async function setLogo(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change the logo');
 const co=await getCompany(env);
 if(b?.remove){await env.DB.prepare("DELETE FROM brand_assets WHERE key='logo'").run();await setPlain(env,'company',{...co,logoVersion:''});await audit(env.DB,user.id,'brand.logo.removed','');return {logo:brandLogo({})};}
 if(typeof b?.data!=='string'||b.data.length>700000)throw httpError(413,'Logo is too large (max 500 KB)');
 const bin=atob(b.data),bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
 const type=bytes[0]===0x89&&bytes[1]===0x50?'image/png':bytes[0]===0xFF&&bytes[1]===0xD8?'image/jpeg':bytes[0]===0x52&&bytes[8]===0x57?'image/webp':null;
 if(!type)throw httpError(400,'Use a PNG, JPEG or WebP image');
 await env.DB.prepare("INSERT INTO brand_assets(key,content_type,size,data) VALUES ('logo',?,?,?) ON CONFLICT(key) DO UPDATE SET content_type=excluded.content_type,size=excluded.size,data=excluded.data,updated_at=datetime('now')").bind(type,bytes.length,bytes).run();
 const v=Date.now().toString(36);await setPlain(env,'company',{...co,logoVersion:v});await audit(env.DB,user.id,'brand.logo.updated',type+' '+bytes.length);
 return {logo:brandLogo({logoVersion:v})};
}
export async function logoResponse(env){
 const r=await env.DB.prepare("SELECT content_type,data FROM brand_assets WHERE key='logo'").first().catch(()=>null);
 if(!r)return new Response(null,{status:302,headers:{Location:'/gg-logo.png'}});
 return new Response(new Uint8Array(r.data),{headers:{'Content-Type':r.content_type,'Cache-Control':'public, max-age=86400','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}});
}
export async function saveCompany(env,user,body){
 const out=await getCompany(env);
 for(const [k,max] of Object.entries(LIMITS))if(k in body){
  if(body[k]!=null&&(typeof body[k]!=='string'||body[k].length>max))throw httpError(400,'Invalid '+k);
  out[k]=(body[k]||'').trim();
 }
 if(!out.name)throw httpError(400,'Company name is required');
 if(out.brandColor&&!/^#[0-9a-fA-F]{6}$/.test(out.brandColor))throw httpError(400,'Brand color must look like #1f3f9c');
 if(out.venmo&&!venmoUrl(out.venmo))throw httpError(400,'Venmo link should look like https://account.venmo.com/u/yourname');
 if(!/^\d{1,3}$/.test(out.paymentTermsDays||'0')||Number(out.paymentTermsDays)>120)throw httpError(400,'Payment terms must be 0–120 days');
 await setPlain(env,'company',out);
 await audit(env.DB,user.id,'company.updated',Object.keys(body).join(','));
 return out;
}

// Address suggestions from Photon (OpenStreetMap data), biased toward where the user is.
export async function addressSearch(request,env,url){
 const q=(url.searchParams.get('q')||'').trim();
 if(q.length<4||q.length>200)return [];
 const params=new URLSearchParams({q,limit:'8',lang:'en'});
 const cf=request.cf||{};
 if(cf.latitude&&cf.longitude){params.set('lat',cf.latitude);params.set('lon',cf.longitude);}
 let data;
 try{
  const res=await fetch('https://photon.komoot.io/api/?'+params,{headers:{'User-Agent':'GG-Operations/1.0',Accept:'application/json'},signal:AbortSignal.timeout?.(4000)});
  if(!res.ok)return [];
  data=await res.json();
 }catch{return [];}
 const seen=new Set(),out=[];
 for(const f of data.features||[]){
  const p=f.properties||{};
  if(p.countrycode&&p.countrycode!=='US')continue;
  const street=[p.housenumber,p.street||(p.osm_key==='highway'?p.name:null)].filter(Boolean).join(' ');
  if(!street)continue;
  const city=p.city||p.town||p.village||p.locality||p.district||'';
  const label=[street,city,[p.state,p.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if(seen.has(label))continue;seen.add(label);out.push({label,street,city,state:stateCode(p.state),zip:p.postcode||''});
  if(out.length===5)break;
 }
 return out;
}

const money=c=>'$'+((c||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const date=s=>{const d=new Date(/Z$/.test(s)?s:String(s).replace(' ','T')+'Z');return d.toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});};
const lineTotal=i=>Math.round(i.quantity*i.unit_price_cents);
const qty=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2});

function shell(title,co,docType,docNo,metaRows,party,body,terms){
 const contact=[co.phone,co.email,co.website].filter(Boolean).map(e).join(' · ');
 return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title><link rel="icon" href="/gg-favicon.ico"><link rel="stylesheet" href="/style.css">${brandStyle(co)}</head>
<body class="doc-body"><div class="doc-toolbar"><button class="btn primary" id="print-btn" type="button">Print / Save as PDF</button><span>Tip: choose “Save as PDF” as the printer, then attach the file to your email or text.</span></div>
<article class="doc">
<header class="doc-head"><div class="doc-brand"><img src="${e(brandLogo(co))}" alt="" width="88" height="88"><div><strong>${e(co.name)}</strong>${co.tagline?`<span>${e(co.tagline)}</span>`:''}${co.address?`<span>${e(co.address)}</span>`:''}${contact?`<span>${contact}</span>`:''}</div></div>
<div class="doc-title"><h1>${e(docType)}</h1><dl>${[['No.',docNo],...metaRows].map(([k,v])=>`<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl></div></header>
<section class="doc-party">${party}</section>
${body}
${terms?`<section class="doc-terms"><h2>Terms</h2><p>${e(terms)}</p></section>`:''}
</article><script type="module" src="/print.js"></script></body></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}});
}
// The client block: billing address under the name; the service (site) address is shown separately only when it
// differs. Clients without a billing address yet show the site address as before.
function partyHtml(label,c,site){
 const bill=formatAddress(billingOf(c)),addr=bill||site||'';
 const showSite=bill&&site&&!sameAddress(bill,site);
 return `<div class="doc-party-col"><h2>${e(label)}</h2><p><strong>${e(c.name)}</strong>${addr?`<br>${e(addr)}`:''}${c.phone?`<br>${e(c.phone)}`:''}${c.email?`<br>${e(c.email)}`:''}</p></div>`+
  (showSite?`<div class="doc-party-col"><h2>Service location</h2><p>${e(site)}</p></div>`:'');
}
function itemsTable(rows){
 return `<table class="doc-items"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${e(r.description)}</td><td class="num">${qty(r.quantity)}</td><td class="num">${money(r.unit_price_cents)}</td><td class="num">${money(lineTotal(r))}</td></tr>`).join('')}</tbody></table>`;
}
const totals=rows=>`<dl class="doc-totals">${rows.map(([k,v,cls])=>`<div class="${cls||''}"><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>`;

export async function quoteDocument(env,id){
 const q=await env.DB.prepare('SELECT q.*,c.name,c.email,c.phone,c.billing_street,c.billing_unit,c.billing_city,c.billing_state,c.billing_zip,p.address FROM quotes q JOIN customers c ON c.id=q.customer_id LEFT JOIN properties p ON p.id=q.property_id WHERE q.id=?').bind(id).first();
 if(!q)throw httpError(404,'Quote not found');
 const co=await getCompany(env);
 const items=(await env.DB.prepare('SELECT * FROM quote_line_items WHERE quote_id=? ORDER BY position,created_at,id').bind(id).all()).results;
 const included=items.filter(i=>!i.optional||i.selected),addons=items.filter(i=>i.optional&&!i.selected);
 const rows=included.length?included:[{description:co.defaultServiceName||'Services',quantity:1,unit_price_cents:q.total_cents-(q.tax_cents||0)}];
 let body=itemsTable(rows);
 if(addons.length)body+=`<h2 class="doc-sub">Optional add-ons (not included in total)</h2>`+itemsTable(addons);
 body+=totals([...(q.tax_cents?[['Subtotal',money(q.total_cents-q.tax_cents)],[taxLabel(q),money(q.tax_cents)]]:[]),['Total',money(q.total_cents),'grand'],...(q.deposit_cents?[['Deposit due on approval',money(q.deposit_cents)]]:[])]);
 body+=`<section class="doc-sign"><div><span></span>Accepted by</div><div><span></span>Date</div></section>`;
 const created=date(q.created_at),valid=new Date(new Date(/Z$/.test(q.created_at)?q.created_at:q.created_at.replace(' ','T')+'Z').getTime()+30*86400000).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});
 return shell('Quote '+num(q)+' — '+q.name,co,'Quote',num(q),[['Date',created],['Valid until',valid]],partyHtml('Prepared for',q,q.address),body,co.quoteTerms);
}

export async function invoiceDocument(env,id,origin=''){
 const inv=await env.DB.prepare("SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.title job_title,j.quote_id,j.scheduled_start,c.name,c.email,c.phone,c.billing_street,c.billing_unit,c.billing_city,c.billing_state,c.billing_zip,p.address FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id LEFT JOIN properties p ON p.id=j.property_id WHERE i.id=?").bind(id).first();
 if(!inv)throw httpError(404,'Invoice not found');
 const co=await getCompany(env);
 // The invoice's own line items; older invoices fall back to the quote's items when they match the total.
 let rows=(await env.DB.prepare('SELECT * FROM invoice_line_items WHERE invoice_id=? ORDER BY position,created_at,id').bind(id).all()).results;
 const invSub=inv.total_cents-(inv.tax_cents||0)+(inv.credit_cents||0);
 if(rows.reduce((n,i)=>n+lineTotal(i),0)!==invSub)rows=[];
 if(!rows.length&&inv.quote_id){
  const items=(await env.DB.prepare('SELECT * FROM quote_line_items WHERE quote_id=? AND (optional=0 OR selected=1) ORDER BY position,created_at,id').bind(inv.quote_id).all()).results;
  if(items.length&&items.reduce((n,i)=>n+lineTotal(i),0)===invSub)rows=items;
 }
 if(!rows.length)rows=[{description:inv.job_title,quantity:1,unit_price_cents:invSub}];
 const balance=inv.status==='void'?0:inv.total_cents-inv.paid_cents;
 const body=itemsTable(rows)+totals([...(inv.tax_cents||inv.credit_cents?[['Subtotal',money(inv.total_cents-inv.tax_cents+inv.credit_cents)]]:[]),...(inv.credit_cents?[['Less progress billed','−'+money(inv.credit_cents)]]:[]),...(inv.tax_cents?[[taxLabel(inv),money(inv.tax_cents)]]:[]),['Total',money(inv.total_cents)],...(inv.paid_cents?[['Paid',money(inv.paid_cents)]]:[]),[inv.status==='void'?'Void':'Balance due',money(balance),'grand']]);
 const meta=[['Date',date(inv.created_at)],...(inv.scheduled_start?[['Service date',date(inv.scheduled_start)]]:[]),['Status',inv.status==='paid'?'Paid':inv.status==='void'?'Void':inv.due_date&&inv.due_date>String(inv.created_at).slice(0,10)?'Due '+date(inv.due_date+' 12:00:00'):'Due on receipt']];
 const venmo=balance>0&&venmoUrl(co.venmo);
 const card=await cardPayUrl(env,inv,balance,origin);
 const pay=(card?`<section class="doc-pay"><a href="${e(card)}" target="_blank" rel="noopener">Pay by card</a><span>Secure card payment by Stripe.</span></section>`:'')
  +(venmo?`<section class="doc-pay"><a href="${e(venmo)}" target="_blank" rel="noopener">Pay with Venmo</a><span>Please put “Invoice ${e(num(inv))}” in the Venmo note.</span></section>`:'');
 return shell('Invoice '+num(inv)+' — '+inv.name,co,'Invoice',num(inv),meta,partyHtml('Bill to',inv,inv.address),body+pay,co.invoiceTerms);
}
// Link to the invoice's own card-payment page (/pay/<token>), shown while Stripe is connected and a balance is due.
// The token is created the first time it's needed and then kept, so a printed or saved invoice keeps working.
async function cardPayUrl(env,inv,balance,origin){
 if(balance<=0||!['sent','partial'].includes(inv.status))return null;
 const {stripeConnected,customerOrigin}=await import('./stripe.js');
 if(!(await stripeConnected(env)))return null;
 let token=inv.pay_token;
 if(!token){
  await env.DB.prepare('UPDATE invoices SET pay_token=? WHERE id=? AND pay_token IS NULL').bind(randomToken(24),inv.id).run();
  token=(await env.DB.prepare('SELECT pay_token FROM invoices WHERE id=?').bind(inv.id).first())?.pay_token;
 }
 const base=customerOrigin(env)||origin;
 return token&&base?base+'/pay/'+token:null;
}
