// Text messaging: one outbox for every outgoing text (automated or typed) enforcing registration, consent,
// opt-outs, quiet hours, caps and de-duplication; inbound SMS/MMS; consent records.
import {audit} from '../auth.js';
import * as provider from './twilio.js';
import {getConfig,getCreds,httpError,newId,normalizePhone,destinationAllowed,conversationFor,touchConversation,hit,inQuietHours,nextSendTime,sqlTime} from './core.js';
import {textingState} from './setup.js';

const STOP=/^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout|opt out)\s*[.!]*\s*$/i;
const START=/^\s*(start|unstop|yes|subscribe)\s*[.!]*\s*$/i;

// ---- Consent ----
export async function getConsent(env,phone){
 return await env.DB.prepare('SELECT * FROM comm_consent WHERE phone=?').bind(phone).first()||{phone,transactional:'implied',marketing:'none',source:null};
}
export async function setConsent(env,phone,changes,source,userId=null){
 if(!phone)return;
 const cur=await getConsent(env,phone);
 const next={transactional:changes.transactional||cur.transactional,marketing:changes.marketing||cur.marketing};
 if(next.transactional===cur.transactional&&next.marketing===cur.marketing&&cur.source)return;
 await env.DB.batch([
  env.DB.prepare("INSERT INTO comm_consent(phone,transactional,marketing,source,updated_at) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(phone) DO UPDATE SET transactional=excluded.transactional,marketing=excluded.marketing,source=excluded.source,updated_at=excluded.updated_at").bind(phone,next.transactional,next.marketing,String(source||'').slice(0,80)),
  env.DB.prepare('INSERT INTO comm_consent_log(phone,change,source,user_id) VALUES (?,?,?,?)').bind(phone,'transactional='+next.transactional+' marketing='+next.marketing,String(source||'').slice(0,80),userId),
 ]);
}
function consentAllows(consent,category,cfg){
 if(consent.transactional==='opted_out')return {ok:false,reason:'Opted out (replied STOP)'};
 if(category==='marketing'&&consent.marketing!=='opted_in')return {ok:false,reason:'No marketing consent on file'};
 if(category==='transactional'&&cfg.messaging.requireExplicitTransactionalConsent&&consent.transactional!=='opted_in')return {ok:false,reason:'No texting consent on file'};
 return {ok:true};
}

