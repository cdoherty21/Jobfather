import {estimate} from './costing.js';
import {workflow} from './workflows.js';
const specs={
 customers:{fields:['name','email','phone'],required:['name']},
 properties:{fields:['customer_id','address'],required:['customer_id','address']},
 requests:{fields:['customer_id','description','status'],required:['customer_id','description'],status:['new','reviewing','quoted','closed']},
 quotes:{fields:['customer_id','property_id','status','total_cents','estimated_cost_cents'],required:['customer_id','total_cents'],status:['draft','sent','approved','declined','expired']},
 jobs:{fields:['customer_id','quote_id','property_id','title','scheduled_start','scheduled_end','status'],required:['customer_id','title'],status:['unscheduled','scheduled','in_progress','completed','cancelled']},
 invoices:{fields:['job_id','total_cents','status'],required:['job_id','total_cents'],status:['draft','sent','void']},
 expenses:{fields:['job_id','category','amount_cents','weight_lb'],required:['job_id','category','amount_cents'],filters:['job_id']},
 quote_line_items:{fields:['quote_id','description','quantity','unit_price_cents','optional','selected','position'],required:['quote_id','description','quantity','unit_price_cents'],filters:['quote_id'],order:'quote_id,position,created_at,id'}
};
// Read-only through the generic API; payments are written only by the record-payment workflow.
const readOnly={payments:{filters:['invoice_id'],order:'created_at,id'}};
specs.customers.search='name';specs.customers.order='name COLLATE NOCASE,id';
specs.properties.filters=['customer_id'];specs.requests.filters=['customer_id','status'];specs.quotes.filters=['customer_id','status'];specs.jobs.filters=['customer_id','quote_id','status'];specs.invoices.filters=['job_id','customer_id','status'];
for(const t of ['requests','quotes','jobs','invoices'])specs[t].order='created_at DESC,id';
specs.jobs.order='coalesce(scheduled_start,\'9999\') ,id';specs.jobs.ranges=['scheduled_start'];
// Read views add display names; wrapped as a subquery so generic WHERE/ORDER clauses still apply.
const named=(t,extra='')=>'SELECT * FROM (SELECT t.*,c.name customer_name'+extra+' FROM '+t+' t LEFT JOIN customers c ON c.id=t.customer_id)';
const selects={
 properties:named('properties'),requests:named('requests'),
 quotes:named('quotes',',(SELECT address FROM properties p WHERE p.id=t.property_id) property_address'),
 jobs:named('jobs',',(SELECT address FROM properties p WHERE p.id=t.property_id) property_address,(SELECT total_cents FROM quotes q WHERE q.id=t.quote_id) quote_total_cents'),
 invoices:'SELECT * FROM (SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.customer_id,j.title job_title,c.name customer_name FROM invoices i LEFT JOIN jobs j ON j.id=i.job_id LEFT JOIN customers c ON c.id=j.customer_id)',
 payments:'SELECT * FROM (SELECT p.*,c.name customer_name FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id LEFT JOIN jobs j ON j.id=i.job_id LEFT JOIN customers c ON c.id=j.customer_id)'
};
readOnly.payments.order='created_at DESC,id';
// Re-checked inside the UPDATE so a concurrent payment or quote status change cannot slip through.
const updateGuards={invoices:" AND status IN ('draft','sent','void')",quote_line_items:" AND EXISTS (SELECT 1 FROM quotes q WHERE q.id=quote_line_items.quote_id AND q.status='draft')"};
const notNull=k=>k==='status'||k.endsWith('_cents')||['quantity','optional','selected','position'].includes(k);
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'};
const json=(body,status=200)=>Response.json(body,{status,headers});
async function authorized(request,env){
 if(!env.DEV_PASSWORD||env.DEV_PASSWORD.length<24)return false;
 const actual=request.headers.get('Authorization')||'';
 const expected='Basic '+btoa('owner:'+env.DEV_PASSWORD);
 const digest=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
 const a=await digest(actual),b=await digest(expected);
 let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0;
}
export function validate(table,body,partial=false){
 const spec=specs[table];if(!spec||!body||typeof body!=='object'||Array.isArray(body))throw new Error('Invalid record');
 const out={};for(const [key,value] of Object.entries(body)){
 if(!spec.fields.includes(key))throw new Error('Unknown field: '+key);
 if(value===null||value===''){if(spec.required.includes(key)||notNull(key))throw new Error(key+' required');out[key]=null;continue;}
 if(key.endsWith('_cents')){if(!Number.isSafeInteger(value)||value<0)throw new Error('Invalid amount');}
 else if(key==='quantity'){if(!Number.isFinite(value)||value<=0||value>1000000)throw new Error('Invalid quantity');}
 else if(key==='optional'||key==='selected'){if(typeof value!=='boolean'&&value!==0&&value!==1)throw new Error('Invalid '+key);out[key]=Number(value);continue;}
 else if(key==='position'){if(!Number.isSafeInteger(value)||value<0)throw new Error('Invalid position');}
 else if(key==='weight_lb'){if(!Number.isFinite(value)||value<0)throw new Error('Invalid weight');}
 else if(typeof value!=='string'||value.length>4000||!value.trim())throw new Error('Invalid '+key);
 if(key==='status'&&!spec.status.includes(value))throw new Error('Invalid status');
 if(key.startsWith('scheduled_')&&(!Number.isFinite(Date.parse(value))||!value.endsWith('Z')))throw new Error('Use UTC ISO date');
 out[key]=value;
 }
 if(!partial)for(const key of spec.required)if(out[key]==null)throw new Error(key+' required');
 if(!Object.keys(out).length)throw new Error('Empty record');return out;
}
async function checkLinks(db,table,row){
 if(table==='quote_line_items'){const q=await db.prepare('SELECT status FROM quotes WHERE id=?').bind(row.quote_id).first();if(!q||q.status!=='draft')throw new Error('Line items can only change on draft quotes');}
 if(row.property_id){const p=await db.prepare('SELECT customer_id FROM properties WHERE id=?').bind(row.property_id).first();if(!p||p.customer_id!==row.customer_id)throw new Error('Property belongs to another customer');}
 if(table==='jobs'&&row.quote_id){const q=await db.prepare('SELECT customer_id,property_id FROM quotes WHERE id=?').bind(row.quote_id).first();if(!q||q.customer_id!==row.customer_id||(q.property_id&&q.property_id!==row.property_id))throw new Error('Quote belongs to another customer or property');}
}
export default {async fetch(request,env){
 const url=new URL(request.url);
 if(url.pathname==='/health'&&request.method==='GET')return json({service:'Jobfather',status:'ok',mode:'development'});
 if(!await authorized(request,env))return new Response('Private development preview',{status:401,headers:{...headers,'WWW-Authenticate':'Basic realm="Jobfather development"'}});
 if(!url.pathname.startsWith('/api/')){
 if(!['GET','HEAD'].includes(request.method))return json({error:'Method not allowed'},405);
 const res=await env.ASSETS.fetch(request);const h=new Headers(res.headers);for(const [k,v] of Object.entries(headers))h.set(k,v);h.set('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");return new Response(res.body,{status:res.status,headers:h});
 }
 if(!['GET','POST','PATCH'].includes(request.method))return json({error:'Method not allowed'},405);
 if(request.method!=='GET'&&(request.headers.get('Origin')!==url.origin||!request.headers.get('Content-Type')?.startsWith('application/json')))return json({error:'Invalid request origin or content type'},403);
 if(!env.DB)return json({error:'Development database not configured'},503);
 try{
 const parts=url.pathname.split('/').filter(Boolean).map(decodeURIComponent);const table=parts[1],id=parts[2];if(parts.length>3)return json({error:'Not found'},404);
 if(table==='workflows'&&id&&request.method==='POST'){const result=await workflow(env.DB,id,await request.json());return json(result.body,result.status);}
 if(table==='estimate'&&request.method==='POST')return json(estimate(await request.json()));
 if(table==='dashboard'&&request.method==='GET'){
 const counts=t=>env.DB.prepare('SELECT status,count(*) n FROM '+t+' GROUP BY status');
 const r=await env.DB.batch([env.DB.prepare('SELECT count(*) n FROM customers'),env.DB.prepare("SELECT count(*) n FROM jobs WHERE status IN ('scheduled','in_progress')"),env.DB.prepare("SELECT coalesce(sum(total_cents),0) n FROM quotes WHERE status='approved'"),env.DB.prepare("SELECT coalesce(sum(i.total_cents-(SELECT coalesce(sum(p.amount_cents),0) FROM payments p WHERE p.invoice_id=i.id)),0) n FROM invoices i WHERE i.status IN ('sent','partial')"),counts('requests'),counts('quotes'),counts('jobs'),counts('invoices'),env.DB.prepare("SELECT coalesce(sum(amount_cents),0) n FROM payments WHERE created_at>=datetime('now','-30 days')")]);
 const byStatus=x=>Object.fromEntries(x.results.map(o=>[o.status,o.n]));
 return json({customers:r[0].results[0].n,activeJobs:r[1].results[0].n,approvedQuoteCents:r[2].results[0].n,outstandingInvoiceCents:r[3].results[0].n,status:{requests:byStatus(r[4]),quotes:byStatus(r[5]),jobs:byStatus(r[6]),invoices:byStatus(r[7])},collected30dCents:r[8].results[0].n});}
 const spec=Object.hasOwn(specs,table)?specs[table]:Object.hasOwn(readOnly,table)?readOnly[table]:null;
 if(!spec)return json({error:'Not found'},404);
 if(request.method!=='GET'&&!Object.hasOwn(specs,table))return json({error:'Method not allowed'},405);
 const base=selects[table]||'SELECT * FROM '+table;
 if(request.method==='GET'&&!id){
 const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit'))||50));const offset=Math.max(0,Math.trunc(Number(url.searchParams.get('offset'))||0));
 const where=[],args=[],seen=new Set();for(const [k,v] of url.searchParams){if(k==='limit'||k==='offset')continue;if(seen.has(k))return json({error:'Unsupported filter'},400);seen.add(k);
 if(k==='q'&&spec.search){where.push(spec.search+" LIKE ? ESCAPE '\\'");args.push('%'+v.slice(0,100).replace(/[\\%_]/g,c=>'\\'+c)+'%');continue;}
 const range=/^(.+)_(from|to)$/.exec(k);if(range&&(spec.ranges||[]).includes(range[1])){if(!Number.isFinite(Date.parse(v))||!v.endsWith('Z'))return json({error:'Use UTC ISO date'},400);where.push(range[1]+(range[2]==='from'?'>=?':'<?'));args.push(v);continue;}
 if(!(spec.filters||[]).includes(k))return json({error:'Unsupported filter'},400);where.push(k+'=?');args.push(v);}
 const rows=await env.DB.prepare(base+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY '+(spec.order||'id')+' LIMIT ? OFFSET ?').bind(...args,Math.trunc(limit),offset).all();return json(rows.results);}
 if(request.method==='GET'&&id){const row=await env.DB.prepare(base+' WHERE id=?').bind(id).first();return row?json(row):json({error:'Not found'},404);}
 if(request.method==='POST'&&!id){const body=validate(table,await request.json());await checkLinks(env.DB,table,body);const keys=Object.keys(body),newId=crypto.randomUUID();await env.DB.prepare('INSERT INTO '+table+' (id,'+keys.join(',')+') VALUES (?,'+keys.map(()=>'?').join(',')+')').bind(newId,...Object.values(body)).run();return json({id:newId},201);}
 if(request.method==='PATCH'&&id){const body=validate(table,await request.json(),true);const old=await env.DB.prepare('SELECT * FROM '+table+' WHERE id=?').bind(id).first();if(!old)return json({error:'Not found'},404);for(const key of ['customer_id','job_id','property_id','quote_id'])if(key in body&&body[key]!==old[key])return json({error:'Linked record cannot be reassigned'},400);if(table==='invoices'&&['partial','paid'].includes(old.status))return json({error:'Invoices with recorded payments cannot be edited'},409);await checkLinks(env.DB,table,{...old,...body});const keys=Object.keys(body);const r=await env.DB.prepare('UPDATE '+table+' SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?'+(updateGuards[table]||'')).bind(...Object.values(body),id).run();if(!r.meta.changes)return json({error:'Record changed; reload and try again'},409);return json({id});}
 return json({error:'Method not allowed'},405);
 }catch(e){return json({error:'Invalid record or operation'},400);}
}};
