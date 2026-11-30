// QuickBooks Online: OAuth 2.0 connection and one-way sync of customers, invoices and payments.
import {getSecret,setSecret,getPlain,setPlain,removeSetting} from './settings.js';
import {randomToken,safeEqual} from './security.js';
import {audit} from './auth.js';
import {billingOf,formatAddress,parseAddress,cleanParts,addressKey} from './address.js';

const AUTH_URL='https://appcenter.intuit.com/connect/oauth2';
const TOKEN_URL='https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const REVOKE_URL='https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
const API={sandbox:'https://sandbox-quickbooks.api.intuit.com',production:'https://quickbooks.api.intuit.com'};
const KEY='quickbooks',OPTS='quickbooks_options',STATE='quickbooks_oauth_state',LAST='quickbooks_last_sync';
const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const redirectUri=origin=>origin+'/oauth/quickbooks/callback';

export async function qbStatus(env,origin){
 const s=await getSecret(env,KEY),opts=await getPlain(env,OPTS)||{},last=await getPlain(env,LAST);
 let errors=[],pending=null;
 if(s?.tokens){
  const r=await env.DB.batch([
   env.DB.prepare("SELECT 'Client' kind,name label,qb_error error FROM customers WHERE qb_error IS NOT NULL LIMIT 10"),
   env.DB.prepare("SELECT 'Invoice' kind,id label,number,qb_error error FROM invoices WHERE qb_error IS NOT NULL LIMIT 10"),
   env.DB.prepare("SELECT 'Payment' kind,id label,qb_error error FROM payments WHERE qb_error IS NOT NULL LIMIT 10"),
   env.DB.prepare("SELECT 'Expense' kind,category label,qb_error error FROM expenses WHERE qb_error IS NOT NULL LIMIT 10"),
   env.DB.prepare("SELECT (SELECT count(*) FROM customers WHERE qb_sync_needed=1 AND lead=0) customers,(SELECT count(*) FROM invoices WHERE qb_skip=0 AND ((qb_id IS NULL AND status IN ('sent','partial','paid')) OR qb_sync_needed=1)) invoices,(SELECT count(*) FROM payments WHERE qb_skip=0 AND qb_id IS NULL) payments,(SELECT count(*) FROM expenses WHERE qb_sync_needed=1) expenses"),
  ]);
  errors=r.slice(0,4).flatMap(x=>x.results);pending=r[4].results[0];
 }
 return {configured:!!s?.clientId,connected:!!s?.tokens,environment:s?.environment||'production',clientIdHint:s?.clientId?s.clientId.slice(0,6)+'…':null,
  company:s?.companyName||null,itemId:opts.itemId||null,itemName:opts.itemName||null,autoSync:opts.autoSync!==false,importCustomers:opts.importCustomers!==false,
  expenseAccountId:opts.expenseAccountId||null,payFromAccountId:opts.payFromAccountId||null,categoryAccounts:opts.categoryAccounts||{},
  redirectUri:redirectUri(origin),lastSync:last,errors,pending,refreshExpiresAt:s?.tokens?.refreshExpiresAt||null};
}
export async function saveQbConfig(env,user,body){
 const {clientId,clientSecret,environment}=body||{};
 if(typeof clientId!=='string'||!/^[A-Za-z0-9]{20,80}$/.test(clientId.trim()))throw httpError(400,'Client ID looks wrong — copy it from Keys & credentials in your Intuit app');
 if(typeof clientSecret!=='string'||!/^[A-Za-z0-9]{20,80}$/.test(clientSecret.trim()))throw httpError(400,'Client Secret looks wrong — copy it from Keys & credentials in your Intuit app');
 if(!['sandbox','production'].includes(environment))throw httpError(400,'Choose production or sandbox');
 await setSecret(env,KEY,{clientId:clientId.trim(),clientSecret:clientSecret.trim(),environment});
 await audit(env.DB,user.id,'integration.quickbooks.configured',environment);
}

