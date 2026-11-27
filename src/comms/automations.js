// Automation engine. Business events (captured by database triggers) and time-based rules become queued texts.
// Every automation: enable/disable, editable template, timing, customer exceptions, delivery log, de-duplication.
// Transactional vs marketing determines which consent is required (see messaging.js).
import {getCompany} from '../documents.js';
import {getConfig,getCreds,newId,sqlTime,toDate,localParts} from './core.js';
import {enqueue} from './messaging.js';
import {textingState} from './setup.js';

const H=3600000,D=86400000;
export const AUTOMATIONS=[
 {key:'missed_call',label:'Missed-call text',category:'transactional',trigger:'Missed or unanswered call',timing:{delayMinutes:1},
  template:'Hi, this is {{company}}. Sorry we missed your call! Reply here with what you need removed (photos help) and we will get right back to you.'},
 {key:'request_confirmation',label:'New request confirmation',category:'transactional',trigger:'New request (website form, phone or manual)',timing:{delayMinutes:0},
  template:'Hi {{first_name}}, thanks for contacting {{company}}! We received your request and will reply shortly with a quote.'},
 {key:'appointment_confirmation',label:'Appointment confirmation',category:'transactional',trigger:'Job scheduled',timing:{delayMinutes:0},
  template:'Hi {{first_name}}, your {{company}} appointment is confirmed for {{date}} at {{time}}. Reply to this text if you need to make changes.'},
 {key:'appointment_reminder',label:'Appointment reminder',category:'transactional',trigger:'Before a scheduled job',timing:{hoursBefore:24},
  template:'Reminder from {{company}}: we will see you {{date}} at {{time}} at {{address}}. Reply here with any questions.'},
 {key:'on_my_way',label:'On-my-way notification',category:'transactional',trigger:'“On my way” button on a job',timing:{},
  template:'Hi {{first_name}}, the {{company}} crew is on the way and should arrive in about {{eta}} minutes.'},
 {key:'appointment_rescheduled',label:'Rescheduled appointment',category:'transactional',trigger:'Scheduled job moved',timing:{delayMinutes:0},
  template:'Hi {{first_name}}, your {{company}} appointment has been moved to {{date}} at {{time}}. Reply if that does not work for you.'},
 {key:'quote_delivery',label:'Quote delivery',category:'transactional',trigger:'Quote marked as sent',timing:{delayMinutes:0},
  template:'Hi {{first_name}}, your {{company}} quote #{{quote_number}} is {{quote_total}}. Review and approve it here: {{quote_link}}'},
 {key:'quote_followup',label:'Quote follow-up',category:'transactional',trigger:'Quote still awaiting response',timing:{afterDays:3,repeatDays:4,maxRepeats:2},
  template:'Hi {{first_name}}, just checking in on your {{company}} quote for {{quote_total}}. Want to get on the schedule? Reply here.'},
 {key:'quote_approved',label:'Quote approval confirmation',category:'transactional',trigger:'Quote approved',timing:{delayMinutes:0},
  template:'Thanks {{first_name}}! Your {{company}} quote is approved. We will text you to confirm your appointment time.'},
 {key:'job_completed',label:'Job completion notice',category:'transactional',trigger:'Job marked complete',timing:{delayMinutes:0},
  template:'Hi {{first_name}}, the {{company}} crew has finished. Thank you for choosing us!'},
 {key:'invoice_delivery',label:'Invoice delivery',category:'transactional',trigger:'Invoice marked as sent',timing:{delayMinutes:0},
  template:'Hi {{first_name}}, your {{company}} invoice #{{invoice_number}} for {{invoice_balance}} is ready.{{pay_link_sentence}}'},
 {key:'invoice_reminder',label:'Outstanding invoice reminder',category:'transactional',trigger:'Invoice still unpaid',timing:{afterDays:7,repeatDays:7,maxRepeats:3},
  template:'Hi {{first_name}}, a friendly reminder that invoice #{{invoice_number}} from {{company}} has {{invoice_balance}} outstanding.{{pay_link_sentence}}'},
 {key:'payment_confirmation',label:'Payment confirmation',category:'transactional',trigger:'Payment recorded',timing:{delayMinutes:0},
  template:'Thank you {{first_name}}! We received your payment of {{payment_amount}}. — {{company}}'},
 {key:'review_request',label:'Google review request',category:'marketing',trigger:'After a completed job',timing:{afterHours:3},
  template:'Thanks again for choosing {{company}}, {{first_name}}! If we did a good job, a quick Google review would mean a lot: {{review_link}}'},
 {key:'customer_followup',label:'Customer follow-up',category:'marketing',trigger:'After a completed job',timing:{afterDays:90},
  template:'Hi {{first_name}}, it is {{company}}. Have more junk piling up? Reply to this text and we will get you a fast quote.'},
];
const BY_KEY=Object.fromEntries(AUTOMATIONS.map(a=>[a.key,a]));
const EVENT_MAP={'call.missed':['missed_call'],'request.created':['request_confirmation'],'job.booked':['appointment_confirmation'],'job.rescheduled':['appointment_rescheduled'],
 'quote.sent':['quote_delivery'],'quote.approved':['quote_approved'],'job.completed':['job_completed'],'invoice.sent':['invoice_delivery'],'payment.created':['payment_confirmation']};

