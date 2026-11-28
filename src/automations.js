// Automation engine. Business events (recorded by database triggers, plus time-based sweeps) are matched to
// rules; each match becomes a "run" with its own history. Runs can wait (delay / business hours), wait for an
// owner's approval, or run in test mode (nothing is sent or changed — the log shows what would have happened).
// Every run has a unique (rule, event) key, so retries and repeated events never act twice.
import {num} from './numbers.js';
import {audit} from './auth.js';
import {notify} from './notify.js';
import {getCompany} from './documents.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const SYSTEM={id:null,role:'owner',name:'Automation'};
const money=c=>'$'+((c||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const sqlTime=d=>new Date(d).toISOString().replace('T',' ').slice(0,19);
const enc=encodeURIComponent;

// ---------- Catalog ----------
export const TRIGGERS={
 'request.created':{label:'New request received',entity:'request'},
 'call.missed':{label:'Missed call',entity:'call'},
 'customer.created':{label:'New client created',entity:'customer'},
 'quote.sent':{label:'Quote sent',entity:'quote'},
 'quote.viewed':{label:'Quote viewed by client',entity:'quote'},
 'quote.changes_requested':{label:'Client asked for quote changes',entity:'quote'},
 'quote.approved':{label:'Quote approved',entity:'quote'},
 'quote.declined':{label:'Quote declined',entity:'quote'},
 'quote.unanswered':{label:'Quote unanswered for 7 days',entity:'quote'},
 'deposit.received':{label:'Deposit received',entity:'quote'},
 'job.booked':{label:'Appointment scheduled',entity:'job'},
 'job.rescheduled':{label:'Appointment rescheduled',entity:'job'},
 'appointment.approaching':{label:'Appointment is tomorrow (24 hours before)',entity:'job'},
 'employee.assigned':{label:'Employee assigned to a job',entity:'job'},
 'job.in_progress':{label:'Job started',entity:'job'},
 'job.completed':{label:'Job completed',entity:'job'},
 'invoice.created':{label:'Invoice created',entity:'invoice'},
 'invoice.sent':{label:'Invoice sent',entity:'invoice'},
 'invoice.due':{label:'Invoice due today',entity:'invoice'},
 'invoice.overdue':{label:'Invoice overdue',entity:'invoice'},
 'payment.created':{label:'Payment received',entity:'payment'},
 'payment.failed':{label:'Payment failed (card declined)',entity:'invoice'},
 'customer.inactive':{label:'Client inactive for a year',entity:'customer'},
 'timesheet.submitted':{label:'Employee clocked out (timesheet entry)',entity:'time'},
 'integration.sync_failed':{label:'QuickBooks or Google sync failed',entity:'integration'},
 'vehicle.maintenance_due':{label:'Vehicle maintenance due within 7 days',entity:'vehicle'},
 'briefing.daily':{label:'Every morning at 6 AM',entity:'business'},
 'summary.weekly':{label:'Every Monday at 7 AM',entity:'business'},
};
// Fields usable in conditions, per entity.
export const FIELDS={
 request:{source:'Where it came from (website, hub, manual)',has_email:'Client has email',has_phone:'Client has phone'},
 call:{known_client:'Caller is a known client'},
 customer:{has_email:'Client has email',has_phone:'Client has phone',jobs_completed:'Completed jobs'},
 quote:{status:'Quote status',total_cents:'Quote total (cents)',deposit_cents:'Deposit required (cents)',deposit_paid_cents:'Deposit paid (cents)',has_job:'Has a job',viewed:'Viewed by client',has_email:'Client has email',has_phone:'Client has phone'},
 job:{status:'Job status',recurring:'Recurring visit',has_crew:'Has crew assigned',has_invoice:'Has an invoice',has_quote:'Linked to a quote',checklists_done:'Required checklists finished',has_email:'Client has email',has_phone:'Client has phone'},
 invoice:{status:'Invoice status',balance_cents:'Balance due (cents)',days_overdue:'Days overdue',recurring:'From a recurring visit',has_email:'Client has email',has_phone:'Client has phone'},
 payment:{amount_cents:'Amount (cents)',provider:'Method (stripe, cash, check, other)',paid_in_full:'Invoice now paid in full',has_email:'Client has email',has_phone:'Client has phone'},
 time:{minutes:'Minutes worked'},
 integration:{service:'Service (QuickBooks, Google Calendar)'},
 vehicle:{days_until:'Days until due',vehicle_kind:'Vehicle type (truck, trailer, dump_truck, other)'},
 business:{},
};
export const ACTIONS={
 notify:'Notify the team (in-app)',create_task:'Create a task / follow-up',send_email:'Email the client',send_sms:'Text the client',
 create_job:'Create a job from the approved quote',create_invoice:'Create a draft invoice for the job',send_invoice:'Send the invoice to the client',
 update_status:'Update a status',assign_employee:'Assign an employee to the job',request_review:'Ask the client for a review (text)',
 sync_quickbooks:'Sync QuickBooks now',escalate:'Escalate to the owner',email_owner:'Email me (the company email)',
};
const REPEATABLE=new Set(['payment.failed','job.rescheduled','invoice.sent','quote.sent','employee.assigned','integration.sync_failed']);

// ---------- Context: everything a rule can test or put in a message ----------
async function customerCtx(env,id){
 const c=id?await env.DB.prepare('SELECT * FROM customers WHERE id=?').bind(id).first():null;
 return {customer:c,customer_id:c?.id||null,customer_name:c?.name||'',first_name:String(c?.name||'').split(/\s+/)[0]||'there',customer_email:c?.email||'',customer_phone:c?.phone||'',has_email:!!c?.email,has_phone:!!(c?.phone_e164||c?.phone)};
}
export async function buildContext(env,trigger,entityId,data={}){
 const t=TRIGGERS[trigger];if(!t)throw new Error('Unknown trigger');
 const co=await getCompany(env);
 const base={company:co.name,company_phone:co.phone,review_link:co.reviewLink||co.website||'',entity:t.entity,entity_id:entityId,...data};
 const D=env.DB;
 if(t.entity==='quote'){
  const q=await D.prepare('SELECT q.*,(SELECT coalesce(sum(amount_cents),0) FROM quote_deposits d WHERE d.quote_id=q.id) deposit_paid_cents,(SELECT count(*) FROM jobs j WHERE j.quote_id=q.id) jobs FROM quotes q WHERE q.id=?').bind(entityId).first();
  if(!q)return null;
  return {...base,...await customerCtx(env,q.customer_id),quote:q,status:q.status,total_cents:q.total_cents,deposit_cents:q.deposit_cents||0,deposit_paid_cents:q.deposit_paid_cents,has_job:q.jobs>0,viewed:!!q.viewed_at,quote_number:num(q),quote_total:money(q.total_cents),link:'#/quotes/'+enc(q.id)};
 }
 if(t.entity==='job'){
  const j=await D.prepare(`SELECT j.*,p.address,(SELECT group_concat(coalesce(u.name,u.username),', ') FROM job_assignments a JOIN users u ON u.id=a.user_id WHERE a.job_id=j.id) crew_names,(SELECT count(*) FROM job_assignments a WHERE a.job_id=j.id) crew_count,
   (SELECT count(*) FROM invoices i WHERE i.job_id=j.id) invoices,(SELECT count(*) FROM job_forms f WHERE f.job_id=j.id AND f.required=1 AND f.status<>'completed') open_forms FROM jobs j LEFT JOIN properties p ON p.id=j.property_id WHERE j.id=?`).bind(entityId).first();
  if(!j)return null;
  const cfg=await (await import('./comms/core.js')).getConfig(env).catch(()=>({hours:{tz:'America/New_York'}}));
  const d=j.scheduled_start?new Date(j.scheduled_start):null,tz=cfg.hours?.tz||'America/New_York';
  return {...base,...await customerCtx(env,j.customer_id),job:j,status:j.status,recurring:!!j.series_id,has_crew:j.crew_count>0,has_invoice:j.invoices>0,has_quote:!!j.quote_id,checklists_done:j.open_forms===0,
   job_title:j.title,address:j.address||'',crew_names:j.crew_names||'',job_date:d?d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:j.all_day?'UTC':tz}):'',job_time:d&&!j.all_day?d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:tz}):'',link:'#/jobs/'+enc(j.id)};
 }
 if(t.entity==='invoice'){
  const i=await D.prepare("SELECT i.*,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid,j.customer_id,j.series_id,j.title job_title FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE i.id=?").bind(entityId).first();
  if(!i)return null;
  const today=new Date().toISOString().slice(0,10),bal=Math.max(0,i.total_cents-i.paid);
  const overdue=i.due_date&&i.due_date<today&&bal>0?Math.floor((Date.parse(today)-Date.parse(i.due_date))/86400000):0;
  return {...base,...await customerCtx(env,i.customer_id),invoice:i,status:i.status,balance_cents:bal,days_overdue:overdue,recurring:!!i.series_id,invoice_number:num(i),invoice_balance:money(bal),job_title:i.job_title,due_date:i.due_date||'',link:'#/invoices/'+enc(i.id)};
 }
 if(t.entity==='payment'){
  const p=await D.prepare("SELECT p.*,i.total_cents,i.id invoice_id,i.number invoice_number,j.customer_id,(SELECT coalesce(sum(x.amount_cents),0) FROM payments x WHERE x.invoice_id=i.id) paid FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN jobs j ON j.id=i.job_id WHERE p.id=?").bind(entityId).first();
  if(!p)return null;
  return {...base,...await customerCtx(env,p.customer_id),payment:p,amount_cents:p.amount_cents,provider:p.provider,paid_in_full:p.paid>=p.total_cents,payment_amount:money(p.amount_cents),invoice_number:num({id:p.invoice_id,number:p.invoice_number}),link:'#/invoices/'+enc(p.invoice_id)};
 }
 if(t.entity==='request'){
  const r=await D.prepare('SELECT * FROM requests WHERE id=?').bind(entityId).first();if(!r)return null;
  return {...base,...await customerCtx(env,r.customer_id),request:r,source:r.source,request_text:String(r.description||'').slice(0,200),link:'#/requests/'+enc(r.id)};
 }
 if(t.entity==='call'){
  const c=await D.prepare('SELECT c.*,v.phone,v.customer_id FROM comm_calls c JOIN comm_conversations v ON v.id=c.conversation_id WHERE c.id=?').bind(entityId).first();if(!c)return null;
  const cust=await customerCtx(env,c.customer_id);
  return {...base,...cust,call:c,phone:c.phone,known_client:!!c.customer_id,customer_name:cust.customer_name||c.phone,link:'#/comms'};
 }
 if(t.entity==='customer'){
  const cust=await customerCtx(env,entityId);if(!cust.customer)return null;
  const n=(await D.prepare("SELECT count(*) n FROM jobs WHERE customer_id=? AND status='completed'").bind(entityId).first()).n;
  return {...base,...cust,jobs_completed:n,link:'#/clients/'+enc(entityId)};
 }
 if(t.entity==='time'){
  const e=await D.prepare('SELECT t.*,coalesce(u.name,u.username) user_name,j.title job_title FROM time_entries t JOIN users u ON u.id=t.user_id LEFT JOIN jobs j ON j.id=t.job_id WHERE t.id=?').bind(entityId).first();if(!e)return null;
  const m=e.ended_at?Math.round((Date.parse(e.ended_at)-Date.parse(e.started_at))/60000):0;
  return {...base,time:e,minutes:m,employee_name:e.user_name,job_title:e.job_title||'general time',link:'#/time'};
 }
 if(t.entity==='vehicle'){
  const m=await D.prepare('SELECT m.*,v.name vehicle_name,v.kind FROM vehicle_maintenance m JOIN vehicles v ON v.id=m.vehicle_id WHERE m.id=?').bind(entityId).first();if(!m)return null;
  const days=Math.round((Date.parse(m.next_due_date)-Date.parse(new Date().toISOString().slice(0,10)))/86400000);
  return {...base,maintenance:m,vehicle_name:m.vehicle_name,vehicle_kind:m.kind,last_service:m.description,due_date:m.next_due_date,days_until:days,link:'#/fleet'};
 }
 if(t.entity==='business'){
  const {businessSummary}=await import('./reports.js');
  const s=await businessSummary(env,trigger==='summary.weekly'?'week':'day');
  return {...base,summary_text:s.lines.join('\n'),summary_title:s.title,link:'#/'};
 }
 if(t.entity==='integration')return {...base,service:data.service||'',record:data.record||'',error:data.error||'',link:'#/settings/integrations'};
 return base;
}

