// HTTP layer for communications: provider webhooks (signature-verified, idempotent, logged for recovery) and the
// signed-in API (role-checked).
import {audit} from '../auth.js';
import * as provider from './twilio.js';
import {getConfig,getCreds,httpError,newId,normalizePhone,formatPhone,requireComm,commAccess,conversationFor,hit,identify} from './core.js';
import * as setup from './setup.js';
import * as voice from './voice.js';
import * as messaging from './messaging.js';
import * as automations from './automations.js';
import {usageReport} from './usage.js';
import {retryFailedWebhooks,applyRetention,usageAlert} from './maintenance.js';

const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
// D1 may return BLOBs as ArrayBuffer or number[]; Node's SQLite returns Uint8Array.
const bytes=d=>d instanceof Uint8Array?d:d instanceof ArrayBuffer?new Uint8Array(d):Array.isArray(d)?Uint8Array.from(d):new Uint8Array(0);
const empty=()=>new Response(provider.twiml.response(),{headers:provider.XML_HEADERS});

// kind → handler(env, params, query) ; voice handlers return TwiML responses.
const WEBHOOKS={
 'voice/incoming':{fn:(env,p)=>voice.incomingCall(env,p),twiml:true,key:p=>'call:'+p.CallSid+':incoming'},
 'voice/menu':{fn:(env,p,q)=>voice.menuChoice(env,p,q),twiml:true},
 'voice/dial-complete':{fn:(env,p,q)=>voice.dialComplete(env,p,q),twiml:true},
 'voice/voicemail':{fn:(env,p,q)=>voice.voicemailRoute(env,q),twiml:true},
 'voice/voicemail-done':{fn:(env,p,q)=>voice.voicemailDone(env,p,q),twiml:true},
 'voice/outbound':{fn:(env,p)=>voice.browserOutbound(env,p),twiml:true},
 'voice/outbound-complete':{fn:(env,p)=>voice.outboundComplete(env,p),twiml:true},
 'voice/whisper':{fn:env=>voice.whisper(env),twiml:true},
 'voice/fallback':{fn:()=>voice.fallbackTwiml(),twiml:true},
 'voice/status':{fn:(env,p)=>voice.callStatus(env,p),key:p=>'callstatus:'+p.CallSid+':'+p.CallStatus},
 'voice/recording':{fn:(env,p,q)=>voice.recordingStatus(env,p,q),key:p=>'recording:'+p.RecordingSid+':'+(p.RecordingStatus||'')},
 'voice/transcription':{fn:(env,p)=>voice.transcription(env,p),key:p=>'transcription:'+(p.TranscriptionSid||p.RecordingSid)},
 'sms/incoming':{fn:(env,p)=>messaging.inboundMessage(env,p),key:p=>'sms:'+p.MessageSid},
 'sms/fallback':{fn:(env,p)=>messaging.inboundMessage(env,p),key:p=>'sms:'+p.MessageSid},
 'sms/status':{fn:(env,p)=>messaging.messageStatus(env,p),key:p=>'smsstatus:'+p.MessageSid+':'+p.MessageStatus},
 'usage-alert':{fn:(env,p)=>usageAlert(env,p),key:p=>'usage:'+(p.UsageTriggerSid||'')+':'+(p.DateFired||p.CurrentValue||'')},
};
const REPLAYABLE=Object.fromEntries(Object.entries(WEBHOOKS).filter(([,w])=>!w.twiml).map(([k,w])=>[k,w.fn]));

