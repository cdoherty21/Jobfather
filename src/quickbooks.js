// QuickBooks Online: OAuth 2.0 connection and one-way sync of customers, invoices and payments.
import {getSecret,setSecret,getPlain,setPlain,removeSetting} from './settings.js';
import {randomToken,safeEqual} from './security.js';
import {audit} from './auth.js';

const AUTH_URL='https://appcenter.intuit.com/connect/oauth2';
const TOKEN_URL='https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';
const REVOKE_URL='https://developer.api.intuit.com/v2/oauth2/tokens/revoke';
const API={sandbox:'https://sandbox-quickbooks.api.intuit.com',production:'https://quickbooks.api.intuit.com'};
const KEY='quickbooks',OPTS='quickbooks_options',STATE='quickbooks_oauth_state',LAST='quickbooks_last_sync';
const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const redirectUri=origin=>origin+'/oauth/quickbooks/callback';

export async function qbStatus(env,origin){
 const s=await getSecret(env,KEY),opts=await getPlain(env,OPTS)||{},last=await getPlain(env,LAST);
 const errors=s?.tokens?(await env.DB.batch([
  env.DB.prepare("SELECT 'Client' kind,name label,qb_error error FROM customers WHERE qb_error IS NOT NULL LIMIT 10"),
  env.DB.prepare("SELECT 'Invoice' kind,id label,qb_error error FROM invoices WHERE qb_error IS NOT NULL LIMIT 10"),
  env.DB.prepare("SELECT 'Payment' kind,id label,qb_error error FROM payments WHERE qb_error IS NOT NULL LIMIT 10"),
 ])).flatMap(r=>r.results):[];
 return {configured:!!s?.clientId,connected:!!s?.tokens,environment:s?.environment||'production',clientIdHint:s?.clientId?s.clientId.slice(0,6)+'…':null,
  company:s?.companyName||null,itemId:opts.itemId||null,itemName:opts.itemName||null,autoSync:opts.autoSync!==false,redirectUri:redirectUri(origin),lastSync:last,errors,
  refreshExpiresAt:s?.tokens?.refreshExpiresAt||null};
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

export async function qbApi(env,method,path,body){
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
 const r=await query(env,"select Id, Name from Item where Type = 'Service' MAXRESULTS 200");
 return (r.QueryResponse?.Item||[]).map(i=>({id:i.Id,name:i.Name}));
}
export async function saveQbOptions(env,user,body){
 const opts=await getPlain(env,OPTS)||{};
 if('itemId' in body){
  if(typeof body.itemId!=='string'||!/^\d{1,30}$/.test(body.itemId))throw httpError(400,'Choose a product/service');
  opts.itemId=body.itemId;opts.itemName=typeof body.itemName==='string'?body.itemName.slice(0,200):null;
 }
 if('autoSync' in body)opts.autoSync=!!body.autoSync;
 await setPlain(env,OPTS,opts);
 await audit(env.DB,user.id,'integration.quickbooks.options',JSON.stringify(opts));
}

const dollars=c=>Math.round(c)/100;
const shortId=id=>String(id).replace(/^([a-z-]+:)+/,'').slice(0,21).toUpperCase();
const day=s=>String(s||'').slice(0,10);
async function syncCustomer(env,c){
 if(c.qb_id)return c.qb_id;
 const name=c.name.slice(0,500).replace(/:/g,' ');
 let id;
 try{
  const body={DisplayName:name,...(c.email?{PrimaryEmailAddr:{Address:c.email}}:{}),...(c.phone?{PrimaryPhone:{FreeFormNumber:c.phone}}:{})};
  id=(await qbApi(env,'POST','customer',body)).Customer.Id;
 }catch(e){
  if(e.code!=='6240')throw e; // Duplicate name: link to the existing QuickBooks customer.
  const r=await query(env,'select Id from Customer where DisplayName = '+quote(name));
  id=r.QueryResponse?.Customer?.[0]?.Id;if(!id)throw e;
 }
 await env.DB.prepare('UPDATE customers SET qb_id=?,qb_error=NULL WHERE id=?').bind(id,c.id).run();
 return id;
}

// Pushes unsynced records. Bounded per run to stay within Workers subrequest limits.
export async function qbSync(env,limit=12){
 const s=await getSecret(env,KEY),opts=await getPlain(env,OPTS)||{};
 if(!s?.tokens)throw httpError(400,'QuickBooks is not connected');
 if(!opts.itemId)throw httpError(400,'Choose which QuickBooks product/service to use for invoices');
 const result={customers:0,invoices:0,payments:0,errors:0};
 const invoices=(await env.DB.prepare("SELECT i.*,j.title job_title,c.id cid,c.name,c.email,c.phone,c.qb_id cqb FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE i.qb_id IS NULL AND i.status IN ('sent','partial','paid') ORDER BY i.created_at LIMIT ?").bind(limit).all()).results;
 for(const inv of invoices){
  try{
   const had=inv.cqb;const cust=await syncCustomer(env,{id:inv.cid,name:inv.name,email:inv.email,phone:inv.phone,qb_id:inv.cqb});if(!had)result.customers++;
   const amt=dollars(inv.total_cents);
   const body={CustomerRef:{value:cust},DocNumber:shortId(inv.id),TxnDate:day(inv.created_at),PrivateNote:'Jobfather invoice '+inv.id,
    Line:[{Amount:amt,DetailType:'SalesItemLineDetail',Description:inv.job_title.slice(0,4000),SalesItemLineDetail:{ItemRef:{value:opts.itemId},Qty:1,UnitPrice:amt}}],
    ...(inv.email?{BillEmail:{Address:inv.email}}:{})};
   const id=(await qbApi(env,'POST','invoice',body)).Invoice.Id;
   await env.DB.prepare('UPDATE invoices SET qb_id=?,qb_error=NULL WHERE id=?').bind(id,inv.id).run();result.invoices++;
  }catch(e){result.errors++;await env.DB.prepare('UPDATE invoices SET qb_error=? WHERE id=?').bind(e.message.slice(0,300),inv.id).run();}
 }
 const payments=(await env.DB.prepare("SELECT p.*,i.qb_id iqb,c.qb_id cqb FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE p.qb_id IS NULL AND i.qb_id IS NOT NULL AND c.qb_id IS NOT NULL ORDER BY p.created_at LIMIT ?").bind(limit).all()).results;
 for(const p of payments){
  try{
   const amt=dollars(p.amount_cents);
   const ref=(p.reference||(p.provider==='stripe'?'Stripe':p.provider)).slice(0,21);
   const body={CustomerRef:{value:p.cqb},TotalAmt:amt,TxnDate:day(p.created_at),PaymentRefNum:ref,PrivateNote:'Jobfather '+p.provider+' payment '+p.id,Line:[{Amount:amt,LinkedTxn:[{TxnId:p.iqb,TxnType:'Invoice'}]}]};
   const id=(await qbApi(env,'POST','payment',body)).Payment.Id;
   await env.DB.prepare('UPDATE payments SET qb_id=?,qb_error=NULL WHERE id=?').bind(id,p.id).run();result.payments++;
  }catch(e){result.errors++;await env.DB.prepare('UPDATE payments SET qb_error=? WHERE id=?').bind(e.message.slice(0,300),p.id).run();}
 }
 await setPlain(env,LAST,{at:new Date().toISOString(),...result});
 return result;
}

export async function qbScheduled(env){
 const s=await getSecret(env,KEY).catch(()=>null),opts=await getPlain(env,OPTS)||{};
 if(!s?.tokens||!opts.itemId||opts.autoSync===false)return null;
 return qbSync(env).catch(async e=>{await setPlain(env,LAST,{at:new Date().toISOString(),error:e.message});});
}
