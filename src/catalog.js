// Products & services catalog (with packages and images) and custom fields on clients, jobs, quotes and invoices.
import {audit} from './auth.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Ask an owner or office manager to do this');};
const str=(v,max,name,req)=>{if(v==null||v===''){if(req)throw httpError(400,name+' is required');return null;}if(typeof v!=='string'||v.trim().length>max)throw httpError(400,'Invalid '+name.toLowerCase());return v.trim()||null;};
const cents=(v,name)=>{if(v==null||v==='')return 0;if(!Number.isSafeInteger(v)||v<0||v>100000000)throw httpError(400,'Invalid '+name);return v;};
const COLS='id,kind,name,description,category,unit,price_cents,cost_cents,taxable,addon,active,package_items,image_type,position,created_at,updated_at';

// ---------- Catalog ----------
export async function listCatalog(env,url){
 const all=url.searchParams.get('all')==='1',q=(url.searchParams.get('q')||'').trim().slice(0,100);
 const where=[],args=[];
 if(!all)where.push('active=1');
 if(q){where.push("(name LIKE ? ESCAPE '\\' OR coalesce(category,'') LIKE ? ESCAPE '\\' OR coalesce(description,'') LIKE ? ESCAPE '\\')");const p='%'+q.replace(/[\\%_]/g,c=>'\\'+c)+'%';args.push(p,p,p);}
 const rows=(await env.DB.prepare(`SELECT ${COLS} FROM catalog_items ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY coalesce(category,'~'),position,name COLLATE NOCASE LIMIT 500`).bind(...args).all()).results;
 return rows.map(r=>({...r,package_items:r.package_items?JSON.parse(r.package_items):null,has_image:!!r.image_type}));
}
async function cleanItem(env,b){
 const kind=['service','product','package'].includes(b?.kind)?b.kind:'service';
 const out={kind,name:str(b.name,120,'Name',true),description:str(b.description,2000,'Description'),category:str(b.category,60,'Category'),unit:str(b.unit,20,'Unit')||'each',
  price_cents:cents(b.price_cents,'price'),cost_cents:cents(b.cost_cents,'cost'),taxable:b.taxable?1:0,addon:b.addon?1:0,active:b.active===false?0:1,package_items:null};
 if(kind==='package'){
  const items=(Array.isArray(b.package_items)?b.package_items:[]).slice(0,30).map(x=>({item_id:String(x?.item_id||''),quantity:Number(x?.quantity)}));
  if(!items.length)throw httpError(400,'Add the items in this package');
  for(const x of items){if(!Number.isFinite(x.quantity)||x.quantity<=0||x.quantity>100000)throw httpError(400,'Invalid quantity in package');
   const it=await env.DB.prepare("SELECT kind FROM catalog_items WHERE id=?").bind(x.item_id).first();if(!it||it.kind==='package')throw httpError(400,'Packages can only contain services and products');}
  out.package_items=JSON.stringify(items);
 }
 return out;
}
export async function saveCatalogItem(env,user,id,b){
 requireManager(user);
 const x=await cleanItem(env,b);
 const vals=[x.kind,x.name,x.description,x.category,x.unit,x.price_cents,x.cost_cents,x.taxable,x.addon,x.active,x.package_items];
 if(id){const r=await env.DB.prepare("UPDATE catalog_items SET kind=?,name=?,description=?,category=?,unit=?,price_cents=?,cost_cents=?,taxable=?,addon=?,active=?,package_items=?,updated_at=datetime('now') WHERE id=?").bind(...vals,id).run();if(!r.meta.changes)throw httpError(404,'Item not found');}
 else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO catalog_items(kind,name,description,category,unit,price_cents,cost_cents,taxable,addon,active,package_items,id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(...vals,id).run();}
 await audit(env.DB,user.id,'catalog.saved',x.name);
 return {id};
}
// Lines to add to a quote or invoice for one catalog item (a package expands into its items).
export async function catalogLines(env,id,quantity=1){
 const it=await env.DB.prepare(`SELECT ${COLS} FROM catalog_items WHERE id=? AND active=1`).bind(id).first();
 if(!it)throw httpError(404,'Catalog item not found');
 const q=Number(quantity);if(!Number.isFinite(q)||q<=0||q>100000)throw httpError(400,'Invalid quantity');
 const line=(x,qty)=>({catalog_item_id:x.id,description:x.description?x.name+' — '+x.description:x.name,quantity:qty,unit_price_cents:x.price_cents,unit_cost_cents:x.cost_cents,optional:!!x.addon});
 if(it.kind!=='package')return [line(it,q)];
 const out=[];
 for(const p of JSON.parse(it.package_items||'[]')){const x=await env.DB.prepare(`SELECT ${COLS} FROM catalog_items WHERE id=?`).bind(p.item_id).first();if(x)out.push(line(x,p.quantity*q));}
 return out;
}
// Adds catalog lines to a draft quote or invoice and recalculates its total.
export async function addCatalogLines(env,user,b){
 requireManager(user);
 const target=b?.quote_id?'quote':b?.invoice_id?'invoice':null;
 if(!target)throw httpError(400,'Choose a quote or invoice');
 const parentId=b.quote_id||b.invoice_id;
 const {editableQuote}=await import('./workflows.js');
 const parent=await env.DB.prepare(target==='quote'?'SELECT 1 FROM quotes q WHERE q.id=? AND '+editableQuote('q'):"SELECT 1 FROM invoices WHERE id=? AND status='draft'").bind(parentId).first();
 if(!parent)throw httpError(409,target==='quote'?'Only draft quotes, or approved quotes not billed yet, can be changed':'Only drafts can be changed');
 const lines=await catalogLines(env,b.item_id,b.quantity??1);
 let pos=(await env.DB.prepare(`SELECT coalesce(max(position)+1,0) n FROM ${target}_line_items WHERE ${target}_id=?`).bind(parentId).first()).n;
 for(const l of lines){
  if(target==='quote')await env.DB.prepare('INSERT INTO quote_line_items(id,quote_id,description,quantity,unit_price_cents,optional,selected,position,catalog_item_id,unit_cost_cents) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),parentId,l.description,l.quantity,l.unit_price_cents,l.optional?1:0,l.optional?0:1,pos++,l.catalog_item_id,l.unit_cost_cents).run();
  else await env.DB.prepare('INSERT INTO invoice_line_items(id,invoice_id,description,quantity,unit_price_cents,position,catalog_item_id,unit_cost_cents) VALUES (?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),parentId,l.description,l.quantity,l.unit_price_cents,pos++,l.catalog_item_id,l.unit_cost_cents).run();
 }
 const {workflow}=await import('./workflows.js');
 const r=await workflow(env.DB,target==='quote'?'quote-recalculate':'invoice-recalculate',{id:parentId});
 return {added:lines.length,total_cents:r.body.total_cents};
}
// Catalog cost of a quote's chosen lines (lines without a known cost count as unknown, not $0).
export async function quoteCatalogCost(env,quoteId){
 const r=await env.DB.prepare("SELECT coalesce(sum(CAST(round(quantity*unit_cost_cents) AS INTEGER)),0) cost,sum(CASE WHEN unit_cost_cents IS NULL THEN 1 ELSE 0 END) unknown,count(*) n FROM quote_line_items WHERE quote_id=? AND (optional=0 OR selected=1)").bind(quoteId).first();
 return {costCents:r.cost,linesWithoutCost:r.unknown||0,lines:r.n};
}
const b64ToBytes=s=>{const bin=atob(s);const out=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out;};
export async function setCatalogImage(env,user,id,b){
 requireManager(user);
 if(b?.data==null){await env.DB.prepare('UPDATE catalog_items SET image=NULL,image_type=NULL WHERE id=?').bind(id).run();return {ok:true};}
 if(typeof b.data!=='string'||b.data.length>400000)throw httpError(413,'Image is too large');
 const bytes=b64ToBytes(b.data);
 const type=bytes[0]===0xFF&&bytes[1]===0xD8?'image/jpeg':bytes[0]===0x89&&bytes[1]===0x50?'image/png':null;
 if(!type)throw httpError(400,'Use a JPEG or PNG image');
 const r=await env.DB.prepare('UPDATE catalog_items SET image=?,image_type=? WHERE id=?').bind(bytes,type,id).run();
 if(!r.meta.changes)throw httpError(404,'Item not found');
 return {ok:true};
}
export async function catalogImage(env,id){
 const r=await env.DB.prepare('SELECT image,image_type FROM catalog_items WHERE id=?').bind(id).first();
 if(!r?.image)throw httpError(404,'No image');
 return new Response(new Uint8Array(r.image),{headers:{'Content-Type':r.image_type,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'"}});
}

// ---------- Custom fields ----------
const ENTITIES={customer:'customers',job:'jobs',quote:'quotes',invoice:'invoices'};
const TYPES=['text','number','date','select','checkbox'];
export async function listFields(env,user,entity){
 if(entity&&!ENTITIES[entity])throw httpError(400,'Unknown record type');
 const crew=levelOf(user)==='crew';
 return (await env.DB.prepare(`SELECT * FROM custom_fields WHERE 1=1 ${entity?'AND entity=?':''} ${crew?'AND crew_visible=1 AND active=1':''} ORDER BY entity,position,created_at`).bind(...(entity?[entity]:[])).all()).results.map(f=>({...f,options:f.options?JSON.parse(f.options):null}));
}
export async function saveField(env,user,id,b){
 requireManager(user);
 const label=str(b?.label,80,'Label',true);
 if(!id&&!ENTITIES[b.entity])throw httpError(400,'Choose where the field appears');
 if(!TYPES.includes(b.type))throw httpError(400,'Choose a field type');
 let options=null;
 if(b.type==='select'){const o=(Array.isArray(b.options)?b.options:[]).map(x=>String(x).trim()).filter(Boolean).slice(0,30);if(o.length<2)throw httpError(400,'Add at least two choices');options=JSON.stringify(o);}
 const flags=[b.crew_visible?1:0,b.active===false?0:1,Number.isInteger(b.position)?b.position:0];
 if(id){const r=await env.DB.prepare('UPDATE custom_fields SET label=?,type=?,options=?,crew_visible=?,active=?,position=? WHERE id=?').bind(label,b.type,options,...flags,id).run();if(!r.meta.changes)throw httpError(404,'Field not found');}
 else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO custom_fields(id,entity,label,type,options,crew_visible,active,position) VALUES (?,?,?,?,?,?,?,?)').bind(id,b.entity,label,b.type,options,...flags).run();}
 await audit(env.DB,user.id,'custom_field.saved',label);
 return {id};
}
async function canSeeRecord(env,user,entity,recordId){
 const r=await env.DB.prepare(`SELECT id FROM ${ENTITIES[entity]} WHERE id=?`).bind(recordId).first();
 if(!r)throw httpError(404,'Record not found');
 if(levelOf(user)==='crew'){
  if(entity!=='job'||!await env.DB.prepare('SELECT 1 FROM job_assignments WHERE job_id=? AND user_id=?').bind(recordId,user.id).first())throw httpError(404,'Record not found');
 }
}
export async function getValues(env,user,entity,recordId){
 if(!ENTITIES[entity])throw httpError(400,'Unknown record type');
 await canSeeRecord(env,user,entity,recordId);
 const fields=(await listFields(env,user,entity)).filter(f=>f.active);
 const vals=Object.fromEntries((await env.DB.prepare('SELECT field_id,value FROM custom_values WHERE record_id=?').bind(recordId).all()).results.map(v=>[v.field_id,v.value]));
 return fields.map(f=>({...f,value:vals[f.id]??null}));
}
export async function setValues(env,user,entity,recordId,b){
 requireManager(user);
 if(!ENTITIES[entity])throw httpError(400,'Unknown record type');
 await canSeeRecord(env,user,entity,recordId);
 const fields=Object.fromEntries((await listFields(env,user,entity)).map(f=>[f.id,f]));
 const values=b?.values&&typeof b.values==='object'?b.values:{};
 for(const [fid,raw] of Object.entries(values)){
  const f=fields[fid];if(!f)throw httpError(400,'Unknown field');
  let v=raw==null||raw===''?null:String(raw).trim();
  if(v!=null){
   if(v.length>1000)throw httpError(400,'“'+f.label+'” is too long');
   if(f.type==='number'&&!Number.isFinite(Number(v)))throw httpError(400,'“'+f.label+'” must be a number');
   if(f.type==='date'&&!/^\d{4}-\d\d-\d\d$/.test(v))throw httpError(400,'“'+f.label+'” must be a date');
   if(f.type==='select'&&!f.options.includes(v))throw httpError(400,'Choose an option for “'+f.label+'”');
   if(f.type==='checkbox')v=v==='true'||v==='1'?'true':null;
  }
  if(v==null)await env.DB.prepare('DELETE FROM custom_values WHERE field_id=? AND record_id=?').bind(fid,recordId).run();
  else await env.DB.prepare("INSERT INTO custom_values(field_id,record_id,value,updated_at) VALUES (?,?,?,datetime('now')) ON CONFLICT(field_id,record_id) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(fid,recordId,v).run();
 }
 return getValues(env,user,entity,recordId);
}