// ---------- Conditions ----------
const OPS={equals:(a,b)=>String(a)===String(b),not_equals:(a,b)=>String(a)!==String(b),gt:(a,b)=>Number(a)>Number(b),lt:(a,b)=>Number(a)<Number(b),is_true:a=>a===true||a===1,is_false:a=>!a,contains:(a,b)=>String(a??'').toLowerCase().includes(String(b).toLowerCase())};
export function conditionsPass(conds,ctx){
 for(const c of conds||[]){const f=OPS[c.op];if(!f||!f(ctx[c.field],c.value))return {ok:false,why:(c.field+' '+c.op.replace('_',' ')+(c.value!=null&&c.value!==''?' '+c.value:''))};}
 return {ok:true};
}
export const render=(tpl,ctx)=>String(tpl||'').replace(/\{\{\s*([a-z_]+)\s*\}\}/g,(_,k)=>ctx[k]!=null&&typeof ctx[k]!=='object'?String(ctx[k]):'').replace(/[ \t]+\n/g,'\n').trim();

// ---------- Validation ----------
function cleanRule(b){
 const name=typeof b?.name==='string'?b.name.trim():'';if(!name||name.length>120)throw httpError(400,'Name the automation');
 if(!TRIGGERS[b.trigger])throw httpError(400,'Choose a trigger');
 const entity=TRIGGERS[b.trigger].entity,fields=FIELDS[entity]||{};
 const cleanConds=list=>(Array.isArray(list)?list:[]).slice(0,10).map(c=>{if(!(c?.field in fields)||!OPS[c.op])throw httpError(400,'Invalid condition');return {field:c.field,op:c.op,value:c.value==null?null:String(c.value).slice(0,100)};});
 const actions=(Array.isArray(b.actions)?b.actions:[]).slice(0,10).map(a=>{
  if(!ACTIONS[a?.type])throw httpError(400,'Invalid action');
  const p=a.params&&typeof a.params==='object'?a.params:{};const params={};
  for(const [k,v] of Object.entries(p))if(/^[a-z_]{1,30}$/.test(k)&&(typeof v==='string'||typeof v==='number'||typeof v==='boolean'))params[k]=typeof v==='string'?v.slice(0,1500):v;
  if(['send_email','email_owner'].includes(a.type)&&(!params.subject||!params.body))throw httpError(400,'Email needs a subject and message');
  if(['send_sms','request_review'].includes(a.type)&&!params.body)throw httpError(400,'Text needs a message');
  if(['create_task','notify','escalate'].includes(a.type)&&!params.title)throw httpError(400,'Give it a title');
  return {type:a.type,params,when:cleanConds(a.when)};
 });
 if(!actions.length)throw httpError(400,'Add at least one action');
 const delay=Math.round(Number(b.delay_minutes||0));if(!Number.isFinite(delay)||delay<0||delay>525600)throw httpError(400,'Invalid delay');
 return {name,description:typeof b.description==='string'?b.description.slice(0,500):null,trigger:b.trigger,conditions:cleanConds(b.conditions),actions,delay_minutes:delay,
  business_hours:b.business_hours?1:0,require_approval:b.require_approval?1:0,test_mode:b.test_mode?1:0,enabled:b.enabled?1:0};
}