export async function listAutomations(env){
 const rows=Object.fromEntries((await env.DB.prepare('SELECT * FROM comm_automations').all()).results.map(r=>[r.key,r]));
 const stats={};for(const r of (await env.DB.prepare("SELECT automation_key k,status,count(*) n FROM comm_outbox WHERE created_at>=datetime('now','-30 days') AND automation_key IS NOT NULL GROUP BY automation_key,status").all()).results)(stats[r.k]??={})[r.status]=r.n;
 return AUTOMATIONS.map(a=>{const r=rows[a.key];return {...a,defaultTemplate:a.template,enabled:!!r?.enabled,template:r?.template||a.template,timing:{...a.timing,...(r?.settings?JSON.parse(r.settings):{})},last30Days:stats[a.key]||{}};});
}
export async function saveAutomation(env,key,body){
 const a=BY_KEY[key];if(!a)throw Object.assign(new Error('Unknown automation'),{status:404});
 const cur=(await listAutomations(env)).find(x=>x.key===key);
 const enabled='enabled' in body?!!body.enabled:cur.enabled;
 const template='template' in body?String(body.template||'').trim():cur.template;
 if(!template||template.length>1000)throw Object.assign(new Error('Template must be 1–1,000 characters'),{status:400});
 const timing={...cur.timing};
 for(const k of Object.keys(a.timing))if(body.timing&&k in body.timing){const v=body.timing[k];if(!Number.isFinite(v)||v<0||v>8760)throw Object.assign(new Error('Invalid timing'),{status:400});timing[k]=Math.round(v);}
 await env.DB.prepare("INSERT INTO comm_automations(key,enabled,template,settings,updated_at) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET enabled=excluded.enabled,template=excluded.template,settings=excluded.settings,updated_at=excluded.updated_at").bind(key,enabled?1:0,template,JSON.stringify(timing)).run();
 return (await listAutomations(env)).find(x=>x.key===key);
}