export async function qbStart(env,origin){
 const s=await getSecret(env,KEY);
 if(!s?.clientId)throw httpError(400,'Save your Intuit Client ID and Secret first');
 const state=randomToken(24);
 await setPlain(env,STATE,{state,expires:Date.now()+10*60*1000});
 const q=new URLSearchParams({client_id:s.clientId,response_type:'code',scope:'com.intuit.quickbooks.accounting',redirect_uri:redirectUri(origin),state});
 return AUTH_URL+'?'+q;
}

async function tokenRequest(s,params){
 const res=await fetch(TOKEN_URL,{method:'POST',headers:{Authorization:'Basic '+btoa(s.clientId+':'+s.clientSecret),'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},body:new URLSearchParams(params).toString()});
 const data=await res.json().catch(()=>({}));
 if(!res.ok)throw httpError(502,'QuickBooks sign-in failed: '+(data.error_description||data.error||res.status));
 return {accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:Date.now()+(data.expires_in-120)*1000,refreshExpiresAt:Date.now()+data.x_refresh_token_expires_in*1000};
}

export async function qbCallback(env,origin,url,user){
 const saved=await getPlain(env,STATE);await removeSetting(env,STATE);
 const state=url.searchParams.get('state')||'',code=url.searchParams.get('code'),realmId=url.searchParams.get('realmId');
 if(url.searchParams.get('error'))throw httpError(400,'QuickBooks connection was cancelled');
 if(!saved||saved.expires<Date.now()||!safeEqual(state,saved.state))throw httpError(400,'Connection link expired — click Connect to QuickBooks again');
 if(!code||!realmId||!/^\d{1,30}$/.test(realmId))throw httpError(400,'QuickBooks did not return a company');
 const s=await getSecret(env,KEY);
 s.tokens=await tokenRequest(s,{grant_type:'authorization_code',code,redirect_uri:redirectUri(origin)});
 s.realmId=realmId;
 await setSecret(env,KEY,s);
 try{const info=await qbApi(env,'GET','companyinfo/'+realmId);s.companyName=info.CompanyInfo?.CompanyName;await setSecret(env,KEY,{...(await getSecret(env,KEY)),companyName:s.companyName});}catch{}
 await audit(env.DB,user.id,'integration.quickbooks.connected',s.companyName||realmId);
}

export async function qbDisconnect(env,user){
 const s=await getSecret(env,KEY);
 if(s?.tokens)await fetch(REVOKE_URL,{method:'POST',headers:{Authorization:'Basic '+btoa(s.clientId+':'+s.clientSecret),'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({token:s.tokens.refreshToken})}).catch(()=>{});
 await removeSetting(env,KEY);await removeSetting(env,OPTS);
 await audit(env.DB,user.id,'integration.quickbooks.disconnected','');
}

// Each sync run gets a request budget (Workers allow ~50 outbound requests per invocation on the free plan).
const BUDGET=Symbol('qbBudget');
class OutOfBudget extends Error{}
export async function qbApi(env,method,path,body){
 if(env[BUDGET]){if(env[BUDGET].left<=0)throw new OutOfBudget('budget');env[BUDGET].left--;}
 let s=await getSecret(env,KEY);
 if(!s?.tokens)throw httpError(400,'QuickBooks is not connected');
 if(Date.now()>=s.tokens.expiresAt){
  if(Date.now()>=s.tokens.refreshExpiresAt)throw httpError(400,'QuickBooks connection expired — reconnect in Settings');
  s.tokens=await tokenRequest(s,{grant_type:'refresh_token',refresh_token:s.tokens.refreshToken});
  await setSecret(env,KEY,s);
 }
 const sep=path.includes('?')?'&':'?';
 const res=await fetch(API[s.environment]+'/v3/company/'+s.realmId+'/'+path+sep+'minorversion=75',{method,headers:{Authorization:'Bearer '+s.tokens.accessToken,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const data=await res.json().catch(()=>({}));
 if(!res.ok){const f=data.Fault?.Error?.[0];throw Object.assign(httpError(502,'QuickBooks: '+(f?.Detail||f?.Message||'request failed ('+res.status+')')),{code:f?.code});}
 return data;
}
const query=(env,q)=>qbApi(env,'GET','query?query='+encodeURIComponent(q));
const quote=s=>"'"+String(s).replace(/\\/g,'\\\\').replace(/'/g,"\\'")+"'";

export async function qbItems(env){
 const r=await query(env,"select Id, Name from Item where Type = 'Service' and Active = true MAXRESULTS 200");
 return (r.QueryResponse?.Item||[]).map(i=>({id:i.Id,name:i.Name}));
}
export async function qbAccounts(env){
 const r=await query(env,"select Id, Name, AccountType from Account where Active = true MAXRESULTS 500");
 const all=(r.QueryResponse?.Account||[]).map(a=>({id:a.Id,name:a.Name,type:a.AccountType}));
 return {payFrom:all.filter(a=>['Bank','Credit Card'].includes(a.type)),expense:all.filter(a=>['Expense','Cost of Goods Sold','Other Expense'].includes(a.type))};
}
const ID=/^\d{1,30}$/;
export async function saveQbOptions(env,user,body){
 const opts=await getPlain(env,OPTS)||{};
 if('itemId' in body){
  if(typeof body.itemId!=='string'||!ID.test(body.itemId))throw httpError(400,'Choose a product/service');
  opts.itemId=body.itemId;opts.itemName=typeof body.itemName==='string'?body.itemName.slice(0,200):null;
 }
 if('autoSync' in body)opts.autoSync=!!body.autoSync;
 if('importCustomers' in body)opts.importCustomers=!!body.importCustomers;
 for(const k of ['expenseAccountId','payFromAccountId']){
  if(k in body){if(body[k]&&(typeof body[k]!=='string'||!ID.test(body[k])))throw httpError(400,'Invalid account');opts[k]=body[k]||null;}
 }
 if('payFromType' in body)opts.payFromType=body.payFromType==='Credit Card'?'Credit Card':'Bank';
 if('categoryAccounts' in body){
  const m={};for(const [cat,id] of Object.entries(body.categoryAccounts||{}).slice(0,50)){if(id&&ID.test(id)&&cat.length<=100)m[cat]=id;}
  opts.categoryAccounts=m;
 }
 await setPlain(env,OPTS,opts);
 await audit(env.DB,user.id,'integration.quickbooks.options',Object.keys(body).join(','));
}

const dollars=c=>Math.round(c)/100;
const shortId=id=>String(id).replace(/^([a-z-]+:)+/,'').slice(0,21).toUpperCase();
const day=s=>String(s||'').slice(0,10);
// Only the client's billing address is sent (never a job site). With no billing address, QuickBooks' is left alone.
const billAddr=c=>{const b=billingOf(c);if(c.billing_from_site&&c.qb_id)return {};return b?{BillAddr:{Line1:b.street,...(b.unit?{Line2:b.unit}:{}),...(b.city?{City:b.city}:{}),...(b.state?{CountrySubDivisionCode:b.state}:{}),...(b.zip?{PostalCode:b.zip}:{})}}:{};};
const custBody=c=>({DisplayName:c.name.slice(0,500).replace(/:/g,' '),...(c.email?{PrimaryEmailAddr:{Address:c.email}}:{}),...(c.phone?{PrimaryPhone:{FreeFormNumber:c.phone}}:{}),...billAddr(c)});
// A QuickBooks address → our parts. QuickBooks sometimes keeps the whole address in the Line fields.
export function qbAddress(a){
 if(!a)return null;
 const lines=[a.Line1,a.Line2,a.Line3,a.Line4,a.Line5].map(x=>String(x||'').trim()).filter(Boolean);
 let p;
 try{p=a.City||a.PostalCode?cleanParts({street:lines[0],unit:lines.slice(1).join(', ')||null,city:a.City,state:a.CountrySubDivisionCode,zip:a.PostalCode}):lines.length?cleanParts(parseAddress(lines.join(', '))):null;}catch{p=null;}
 return p;
}
const isPoBox=p=>/\bp\.?\s*o\.?\s*box\b/i.test(p?.street||'');
// Adds a site property unless the client already has that address (never duplicates).
async function addSite(env,cid,p,fromShip){
 if(!p||isPoBox(p))return false;
 const key=addressKey(p);
 const have=(await env.DB.prepare('SELECT address FROM properties WHERE customer_id=?').bind(cid).all()).results;
 if(have.some(x=>addressKey(x.address)===key))return false;
 await env.DB.prepare('INSERT INTO properties(id,customer_id,address,street,unit,city,state,zip,qb_ship) VALUES (?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),cid,formatAddress(p),p.street,p.unit,p.city,p.state,p.zip,fromShip?1:0).run();
 return true;
}
const billCols=p=>p?[p.street,p.unit,p.city,p.state,p.zip]:[null,null,null,null,null];
async function syncToken(env,entity,id){return (await qbApi(env,'GET',entity+'/'+id))[entity[0].toUpperCase()+entity.slice(1)].SyncToken;}

// Creates or updates one client in QuickBooks. Existing QuickBooks clients with the same name are linked, not duplicated.
async function pushCustomer(env,c){
 let id=c.qb_id;
 if(id){
  await qbApi(env,'POST','customer',{Id:id,SyncToken:await syncToken(env,'customer',id),sparse:true,...custBody(c)});
 }else{
  try{id=(await qbApi(env,'POST','customer',custBody(c))).Customer.Id;}
  catch(e){
   if(e.code!=='6240')throw e;
   const r=await query(env,'select Id from Customer where DisplayName = '+quote(custBody(c).DisplayName));
   id=r.QueryResponse?.Customer?.[0]?.Id;if(!id)throw e;
  }
 }
 await env.DB.prepare('UPDATE customers SET qb_id=?,qb_error=NULL,qb_sync_needed=0 WHERE id=?').bind(id,c.id).run();
 return id;
}
async function ensureCustomer(env,cid){
 const c=await env.DB.prepare('SELECT * FROM customers WHERE id=?').bind(cid).first();
 return c.qb_id&&!c.qb_sync_needed?c.qb_id:pushCustomer(env,c);
}

// Brings clients created or edited in QuickBooks into the app. Paged by last-updated time so large lists finish over several runs.
async function pullCustomers(env,result){
 const cur=await getPlain(env,'quickbooks_customer_cursor')||{since:'1970-01-01T00:00:00Z',offset:0};
 const page=async offset=>(await query(env,"select * from Customer where Metadata.LastUpdatedTime >= '"+cur.since+"' orderby Metadata.LastUpdatedTime startposition "+(offset+1)+' maxresults 40')).QueryResponse?.Customer||[];
 let list=await page(cur.offset);
 if(!list.length&&cur.offset>0){cur.offset=0;list=await page(0);}
 for(const q of list){
  if(q.Active===false||!q.DisplayName)continue;
  const name=q.DisplayName.slice(0,4000),email=q.PrimaryEmailAddr?.Address||null,phone=q.PrimaryPhone?.FreeFormNumber||null;
  // Billing address → the client's billing address; shipping address (if any) → a site property.
  const bill=qbAddress(q.BillAddr),ship=qbAddress(q.ShipAddr);
  const linked=await env.DB.prepare('SELECT id,qb_sync_needed FROM customers WHERE qb_id=?').bind(q.Id).first();
  if(linked){
   if(linked.qb_sync_needed)continue; // A local edit is waiting to be pushed; it wins.
   const upd=[env.DB.prepare('UPDATE customers SET name=?,email=?,phone=? WHERE id=? AND (name IS NOT ? OR email IS NOT ? OR phone IS NOT ?)').bind(name,email,phone,linked.id,name,email,phone)];
   // An address change in QuickBooks updates the billing address (same client — never a new one). A blank one never erases ours.
   if(bill)upd.push(env.DB.prepare('UPDATE customers SET billing_street=?,billing_unit=?,billing_city=?,billing_state=?,billing_zip=?,billing_from_site=0 WHERE id=?').bind(...billCols(bill),linked.id));
   upd.push(env.DB.prepare('UPDATE customers SET qb_sync_needed=0 WHERE id=?').bind(linked.id));
   await env.DB.batch(upd);
   if(ship)await addSite(env,linked.id,ship,true);
   continue;
  }
  // Same client already here? Match by name, then by email when exactly one client has it.
  let match=await env.DB.prepare('SELECT id,billing_street,billing_from_site FROM customers WHERE qb_id IS NULL AND lower(name)=lower(?) LIMIT 1').bind(name).first();
  if(!match&&email){const r=(await env.DB.prepare('SELECT id,billing_street,billing_from_site FROM customers WHERE qb_id IS NULL AND lower(email)=lower(?) LIMIT 2').bind(email).all()).results;if(r.length===1)match=r[0];}
  if(match){
   await env.DB.prepare('UPDATE customers SET qb_id=?,qb_error=NULL,lead=0 WHERE id=?').bind(q.Id,match.id).run();
   // Keep a billing address someone typed in Jobfather; one that only defaulted to the site gives way to QuickBooks'.
   if(bill&&(!match.billing_street||match.billing_from_site))await env.DB.prepare('UPDATE customers SET billing_street=?,billing_unit=?,billing_city=?,billing_state=?,billing_zip=?,billing_from_site=0 WHERE id=?').bind(...billCols(bill),match.id).run();
   if(ship)await addSite(env,match.id,ship,true);
  }
  else{
   const id=crypto.randomUUID();
   await env.DB.prepare('INSERT INTO customers(id,name,email,phone,qb_id,qb_sync_needed,billing_street,billing_unit,billing_city,billing_state,billing_zip) VALUES (?,?,?,?,?,0,?,?,?,?,?)').bind(id,name,email,phone,q.Id,...billCols(bill)).run();
   // Site: the shipping address, or else the billing address (most clients are billed where the work is), never a PO box.
   if(ship)await addSite(env,id,ship,true);else if(bill)await addSite(env,id,bill,false);
   result.imported++;
  }
 }
 // Resume from the newest timestamp seen (inclusive; re-reading a record is harmless). Offset paging is only
 // used when a whole page shares one timestamp, e.g. after a bulk import in QuickBooks.
 if(list.length){
  const lastTs=list[list.length-1].MetaData?.LastUpdatedTime;
  const ts=lastTs?new Date(lastTs).toISOString().replace(/\.\d{3}Z$/,'Z'):cur.since;
  await setPlain(env,'quickbooks_customer_cursor',ts===cur.since?{since:ts,offset:cur.offset+list.length}:{since:ts,offset:0});
 }
 return list.length===40;
}

// Invoice lines go to QuickBooks one by one (same product/service) when they add up to the total; otherwise one line.
async function invoiceLines(env,inv,itemId){
 const items=(await env.DB.prepare('SELECT description,quantity,unit_price_cents,taxable FROM invoice_line_items WHERE invoice_id=? ORDER BY position,created_at,id').bind(inv.id).all()).results;
 const lineCents=i=>Math.round(i.quantity*i.unit_price_cents);
 const taxed=(inv.tax_cents||0)>0||(inv.credit_tax_cents||0)>0;
 const code=i=>taxed?{TaxCodeRef:{value:i.taxable?'TAX':'NON'}}:{};
 const sub=inv.total_cents-(inv.tax_cents||0)+(inv.credit_cents||0);
 // A final invoice after progress billing shows what was already billed as a discount line.
 const credit=inv.credit_cents?[{Amount:dollars(inv.credit_cents),DetailType:'DiscountLineDetail',Description:'Less progress billed',DiscountLineDetail:{PercentBased:false}}]:[];
 if(items.length&&items.reduce((n,i)=>n+lineCents(i),0)===sub)
  return [...items.map(i=>({Amount:dollars(lineCents(i)),DetailType:'SalesItemLineDetail',Description:i.description.slice(0,4000),SalesItemLineDetail:{ItemRef:{value:itemId},Qty:i.quantity,UnitPrice:dollars(i.unit_price_cents),...code(i)}})),...credit];
 const amt=dollars(sub);
 return [{Amount:amt,DetailType:'SalesItemLineDetail',Description:inv.job_title.slice(0,4000),SalesItemLineDetail:{ItemRef:{value:itemId},Qty:1,UnitPrice:amt,...(taxed?{TaxCodeRef:{value:'TAX'}}:{})}},...credit];
}
// Sales tax for QuickBooks: the tax code chosen in Settings → Company → Sales tax, and the amount Jobfather worked out.
// (QuickBooks companies using Automated Sales Tax may recalculate it; the setting explains this.)
async function invoiceTax(env,inv){
 const t=await getPlain(env,'tax');
 if(!(inv.tax_cents>0)||!t?.qbTaxCodeId)return {};
 return {TxnTaxDetail:{TxnTaxCodeRef:{value:String(t.qbTaxCodeId)},TotalTax:dollars(inv.tax_cents)}};
}

async function step(env,result,kind,table,row,fn){
 try{await fn();result[kind]++;}
 catch(e){if(e instanceof OutOfBudget)throw e;result.errors++;await env.DB.prepare('UPDATE '+table+' SET qb_error=? WHERE id=?').bind(e.message.slice(0,300),row.id).run();}
}

// One sync run: pull clients, then push clients, invoices, payments and expenses that are new or changed.
export async function qbSync(env){
 const s=await getSecret(env,KEY),opts=await getPlain(env,OPTS)||{};
 if(!s?.tokens)throw httpError(400,'QuickBooks is not connected');
 if(!opts.itemId)throw httpError(400,'Choose which QuickBooks product/service to use for invoices');
 env={...env,[BUDGET]:{left:40}};
 const result={customers:0,imported:0,invoices:0,payments:0,expenses:0,errors:0,more:false};
 const DB=env.DB;
 try{
  if(opts.importCustomers!==false)result.more=await pullCustomers(env,result)||result.more;

  // Leads (website/email requests with no quote or job yet) aren't sent to QuickBooks.
  for(const c of (await DB.prepare('SELECT * FROM customers WHERE qb_sync_needed=1 AND qb_error IS NULL AND lead=0 ORDER BY created_at LIMIT 15').all()).results)
   await step(env,result,'customers','customers',c,()=>pushCustomer(env,c));

  const invSel="SELECT i.*,j.title job_title,j.customer_id cid,c.email FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id ";
  for(const inv of (await DB.prepare(invSel+"WHERE i.qb_id IS NULL AND i.qb_error IS NULL AND i.qb_skip=0 AND i.status IN ('sent','partial','paid') ORDER BY i.created_at LIMIT 10").all()).results)
   await step(env,result,'invoices','invoices',inv,async()=>{
    const cust=await ensureCustomer(env,inv.cid);
    const id=(await qbApi(env,'POST','invoice',{CustomerRef:{value:cust},DocNumber:inv.number!=null?String(inv.number):shortId(inv.id),TxnDate:day(inv.created_at),PrivateNote:'Ref '+inv.id,Line:await invoiceLines(env,inv,opts.itemId),...await invoiceTax(env,inv),...(inv.email?{BillEmail:{Address:inv.email}}:{})})).Invoice.Id;
    await DB.prepare('UPDATE invoices SET qb_id=?,qb_error=NULL,qb_sync_needed=0 WHERE id=?').bind(id,inv.id).run();
   });
  for(const inv of (await DB.prepare(invSel+'WHERE i.qb_id IS NOT NULL AND i.qb_sync_needed=1 AND i.qb_error IS NULL LIMIT 10').all()).results)
   await step(env,result,'invoices','invoices',inv,async()=>{
    const token=await syncToken(env,'invoice',inv.qb_id);
    if(inv.status==='void')await qbApi(env,'POST','invoice?operation=void',{Id:inv.qb_id,SyncToken:token});
    else await qbApi(env,'POST','invoice',{Id:inv.qb_id,SyncToken:token,sparse:true,Line:await invoiceLines(env,inv,opts.itemId),...await invoiceTax(env,inv)});
    await DB.prepare('UPDATE invoices SET qb_sync_needed=0,qb_error=NULL WHERE id=?').bind(inv.id).run();
   });

  for(const p of (await DB.prepare("SELECT p.*,i.qb_id iqb,c.qb_id cqb FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE p.qb_id IS NULL AND p.qb_error IS NULL AND p.qb_skip=0 AND i.qb_id IS NOT NULL AND c.qb_id IS NOT NULL ORDER BY p.created_at LIMIT 10").all()).results)
   await step(env,result,'payments','payments',p,async()=>{
    const amt=dollars(p.amount_cents),ref=(p.reference||(p.provider==='stripe'?'Stripe':p.provider)).slice(0,21);
    const id=(await qbApi(env,'POST','payment',{CustomerRef:{value:p.cqb},TotalAmt:amt,TxnDate:day(p.created_at),PaymentRefNum:ref,PrivateNote:p.provider+' payment ref '+p.id,Line:[{Amount:amt,LinkedTxn:[{TxnId:p.iqb,TxnType:'Invoice'}]}]})).Payment.Id;
    await DB.prepare('UPDATE payments SET qb_id=?,qb_error=NULL WHERE id=?').bind(id,p.id).run();
   });

  if(opts.expenseAccountId&&opts.payFromAccountId){
   for(const x of (await DB.prepare('SELECT e.*,j.title job_title,j.customer_id cid FROM expenses e JOIN jobs j ON j.id=e.job_id WHERE e.qb_sync_needed=1 AND e.qb_error IS NULL AND (e.source IS NULL OR e.source<>\'labor\') ORDER BY e.created_at LIMIT 10').all()).results)
    await step(env,result,'expenses','expenses',x,async()=>{
     const cust=await ensureCustomer(env,x.cid);
     const acct=opts.categoryAccounts?.[x.category]||opts.expenseAccountId;
     const desc=(x.category+' — '+x.job_title+(x.weight_lb!=null?' ('+x.weight_lb+' lb)':'')).slice(0,4000);
     const body={PaymentType:opts.payFromType==='Credit Card'?'CreditCard':'Cash',AccountRef:{value:opts.payFromAccountId},TxnDate:day(x.created_at),PrivateNote:'Ref '+x.id,
      Line:[{Amount:dollars(x.amount_cents),DetailType:'AccountBasedExpenseLineDetail',Description:desc,AccountBasedExpenseLineDetail:{AccountRef:{value:acct},CustomerRef:{value:cust}}}]};
     let id=x.qb_id;
     if(id)await qbApi(env,'POST','purchase',{...body,Id:id,SyncToken:await syncToken(env,'purchase',id),sparse:true});
     else id=(await qbApi(env,'POST','purchase',body)).Purchase.Id;
     await DB.prepare('UPDATE expenses SET qb_id=?,qb_error=NULL,qb_sync_needed=0 WHERE id=?').bind(id,x.id).run();
    });
  }
 }catch(e){if(!(e instanceof OutOfBudget))throw e;result.more=true;}
 if(!result.more){
  const left=(await DB.prepare("SELECT (SELECT count(*) FROM customers WHERE qb_sync_needed=1 AND qb_error IS NULL AND lead=0)+(SELECT count(*) FROM invoices WHERE qb_error IS NULL AND qb_skip=0 AND ((qb_id IS NULL AND status IN ('sent','partial','paid')) OR qb_sync_needed=1))+(SELECT count(*) FROM expenses WHERE qb_sync_needed=1 AND qb_error IS NULL AND ?) n").bind(opts.expenseAccountId&&opts.payFromAccountId?1:0).first()).n;
  result.more=left>0;
 }
 await setPlain(env,LAST,{at:new Date().toISOString(),...result});
 return result;
}

// Clears recorded errors so those records are retried on the next sync.
export async function qbRetry(env,user){
 await env.DB.batch(['customers','invoices','payments','expenses'].map(t=>env.DB.prepare('UPDATE '+t+' SET qb_error=NULL WHERE qb_error IS NOT NULL')));
 await audit(env.DB,user.id,'integration.quickbooks.retry','');
}

export async function qbScheduled(env){
 const s=await getSecret(env,KEY).catch(()=>null),opts=await getPlain(env,OPTS)||{};
 if(!s?.tokens||!opts.itemId||opts.autoSync===false)return null;
 return qbSync(env).catch(async e=>{await setPlain(env,LAST,{at:new Date().toISOString(),error:e.message});});
}
