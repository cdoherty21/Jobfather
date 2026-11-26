// Calls: inbound routing (hours, simultaneous/sequential ringing, browser + cell forwarding), voicemail,
// optional recording/transcription, missed calls, outbound browser calls and "call my cell first" bridging.
import {audit} from '../auth.js';
import * as provider from './twilio.js';
import {getConfig,getCreds,httpError,newId,normalizePhone,destinationAllowed,conversationFor,touchConversation,hit,isBusinessOpen,formatPhone} from './core.js';

const {twiml:T}=provider;
export const identityFor=userId=>'u_'+String(userId).replace(/[^A-Za-z0-9-]/g,'');
const userFromIdentity=s=>{const m=/^client:u_([0-9a-f-]{36})$/.exec(String(s||''));return m?m[1]:null;};
const xml=body=>new Response(body,{headers:provider.XML_HEADERS});
const url=(cfg,path)=>cfg.origin+path;

function greeting(cfg,token,text){return token?T.play(cfg.origin+'/twilio/media/'+token):text?T.say(text):'';}

// Who rings for an incoming call: browser users with phone access, employees' forwarding cells, extra numbers.
async function ringTargets(env,cfg){
 const users=(await env.DB.prepare("SELECT id,role,comm_access,forward_phone,ring_browser FROM users WHERE disabled=0 AND (role='owner' OR comm_access IN ('agent','manager'))").all()).results;
 const clients=cfg.calls.ringBrowsers?users.filter(u=>u.ring_browser).map(u=>identityFor(u.id)):[];
 const numbers=[...cfg.calls.forwardNumbers.map(f=>f.number),...users.map(u=>u.forward_phone).filter(Boolean)].filter((n,i,a)=>n&&n!==cfg.number&&a.indexOf(n)===i);
 return {clients,numbers};
}
function dialFor(cfg,{clients,numbers},step,callId){
 const recAttrs=cfg.calls.recording?{record:'record-from-answer-dual',recordingStatusCallback:url(cfg,'/twilio/voice/recording?kind=call'),recordingStatusCallbackEvent:'completed'}:{};
 const seq=cfg.calls.ringStrategy==='sequential';
 // Sequential: step 0 rings all browsers together, then each cell number in order.
 const groups=seq?[...(clients.length?[{clients,numbers:[]}]:[]),...numbers.map(n=>({clients:[],numbers:[n]}))]:[{clients,numbers}];
 const g=groups[step];
 if(!g)return null;
 const action=url(cfg,'/twilio/voice/dial-complete?step='+step+'&total='+groups.length+'&call='+encodeURIComponent(callId));
 return T.dial({timeout:cfg.calls.ringTimeout,answerOnBridge:'true',action,method:'POST',...recAttrs},...g.clients.map(c=>T.client(c)),...g.numbers.map(n=>T.number(n)));
}
function voicemail(cfg,callId,{afterHours=false}={}){
 if(!cfg.calls.voicemailEnabled)return T.response(T.say('Sorry, no one is available. Please call back later. Goodbye.'),T.hangup());
 const intro=afterHours?greeting(cfg,cfg.calls.afterHoursMediaToken,cfg.calls.afterHoursGreeting):greeting(cfg,cfg.calls.voicemailMediaToken,cfg.calls.voicemailGreeting);
 return T.response(intro,T.record({maxLength:cfg.calls.voicemailMaxSeconds,playBeep:'true',trim:'trim-silence',finishOnKey:'#',
  action:url(cfg,'/twilio/voice/voicemail-done?call='+encodeURIComponent(callId)),method:'POST',
  recordingStatusCallback:url(cfg,'/twilio/voice/recording?kind=voicemail'),recordingStatusCallbackEvent:'completed',
  ...(cfg.calls.transcription?{transcribe:'true',transcribeCallback:url(cfg,'/twilio/voice/transcription')}:{})}),T.hangup());
}

