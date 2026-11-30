import {estimate} from './costing.js';
import {workflow,editableQuote} from './workflows.js';
import {cleanParts,formatAddress,parseAddress,addressKey,PARTS} from './address.js';
const specs={
 customers:{fields:['name','email','phone','tax_exempt','tax_exempt_id','billing_street','billing_unit','billing_city','billing_state','billing_zip','lead'],required:['name']},
 properties:{fields:['customer_id','address','street','unit','city','state','zip'],required:['customer_id']},
 requests:{fields:['customer_id','description','status'],required:['customer_id','description'],status:['new','reviewing','quoted','closed']},
 quotes:{fields:['customer_id','property_id','request_id','status','total_cents','estimated_cost_cents','deposit_cents','deposit_pct_bps','message'],required:['customer_id','total_cents'],status:['draft','sent','approved','declined','expired']},
 jobs:{fields:['customer_id','quote_id','property_id','title','price_cents','scheduled_start','scheduled_end','all_day','status','instructions'],required:['customer_id'],status:['unscheduled','scheduled','in_progress','completed','cancelled']},
 invoices:{fields:['job_id','total_cents','status','due_date','message'],required:['job_id','total_cents'],status:['draft','sent','void'],filters:['job_id']},
 expenses:{fields:['job_id','category','amount_cents','weight_lb'],required:['job_id','category','amount_cents'],filters:['job_id']},
 job_income:{fields:['job_id','kind','amount_cents','note'],required:['job_id','amount_cents'],filters:['job_id'],order:'created_at,id'},
 invoice_line_items:{fields:['invoice_id','description','quantity','unit_price_cents','position','catalog_item_id','unit_cost_cents','taxable'],required:['invoice_id','description','quantity','unit_price_cents'],filters:['invoice_id'],order:'invoice_id,position,created_at,id'},
 quote_line_items:{fields:['quote_id','description','quantity','unit_price_cents','optional','selected','position','catalog_item_id','unit_cost_cents','taxable'],required:['quote_id','description','quantity','unit_price_cents'],filters:['quote_id'],order:'quote_id,position,created_at,id'}
};
// Read-only through the generic API; payments are written only by the record-payment workflow.
const readOnly={payments:{filters:['invoice_id'],order:'created_at,id'}};
// Client search matches name, email or phone (with or without punctuation).
specs.customers.search="(name||' '||coalesce(email,'')||' '||coalesce(phone,'')||' '||replace(replace(replace(replace(replace(coalesce(phone,''),'(',''),')',''),'-',''),' ',''),'.',''))";specs.customers.order='name COLLATE NOCASE,id';
specs.properties.filters=['customer_id'];specs.customers.filters=['lead'];specs.requests.filters=['customer_id','status'];specs.quotes.filters=['customer_id','status'];specs.jobs.filters=['customer_id','quote_id','status'];specs.invoices.filters=['job_id','customer_id','status'];
for(const t of ['requests','quotes','jobs','invoices'])specs[t].order='created_at DESC,id';
specs.jobs.order='coalesce(scheduled_start,\'9999\') ,id';specs.jobs.ranges=['scheduled_start'];
// Read views add display names; wrapped as a subquery so generic WHERE/ORDER clauses still apply.
const named=(t,extra='')=>'SELECT * FROM (SELECT t.*,c.name customer_name'+extra+' FROM '+t+' t LEFT JOIN customers c ON c.id=t.customer_id)';
const selects={
 properties:named('properties'),requests:named('requests'),
 quotes:named('quotes',',(SELECT address FROM properties p WHERE p.id=t.property_id) property_address'),
 jobs:named('jobs',',(SELECT address FROM properties p WHERE p.id=t.property_id) property_address,(SELECT total_cents FROM quotes q WHERE q.id=t.quote_id) quote_total_cents,(SELECT group_concat(coalesce(u.name,u.username),\', \') FROM job_assignments a JOIN users u ON u.id=a.user_id WHERE a.job_id=t.id) crew_names,(SELECT group_concat(a.user_id) FROM job_assignments a WHERE a.job_id=t.id) crew_ids'),
 invoices:'SELECT * FROM (SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents,j.customer_id,j.title job_title,c.name customer_name FROM invoices i LEFT JOIN jobs j ON j.id=i.job_id LEFT JOIN customers c ON c.id=j.customer_id)',
 payments:'SELECT * FROM (SELECT p.*,c.name customer_name,i.number invoice_number FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id LEFT JOIN jobs j ON j.id=i.job_id LEFT JOIN customers c ON c.id=j.customer_id)'
};
readOnly.payments.order='created_at DESC,id';
// Re-checked inside the UPDATE so a concurrent payment or quote status change cannot slip through.
const updateGuards={invoices:" AND status IN ('draft','sent','void')",quote_line_items:" AND EXISTS (SELECT 1 FROM quotes q WHERE q.id=quote_line_items.quote_id AND "+editableQuote('q')+")",invoice_line_items:" AND EXISTS (SELECT 1 FROM invoices i WHERE i.id=invoice_line_items.invoice_id AND i.status='draft')"};
const notNull=k=>k==='status'||k.endsWith('_cents')||['quantity','optional','selected','position','all_day','taxable','tax_exempt','deposit_pct_bps','lead'].includes(k);
// Addresses: a client's billing address and a property's site address are cleaned up together (state codes, ZIP
// check) and a property's one-line address — used by maps, directions and calendars — is built from its parts.
// An older-style one-line property address is split into parts so it can be edited field by field.
const BILL=PARTS.map(k=>'billing_'+k);
function addressFields(table,body,old={}){
 if(table==='customers'&&BILL.some(k=>k in body)){
  const p=cleanParts(Object.fromEntries(PARTS.map((k,i)=>[k,BILL[i] in body?body[BILL[i]]:old[BILL[i]]])));
  PARTS.forEach((k,i)=>{body[BILL[i]]=p?p[k]:null;});
  body.billing_from_site=0;// typed by a person: their own billing address
 }
 if(table==='properties'){
  if(PARTS.some(k=>k in body)){
   const p=cleanParts(Object.fromEntries(PARTS.map(k=>[k,k in body?body[k]:old[k]])));
   if(!p)throw Object.assign(new Error('Enter the street address'),{status:400});
   Object.assign(body,p);body.address=formatAddress(p);
  }else if('address' in body&&body.address){Object.assign(body,parseAddress(body.address));}
  if(!body.address&&!old.address)throw Object.assign(new Error('Enter the address'),{status:400});
 }
 return body;
}
export const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'};
const json=(body,status=200)=>Response.json(body,{status,headers});
export function validate(table,body,partial=false){
 const spec=specs[table];if(!spec||!body||typeof body!=='object'||Array.isArray(body))throw new Error('Invalid record');
 const out={};for(const [key,value] of Object.entries(body)){
 if(!spec.fields.includes(key))throw new Error('Unknown field: '+key);
 if(value===null||value===''){if(spec.required.includes(key)||notNull(key))throw new Error(key+' required');out[key]=null;continue;}
 if(key.endsWith('_cents')){if(!Number.isSafeInteger(value)||value<0)throw new Error('Invalid amount');}
 else if(key==='quantity'){if(!Number.isFinite(value)||value<=0||value>1000000)throw new Error('Invalid quantity');}
 else if(key==='optional'||key==='selected'||key==='all_day'||key==='taxable'||key==='tax_exempt'||key==='lead'){if(typeof value!=='boolean'&&value!==0&&value!==1)throw new Error('Invalid '+key);out[key]=Number(value);continue;}
 else if(key==='deposit_pct_bps'){if(!Number.isInteger(value)||value<0||value>10000)throw new Error('Deposit percentage must be 0–100%');}
 else if(key==='position'){if(!Number.isSafeInteger(value)||value<0)throw new Error('Invalid position');}
 else if(key==='weight_lb'){if(!Number.isFinite(value)||value<0)throw new Error('Invalid weight');}
 else if(typeof value!=='string'||value.length>4000||!value.trim())throw new Error('Invalid '+key);
 if(key==='status'&&!spec.status.includes(value))throw new Error('Invalid status');
 if(key==='due_date'&&!/^\d{4}-\d\d-\d\d$/.test(value))throw new Error('Invalid due date');
 if(key.startsWith('scheduled_')&&(!Number.isFinite(Date.parse(value))||!value.endsWith('Z')))throw new Error('Use UTC ISO date');
 out[key]=value;
 }
 if(!partial)for(const key of spec.required)if(out[key]==null)throw new Error(key+' required');
 if(!Object.keys(out).length)throw new Error('Empty record');return out;
}
async function checkLinks(db,table,row){
 if(table==='invoice_line_items'){const i=await db.prepare('SELECT status FROM invoices WHERE id=?').bind(row.invoice_id).first();if(!i||i.status!=='draft')throw new Error('Line items can only change on draft invoices');}
 if(table==='quote_line_items'){const q=await db.prepare('SELECT 1 FROM quotes q WHERE q.id=? AND '+editableQuote('q')).bind(row.quote_id).first();if(!q)throw new Error('Line items can only change on draft quotes, or approved quotes not billed yet');}
 if(row.property_id){const p=await db.prepare('SELECT customer_id FROM properties WHERE id=?').bind(row.property_id).first();if(!p||p.customer_id!==row.customer_id)throw new Error('Property belongs to another customer');}
 if(table==='jobs'&&row.quote_id){const q=await db.prepare('SELECT customer_id,property_id FROM quotes WHERE id=?').bind(row.quote_id).first();if(!q||q.customer_id!==row.customer_id||(q.property_id&&q.property_id!==row.property_id))throw new Error('Quote belongs to another customer or property');}
}
// A job's price drives its invoice: a draft invoice for a job without a quote follows the price (one line, sales tax
// recalculated). Invoices with lines someone added by hand, and invoices already sent, are left alone and reported.
async function priceToInvoice(db,jobId){
 const j=await db.prepare('SELECT j.title,j.price_cents,c.name FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.id=?').bind(jobId).first();
 const invs=(await db.prepare("SELECT id,status FROM invoices WHERE job_id=? AND kind<>'progress' AND status<>'void'").bind(jobId).all()).results;
 const out={invoiceUpdated:[],invoiceLocked:[],invoiceManual:[]};
 for(const i of invs){
  if(i.status!=='draft'){out.invoiceLocked.push(i.id);continue;}
  const lines=(await db.prepare('SELECT id FROM invoice_line_items WHERE invoice_id=?').bind(i.id).all()).results;
  if(lines.length>1){out.invoiceManual.push(i.id);continue;}
  const price=j.price_cents||0;
  if(lines.length)await db.prepare('UPDATE invoice_line_items SET quantity=1,unit_price_cents=? WHERE id=?').bind(price,lines[0].id).run();
  else if(price>0){
   const svc=j.title&&j.title!==j.name?j.title:((await db.prepare("SELECT json_extract(value,'$.defaultServiceName') s FROM settings WHERE key='company'").first())?.s||'Junk removal');
   await db.prepare('INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position) VALUES (?,?,?,1,?,0)').bind(i.id+':1',i.id,svc,price).run();
  }
  const r=await workflow(db,'invoice-recalculate',{id:i.id});
  if(r.status===200)out.invoiceUpdated.push({id:i.id,total_cents:r.body.total_cents});
 }
 return out;
}
// Data API for signed-in users. Routing, auth and origin checks happen in index.js.
export async function dataApi(request,env,url){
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
 const listSorts = {newest:'created_at DESC,id DESC',oldest:'created_at ASC,id ASC',name_asc:(table==='customers'?'name':'customer_name')+' COLLATE NOCASE ASC,id',name_desc:(table==='customers'?'name':'customer_name')+' COLLATE NOCASE DESC,id'};
 const price = table==='jobs'?'coalesce(quote_total_cents,price_cents)':(['quotes','invoices'].includes(table)?'total_cents':null);
 if(price){listSorts.price_high=price+' DESC,id';listSorts.price_low=price+' IS NULL,'+price+' ASC,id';}
 if(table==='jobs'){listSorts.schedule_asc='scheduled_start IS NULL,scheduled_start ASC,id';listSorts.schedule_desc='scheduled_start IS NULL,scheduled_start DESC,id';
  // Jobs have no created date: newest/oldest go by the job's date (unscheduled jobs last).
  listSorts.newest=listSorts.schedule_desc;listSorts.oldest=listSorts.schedule_asc;}
 const dateCol=table==='jobs'?'scheduled_start':'created_at';
 const listEnabled=['customers','requests','quotes','jobs','invoices'].includes(table);
 let order=spec.order||'id';
 let withVisits=false;
 const where=[],args=[],seen=new Set();for(const [k,v] of url.searchParams){if(k==='limit'||k==='offset')continue;
 if(table==='jobs'&&k==='visits'){withVisits=v==='1';continue;}if(seen.has(k))return json({error:'Unsupported filter'},400);seen.add(k);
 if(listEnabled&&k==='sort'){if(!Object.hasOwn(listSorts,v))return json({error:'Unsupported sort'},400);order=listSorts[v];continue;}
 if(listEnabled&&['date_from','date_to'].includes(k)){if(!/^\d{4}-\d\d-\d\d$/.test(v)||!Number.isFinite(Date.parse(v)))return json({error:'Invalid date'},400);where.push('date('+dateCol+')'+(k==='date_from'?'>=':'<=')+'?');args.push(v);continue;}
 if(listEnabled&&price&&['min_price','max_price'].includes(k)){if(!/^\d+$/.test(v)||!Number.isSafeInteger(Number(v)))return json({error:'Invalid price'},400);where.push(price+(k==='min_price'?'>=':'<=')+'?');args.push(Number(v));continue;}
 if(listEnabled&&k==='customer'&&table!=='customers'){where.push("instr(lower(coalesce(customer_name,'')),lower(?))>0");args.push(v.slice(0,100));continue;}
 if(listEnabled&&k==='city'&&table==='customers'){where.push("instr(lower(coalesce(billing_city,'')),lower(?))>0");args.push(v.slice(0,100));continue;}
 if(listEnabled&&k==='crew'&&table==='jobs'){where.push("instr(lower(coalesce(crew_names,'')),lower(?))>0");args.push(v.slice(0,100));continue;}
 if(listEnabled&&k==='overdue'&&table==='invoices'&&v==='1'){where.push("status IN ('sent','partial') AND due_date < date('now')");continue;}
 if(k==='q'&&spec.search){where.push(spec.search+" LIKE ? ESCAPE '\\'");args.push('%'+v.slice(0,100).replace(/[\\%_]/g,c=>'\\'+c)+'%');continue;}
 const range=/^(.+)_(from|to)$/.exec(k);if(range&&(spec.ranges||[]).includes(range[1])){if(!Number.isFinite(Date.parse(v))||!v.endsWith('Z'))return json({error:'Use UTC ISO date'},400);where.push(range[1]+(range[2]==='from'?'>=?':'<?'));args.push(v);continue;}
 if(!(spec.filters||[]).includes(k))return json({error:'Unsupported filter'},400);where.push(k+'=?');args.push(v);}
 const rows=await env.DB.prepare(base+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY '+order+' LIMIT ? OFFSET ?').bind(...args,Math.trunc(limit),offset).all();
 // Calendars ask for visits=1: a job's extra dates (visit 2, 3…) come back as extra rows on those dates.
 if(withVisits&&!offset){
  const from=url.searchParams.get('scheduled_start_from'),to=url.searchParams.get('scheduled_start_to'),st=url.searchParams.get('status');
  const vw=['1=1'],va=[];
  if(from){vw.push('v.starts_at>=?');va.push(from);}if(to){vw.push('v.starts_at<?');va.push(to);}if(st){vw.push('b.status=?');va.push(st);}
  const vis=(await env.DB.prepare('SELECT b.*,v.id visit_id,v.position visit_pos,v.starts_at v_start,v.ends_at v_end,v.all_day v_all,(SELECT count(*) FROM job_visits x WHERE x.job_id=b.id) visit_count FROM job_visits v JOIN ('+base+') b ON b.id=v.job_id WHERE '+vw.join(' AND ')+' ORDER BY v.starts_at LIMIT 200').bind(...va).all()).results;
  if(vis.length){
   const extra=vis.map(({visit_pos,v_start,v_end,v_all,visit_count,...b})=>({...b,title:(b.title||'Job')+' · visit '+(visit_pos+2)+' of '+(visit_count+1),scheduled_start:v_start,scheduled_end:v_end,all_day:v_all,visit_no:visit_pos+2,visit_count:visit_count+1}));
   return json([...rows.results,...extra].sort((a,b)=>String(a.scheduled_start||'9').localeCompare(String(b.scheduled_start||'9'))));
  }
 }
 return json(rows.results);}
 if(request.method==='GET'&&id){const row=await env.DB.prepare(base+' WHERE id=?').bind(id).first();return row?json(row):json({error:'Not found'},404);}
 if(request.method==='POST'&&!id){const body=addressFields(table,validate(table,await request.json()));await checkLinks(env.DB,table,body);
  // The same site address twice for one client: return the existing property instead of a duplicate.
  if(table==='properties'){const key=addressKey(body.address);const dup=(await env.DB.prepare('SELECT id,address FROM properties WHERE customer_id=?').bind(body.customer_id).all()).results.find(p=>addressKey(p.address)===key);if(dup)return json({id:dup.id,existing:true},200);}
  // A job is named after its client unless a title is given.
  if(table==='expenses'&&/dump|dispos/i.test(String(body.category||''))&&(await env.DB.prepare("SELECT count(*) n FROM expenses WHERE job_id=? AND (lower(category) LIKE '%dump%' OR lower(category) LIKE '%dispos%')").bind(body.job_id).first()).n>=5)
   return json({error:'A job can have up to 5 dump costs. Change an existing one instead.'},400);
  if(table==='jobs'&&!body.title)body.title=(await env.DB.prepare('SELECT name FROM customers WHERE id=?').bind(body.customer_id).first())?.name||'Job';const keys=Object.keys(body),newId=crypto.randomUUID();await env.DB.prepare('INSERT INTO '+table+' (id,'+keys.join(',')+') VALUES (?,'+keys.map(()=>'?').join(',')+')').bind(newId,...Object.values(body)).run();return json({id:newId},201);}
 if(request.method==='PATCH'&&id){const body=validate(table,await request.json(),true);const old=await env.DB.prepare('SELECT * FROM '+table+' WHERE id=?').bind(id).first();if(!old)return json({error:'Not found'},404);addressFields(table,body,old);for(const key of ['customer_id','job_id','property_id','quote_id'])if(key in body&&body[key]!==old[key])return json({error:'Linked record cannot be reassigned'},400);if(table==='invoices'&&['partial','paid'].includes(old.status))return json({error:'Invoices with recorded payments cannot be edited'},409);await checkLinks(env.DB,table,{...old,...body});const keys=Object.keys(body);const r=await env.DB.prepare('UPDATE '+table+' SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?'+(updateGuards[table]||'')).bind(...Object.values(body),id).run();if(!r.meta.changes)return json({error:'Record changed; reload and try again'},409);if(table==='jobs'&&'price_cents' in body&&body.price_cents!==old.price_cents&&!old.quote_id)return json({id,...await priceToInvoice(env.DB,id)});return json({id});}
 return json({error:'Method not allowed'},405);
 }catch(e){return json({error:e.status===400?e.message:'Invalid record or operation'},400);}
}