// ---------- Default workflows A–J (all start switched off) ----------
const H=60,DAY=1440;
export const DEFAULTS=[
 {key:'A',name:'A · New lead',description:'Website or hub request → confirm to the client → tell the team → follow-up task.',trigger:'request.created',actions:[
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'We got your request — {{company}}',body:'Hi {{first_name}},\n\nThanks for contacting {{company}}! We received your request and will get back to you shortly with a quote.\n\n{{company}} {{company_phone}}'}},
  {type:'notify',params:{title:'New request from {{customer_name}}',body:'{{request_text}}'}},
  {type:'create_task',params:{title:'Follow up on request from {{customer_name}}',due_hours:4}}]},
 {key:'B',name:'B · Quote follow-up',description:'3 days after a quote is sent, if it’s still waiting: remind the client and tell the owner.',trigger:'quote.sent',delay_minutes:3*DAY,business_hours:1,conditions:[{field:'status',op:'equals',value:'sent'}],actions:[
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'Your quote from {{company}}',body:'Hi {{first_name}},\n\nJust checking in on your quote #{{quote_number}} for {{quote_total}}. You can review and approve it here: {{quote_link}}\n\nAny questions? Just reply.\n\n{{company}} {{company_phone}}'}},
  {type:'create_task',params:{title:'Call {{customer_name}} about quote #{{quote_number}} ({{quote_total}})',due_hours:24}}]},
 {key:'C',name:'C · Approved quote',description:'Quote approved → make sure the deposit is in → create the job → tell the team and thank the client.',trigger:'quote.approved',actions:[
  {type:'create_job',when:[{field:'has_job',op:'is_false'}],params:{}},
  {type:'create_task',when:[{field:'deposit_cents',op:'gt',value:'0'},{field:'deposit_paid_cents',op:'lt',value:'1'}],params:{title:'Collect the deposit from {{customer_name}} (quote #{{quote_number}})',due_hours:24}},
  {type:'notify',params:{title:'{{customer_name}} approved quote #{{quote_number}} ({{quote_total}}) — schedule it'}},
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'Thank you — {{company}}',body:'Hi {{first_name}},\n\nThanks for approving your quote! We’ll be in touch shortly to confirm your appointment.\n\n{{company}} {{company_phone}}'}}]},
 {key:'D1',name:'D · Appointment confirmation',description:'Job scheduled → email the client and tell the assigned crew.',trigger:'job.booked',conditions:[{field:'recurring',op:'is_false'}],actions:[
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'Your appointment with {{company}}',body:'Hi {{first_name}},\n\nYou’re booked for {{job_date}} {{job_time}} at {{address}}. Reply to this email if you need to change anything.\n\n{{company}} {{company_phone}}'}},
  {type:'notify',when:[{field:'has_crew',op:'is_true'}],params:{to:'crew',title:'Scheduled: {{job_title}}',body:'{{job_date}} {{job_time}} · {{address}}'}}]},
 {key:'D2',name:'D · Appointment reminder',description:'24 hours before a visit → remind the client.',trigger:'appointment.approaching',actions:[
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'Reminder: {{company}} tomorrow',body:'Hi {{first_name}},\n\nA reminder that {{company}} is coming {{job_date}} {{job_time}} to {{address}}. Please make sure we can get to the items.\n\n{{company}} {{company_phone}}'}}]},
 {key:'E',name:'E · Job completion',description:'Job completed with checklists done → create the invoice → send it (after your approval).',trigger:'job.completed',require_approval:1,conditions:[{field:'checklists_done',op:'is_true'},{field:'has_invoice',op:'is_false'},{field:'recurring',op:'is_false'}],actions:[
  {type:'create_invoice',params:{}},{type:'send_invoice',params:{email:true,sms:false}}]},
 {key:'F',name:'F · Payment received',description:'Payment received → email a receipt → sync QuickBooks → ask for a review when paid in full.',trigger:'payment.created',actions:[
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'Payment received — thank you!',body:'Hi {{first_name}},\n\nWe received your payment of {{payment_amount}} for invoice #{{invoice_number}}. Thank you for choosing {{company}}!'}},
  {type:'sync_quickbooks',params:{}},
  {type:'request_review',when:[{field:'paid_in_full',op:'is_true'}],params:{body:'Thanks again for choosing {{company}}, {{first_name}}! If we did a great job, would you leave us a quick review? {{review_link}}'}}]},
 {key:'K',name:'K · Payment failed',description:'A card payment didn’t go through → tell the owner and ask the client to try again.',trigger:'payment.failed',actions:[
  {type:'notify',params:{title:'Payment failed for {{customer_name}} · invoice #{{invoice_number}}'}},
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'Your payment for invoice #{{invoice_number}} didn’t go through',body:'Hi {{first_name}},\n\nYour payment for invoice #{{invoice_number}} ({{invoice_balance}}) didn’t go through. You can try again or use a different card here: {{invoice_link}}\n\nThank you,\n{{company}}'}}]},
 {key:'G1',name:'G · Overdue invoice reminder',description:'Invoice overdue → remind the client.',trigger:'invoice.overdue',business_hours:1,actions:[
  {type:'send_email',when:[{field:'has_email',op:'is_true'}],params:{subject:'Invoice #{{invoice_number}} is past due',body:'Hi {{first_name}},\n\nA friendly reminder that invoice #{{invoice_number}} ({{invoice_balance}}) was due {{due_date}}. You can pay online here: {{invoice_link}}\n\nThank you!\n{{company}} {{company_phone}}'}}]},
 {key:'G2',name:'G · Overdue escalation',description:'Still unpaid 7 days after it went overdue → escalate to the owner.',trigger:'invoice.overdue',delay_minutes:7*DAY,conditions:[{field:'balance_cents',op:'gt',value:'0'},{field:'status',op:'not_equals',value:'void'}],actions:[
  {type:'escalate',params:{title:'Invoice #{{invoice_number}} for {{customer_name}} is {{days_overdue}} days overdue ({{invoice_balance}})'}}]},
 {key:'H',name:'H · Missed call',description:'Missed call → call-back task and a team alert. (The text back to the caller is under Settings → Phone → Automations.)',trigger:'call.missed',actions:[
  {type:'create_task',params:{title:'Call back {{customer_name}}',due_hours:1}},{type:'notify',params:{title:'Missed call from {{customer_name}}'}}]},
 {key:'I',name:'I · Timesheets to approve',description:'Someone clocks out → a weekly “approve timesheets” task for the office.',trigger:'timesheet.submitted',actions:[
  {type:'create_task',params:{title:'Approve this week’s timesheets',weekly:true,due_hours:72}}]},
 {key:'J',name:'J · Recurring visit billing',description:'Recurring visit completed → create the invoice → send it (after your approval).',trigger:'job.completed',require_approval:1,conditions:[{field:'recurring',op:'is_true'},{field:'has_invoice',op:'is_false'}],actions:[
  {type:'create_invoice',params:{}},{type:'send_invoice',params:{email:true,sms:false}}]},
 {key:'L',name:'L · Repeat customer check-in',description:'A client hasn’t booked in a year → a task to reach out personally (nothing is sent automatically).',trigger:'customer.inactive',conditions:[{field:'jobs_completed',op:'gt',value:'0'}],actions:[
  {type:'create_task',params:{title:'Check in with {{customer_name}} — no jobs in a year',due_hours:72}}]},
 {key:'M',name:'M · Vehicle maintenance',description:'A truck or trailer’s next service is due within 7 days → alert the team and add a task.',trigger:'vehicle.maintenance_due',actions:[
  {type:'notify',params:{title:'{{vehicle_name}} service due {{due_date}}'}},{type:'create_task',params:{title:'Book service for {{vehicle_name}} (due {{due_date}})',assign:'owner'}}]},
 {key:'N',name:'N · Daily owner briefing',description:'Every morning: today’s jobs, yesterday’s payments, overdue invoices and quotes waiting — emailed to you.',trigger:'briefing.daily',actions:[
  {type:'email_owner',params:{subject:'{{summary_title}}',body:'{{summary_text}}'}}]},
 {key:'O',name:'O · Weekly summary',description:'Monday morning: last week’s revenue, payments, jobs, new requests and quotes won — emailed to you.',trigger:'summary.weekly',actions:[
  {type:'email_owner',params:{subject:'{{summary_title}}',body:'{{summary_text}}'}}]},
 {key:'SYNC',name:'Sync problem alert',description:'QuickBooks or Google sync fails → alert the owner.',trigger:'integration.sync_failed',actions:[{type:'escalate',params:{title:'{{service}} sync failed: {{error}}'}}]},
];
export async function ensureDefaults(env){
 for(const d of DEFAULTS){
  await env.DB.prepare('INSERT OR IGNORE INTO automation_rules(id,template_key,name,description,trigger,conditions,actions,delay_minutes,business_hours,require_approval,enabled) VALUES (?,?,?,?,?,?,?,?,?,?,0)')
   .bind(crypto.randomUUID(),d.key,d.name,d.description,d.trigger,JSON.stringify(d.conditions||[]),JSON.stringify(d.actions.map(a=>({when:[],...a}))),d.delay_minutes||0,d.business_hours||0,d.require_approval||0).run();
 }
}