export async function incomingCall(env,p){
 const cfg=await getConfig(env);
 const from=normalizePhone(p.From)||String(p.From||'unknown').slice(0,40);
 const conv=normalizePhone(p.From)?await conversationFor(env,from):null;
 const open=isBusinessOpen(cfg);
 const id=newId();
 await env.DB.prepare("INSERT OR IGNORE INTO comm_calls(id,provider_sid,conversation_id,direction,leg,from_number,to_number,status,after_hours) VALUES (?,?,?,'in','pstn',?,?,?,?)").bind(id,p.CallSid,conv?.id||null,from,p.To||cfg.number,p.CallStatus||'ringing',open?0:1).run();
 const call=await env.DB.prepare('SELECT id FROM comm_calls WHERE provider_sid=?').bind(p.CallSid).first();
 if(conv)await touchConversation(env,conv.id,{preview:'📞 Incoming call'});
 const callId=call.id;
 if(!cfg.calls.inboundEnabled)return xml(voicemail(cfg,callId,{afterHours:true}));
 const targets=await ringTargets(env,cfg);
 const disclosure=cfg.calls.recording?T.say(cfg.calls.recordingDisclosure):'';
 if(!open){
  if(cfg.calls.afterHours==='forward'&&targets.numbers.length)return xml(T.response(disclosure,dialFor(cfg,{clients:[],numbers:targets.numbers},0,callId)||'',T.redirect(url(cfg,'/twilio/voice/voicemail?call='+encodeURIComponent(callId)))));
  return xml(voicemail(cfg,callId,{afterHours:true}));
 }
 if(cfg.calls.menuEnabled&&p.menu!=='done')return xml(T.response(T.gather({numDigits:1,timeout:6,action:url(cfg,'/twilio/voice/menu?call='+encodeURIComponent(callId)),method:'POST'},greeting(cfg,cfg.calls.greetingMediaToken,cfg.calls.menuPrompt)),T.redirect(url(cfg,'/twilio/voice/menu?call='+encodeURIComponent(callId)+'&Digits=1'))));
 const dial=dialFor(cfg,targets,0,callId);
 if(!dial)return xml(voicemail(cfg,callId));
 return xml(T.response(greeting(cfg,cfg.calls.greetingMediaToken,cfg.calls.greeting),disclosure,dial));
}
// Conventional phone menu (free keypad input; used when the AI receptionist is off, which is the default).
export async function menuChoice(env,p,q){
 const cfg=await getConfig(env),callId=q.get('call');
 const digit=p.Digits||q.get('Digits');
 if(digit==='2')return xml(voicemail(cfg,callId));
 const targets=await ringTargets(env,cfg);
 const dial=dialFor(cfg,targets,0,callId);
 return xml(dial?T.response(cfg.calls.recording?T.say(cfg.calls.recordingDisclosure):'',dial):voicemail(cfg,callId));
}
export async function dialComplete(env,p,q){
 const cfg=await getConfig(env),callId=q.get('call'),step=Number(q.get('step'))||0,total=Number(q.get('total'))||1;
 const status=String(p.DialCallStatus||'');
 if(status==='completed'||status==='answered'){
  await env.DB.prepare("UPDATE comm_calls SET outcome='answered',answered_by=coalesce(?,answered_by) WHERE id=?").bind(p.To&&String(p.To).startsWith('client:')?'browser':(normalizePhone(p.To)||null),callId).run();
  return xml(T.response(T.hangup()));
 }
 if(cfg.calls.ringStrategy==='sequential'&&step+1<total){
  const dial=dialFor(cfg,await ringTargets(env,cfg),step+1,callId);
  if(dial)return xml(T.response(dial));
 }
 await env.DB.prepare("UPDATE comm_calls SET outcome='missed' WHERE id=? AND outcome IS NULL").bind(callId).run();
 return xml(voicemail(cfg,callId));
}
export async function voicemailRoute(env,q){const cfg=await getConfig(env);return xml(voicemail(cfg,q.get('call')));}
export async function voicemailDone(env,p,q){
 const callId=q.get('call');
 if(Number(p.RecordingDuration)>0)await env.DB.prepare("UPDATE comm_calls SET outcome='voicemail' WHERE id=?").bind(callId).run();
 return xml(T.response(T.say('Thank you. We will get back to you soon. Goodbye.'),T.hangup()));
}
export async function recordingStatus(env,p,q){
 if(String(p.RecordingStatus||'completed')!=='completed')return;
 const kind=q.get('kind')==='voicemail'?'voicemail':'call';
 const r=await env.DB.prepare("UPDATE comm_calls SET recording_sid=?,recording_duration=?,recording_kind=?,outcome=CASE WHEN ?='voicemail' THEN 'voicemail' ELSE outcome END,seen=CASE WHEN ?='voicemail' THEN 0 ELSE seen END WHERE provider_sid=?")
  .bind(p.RecordingSid,Number(p.RecordingDuration)||0,kind,kind,kind,p.CallSid).run();
 if(r.meta.changes&&kind==='voicemail'){
  const c=await env.DB.prepare('SELECT conversation_id FROM comm_calls WHERE provider_sid=?').bind(p.CallSid).first();
  if(c?.conversation_id)await touchConversation(env,c.conversation_id,{preview:'🎙️ Voicemail ('+(Number(p.RecordingDuration)||0)+'s)',unread:1});
 }
}
export async function transcription(env,p){
 await env.DB.prepare('UPDATE comm_calls SET transcription=?,transcription_status=? WHERE provider_sid=? OR recording_sid=?')
  .bind(String(p.TranscriptionText||'').slice(0,4000)||null,String(p.TranscriptionStatus||'').slice(0,20),p.CallSid||'',p.RecordingSid||'').run();
}
// Final call status (from the number's status callback, the browser-calling app, or bridge calls).
export async function callStatus(env,p){
 const status=String(p.CallStatus||'').toLowerCase();
 const done=['completed','busy','no-answer','failed','canceled'].includes(status);
 await env.DB.prepare("UPDATE comm_calls SET status=?,duration=CASE WHEN ? THEN ? ELSE duration END,ended_at=CASE WHEN ? THEN datetime('now') ELSE ended_at END WHERE provider_sid=?")
  .bind(status,done?1:0,Number(p.CallDuration)||0,done?1:0,p.CallSid).run();
 if(!done)return;
 const c=await env.DB.prepare('SELECT * FROM comm_calls WHERE provider_sid=?').bind(p.CallSid).first();
 if(!c||c.direction!=='in')return;
 // Hung up before anyone answered (including during the greeting) counts as missed.
 if(!c.outcome||c.outcome==='missed'){
  await env.DB.prepare("UPDATE comm_calls SET outcome='missed',seen=0 WHERE id=? AND (outcome IS NULL OR outcome='missed')").bind(c.id).run();
  if(c.conversation_id)await touchConversation(env,c.conversation_id,{preview:'📵 Missed call',unread:1});
 }
 if(c.outcome!=='answered')await env.DB.prepare("INSERT INTO comm_events(type,entity_id) VALUES ('call.missed',?)").bind(c.id).run();
}
export function fallbackTwiml(){
 return xml(T.response(T.say('Sorry, we could not connect your call. Please leave a message after the tone.'),T.record({maxLength:120,playBeep:'true'}),T.hangup()));
}

