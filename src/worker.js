import {estimate} from './costing.js';
import {workflow} from './workflows.js';
const specs={
 customers:{fields:['name','email','phone'],required:['name']},
 properties:{fields:['customer_id','address'],required:['customer_id','address']},
 requests:{fields:['customer_id','description','status'],required:['customer_id','description'],status:['new','reviewing','quoted','closed']},
 quotes:{fields:['customer_id','property_id','status','total_cents','estimated_cost_cents'],required:['customer_id','total_cents'],status:['draft','sent','approved','declined','expired']},
 jobs:{fields:['customer_id','quote_id','property_id','title','scheduled_start','scheduled_end','status'],required:['customer_id','title'],status:['unscheduled','scheduled','in_progress','completed','cancelled']},
 invoices:{fields:['job_id','total_cents','status'],required:['job_id','total_cents'],status:['draft','sent','void']},
 expenses:{fields:['job_id','category','amount_cents','weight_lb'],required:['job_id','category','amount_cents']}
};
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
 if(value===null||value===''){if(spec.required.includes(key))throw new Error(key+' required');if(key==='status'||key.endsWith('_cents'))throw new Error(key+' required');out[key]=null;continue;}
 if(key.endsWith('_cents')){if(!Number.isSafeInteger(value)||value<0)throw new Error('Invalid amount');}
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
 const parts=url.pathname.split('/').filter(Boolean);const table=parts[1],id=parts[2];if(parts.length>3)return json({error:'Not found'},404);
 if(table==='workflows'&&id&&request.method==='POST'){const result=await workflow(env.DB,id,await request.json());return json(result.body,result.status);}
 if(table==='estimate'&&request.method==='POST')return json(estimate(await request.json()));
 if(table==='dashboard'&&request.method==='GET'){
 const result=await env.DB.batch([env.DB.prepare('SELECT count(*) n FROM customers'),env.DB.prepare("SELECT count(*) n FROM jobs WHERE status IN ('scheduled','in_progress')"),env.DB.prepare("SELECT coalesce(sum(total_cents),0) n FROM quotes WHERE status='approved'"),env.DB.prepare("SELECT coalesce(sum(total_cents),0) n FROM invoices WHERE status='sent'")]);return json({customers:result[0].results[0].n,activeJobs:result[1].results[0].n,approvedQuoteCents:result[2].results[0].n,sentInvoiceCents:result[3].results[0].n});}
 if(!Object.hasOwn(specs,table))return json({error:'Not found'},404);
 if(request.method==='GET'&&!id){const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit'))||50));const offset=Math.max(0,Math.trunc(Number(url.searchParams.get('offset'))||0));const rows=await env.DB.prepare('SELECT * FROM '+table+' ORDER BY id LIMIT ? OFFSET ?').bind(Math.trunc(limit),offset).all();return json(rows.results);}
 if(request.method==='GET'&&id){const row=await env.DB.prepare('SELECT * FROM '+table+' WHERE id=?').bind(id).first();return row?json(row):json({error:'Not found'},404);}
 if(request.method==='POST'&&!id){const body=validate(table,await request.json());await checkLinks(env.DB,table,body);const keys=Object.keys(body),newId=crypto.randomUUID();await env.DB.prepare('INSERT INTO '+table+' (id,'+keys.join(',')+') VALUES (?,'+keys.map(()=>'?').join(',')+')').bind(newId,...Object.values(body)).run();return json({id:newId},201);}
 if(request.method==='PATCH'&&id){const body=validate(table,await request.json(),true);const old=await env.DB.prepare('SELECT * FROM '+table+' WHERE id=?').bind(id).first();if(!old)return json({error:'Not found'},404);for(const key of ['customer_id','job_id','property_id','quote_id'])if(key in body&&body[key]!==old[key])return json({error:'Linked record cannot be reassigned'},400);await checkLinks(env.DB,table,{...old,...body});const keys=Object.keys(body);await env.DB.prepare('UPDATE '+table+' SET '+keys.map(k=>k+'=?').join(',')+' WHERE id=?').bind(...Object.values(body),id).run();return json({id});}
 return json({error:'Method not allowed'},405);
 }catch(e){return json({error:'Invalid record or operation'},400);}
}};