// ---------- Rules API ----------
const parseRule=r=>({...r,conditions:JSON.parse(r.conditions),actions:JSON.parse(r.actions)});
export async function listRules(env){
 await ensureDefaults(env);
 const rows=(await env.DB.prepare("SELECT r.*,(SELECT count(*) FROM automation_runs x WHERE x.rule_id=r.id AND x.created_at>=datetime('now','-30 days')) runs30,(SELECT count(*) FROM automation_runs x WHERE x.rule_id=r.id AND x.status='failed') failed FROM automation_rules r ORDER BY r.template_key IS NULL,r.template_key,r.name").all()).results;
 return {rules:rows.map(parseRule),triggers:TRIGGERS,fields:FIELDS,actions:ACTIONS};
}
export async function saveRule(env,user,id,body){
 if(user.role!=='owner'&&user.access==='crew')throw httpError(403,'Not allowed');
 if(id&&body&&Object.keys(body).length===1&&'enabled' in body){
  const r=await env.DB.prepare("UPDATE automation_rules SET enabled=?,updated_at=datetime('now'),updated_by=? WHERE id=?").bind(body.enabled?1:0,user.id,id).run();
  if(!r.meta.changes)throw httpError(404,'Automation not found');
  await audit(env.DB,user.id,'automation.'+(body.enabled?'enabled':'disabled'),id);
  return {id};
 }
 const r=cleanRule(body);
 const vals=[r.name,r.description,r.trigger,JSON.stringify(r.conditions),JSON.stringify(r.actions),r.delay_minutes,r.business_hours,r.require_approval,r.test_mode,r.enabled,user.id];
 if(id){
  const x=await env.DB.prepare("UPDATE automation_rules SET name=?,description=?,trigger=?,conditions=?,actions=?,delay_minutes=?,business_hours=?,require_approval=?,test_mode=?,enabled=?,updated_by=?,updated_at=datetime('now') WHERE id=?").bind(...vals,id).run();
  if(!x.meta.changes)throw httpError(404,'Automation not found');
 }else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO automation_rules(name,description,trigger,conditions,actions,delay_minutes,business_hours,require_approval,test_mode,enabled,updated_by,id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').bind(...vals,id).run();}
 await audit(env.DB,user.id,'automation.saved',r.name);
 return {id};
}
export async function listRuns(env,url){
 const st=url.searchParams.get('status'),rule=url.searchParams.get('rule_id');
 const where=[],args=[];if(st){where.push('x.status=?');args.push(st);}if(rule){where.push('x.rule_id=?');args.push(rule);}
 return (await env.DB.prepare(`SELECT x.*,r.name rule_name FROM automation_runs x JOIN automation_rules r ON r.id=x.rule_id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY x.created_at DESC LIMIT 100`).bind(...args).all()).results.map(r=>({...r,log:JSON.parse(r.log)}));
}
export async function decideRun(env,user,id,decision){
 if(user.role!=='owner'&&user.access==='crew')throw httpError(403,'Not allowed');
 if(decision==='approve'){const r=await env.DB.prepare("UPDATE automation_runs SET status='scheduled',run_at=?,decided_by=? WHERE id=? AND status='waiting_approval'").bind(sqlTime(Date.now()),user.id,id).run();if(!r.meta.changes)throw httpError(409,'Already handled');}
 else if(decision==='skip'){const r=await env.DB.prepare("UPDATE automation_runs SET status='skipped',error='Skipped by '||?,decided_by=?,finished_at=datetime('now') WHERE id=? AND status IN ('waiting_approval','scheduled','failed')").bind(user.name||user.username||'owner',user.id,id).run();if(!r.meta.changes)throw httpError(409,'Already handled');}
 else if(decision==='retry'){const r=await env.DB.prepare("UPDATE automation_runs SET status='scheduled',run_at=?,error=NULL,attempts=0 WHERE id=? AND status='failed'").bind(sqlTime(Date.now()),id).run();if(!r.meta.changes)throw httpError(409,'Only failed runs can be retried');}
 else throw httpError(400,'Unknown decision');
 await audit(env.DB,user.id,'automation.run.'+decision,id);
 await processRuns(env);
 return {ok:true};
}

// ---------- Events → runs ----------
async function nextBusinessTime(env,at){
 const {getConfig,isBusinessOpen}=await import('./comms/core.js');
 const cfg=await getConfig(env);let t=new Date(at);
 for(let i=0;i<7*48&&!isBusinessOpen(cfg,t);i++)t=new Date(t.getTime()+30*60000);
 return t;
}
export async function processEvents(env,{limit=50}={}){
 const events=(await env.DB.prepare('SELECT * FROM automation_events WHERE processed_at IS NULL AND attempts<5 ORDER BY id LIMIT ?').bind(limit).all()).results;
 if(!events.length)return 0;
 const rules=(await env.DB.prepare('SELECT * FROM automation_rules WHERE enabled=1').all()).results.map(parseRule);
 for(const ev of events){
  try{
   for(const r of rules.filter(r=>r.trigger===ev.type)){
    const data=ev.data?JSON.parse(ev.data):{};
    const dedupe=ev.dedupe_key||ev.type+':'+ev.entity_id+(data.user_id?':'+data.user_id:'')+(REPEATABLE.has(ev.type)?':'+ev.id:'');
    let at=new Date(Date.parse(ev.created_at.replace(' ','T')+'Z')+r.delay_minutes*60000);
    if(at<new Date())at=new Date();
    if(r.business_hours)at=await nextBusinessTime(env,at);
    await env.DB.prepare('INSERT OR IGNORE INTO automation_runs(id,rule_id,event_id,dedupe_key,trigger,entity_id,status,test,run_at) VALUES (?,?,?,?,?,?,?,?,?)')
     .bind(crypto.randomUUID(),r.id,ev.id,dedupe,ev.type,ev.entity_id,'scheduled',r.test_mode,sqlTime(at)).run();
   }
   await env.DB.prepare("UPDATE automation_events SET processed_at=datetime('now'),error=NULL WHERE id=?").bind(ev.id).run();
  }catch(e){await env.DB.prepare('UPDATE automation_events SET attempts=attempts+1,error=? WHERE id=?').bind(String(e.message).slice(0,300),ev.id).run();}
 }
 return events.length;
}

// ---------- Running ----------
async function execute(env,rule,run,ctx,log){
 const test=!!run.test,D=env.DB;
 const say=(msg,extra={})=>log.push({at:new Date().toISOString(),msg:(test?'[test] Would: ':'')+msg,...extra});
 for(const a of rule.actions){
  try{await runAction(env,rule,run,ctx,a,say,test);}
  catch(e){
   // A channel that isn't set up (e.g. Gmail not connected) skips this action; real failures stop the run for retry.
   if(e.status>=400&&e.status<500){say(ACTIONS[a.type]+' not done: '+e.message);continue;}
   throw e;
  }
 }
}
async function runAction(env,rule,run,ctx,a,say,test){
 const D=env.DB;
 {
  const p=a.params||{};
  const ok=conditionsPass(a.when,ctx);
  if(!ok.ok){say('Skipped “'+ACTIONS[a.type]+'” ('+ok.why+')');return;}
  // Links to the client hub are created only when a message uses them.
  for(const k of ['quote_link','invoice_link'])if((p.body||'').includes('{{'+k+'}}')&&!ctx[k]&&!test){
   const {createHubLink}=await import('./hub.js');const origin=(await (await import('./comms/core.js')).getConfig(env)).origin||'';
   if(ctx.customer_id){const l=await createHubLink(env,null,ctx.customer_id,origin);ctx[k]=l.url+(k==='quote_link'?'/quotes/':'/invoices/')+enc(ctx.entity_id);}
  }
  const text=s=>render(s,ctx);
  if(a.type==='notify'){
   const users=p.to==='crew'&&ctx.job?(await D.prepare('SELECT user_id FROM job_assignments WHERE job_id=?').bind(ctx.job.id).all()).results.map(r=>r.user_id):[null];
   if(!test)for(const u of users)await notify(env,{userId:u,kind:'automation',title:text(p.title),body:p.body?text(p.body):null,link:ctx.link||null,dedupeKey:'auto:'+run.id+':'+(u||'all')+':'+text(p.title).slice(0,40)});
   say('Notify '+(p.to==='crew'?'assigned crew':'the team')+': '+text(p.title));
  }else if(a.type==='create_task'||a.type==='escalate'){
   const owner=a.type==='escalate'||p.assign==='owner'?(await D.prepare("SELECT id FROM users WHERE role='owner' AND disabled=0 ORDER BY created_at LIMIT 1").first())?.id:null;
   const week=Math.floor(Date.now()/(7*86400000));
   const key=p.weekly?'task:'+rule.id+':week'+week:'task:'+run.id+':'+a.type;
   if(!test){
    await D.prepare('INSERT OR IGNORE INTO tasks(id,title,body,link,assigned_to,due_at,priority,rule_id,dedupe_key) VALUES (?,?,?,?,?,?,?,?,?)')
     .bind(crypto.randomUUID(),text(p.title).slice(0,300),p.body?text(p.body).slice(0,1000):null,ctx.link||null,owner,p.due_hours?new Date(Date.now()+Number(p.due_hours)*3600000).toISOString():null,a.type==='escalate'?1:0,rule.id,key).run();
    if(a.type==='escalate')await notify(env,{userId:owner,kind:'escalation',title:text(p.title),link:ctx.link||'#/tasks',dedupeKey:'esc:'+run.id});
   }
   say((a.type==='escalate'?'Escalate to owner: ':'Task: ')+text(p.title));
  }else if(a.type==='send_email'){
   if(!ctx.customer_email){say('No email address on file — email not sent');return;}
   if(!test){
    const {sendEmail,documentEmail}=await import('./email.js');const co=await getCompany(env);
    const body=text(p.body),link=(body.match(/https?:\/\/\S+/)||[])[0];
    const msg=documentEmail({company:co.name,logoUrl:null,heading:text(p.subject),intro:link?body.replace(link,'').trim():body,buttonLabel:/invoice/i.test(p.subject||'')?'View & pay':'Open',url:link||null,footer:null});
    await sendEmail(env,{to:ctx.customer_email,subject:text(p.subject),fromName:co.name,...msg,log:{customerId:ctx.customer_id,kind:'automation'}});
   }
   say('Email '+ctx.customer_email+': '+text(p.subject));
  }else if(a.type==='send_sms'||a.type==='request_review'){
   const to=ctx.customer?.phone_e164||ctx.customer?.phone||ctx.phone;
   if(!to){say('No phone number — text not sent');return;}
   const category=a.type==='request_review'?'marketing':(p.category==='marketing'?'marketing':'transactional');
   if(!test){
    const {enqueue,processOutbox}=await import('./comms/messaging.js');
    const q=await enqueue(env,{to,body:text(p.body),category,automationKey:'rule:'+rule.id,dedupeKey:'rule:'+run.id+':'+a.type,customerId:ctx.customer_id});
    if(q.skipped){say('Text not sent: '+q.skipped);return;}
    if(q.id){const [o]=await processOutbox(env,{ids:[q.id]});if(o&&o.status!=='sent'&&o.status!=='queued'){say('Text not sent: '+(o.reason||o.status));return;}}
   }
   say((a.type==='request_review'?'Review request text to ':'Text to ')+to+': '+text(p.body).slice(0,80));
  }else if(a.type==='create_job'){
   if(!ctx.quote){say('Not a quote — no job created');return;}
   if(!test){const {workflow}=await import('./workflows.js');const r=await workflow(D,'quote-to-job',{id:ctx.quote.id,title:'Junk removal — '+(ctx.customer_name||'client')});say(r.status===201?'Created job':'Job not created: '+r.body.error);}
   else say('Create a job from quote #'+ctx.quote_number);
  }else if(a.type==='create_invoice'){
   if(!ctx.job){say('Not a job — no invoice created');return;}
   if(!test){const {workflow}=await import('./workflows.js');const r=await workflow(D,'job-to-invoice',{id:ctx.job.id});
    if(r.status===201){ctx.invoice_id=r.body.id;say('Created draft invoice #'+num(r.body.id));}else say('Invoice not created: '+r.body.error);}
   else say('Create a draft invoice for '+ctx.job_title);
  }else if(a.type==='send_invoice'){
   const invId=ctx.invoice?.id||ctx.invoice_id||(ctx.job?(await D.prepare('SELECT id FROM invoices WHERE job_id=? ORDER BY created_at DESC LIMIT 1').bind(ctx.job.id).first())?.id:null);
   if(!invId){say('No invoice to send');return;}
   if(!test){const {sendInvoice}=await import('./billing.js');const origin=(await (await import('./comms/core.js')).getConfig(env)).origin||'';
    const r=await sendInvoice(env,SYSTEM,origin,invId,{email:!!p.email,sms:!!p.sms});
    const ch=Object.entries(r.results).map(([k,v])=>(k==='sms'?'text':'email')+(v.ok?' sent':' not sent ('+v.reason+')')).join(', ');say('Sent invoice #'+num(invId)+(ch?' — '+ch:' (link only)'));}
   else say('Send invoice'+(p.email?' by email':'')+(p.sms?' by text':''));
  }else if(a.type==='update_status'){
   const allowed={job:['scheduled','in_progress','completed','cancelled'],quote:['expired','declined'],invoice:['sent']};
   const table=ctx.entity==='job'?'jobs':ctx.entity==='quote'?'quotes':ctx.entity==='invoice'?'invoices':null;
   if(!table||!(allowed[ctx.entity]||[]).includes(p.status)){say('Status change not allowed here');return;}
   if(!test)await D.prepare('UPDATE '+table+' SET status=? WHERE id=?').bind(p.status,ctx.entity_id).run();
   say('Set '+ctx.entity+' status to '+p.status);
  }else if(a.type==='assign_employee'){
   if(!ctx.job||!p.user_id){say('No job or employee chosen');return;}
   const u=await D.prepare('SELECT coalesce(name,username) n FROM users WHERE id=? AND disabled=0').bind(p.user_id).first();
   if(!u){say('That employee is no longer active');return;}
   if(!test)await D.prepare('INSERT OR IGNORE INTO job_assignments(job_id,user_id) VALUES (?,?)').bind(ctx.job.id,p.user_id).run();
   say('Assign '+u.n+' to '+ctx.job_title);
  }else if(a.type==='email_owner'){
   const co=await getCompany(env),to=String(co.email||'').trim();
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)){say('No company email in Settings → Company — email not sent');return;}
   if(!test){
    const {sendEmail,documentEmail}=await import('./email.js');
    const origin=(await (await import('./comms/core.js')).getConfig(env)).origin||'';
    const msg=documentEmail({company:co.name,logoUrl:null,heading:text(p.subject),intro:text(p.body),buttonLabel:origin?'Open Jobfather':null,url:origin?origin+'/'+(ctx.link||''):null,footer:null});
    await sendEmail(env,{to,subject:text(p.subject),fromName:co.name,...msg,log:{customerId:null,kind:'automation'}});
   }
   say('Email '+to+': '+text(p.subject));
  }else if(a.type==='sync_quickbooks'){
   const {getSecret}=await import('./settings.js');
   if(!(await getSecret(env,'quickbooks').catch(()=>null))?.tokens){say('QuickBooks not connected — skipped');return;}
   if(!test){const {qbSync}=await import('./quickbooks.js');await qbSync(env);}
   say('Sync QuickBooks');
  }
 }
}
export async function processRuns(env,{limit=20}={}){
 const due=(await env.DB.prepare("SELECT * FROM automation_runs WHERE status='scheduled' AND run_at<=? ORDER BY run_at LIMIT ?").bind(sqlTime(Date.now()),limit).all()).results;
 let n=0;
 for(const run of due){
  const claim=await env.DB.prepare("UPDATE automation_runs SET status='running',attempts=attempts+1 WHERE id=? AND status='scheduled'").bind(run.id).run();
  if(!claim.meta.changes)continue;
  const log=JSON.parse(run.log||'[]');
  try{
   const raw=await env.DB.prepare('SELECT * FROM automation_rules WHERE id=?').bind(run.rule_id).first();
   if(!raw?.enabled){await finish(env,run.id,'skipped',log,'Automation was switched off');continue;}
   const rule=parseRule(raw);
   const ev=run.event_id?await env.DB.prepare('SELECT data FROM automation_events WHERE id=?').bind(run.event_id).first():null;
   const ctx=await buildContext(env,run.trigger,run.entity_id,ev?.data?JSON.parse(ev.data):{});
   if(!ctx){await finish(env,run.id,'skipped',log,'The record no longer exists');continue;}
   // Conditions are checked when the run is due, so a delayed follow-up sees the latest state.
   const c=conditionsPass(rule.conditions,ctx);
   if(!c.ok){log.push({at:new Date().toISOString(),msg:'Conditions not met: '+c.why});await finish(env,run.id,'skipped',log,null);continue;}
   if(rule.require_approval&&!run.decided_by&&!run.test){
    await env.DB.prepare("UPDATE automation_runs SET status='waiting_approval',log=? WHERE id=?").bind(JSON.stringify([...log,{at:new Date().toISOString(),msg:'Waiting for approval'}]),run.id).run();
    await notify(env,{kind:'approval',title:'Approval needed: '+rule.name+(ctx.customer_name?' — '+ctx.customer_name:''),link:'#/automations?tab=approvals',dedupeKey:'approve:'+run.id});
    continue;
   }
   await execute(env,rule,run,ctx,log);
   await finish(env,run.id,'done',log,null);n++;
  }catch(e){
   log.push({at:new Date().toISOString(),msg:'Error: '+e.message});
   if(run.attempts+1<3&&!(e.status>=400&&e.status<500)){await env.DB.prepare("UPDATE automation_runs SET status='scheduled',run_at=?,log=?,error=? WHERE id=?").bind(sqlTime(Date.now()+15*60000*(run.attempts+1)),JSON.stringify(log),String(e.message).slice(0,300),run.id).run();}
   else await finish(env,run.id,'failed',log,String(e.message).slice(0,300));
  }
 }
 return n;
}
const finish=(env,id,status,log,error)=>env.DB.prepare("UPDATE automation_runs SET status=?,log=?,error=?,finished_at=datetime('now') WHERE id=?").bind(status,JSON.stringify(log),error,id).run();