// ---- Outbox ----
// Queues a text. dedupeKey makes the same automated message impossible to queue twice.
export async function enqueue(env,{to,body,media=null,category='transactional',automationKey=null,dedupeKey=null,userId=null,customerId=null,conversationId=null,at=new Date()}){
 const phone=normalizePhone(to);
 if(!phone)return {skipped:'Invalid phone number'};
 if(!body||!String(body).trim())throw httpError(400,'Message is empty');
 if(String(body).length>1600)throw httpError(400,'Messages are limited to 1,600 characters');
 const id=newId();
 const r=await env.DB.prepare('INSERT OR IGNORE INTO comm_outbox(id,dedupe_key,automation_key,category,conversation_id,customer_id,to_phone,body,media,scheduled_at,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  .bind(id,dedupeKey,automationKey,category,conversationId,customerId,phone,String(body).trim(),media?JSON.stringify(media):null,sqlTime(at),userId).run();
 if(!r.meta.changes)return {duplicate:true};
 return {id};
}

const finish=(env,id,status,reason,extra={})=>env.DB.prepare("UPDATE comm_outbox SET status=?,reason=?,provider_sid=coalesce(?,provider_sid),sent_at=CASE WHEN ? IN ('sent','delivered') THEN datetime('now') ELSE sent_at END WHERE id=?").bind(status,reason?String(reason).slice(0,300):null,extra.sid||null,status,id).run();
const requeue=(env,id,at,reason)=>env.DB.prepare("UPDATE comm_outbox SET status='queued',scheduled_at=?,reason=? WHERE id=?").bind(sqlTime(at),reason,id).run();

// Sends due texts (or specific ones). Returns per-row outcomes.
export async function processOutbox(env,{ids=null,limit=20,immediate=false}={}){
 const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
 const rows=ids
  ?(await env.DB.prepare('SELECT * FROM comm_outbox WHERE id IN ('+ids.map(()=>'?').join(',')+") AND status='queued'").bind(...ids).all()).results
  :(await env.DB.prepare("SELECT * FROM comm_outbox WHERE status='queued' AND scheduled_at<=datetime('now') ORDER BY scheduled_at LIMIT ?").bind(limit).all()).results;
 const out=[];
 const state=textingState(cfg,creds);
 let budgetPaused=null;
 for(const row of rows){
  const claimed=await env.DB.prepare("UPDATE comm_outbox SET status='sending',attempts=attempts+1 WHERE id=? AND status='queued'").bind(row.id).run();
  if(!claimed.meta.changes)continue;
  const auto=row.category!=='manual';
  const skip=async reason=>{await finish(env,row.id,auto?'skipped':'failed',reason);out.push({id:row.id,status:auto?'skipped':'failed',reason});};
  try{
   if(!state.ready){await skip(state.reason);continue;}
   const dest=destinationAllowed(row.to_phone,{allowInternational:cfg.calls.allowInternational});
   if(!dest.ok){await skip(dest.reason);continue;}
   const consent=await getConsent(env,row.to_phone);
   const ok=consentAllows(consent,auto?row.category:'manual',cfg);
   if(!ok.ok){await skip(ok.reason);continue;}
   if(auto&&row.customer_id&&row.automation_key){
    const ex=await env.DB.prepare("SELECT 1 FROM comm_exceptions WHERE customer_id=? AND automation_key IN (?,'*')").bind(row.customer_id,row.automation_key).first();
    if(ex){await skip('Client is excluded from this automation');continue;}
   }
   if(auto&&cfg.budget.hardStopAutomationsDollars){
    if(budgetPaused===null){const {monthEstimate}=await import('./usage.js');budgetPaused=(await monthEstimate(env,cfg)).totalDollars>=cfg.budget.hardStopAutomationsDollars;}
    if(budgetPaused){await skip('Automations paused: estimated monthly spend reached the limit in Settings');continue;}
   }
   if(auto&&!immediate&&inQuietHours(cfg)){const at=nextSendTime(cfg);await requeue(env,row.id,at,'Waiting for quiet hours to end');out.push({id:row.id,status:'queued',reason:'quiet hours'});continue;}
   if(!await hit(env,'sms:day',86400,cfg.messaging.maxPerDay)){await skip('Daily text limit reached (Settings → Phone → Texting)');continue;}
   if(!await hit(env,'sms:to:'+row.to_phone,86400,cfg.messaging.maxPerContactPerDay)){await skip('Per-contact daily limit reached');continue;}
   const conv=row.conversation_id?{id:row.conversation_id}:await conversationFor(env,row.to_phone);
   let body=row.body;
   if(auto&&cfg.messaging.optOutFooter&&!/\bstop\b/i.test(body)){
    const prior=await env.DB.prepare("SELECT 1 FROM comm_messages WHERE conversation_id=? AND direction='out' LIMIT 1").bind(conv.id).first();
    if(row.category==='marketing'||!prior)body+=' '+cfg.messaging.optOutFooter;
   }
   const media=row.media?JSON.parse(row.media):[];
   const sent=await provider.sendMessage(creds,{to:row.to_phone,from:cfg.number,messagingServiceSid:cfg.messagingServiceSid,body,
    mediaUrls:media.map(m=>cfg.origin+'/twilio/media/'+m.token),statusCallback:cfg.origin+'/twilio/sms/status'});
   await env.DB.prepare('INSERT OR IGNORE INTO comm_messages(id,conversation_id,direction,body,media,num_media,status,provider_sid,segments,user_id,automation_key,outbox_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(newId(),conv.id,'out',body,media.length?JSON.stringify(media.map(m=>({token:m.token,contentType:m.contentType}))):null,media.length,sent.status,sent.sid,sent.segments,row.user_id,row.automation_key,row.id).run();
   await env.DB.prepare('UPDATE comm_outbox SET conversation_id=? WHERE id=?').bind(conv.id,row.id).run();
   await touchConversation(env,conv.id,{preview:'You: '+body});
   await finish(env,row.id,'sent',null,{sid:sent.sid});
   out.push({id:row.id,status:'sent',sid:sent.sid});
  }catch(e){
   if(e.code===21610){await setConsent(env,row.to_phone,{transactional:'opted_out',marketing:'opted_out'},'provider: recipient opted out');await skip('Recipient has opted out');continue;}
   const transient=!e.code&&(e.status>=500||!e.status);
   if(transient&&row.attempts<3){await requeue(env,row.id,new Date(Date.now()+5*60000*(row.attempts+1)),'Retrying: '+e.message);out.push({id:row.id,status:'queued',reason:e.message});}
   else{await finish(env,row.id,'failed',e.message);out.push({id:row.id,status:'failed',reason:e.message});}
  }
 }
 return out;
}

// Typed message from an employee: sent immediately (no quiet-hours delay), still subject to every other rule.
export async function sendManual(env,user,{conversationId,to,body,mediaIds=[]}){
 let conv;
 if(conversationId){conv=await env.DB.prepare('SELECT * FROM comm_conversations WHERE id=?').bind(conversationId).first();if(!conv)throw httpError(404,'Conversation not found');}
 else{const p=normalizePhone(to);if(!p)throw httpError(400,'Enter a valid mobile number');conv=await conversationFor(env,p);}
 const media=[];
 for(const id of (mediaIds||[]).slice(0,5)){const m=await env.DB.prepare("SELECT token,content_type FROM comm_media WHERE id=? AND kind='mms'").bind(id).first();if(m)media.push({token:m.token,contentType:m.content_type});}
 const q=await enqueue(env,{to:conv.phone,body,media:media.length?media:null,category:'manual',userId:user.id,customerId:conv.customer_id,conversationId:conv.id});
 if(q.skipped)throw httpError(400,q.skipped);
 const [r]=await processOutbox(env,{ids:[q.id]});
 if(!r||r.status!=='sent')throw httpError(400,r?.reason||'Message was not sent');
 await audit(env.DB,user.id,'comms.text_sent',conv.phone);
 return {id:q.id,conversationId:conv.id,sid:r.sid};
}

// Image attachments for outgoing MMS (JPEG/PNG/GIF up to 900 KB), reachable by the provider for 7 days.
export async function uploadMms(env,user,body){
 if(!['image/jpeg','image/png','image/gif'].includes(body?.contentType))throw httpError(400,'Attach a JPEG, PNG or GIF image');
 let bytes;try{bytes=Uint8Array.from(atob(String(body.data||'')),c=>c.charCodeAt(0));}catch{throw httpError(400,'Invalid file');}
 if(!bytes.length||bytes.length>900000)throw httpError(400,'Images must be under 900 KB so carriers deliver them');
 const id=newId(),{randomToken}=await import('../security.js'),token=randomToken(24);
 await env.DB.prepare("INSERT INTO comm_media(id,token,kind,content_type,data,size,expires_at) VALUES (?,?,'mms',?,?,?,datetime('now','+7 days'))").bind(id,token,body.contentType,bytes,bytes.length).run();
 return {id};
}

// ---- Inbound ----
export async function inboundMessage(env,p){
 const from=normalizePhone(p.From);
 if(!from)return;
 const conv=await conversationFor(env,from);
 const n=Math.min(Number(p.NumMedia)||0,10),media=[];
 for(let i=0;i<n;i++)if(p['MediaUrl'+i])media.push({url:p['MediaUrl'+i],contentType:p['MediaContentType'+i]||'application/octet-stream'});
 const body=String(p.Body||'');
 const ins=await env.DB.prepare('INSERT OR IGNORE INTO comm_messages(id,conversation_id,direction,body,media,num_media,status,provider_sid,segments) VALUES (?,?,?,?,?,?,?,?,?)')
  .bind(newId(),conv.id,'in',body,media.length?JSON.stringify(media):null,media.length,'received',p.MessageSid,Number(p.NumSegments)||1).run();
 if(!ins.meta.changes)return {duplicate:true,conversationId:conv.id};
 await touchConversation(env,conv.id,{preview:body||(media.length?'📷 Photo':''),unread:1});
 // Opt-out keywords. With Twilio Advanced Opt-Out, OptOutType is also sent.
 const type=String(p.OptOutType||'').toUpperCase();
 if(type==='STOP'||STOP.test(body)){await setConsent(env,from,{transactional:'opted_out',marketing:'opted_out'},'replied '+(body.trim().slice(0,20)||'STOP'));await env.DB.prepare("UPDATE comm_outbox SET status='cancelled',reason='Recipient opted out' WHERE to_phone=? AND status='queued'").bind(from).run();}
 else if(type==='START'||START.test(body)){const c=await getConsent(env,from);if(c.transactional==='opted_out')await setConsent(env,from,{transactional:'opted_in'},'replied '+body.trim().slice(0,20));}
 return {conversationId:conv.id};
}

// Delivery status updates.
export async function messageStatus(env,p){
 const sid=p.MessageSid,status=String(p.MessageStatus||'').toLowerCase();
 if(!sid||!status)return;
 const err=p.ErrorCode?('Error '+p.ErrorCode):null;
 await env.DB.prepare('UPDATE comm_messages SET status=?,error=coalesce(?,error),segments=coalesce(?,segments) WHERE provider_sid=?').bind(status,err,Number(p.NumSegments)||null,sid).run();
 const ob=status==='delivered'?'delivered':['failed','undelivered'].includes(status)?'failed':null;
 if(ob)await env.DB.prepare("UPDATE comm_outbox SET status=?,reason=CASE WHEN ?='failed' THEN ? ELSE reason END WHERE provider_sid=?").bind(ob,ob,describeError(p.ErrorCode),sid).run();
 if(String(p.ErrorCode)==='21610'){const m=await env.DB.prepare('SELECT c.phone FROM comm_messages m JOIN comm_conversations c ON c.id=m.conversation_id WHERE m.provider_sid=?').bind(sid).first();if(m)await setConsent(env,m.phone,{transactional:'opted_out',marketing:'opted_out'},'carrier: recipient opted out');}
}
function describeError(code){
 const known={30003:'Unreachable handset',30004:'Message blocked by recipient',30005:'Unknown or inactive number',30006:'Landline or unreachable carrier',30007:'Filtered by carrier as spam',30008:'Unknown carrier error',30034:'Number not registered for business texting (A2P 10DLC)',21610:'Recipient opted out',21614:'Not a mobile number'};
 return code?(known[code]||'Delivery failed (error '+code+')'):'Delivery failed';
}