// ---- Templates ----
export function render(template,ctx){
 return String(template).replace(/\{\{\s*([a-z_]+)\s*\}\}/g,(_,k)=>ctx[k]!=null?String(ctx[k]):'').replace(/[ \t]+/g,' ').trim();
}
const money=c=>'$'+((c||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const num=id=>String(id).replace(/^([a-z-]+:)+/,'').slice(0,6).toUpperCase();
function when(iso,tz,allDay){
 const d=toDate(iso);if(!d)return {date:'',time:''};
 return {date:d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:allDay?'UTC':tz}),time:allDay?'(all day)':d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:tz})};
}
async function baseCtx(env,customer){
 const co=await getCompany(env);
 return {company:co.name,company_phone:co.phone,first_name:String(customer?.name||'').split(/\s+/)[0]||'there',customer_name:customer?.name||'',review_link:co.reviewLink||co.website||''};
}
async function customerById(env,id){return env.DB.prepare('SELECT * FROM customers WHERE id=?').bind(id).first();}
async function jobCtx(env,cfg,jobId){
 const j=await env.DB.prepare('SELECT j.*,p.address FROM jobs j LEFT JOIN properties p ON p.id=j.property_id WHERE j.id=?').bind(jobId).first();
 if(!j)return null;
 const c=await customerById(env,j.customer_id);
 return {customer:c,job:j,ctx:{...await baseCtx(env,c),...when(j.scheduled_start,cfg.hours.tz,j.all_day),job_title:j.title,address:j.address||'your property',eta:30}};
}
async function quoteCtx(env,quoteId){
 const q=await env.DB.prepare('SELECT * FROM quotes WHERE id=?').bind(quoteId).first();if(!q)return null;
 const c=await customerById(env,q.customer_id);
 return {customer:c,quote:q,ctx:{...await baseCtx(env,c),quote_number:num(q.id),quote_total:money(q.total_cents)}};
}
async function invoiceCtx(env,invoiceId,{withLink}={}){
 const i=await env.DB.prepare('SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid,j.customer_id FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE i.id=?').bind(invoiceId).first();
 if(!i)return null;
 const c=await customerById(env,i.customer_id),balance=Math.max(0,i.total_cents-i.paid);
 let link='';
 if(withLink&&balance>0){try{const {payLink}=await import('../stripe.js');link=(await payLink(env,'',i.id)).url;}catch{link='';}}
 return {customer:c,invoice:i,balance,ctx:{...await baseCtx(env,c),invoice_number:num(i.id),invoice_balance:money(balance),pay_link:link,pay_link_sentence:link?' Pay securely by card: '+link:' Reply here for payment options.'}};
}

async function queue(env,key,{customer,ctx,dedupeKey,at=new Date(),conversationId=null,to=null}){
 const a=(await listAutomations(env)).find(x=>x.key===key);
 if(!a?.enabled)return {skipped:'disabled'};
 const phone=to||customer?.phone_e164||customer?.phone;
 if(!phone)return {skipped:'no phone'};
 return enqueue(env,{to:phone,body:render(a.template,ctx),category:a.category,automationKey:key,dedupeKey,customerId:customer?.id||null,conversationId,at});
}