// ---------- Time-based events (run by the cron) ----------
export async function sweep(env,now=Date.now()){
 const D=env.DB,iso=t=>new Date(t).toISOString(),today=iso(now).slice(0,10);
 const add=(type,id,key)=>D.prepare('INSERT OR IGNORE INTO automation_events(type,entity_id,dedupe_key) VALUES (?,?,?)').bind(type,id,key).run();
 for(const j of (await D.prepare("SELECT id,scheduled_start FROM jobs WHERE status='scheduled' AND scheduled_start>? AND scheduled_start<=? LIMIT 100").bind(iso(now),iso(now+24*3600000)).all()).results)await add('appointment.approaching',j.id,'approaching:'+j.id+':'+j.scheduled_start);
 for(const i of (await D.prepare("SELECT i.id,i.due_date FROM invoices i WHERE i.status IN ('sent','partial') AND i.due_date IS NOT NULL AND i.due_date<=? AND i.total_cents>(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) LIMIT 200").bind(today).all()).results)
  await add(i.due_date===today?'invoice.due':'invoice.overdue',i.id,(i.due_date===today?'due:':'overdue:')+i.id+':'+i.due_date);
 for(const q of (await D.prepare("SELECT id,version FROM quotes WHERE status='sent' AND responded_at IS NULL AND sent_at<=? LIMIT 100").bind(sqlTime(now-7*86400000)).all()).results)await add('quote.unanswered',q.id,'unanswered:'+q.id+':v'+q.version);
 // Vehicle service coming up (the latest maintenance record per vehicle says when the next one is due).
 const soon=new Date(now+7*86400000).toISOString().slice(0,10),past=new Date(now-30*86400000).toISOString().slice(0,10);
 for(const m of (await D.prepare("SELECT m.id,m.next_due_date FROM vehicle_maintenance m JOIN vehicles v ON v.id=m.vehicle_id WHERE m.next_due_date IS NOT NULL AND m.next_due_date<=? AND m.next_due_date>=? AND NOT EXISTS (SELECT 1 FROM vehicle_maintenance x WHERE x.vehicle_id=m.vehicle_id AND (x.date>m.date OR (x.date=m.date AND x.created_at>m.created_at))) LIMIT 50").bind(soon,past).all()).results)
  await add('vehicle.maintenance_due',m.id,'maint:'+m.id+':'+m.next_due_date);
 // Owner emails: once a local day / week, only when such an automation is on (keeps the event table small).
 const wanted=new Set((await D.prepare("SELECT DISTINCT trigger FROM automation_rules WHERE enabled=1 AND trigger IN ('briefing.daily','summary.weekly')").all()).results.map(r=>r.trigger));
 if(wanted.size){
  const tz=(await (await import('./comms/core.js')).getConfig(env).catch(()=>null))?.hours?.tz||'America/New_York';
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',weekday:'short'}).formatToParts(new Date(now)).map(x=>[x.type,x.value]));
  const date=p.year+'-'+p.month+'-'+p.day,hour=Number(p.hour);
  if(wanted.has('briefing.daily')&&hour>=6)await add('briefing.daily','business','briefing:'+date);
  if(wanted.has('summary.weekly')&&p.weekday==='Mon'&&hour>=7)await add('summary.weekly','business','weekly:'+date);
 }
 const year=new Date(now).getUTCFullYear();
 for(const c of (await D.prepare("SELECT customer_id id FROM jobs WHERE status='completed' GROUP BY customer_id HAVING max(coalesce(scheduled_end,scheduled_start,'')) < ? LIMIT 100").bind(iso(now-365*86400000)).all()).results)await add('customer.inactive',c.id,'inactive:'+c.id+':'+year);
}
export async function automationsTick(env){
 await processEvents(env);
 await processRuns(env);
}
export async function automationsScheduled(env){
 await sweep(env);
 await processEvents(env,{limit:100});
 await processRuns(env,{limit:40});
}