// ---- Outbound ----
async function outboundAllowed(env,cfg,userId,to){
 if(!cfg.calls.outboundEnabled)return 'Outgoing calls are turned off in Settings';
 const dest=destinationAllowed(to,{allowInternational:cfg.calls.allowInternational});
 if(!dest.ok)return dest.reason;
 if(!await hit(env,'calls:user:'+userId,3600,40))return 'Too many calls in the last hour';
 const used=(await env.DB.prepare("SELECT coalesce(sum((duration+59)/60),0) m FROM comm_calls WHERE direction='out' AND started_at>=datetime('now','-1 day')").first()).m;
 if(used>=cfg.calls.maxCallMinutesPerDay)return 'Daily outgoing call-minute limit reached (Settings → Phone)';
 return null;
}
// TwiML App voice URL: a browser user placed a call. Verify who they are and where they're calling.
export async function browserOutbound(env,p){
 const cfg=await getConfig(env);
 const userId=userFromIdentity(p.From||p.Caller);
 const user=userId?await env.DB.prepare("SELECT id,role,comm_access,disabled FROM users WHERE id=?").bind(userId).first():null;
 if(!user||user.disabled||(user.role!=='owner'&&!['agent','manager'].includes(user.comm_access)))return xml(T.response(T.say('This account is not allowed to place calls.'),T.hangup()));
 const to=normalizePhone(p.To);
 const blocked=to?await outboundAllowed(env,cfg,user.id,to):'Invalid number';
 if(blocked){await audit(env.DB,user.id,'comms.call_blocked',(to||String(p.To||'')).slice(0,20)+': '+blocked);return xml(T.response(T.say(blocked),T.hangup()));}
 const conv=await conversationFor(env,to);
 await env.DB.prepare("INSERT OR IGNORE INTO comm_calls(id,provider_sid,conversation_id,direction,leg,from_number,to_number,status,user_id,seen) VALUES (?,?,?,'out','client',?,?,'initiated',?,1)").bind(newId(),p.CallSid,conv.id,cfg.number,to,user.id).run();
 await touchConversation(env,conv.id,{preview:'📞 Outgoing call'});
 const rec=cfg.calls.recording?{record:'record-from-answer-dual',recordingStatusCallback:url(cfg,'/twilio/voice/recording?kind=call'),recordingStatusCallbackEvent:'completed'}:{};
 return xml(T.response(T.dial({callerId:cfg.number,answerOnBridge:'true',timeout:30,action:url(cfg,'/twilio/voice/outbound-complete'),method:'POST',...rec},
  T.number(to,cfg.calls.recording?{url:url(cfg,'/twilio/voice/whisper')}:{}))));
}
// Played to the called party before connecting when recording is on.
export async function whisper(env){const cfg=await getConfig(env);return xml(T.response(T.say(cfg.calls.recordingDisclosure)));}
export async function outboundComplete(env,p){
 const answered=['completed','answered'].includes(String(p.DialCallStatus));
 await env.DB.prepare('UPDATE comm_calls SET outcome=?,duration=? WHERE provider_sid=?').bind(answered?'answered':String(p.DialCallStatus||'failed'),Number(p.DialCallDuration)||0,p.CallSid).run();
 return xml(T.response(T.hangup()));
}
// "Call my cell first": rings the employee's own phone, then connects them to the customer from the business number.
// Works on any phone without the browser staying open; the customer only ever sees the business number.
export async function bridgeCall(env,user,{to}){
 const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
 if(!creds||!cfg.number)throw httpError(400,'The business phone line is not set up yet');
 const me=await env.DB.prepare('SELECT forward_phone FROM users WHERE id=?').bind(user.id).first();
 if(!me?.forward_phone)throw httpError(400,'Add your cell number in Settings → Phone → Employee access to use “Call my cell first”');
 const dest=normalizePhone(to);
 const blocked=dest?await outboundAllowed(env,cfg,user.id,dest):'Enter a valid phone number';
 if(blocked)throw httpError(400,blocked);
 const conv=await conversationFor(env,dest);
 const twiml=T.response(T.say('Connecting you to '+formatPhone(dest).replace(/[()]/g,'')+'.'),T.dial({callerId:cfg.number,answerOnBridge:'true',timeout:30,action:url(cfg,'/twilio/voice/outbound-complete'),method:'POST',
  ...(cfg.calls.recording?{record:'record-from-answer-dual',recordingStatusCallback:url(cfg,'/twilio/voice/recording?kind=call')}:{})},T.number(dest,cfg.calls.recording?{url:url(cfg,'/twilio/voice/whisper')}:{})));
 const c=await provider.createCall(creds,{to:me.forward_phone,from:cfg.number,twiml,statusCallback:url(cfg,'/twilio/voice/status')});
 await env.DB.prepare("INSERT OR IGNORE INTO comm_calls(id,provider_sid,conversation_id,direction,leg,from_number,to_number,status,user_id,seen) VALUES (?,?,?,'out','bridge',?,?,?,?,1)").bind(newId(),c.sid,conv.id,cfg.number,dest,c.status,user.id).run();
 await touchConversation(env,conv.id,{preview:'📞 Outgoing call'});
 await audit(env.DB,user.id,'comms.bridge_call',dest);
 return {sid:c.sid,conversationId:conv.id};
}
// Browser calling token for the signed-in employee.
export async function voiceToken(env,user){
 const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
 if(!creds?.apiKeySid||!creds.appSid||!cfg.number)throw httpError(400,'Browser calling is not set up yet (Settings → Phone)');
 if(!await hit(env,'token:'+user.id,3600,60))throw httpError(429,'Too many token requests');
 const identity=identityFor(user.id);
 return {token:await provider.accessToken({accountSid:creds.accountSid,apiKeySid:creds.apiKeySid,apiKeySecret:creds.apiKeySecret,appSid:creds.appSid,identity,ttl:3600}),identity,number:cfg.number,ttl:3600};
}