// Turns pending business events into queued texts. Failed events are retried (up to 5 attempts).
export async function processEvents(env,{limit=50}={}){
 const events=(await env.DB.prepare('SELECT * FROM comm_events WHERE processed_at IS NULL AND attempts<5 ORDER BY id LIMIT ?').bind(limit).all()).results;
 if(!events.length)return 0;
 const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
 const live=textingState(cfg,creds).ready;
 for(const ev of events){
  try{
   // While texting isn't set up, events are marked handled without queuing so nothing old fires later.
   if(live)for(const key of EVENT_MAP[ev.type]||[])await handle(env,cfg,key,ev);
   await env.DB.prepare("UPDATE comm_events SET processed_at=datetime('now'),error=NULL WHERE id=?").bind(ev.id).run();
  }catch(e){
   await env.DB.prepare('UPDATE comm_events SET attempts=attempts+1,error=? WHERE id=?').bind(String(e.message).slice(0,300),ev.id).run();
  }
 }
 return events.length;
}
async function handle(env,cfg,key,ev){
 const a=(await listAutomations(env)).find(x=>x.key===key);
 if(!a?.enabled)return;
 const at=new Date(Date.now()+(a.timing.delayMinutes??0)*60000);
 if(key==='missed_call'){
  const c=await env.DB.prepare('SELECT c.*,v.phone,v.customer_id FROM comm_calls c JOIN comm_conversations v ON v.id=c.conversation_id WHERE c.id=?').bind(ev.entity_id).first();
  if(!c)return;
  const customer=c.customer_id?await customerById(env,c.customer_id):null;
  // At most one missed-call text per caller per 12 hours.
  return queue(env,key,{customer,to:c.phone,conversationId:c.conversation_id,ctx:await baseCtx(env,customer),dedupeKey:'missed:'+c.phone+':'+Math.floor(Date.now()/(12*H)),at});
 }
 if(key==='request_confirmation'){
  const r=await env.DB.prepare('SELECT * FROM requests WHERE id=?').bind(ev.entity_id).first();if(!r)return;
  const customer=await customerById(env,r.customer_id);
  return queue(env,key,{customer,ctx:await baseCtx(env,customer),dedupeKey:'request:'+r.id,at});
 }
 if(key.startsWith('appointment_')||key==='job_completed'){
  const x=await jobCtx(env,cfg,ev.entity_id);if(!x)return;
  if(key!=='job_completed'&&(!x.job.scheduled_start||['cancelled','completed'].includes(x.job.status)))return;
  // Recurring visits are created weeks ahead; the client already agreed to the series, so no per-visit "booked" text.
  if(key==='appointment_confirmation'&&x.job.series_id)return;
  return queue(env,key,{customer:x.customer,ctx:x.ctx,dedupeKey:key+':'+x.job.id+':'+(key==='job_completed'?'':x.job.scheduled_start),at});
 }
 if(key==='quote_delivery'||key==='quote_approved'){
  const x=await quoteCtx(env,ev.entity_id);if(!x)return;
  // {{quote_link}} creates a secure Customer Hub link only when the template uses it.
  if(key==='quote_delivery'&&/\{\{\s*quote_link\s*\}\}/.test(a.template)&&x.customer){
   const {createHubLink}=await import('../hub.js');
   x.ctx.quote_link=(await createHubLink(env,null,x.customer.id,cfg.origin||'')).url+'/quotes/'+encodeURIComponent(x.quote.id);
  }
  return queue(env,key,{customer:x.customer,ctx:x.ctx,dedupeKey:key+':'+x.quote.id+(key==='quote_delivery'?':v'+(x.quote.version||1):''),at});
 }
 if(key==='invoice_delivery'){
  const x=await invoiceCtx(env,ev.entity_id,{withLink:true});if(!x||x.balance<=0)return;
  return queue(env,key,{customer:x.customer,ctx:x.ctx,dedupeKey:key+':'+x.invoice.id,at});
 }
 if(key==='payment_confirmation'){
  const p=await env.DB.prepare('SELECT * FROM payments WHERE id=?').bind(ev.entity_id).first();if(!p)return;
  const x=await invoiceCtx(env,p.invoice_id);if(!x)return;
  return queue(env,key,{customer:x.customer,ctx:{...x.ctx,payment_amount:money(p.amount_cents)},dedupeKey:key+':'+p.id,at});
 }
}