// ---------- Tasks ----------
export async function listTasks(env,user,url){
 const st=url.searchParams.get('status')||'open';
 const mine=user.role!=='owner'&&user.access==='crew';
 return (await env.DB.prepare(`SELECT t.*,coalesce(u.name,u.username) assigned_name,r.name rule_name FROM tasks t LEFT JOIN users u ON u.id=t.assigned_to LEFT JOIN automation_rules r ON r.id=t.rule_id WHERE t.status=? ${mine?'AND t.assigned_to=?':''} ORDER BY t.priority DESC,coalesce(t.due_at,'9999'),t.created_at LIMIT 200`).bind(...(mine?[st,user.id]:[st])).all()).results;
}
export async function saveTask(env,user,id,b){
 if(id){
  const t=await env.DB.prepare('SELECT * FROM tasks WHERE id=?').bind(id).first();
  if(!t||(user.role!=='owner'&&user.access==='crew'&&t.assigned_to!==user.id))throw httpError(404,'Task not found');
  if(['done','dismissed','open'].includes(b?.status))await env.DB.prepare("UPDATE tasks SET status=?,completed_at=CASE WHEN ?='open' THEN NULL ELSE datetime('now') END,completed_by=CASE WHEN ?='open' THEN NULL ELSE ? END WHERE id=?").bind(b.status,b.status,b.status,user.id,id).run();
  if('assigned_to' in (b||{}))await env.DB.prepare('UPDATE tasks SET assigned_to=? WHERE id=?').bind(b.assigned_to||null,id).run();
  return {id};
 }
 const title=typeof b?.title==='string'?b.title.trim():'';if(!title||title.length>300)throw httpError(400,'Enter a task');
 const nid=crypto.randomUUID();
 await env.DB.prepare('INSERT INTO tasks(id,title,body,link,assigned_to,due_at,created_by) VALUES (?,?,?,?,?,?,?)').bind(nid,title,typeof b.body==='string'?b.body.slice(0,1000):null,typeof b.link==='string'&&b.link.startsWith('#/')?b.link.slice(0,200):null,b.assigned_to||null,typeof b.due_at==='string'&&!isNaN(Date.parse(b.due_at))?new Date(b.due_at).toISOString():null,user.id).run();
 return {id:nid};
}
