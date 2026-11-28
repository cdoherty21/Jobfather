// Universal search (top bar): clients, properties, requests, quotes, jobs, invoices, payments, team members,
// conversations and messages, checklists, and products & services. A few results per group, newest first.
// Crew accounts only find the jobs they're assigned to.
import {levelOf} from './team.js';
import {num} from './numbers.js';

const money=c=>'$'+(Number(c||0)/100).toFixed(2);
const PER=5;

export async function search(env,user,q){
 q=String(q||'').trim().slice(0,100);
 if(q.length<2)return {q,groups:[]};
 const like='%'+q.replace(/[\\%_]/g,m=>'\\'+m)+'%';
 const digits=q.replace(/\D/g,'');
 const phone=digits.length>=4?'%'+digits+'%':null;
 const number=/^#?\s*\d{1,9}$/.test(q)?Number(digits):null;
 const D=env.DB,L=" LIKE ?1 ESCAPE '\\'";
 const all=async(sql,...b)=>(await D.prepare(sql).bind(...b).all()).results;
 const groups=[];
 const add=(key,label,items)=>{if(items.length)groups.push({key,label,items});};

 if(levelOf(user)==='crew'){
  add('jobs','Jobs',(await all(`SELECT j.id,j.title,j.status,c.name FROM jobs j JOIN customers c ON c.id=j.customer_id JOIN job_assignments a ON a.job_id=j.id AND a.user_id=?2
   WHERE (j.title${L} OR c.name${L}) ORDER BY coalesce(j.scheduled_start,'') DESC,j.rowid DESC LIMIT ${PER}`,like,user.id))
   .map(r=>({title:r.title,sub:r.name+' · '+r.status.replace('_',' '),href:'#/jobs/'+encodeURIComponent(r.id)})));
  return {q,groups};
 }

 const [clients,props,reqs,quotes,jobs,invoices,payments,team,catalog,forms]=await Promise.all([
  all(`SELECT id,name,email,phone FROM customers WHERE name${L} OR email${L}${phone?" OR replace(replace(replace(replace(coalesce(phone,''),'-',''),' ',''),'(',''),')','') LIKE ?2 OR phone_e164 LIKE ?2":''} ORDER BY name COLLATE NOCASE LIMIT ${PER}`,like,...(phone?[phone]:[])),
  all(`SELECT p.id,p.address,p.customer_id,c.name FROM properties p JOIN customers c ON c.id=p.customer_id WHERE p.address${L} LIMIT ${PER}`,like),
  all(`SELECT r.id,r.description,r.status,c.name FROM requests r JOIN customers c ON c.id=r.customer_id WHERE r.description${L} OR c.name${L} ORDER BY r.created_at DESC LIMIT ${PER}`,like),
  all(`SELECT q.id,q.number,q.status,q.total_cents,c.name FROM quotes q JOIN customers c ON c.id=q.customer_id WHERE ${number!=null?'q.number=?2 OR ':''}c.name${L} OR q.message${L} ORDER BY q.created_at DESC LIMIT ${PER}`,like,...(number!=null?[number]:[])),
  all(`SELECT j.id,j.title,j.status,c.name FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.title${L} OR c.name${L} ORDER BY coalesce(j.scheduled_start,'') DESC,j.rowid DESC LIMIT ${PER}`,like),
  all(`SELECT i.id,i.number,i.status,i.total_cents,c.name FROM invoices i JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id WHERE ${number!=null?'i.number=?2 OR ':''}c.name${L} OR j.title${L} ORDER BY i.created_at DESC LIMIT ${PER}`,like,...(number!=null?[number]:[])),
  all(`SELECT p.id,p.invoice_id,p.amount_cents,p.provider,p.created_at,c.name,i.number FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id JOIN customers c ON c.id=j.customer_id
   WHERE c.name${L} OR coalesce(p.reference,'')${L}${number!=null?' OR i.number=?2':''} ORDER BY p.created_at DESC LIMIT ${PER}`,like,...(number!=null?[number]:[])),
  all(`SELECT id,coalesce(name,username) name,username,access,role FROM users WHERE disabled=0 AND (name${L} OR username${L}) LIMIT ${PER}`,like),
  all(`SELECT id,name,kind,price_cents FROM catalog_items WHERE active=1 AND (name${L} OR description${L}) ORDER BY name LIMIT ${PER}`,like),
  all(`SELECT f.id,f.name,f.job_id,j.title FROM job_forms f JOIN jobs j ON j.id=f.job_id WHERE f.name${L} ORDER BY f.created_at DESC LIMIT ${PER}`,like),
 ]);
 const enc=encodeURIComponent;
 add('clients','Clients',clients.map(r=>({title:r.name,sub:r.email||r.phone||'',href:'#/clients/'+enc(r.id)})));
 add('properties','Properties',props.map(r=>({title:r.address,sub:r.name,href:'#/clients/'+enc(r.customer_id)})));
 add('requests','Requests',reqs.map(r=>({title:r.name,sub:r.description.slice(0,80),href:'#/requests/'+enc(r.id)})));
 add('quotes','Quotes',quotes.map(r=>({title:'Quote #'+num(r)+' · '+r.name,sub:money(r.total_cents)+' · '+r.status,href:'#/quotes/'+enc(r.id)})));
 add('jobs','Jobs',jobs.map(r=>({title:r.title,sub:r.name+' · '+r.status.replace('_',' '),href:'#/jobs/'+enc(r.id)})));
 add('invoices','Invoices',invoices.map(r=>({title:'Invoice #'+num(r)+' · '+r.name,sub:money(r.total_cents)+' · '+r.status,href:'#/invoices/'+enc(r.id)})));
 add('payments','Payments',payments.map(r=>({title:money(r.amount_cents)+' from '+r.name,sub:r.provider+' · invoice #'+num({id:r.invoice_id,number:r.number})+' · '+String(r.created_at).slice(0,10),href:'#/invoices/'+enc(r.invoice_id)})));
 add('team','Team',team.map(r=>({title:r.name,sub:r.role==='owner'?'Owner':{crew:'Crew',office:'Office'}[r.access]||'Team member',href:user.role==='owner'?'#/settings/team':'#/time'})));
 // Conversations follow the phone system's own access rules.
 let commOk=false;try{const {requireComm}=await import('./comms/core.js');await requireComm(env,user,'agent');commOk=true;}catch{}
 if(commOk){
  const conv=await all(`SELECT v.id,v.phone,coalesce(c.name,v.display_name,v.phone) name,v.last_preview FROM comm_conversations v LEFT JOIN customers c ON c.id=v.customer_id
   WHERE c.name${L} OR v.display_name${L}${phone?' OR v.phone LIKE ?2':''} ORDER BY v.last_activity_at DESC LIMIT ${PER}`,like,...(phone?[phone]:[]));
  const msgs=q.length>=3?await all(`SELECT m.conversation_id,m.body,m.created_at,coalesce(c.name,v.display_name,v.phone) name FROM comm_messages m JOIN comm_conversations v ON v.id=m.conversation_id LEFT JOIN customers c ON c.id=v.customer_id
   WHERE m.body${L} ORDER BY m.created_at DESC LIMIT ${PER}`,like):[];
  add('conversations','Conversations',[...conv.map(r=>({title:r.name,sub:r.last_preview||r.phone,href:'#/comms/'+enc(r.id)})),...msgs.map(r=>({title:r.name,sub:'“'+String(r.body).slice(0,80)+'”',href:'#/comms/'+enc(r.conversation_id)}))].slice(0,PER*2));
 }
 add('checklists','Checklists',forms.map(r=>({title:r.name,sub:r.title,href:'#/jobs/'+enc(r.job_id)})));
 add('catalog','Products & services',catalog.map(r=>({title:r.name,sub:money(r.price_cents),href:'#/catalog?q='+enc(r.name)})));
 return {q,groups};
}