export async function handleWebhook(request,env,ctx){
 const url=new URL(request.url);
 const kind=url.pathname.replace(/^\/twilio\//,'');
 // Public media for the provider (greetings, outgoing picture messages) — unguessable token, no auth header possible.
 const mm=/^media\/([A-Za-z0-9_-]{20,64})$/.exec(kind);
 if(mm&&request.method==='GET'){
  const m=await env.DB.prepare("SELECT content_type,data FROM comm_media WHERE token=? AND (expires_at IS NULL OR expires_at>datetime('now'))").bind(mm[1]).first();
  if(!m)return new Response('Not found',{status:404});
  return new Response(bytes(m.data),{headers:{'Content-Type':m.content_type,'Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff'}});
 }
 const w=WEBHOOKS[kind];
 if(!w||request.method!=='POST')return new Response('Not found',{status:404});
 const ip=request.headers.get('CF-Connecting-IP')||'unknown';
 const creds=await getCreds(env);
 const text=await request.text();
 if(text.length>64000)return new Response('Too large',{status:413});
 const params=Object.fromEntries(new URLSearchParams(text));
 // Signature check against the exact URL Twilio called. Repeated bad signatures from one address are throttled.
 const valid=creds&&await provider.verifySignature(creds.authToken,request.url,params,request.headers.get('X-Twilio-Signature'));
 if(!valid){
  const allowed=await hit(env,'wh:bad:'+ip,600,30);
  return new Response(allowed?'Invalid signature':'Too many requests',{status:allowed?403:429});
 }
 const key=w.key?w.key(params):null;
 if(key){
  const ins=await env.DB.prepare('INSERT OR IGNORE INTO comm_webhooks(event_key,kind,payload) VALUES (?,?,?)').bind(key,kind,JSON.stringify({params,query:url.search.slice(1)})).run();
  if(!ins.meta.changes&&!w.twiml){
   const prev=await env.DB.prepare('SELECT status FROM comm_webhooks WHERE event_key=?').bind(key).first();
   if(prev?.status==='processed')return empty(); // duplicate delivery: already handled
  }
 }
 try{
  const res=await w.fn(env,params,url.searchParams);
  if(key)await env.DB.prepare("UPDATE comm_webhooks SET status='processed',processed_at=datetime('now'),error=NULL WHERE event_key=?").bind(key).run();
  // Texts and calls may have created events (missed call, new conversation): process automations soon.
  const follow=runQuick(env);if(ctx?.waitUntil)ctx.waitUntil(follow);else await follow;
  return res instanceof Response?res:empty();
 }catch(e){
  console.error('webhook',kind,e.status||'',String(e.message).slice(0,200));
  if(key)await env.DB.prepare("UPDATE comm_webhooks SET status='failed',error=? WHERE event_key=?").bind(String(e.message).slice(0,300),key).run();
  return w.twiml?voice.fallbackTwiml():empty();
 }
}
async function runQuick(env){
 try{await automations.processEvents(env,{limit:20});await messaging.processOutbox(env,{limit:10});}catch(e){console.error('comms quick run',String(e.message).slice(0,200));}
}

// Cron: recover failed events, run automations, send due texts, apply retention.
export async function commsScheduled(env){
 if(!await getCreds(env))return;
 await retryFailedWebhooks(env,REPLAYABLE).catch(e=>console.error('webhook retry',e.message));
 await automations.processEvents(env).catch(e=>console.error('events',e.message));
 await automations.scanScheduled(env).catch(e=>console.error('scheduled automations',e.message));
 await messaging.processOutbox(env,{limit:40}).catch(e=>console.error('outbox',e.message));
 await applyRetention(env).catch(e=>console.error('retention',e.message));
}
export const afterMutation=runQuick;

// ---- API ----
const conversationRow=r=>({...r,phoneDisplay:formatPhone(r.phone)});
async function conversationDetail(env,id,access){
 const conv=await env.DB.prepare('SELECT v.*,c.name customer_name,c.email customer_email,(SELECT coalesce(u.name,u.username) FROM users u WHERE u.id=v.assigned_to) assigned_name FROM comm_conversations v LEFT JOIN customers c ON c.id=v.customer_id WHERE v.id=?').bind(id).first();
 if(!conv)throw httpError(404,'Conversation not found');
 const [messages,calls,notes,consent,dupes]=await Promise.all([
  env.DB.prepare('SELECT m.*,u.username FROM comm_messages m LEFT JOIN users u ON u.id=m.user_id WHERE conversation_id=? ORDER BY created_at DESC LIMIT 300').bind(id).all(),
  env.DB.prepare('SELECT k.*,u.username FROM comm_calls k LEFT JOIN users u ON u.id=k.user_id WHERE conversation_id=? ORDER BY started_at DESC LIMIT 200').bind(id).all(),
  env.DB.prepare('SELECT n.*,u.username FROM comm_notes n LEFT JOIN users u ON u.id=n.user_id WHERE conversation_id=? ORDER BY created_at DESC LIMIT 200').bind(id).all(),
  messaging.getConsent(env,conv.phone),
  env.DB.prepare('SELECT id,name FROM customers WHERE phone_e164=? ORDER BY created_at DESC').bind(conv.phone).all(),
 ]);
 const timeline=[
  ...messages.results.map(m=>({type:'message',at:m.created_at,id:m.id,direction:m.direction,body:m.body,status:m.status,error:m.error,numMedia:m.num_media,automation:m.automation_key,by:m.username})),
  ...calls.results.map(c=>({type:'call',at:c.started_at,id:c.id,direction:c.direction,outcome:c.outcome,status:c.status,duration:c.duration,leg:c.leg,by:c.username,
   recording:c.recording_sid?(c.recording_kind==='voicemail'||access==='manager'||access==='admin'):false,recordingKind:c.recording_kind,recordingDuration:c.recording_duration,transcription:c.transcription})),
  ...notes.results.map(n=>({type:'note',at:n.created_at,id:n.id,body:n.body,by:n.username})),
 ].sort((a,b)=>String(a.at).localeCompare(String(b.at)));
 let summary=null;
 if(conv.customer_id){
  const r=await env.DB.batch([
   env.DB.prepare("SELECT id,description,status,created_at FROM requests WHERE customer_id=? ORDER BY created_at DESC LIMIT 5").bind(conv.customer_id),
   env.DB.prepare("SELECT id,number,status,total_cents,created_at FROM quotes WHERE customer_id=? ORDER BY created_at DESC LIMIT 5").bind(conv.customer_id),
   env.DB.prepare("SELECT id,title,status,scheduled_start FROM jobs WHERE customer_id=? ORDER BY coalesce(scheduled_start,'0') DESC LIMIT 5").bind(conv.customer_id),
   env.DB.prepare("SELECT i.id,i.number,i.status,i.total_cents,(SELECT coalesce(sum(amount_cents),0) FROM payments p WHERE p.invoice_id=i.id) paid_cents FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=? ORDER BY i.created_at DESC LIMIT 5").bind(conv.customer_id),
   env.DB.prepare('SELECT address FROM properties WHERE customer_id=? LIMIT 3').bind(conv.customer_id),
  ]);
  summary={requests:r[0].results,quotes:r[1].results,jobs:r[2].results,invoices:r[3].results,addresses:r[4].results.map(x=>x.address)};
 }
 const exceptions=conv.customer_id?(await env.DB.prepare('SELECT automation_key FROM comm_exceptions WHERE customer_id=?').bind(conv.customer_id).all()).results.map(x=>x.automation_key):[];
 return {conversation:conversationRow(conv),timeline,summary,consent,possibleDuplicates:dupes.results.length>1?dupes.results:[],exceptions};
}

export async function commsApi(request,env,ctx,user,url,origin){
 const path=url.pathname.replace(/^\/api\/comms/,''),method=request.method;
 const body=method==='POST'?await request.json().catch(()=>({})):null;
 const need=level=>requireComm(env,user,level);
 let m;
 // Setup & settings (owners)
 if(path==='/status'&&method==='GET')return json(await setup.phoneStatus(env,origin,await commAccess(env,user)));
 if(path==='/connect'&&method==='POST'){await need('admin');return json(await setup.connectPhone(env,user,origin,body));}
 if(path==='/test'&&method==='POST'){await need('admin');return json(await setup.testPhone(env));}
 if(path==='/numbers'&&method==='GET'){await need('admin');return json(await setup.listProviderNumbers(env));}
 if(path==='/number'&&method==='POST'){await need('admin');return json(await setup.selectNumber(env,user,origin,body));}
 if(path==='/registration/refresh'&&method==='POST'){await need('admin');return json(await setup.refreshRegistration(env));}
 if(path==='/registration/confirm'&&method==='POST'){await need('admin');return json(await setup.confirmRegistration(env,user,body));}
 if(path==='/config'&&method==='POST'){await need('admin');await setup.updatePhoneConfig(env,user,body);return json(await setup.phoneStatus(env,origin,'admin'));}
 if(path==='/greeting'&&method==='POST'){await need('admin');return json(await setup.uploadGreeting(env,user,body));}
 if(path==='/disconnect'&&method==='POST'){await need('admin');await setup.disconnectPhone(env,user,body||{});return json({ok:true});}
 m=/^\/employees\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='POST'){await need('admin');await setup.updateEmployee(env,user,m[1],body);return json({ok:true});}
 if(path==='/test-sms'&&method==='POST'){await need('admin');return json(await messaging.sendManual(env,user,{to:body.to,body:'Test message from your Jobfather business line. Reply STOP to opt out.'}));}
 if(path==='/test-call'&&method==='POST'){await need('admin');return json(await voice.bridgeCall(env,user,{to:body.to}));}
 if(path==='/webhooks/failed'&&method==='GET'){await need('admin');return json((await env.DB.prepare("SELECT id,kind,status,attempts,error,created_at FROM comm_webhooks WHERE status='failed' ORDER BY id DESC LIMIT 50").all()).results);}
 if(path==='/webhooks/retry'&&method==='POST'){await need('admin');await env.DB.prepare("UPDATE comm_webhooks SET attempts=0 WHERE status='failed'").run();return json({recovered:await retryFailedWebhooks(env,REPLAYABLE)});}
 if(path==='/retention/run'&&method==='POST'){await need('admin');return json(await applyRetention(env,{force:true}));}

 // Everyday use (agents and up)
 if(path==='/unread'&&method==='GET'){
  const access=await commAccess(env,user);
  if(access==='none')return json({access,messages:0,calls:0,voicemail:0});
  const r=(await env.DB.batch([
   env.DB.prepare('SELECT coalesce(sum(unread),0) n FROM comm_conversations'),
   env.DB.prepare("SELECT count(*) n FROM comm_calls WHERE seen=0 AND outcome='missed'"),
   env.DB.prepare("SELECT count(*) n FROM comm_calls WHERE seen=0 AND outcome='voicemail'"),
  ])).map(x=>x.results[0].n);
  return json({access,messages:r[0],calls:r[1],voicemail:r[2]});
 }
 if(path==='/token'&&method==='GET'){await need('agent');return json(await voice.voiceToken(env,user));}
 if(path==='/lookup'&&method==='GET'){
  await need('agent');
  const phone=normalizePhone(url.searchParams.get('phone'));
  const {customer,ambiguous}=await identify(env,phone);
  const conv=phone?await env.DB.prepare('SELECT id FROM comm_conversations WHERE phone=?').bind(phone).first():null;
  return json({phone,phoneDisplay:formatPhone(phone),customer,ambiguous,conversationId:conv?.id||null});
 }
 if(path==='/conversations'&&method==='GET'){
  await need('agent');
  const f=url.searchParams.get('filter')||'all',q=(url.searchParams.get('q')||'').trim().slice(0,100);
  const where=[],args=[];
  if(f==='unread')where.push('v.unread>0');
  if(f==='leads')where.push('v.customer_id IS NULL');
  if(f==='mine'){where.push('v.assigned_to=?');args.push(user.id);}
  if(f==='closed')where.push("v.status='closed'");else if(f!=='all')where.push("v.status='open'");
  if(q){const like='%'+q.replace(/[\\%_]/g,c=>'\\'+c)+'%',digits=q.replace(/\D/g,'');
   where.push("(c.name LIKE ? ESCAPE '\\' OR v.display_name LIKE ? ESCAPE '\\' OR v.last_preview LIKE ? ESCAPE '\\'"+(digits.length>=3?' OR v.phone LIKE ?':'')+" OR EXISTS (SELECT 1 FROM comm_messages x WHERE x.conversation_id=v.id AND x.body LIKE ? ESCAPE '\\'))");
   args.push(like,like,like,...(digits.length>=3?['%'+digits+'%']:[]),like);}
  const rows=(await env.DB.prepare('SELECT v.*,c.name customer_name,(SELECT coalesce(u.name,u.username) FROM users u WHERE u.id=v.assigned_to) assigned_name FROM comm_conversations v LEFT JOIN customers c ON c.id=v.customer_id'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY v.last_activity_at DESC LIMIT 100').bind(...args).all()).results;
  return json(rows.map(conversationRow));
 }
 if(path==='/conversations'&&method==='POST'){await need('agent');const p=normalizePhone(body.phone);if(!p)throw httpError(400,'Enter a valid phone number');const c=await conversationFor(env,p);return json({id:c.id});}
 m=/^\/conversations\/([0-9a-f-]{36})(\/[a-z-]+)?$/.exec(path);
 if(m){
  const access=await need('agent'),id=m[1],action=m[2]||'';
  if(!action&&method==='GET')return json(await conversationDetail(env,id,access));
  if(action==='/read'&&method==='POST'){await env.DB.prepare('UPDATE comm_conversations SET unread=0 WHERE id=?').bind(id).run();await env.DB.prepare('UPDATE comm_calls SET seen=1 WHERE conversation_id=?').bind(id).run();return json({ok:true});}
  if(action==='/close'&&method==='POST'){await env.DB.prepare("UPDATE comm_conversations SET status=? WHERE id=?").bind(body.open?'open':'closed',id).run();return json({ok:true});}
  if(action==='/link'&&method==='POST'){
   const c=await env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(body.customerId).first();if(!c)throw httpError(404,'Client not found');
   const conv=await env.DB.prepare('SELECT phone FROM comm_conversations WHERE id=?').bind(id).first();
   await env.DB.prepare('UPDATE comm_conversations SET customer_id=? WHERE id=?').bind(c.id,id).run();
   // Give the client the number if they don't have one, so future calls are recognized.
   if(body.savePhone)await env.DB.prepare('UPDATE customers SET phone=? WHERE id=? AND phone IS NULL').bind(formatPhone(conv.phone),c.id).run();
   await audit(env.DB,user.id,'comms.linked',conv.phone);
   return json({ok:true});
  }
  if(action==='/notes'&&method==='POST'){const t=String(body.body||'').trim();if(!t||t.length>4000)throw httpError(400,'Note must be 1–4,000 characters');await env.DB.prepare('INSERT INTO comm_notes(id,conversation_id,user_id,body) VALUES (?,?,?,?)').bind(newId(),id,user.id,t).run();return json({ok:true},201);}
 }
 if(path==='/messages'&&method==='POST'){await need('agent');return json(await messaging.sendManual(env,user,body),201);}
 if(path==='/mms'&&method==='POST'){await need('agent');return json(await messaging.uploadMms(env,user,body),201);}
 if(path==='/calls'&&method==='GET'){
  await need('agent');
  const f=url.searchParams.get('filter')||'all',where=[];
  if(f==='missed')where.push("k.outcome='missed'");if(f==='voicemail')where.push("k.outcome='voicemail' AND k.recording_sid IS NOT NULL");if(f==='in')where.push("k.direction='in'");if(f==='out')where.push("k.direction='out'");
  const rows=(await env.DB.prepare('SELECT k.*,v.phone,v.customer_id,c.name customer_name,u.username FROM comm_calls k LEFT JOIN comm_conversations v ON v.id=k.conversation_id LEFT JOIN customers c ON c.id=v.customer_id LEFT JOIN users u ON u.id=k.user_id'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY k.started_at DESC LIMIT 100').all()).results;
  return json(rows.map(r=>({...r,phoneDisplay:formatPhone(r.phone||r.from_number)})));
 }
 m=/^\/calls\/([0-9a-f-]{36})\/seen$/.exec(path);
 if(m&&method==='POST'){await need('agent');await env.DB.prepare('UPDATE comm_calls SET seen=1 WHERE id=?').bind(m[1]).run();return json({ok:true});}
 if(path==='/calls/bridge'&&method==='POST'){await need('agent');return json(await voice.bridgeCall(env,user,body));}
 // Secure media: streamed through Jobfather so provider credentials and URLs never reach the browser.
 m=/^\/recording\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='GET'){
  const access=await need('agent');
  const c=await env.DB.prepare('SELECT recording_sid,recording_kind FROM comm_calls WHERE id=?').bind(m[1]).first();
  if(!c?.recording_sid)throw httpError(404,'Recording not found');
  if(c.recording_kind!=='voicemail'&&!['manager','admin'].includes(access))throw httpError(403,'Call recordings are available to managers');
  const creds=await getCreds(env);const r=await provider.fetchMedia(creds,provider.recordingUrl(creds,c.recording_sid));
  await audit(env.DB,user.id,'comms.recording_played',m[1]);
  return new Response(r.body,{headers:{'Content-Type':'audio/mpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }
 m=/^\/mms\/([0-9a-f-]{36})\/(\d)$/.exec(path);
 if(m&&method==='GET'){
  await need('agent');
  const msg=await env.DB.prepare('SELECT media,direction FROM comm_messages WHERE id=?').bind(m[1]).first();
  const item=msg?.media?JSON.parse(msg.media)[Number(m[2])]:null;
  if(!item)throw httpError(404,'Attachment not found');
  if(item.token){const f=await env.DB.prepare('SELECT content_type,data FROM comm_media WHERE token=?').bind(item.token).first();if(!f)throw httpError(404,'Attachment expired');return new Response(bytes(f.data),{headers:{'Content-Type':f.content_type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});}
  const creds=await getCreds(env);const r=await provider.fetchMedia(creds,item.url);
  const type=/^(image|video|audio)\//.test(item.contentType)?item.contentType:'application/octet-stream';
  return new Response(r.body,{headers:{'Content-Type':type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'inline'}});
 }
 if(path==='/on-my-way'&&method==='POST'){await need('agent');return json(await automations.onMyWay(env,user,body));}
 m=/^\/customer\/([0-9a-f-]{36})$/.exec(path);
 if(m&&method==='GET'){
  const access=await commAccess(env,user);
  if(access==='none')return json({access,conversations:[]});
  const convs=(await env.DB.prepare('SELECT * FROM comm_conversations WHERE customer_id=? ORDER BY last_activity_at DESC').bind(m[1]).all()).results;
  const details=[];for(const c of convs.slice(0,3))details.push(await conversationDetail(env,c.id,access));
  return json({access,conversations:details});
 }
 // Templates
 if(path==='/templates'&&method==='GET'){await need('agent');return json((await env.DB.prepare('SELECT * FROM comm_templates ORDER BY name').all()).results);}
 if(path==='/templates'&&method==='POST'){
  await need('manager');
  const name=String(body.name||'').trim(),text=String(body.body||'').trim();
  const channel=['sms','email','both'].includes(body.channel)?body.channel:'sms',subject=channel==='sms'?null:String(body.subject||'').trim()||null;
  const max=channel==='sms'?1000:10000;
  if(!name||name.length>80||!text||text.length>max)throw httpError(400,'Name (≤80) and message (≤'+max.toLocaleString()+') are required');
  if(channel!=='sms'&&(!subject||subject.length>200))throw httpError(400,'Email templates need a subject');
  if(body.id){await env.DB.prepare("UPDATE comm_templates SET name=?,body=?,channel=?,subject=?,updated_at=datetime('now') WHERE id=?").bind(name,text,channel,subject,body.id).run();return json({id:body.id});}
  const id=newId();await env.DB.prepare('INSERT INTO comm_templates(id,name,body,channel,subject) VALUES (?,?,?,?,?)').bind(id,name,text,channel,subject).run();return json({id},201);
 }
 m=/^\/templates\/([0-9a-f-]{36})\/delete$/.exec(path);
 if(m&&method==='POST'){await need('manager');await env.DB.prepare('DELETE FROM comm_templates WHERE id=?').bind(m[1]).run();return json({ok:true});}
 // Automations, delivery log, exceptions, consent
 if(path==='/automations'&&method==='GET'){await need('agent');return json(await automations.listAutomations(env));}
 m=/^\/automations\/([a-z_]+)$/.exec(path);
 if(m&&method==='POST'){await need('manager');const r=await automations.saveAutomation(env,m[1],body);await audit(env.DB,user.id,'comms.automation',m[1]+(('enabled' in body)?(body.enabled?' on':' off'):''));return json(r);}
 if(path==='/outbox'&&method==='GET'){
  await need('manager');
  const st=url.searchParams.get('status'),key=url.searchParams.get('automation');
  const where=[],args=[];if(st){where.push('o.status=?');args.push(st);}if(key){where.push('o.automation_key=?');args.push(key);}
  return json((await env.DB.prepare('SELECT o.id,o.automation_key,o.category,o.to_phone,o.body,o.status,o.reason,o.scheduled_at,o.sent_at,o.created_at,c.name customer_name FROM comm_outbox o LEFT JOIN customers c ON c.id=o.customer_id'+(where.length?' WHERE '+where.join(' AND '):'')+' ORDER BY o.created_at DESC LIMIT 200').bind(...args).all()).results);
 }
 m=/^\/outbox\/([0-9a-f-]{36})\/(cancel|retry)$/.exec(path);
 if(m&&method==='POST'){
  await need('manager');
  if(m[2]==='cancel')await env.DB.prepare("UPDATE comm_outbox SET status='cancelled',reason='Cancelled by '||? WHERE id=? AND status='queued'").bind(user.username,m[1]).run();
  else await env.DB.prepare("UPDATE comm_outbox SET status='queued',reason=NULL,scheduled_at=datetime('now') WHERE id=? AND status IN ('failed','skipped')").bind(m[1]).run();
  return json({ok:true});
 }
 if(path==='/exceptions'&&method==='POST'){
  await need('agent');
  const key=body.automationKey==='*'||automations.AUTOMATIONS.some(a=>a.key===body.automationKey)?body.automationKey:null;
  if(!key)throw httpError(400,'Unknown automation');
  if(body.excluded)await env.DB.prepare('INSERT OR IGNORE INTO comm_exceptions(customer_id,automation_key) VALUES (?,?)').bind(body.customerId,key).run();
  else await env.DB.prepare('DELETE FROM comm_exceptions WHERE customer_id=? AND automation_key=?').bind(body.customerId,key).run();
  await audit(env.DB,user.id,'comms.exception',key+(body.excluded?' excluded':' included'));
  return json({ok:true});
 }
 if(path==='/consent'&&method==='POST'){
  await need('agent');
  const phone=normalizePhone(body.phone);if(!phone)throw httpError(400,'Invalid phone number');
  const ch={};
  if(body.transactional){if(!['opted_in','opted_out','implied'].includes(body.transactional))throw httpError(400,'Invalid value');ch.transactional=body.transactional;}
  if(body.marketing){if(!['opted_in','opted_out','none'].includes(body.marketing))throw httpError(400,'Invalid value');ch.marketing=body.marketing;}
  const source=String(body.source||'').trim();
  if(source.length<3)throw httpError(400,'Say how consent was given (e.g. "verbal on call 3/4")');
  await messaging.setConsent(env,phone,ch,source+' — by '+user.username,user.id);
  await audit(env.DB,user.id,'comms.consent',phone+' '+JSON.stringify(ch));
  return json(await messaging.getConsent(env,phone));
 }
 if(path==='/usage'&&method==='GET'){await need('manager');return json(await usageReport(env));}
 throw httpError(404,'Not found');
}