// Time-based automations: reminders and follow-ups. Safe to run repeatedly (dedupe keys).
export async function scanScheduled(env){
 const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
 if(!textingState(cfg,creds).ready)return 0;
 const list=Object.fromEntries((await listAutomations(env)).map(a=>[a.key,a]));
 const now=Date.now();let n=0;
 const a1=list.appointment_reminder;
 if(a1.enabled){
  const hb=a1.timing.hoursBefore??24;
  const jobs=(await env.DB.prepare("SELECT id FROM jobs WHERE status='scheduled' AND scheduled_start>? AND scheduled_start<=?").bind(new Date(now).toISOString(),new Date(now+hb*H).toISOString()).all()).results;
  for(const j of jobs){const x=await jobCtx(env,cfg,j.id);const r=await queue(env,'appointment_reminder',{customer:x.customer,ctx:x.ctx,dedupeKey:'appointment_reminder:'+j.id+':'+x.job.scheduled_start});if(r.id)n++;}
 }
 const followups=async(key,sql,idCol,builder)=>{
  const a=list[key];if(!a.enabled)return;
  const {afterDays=3,repeatDays=7,maxRepeats=1}=a.timing;
  const rows=(await env.DB.prepare(sql).all()).results;
  for(const row of rows){
   const base=toDate(row.since);if(!base)continue;
   const elapsed=(now-base.getTime())/D;
   if(elapsed<afterDays)continue;
   const k=Math.min(maxRepeats,Math.floor((elapsed-afterDays)/Math.max(1,repeatDays))+1);
   if(k<1||k>maxRepeats)continue;
   const x=await builder(row[idCol]);if(!x)continue;
   const r=await queue(env,key,{customer:x.customer,ctx:x.ctx,dedupeKey:key+':'+row[idCol]+':'+k});if(r.id)n++;
  }
 };
 await followups('quote_followup',"SELECT q.id,coalesce((SELECT max(created_at) FROM comm_events e WHERE e.type='quote.sent' AND e.entity_id=q.id),q.created_at) since FROM quotes q WHERE q.status='sent'",'id',id=>quoteCtx(env,id));
 await followups('invoice_reminder',"SELECT i.id,coalesce((SELECT max(created_at) FROM comm_events e WHERE e.type='invoice.sent' AND e.entity_id=i.id),i.created_at) since FROM invoices i WHERE i.status IN ('sent','partial')",'id',async id=>{const x=await invoiceCtx(env,id,{withLink:true});return x&&x.balance>0?x:null;});
 for(const key of ['review_request','customer_followup']){
  const a=list[key];if(!a.enabled)continue;
  const wait=key==='review_request'?(a.timing.afterHours??3)*H:(a.timing.afterDays??90)*D;
  const jobs=(await env.DB.prepare("SELECT e.entity_id id,max(e.created_at) since FROM comm_events e JOIN jobs j ON j.id=e.entity_id WHERE e.type='job.completed' AND j.status='completed' AND e.created_at<=? AND e.created_at>=? GROUP BY e.entity_id").bind(sqlTime(now-wait),sqlTime(now-wait-14*D)).all()).results;
  for(const j of jobs){const x=await jobCtx(env,cfg,j.id);if(!x)continue;const r=await queue(env,key,{customer:x.customer,ctx:x.ctx,dedupeKey:key+':'+j.id});if(r.id)n++;}
 }
 return n;
}

// Manual "On my way" from a job page.
export async function onMyWay(env,user,{jobId,eta}){
 const cfg=await getConfig(env);
 const x=await jobCtx(env,cfg,jobId);
 if(!x)throw Object.assign(new Error('Job not found'),{status:404});
 const a=(await listAutomations(env)).find(z=>z.key==='on_my_way');
 const minutes=Math.max(5,Math.min(240,Number(eta)||30));
 const phone=x.customer?.phone_e164;
 if(!phone)throw Object.assign(new Error('This client has no mobile number on file'),{status:400});
 const q=await enqueue(env,{to:phone,body:render(a.template,{...x.ctx,eta:minutes}),category:'transactional',automationKey:'on_my_way',dedupeKey:'on_my_way:'+jobId+':'+localParts(new Date(),cfg.hours.tz).date,userId:user.id,customerId:x.customer.id});
 if(q.duplicate)throw Object.assign(new Error('An on-my-way text was already sent for this job today'),{status:409});
 if(q.skipped)throw Object.assign(new Error(q.skipped),{status:400});
 const {processOutbox}=await import('./messaging.js');
 const [r]=await processOutbox(env,{ids:[q.id],immediate:true});
 if(r?.status!=='sent')throw Object.assign(new Error(r?.reason||'Not sent'),{status:400});
 return {sent:true};
}
export {newId};
