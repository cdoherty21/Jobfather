// Phone integration setup: connect/test/disconnect, number selection with automatic webhook configuration,
// texting registration status, settings, employee access and greeting uploads.
import {setSecret,removeSetting} from '../settings.js';
import {randomToken} from '../security.js';
import {audit} from '../auth.js';
import * as provider from './twilio.js';
import {getConfig,saveConfig,getCreds,CREDS_KEY,httpError,newId,normalizePhone,formatPhone} from './core.js';

export const webhookUrls=origin=>({
 voice:origin+'/twilio/voice/incoming',voiceFallback:origin+'/twilio/voice/fallback',callStatus:origin+'/twilio/voice/status',
 sms:origin+'/twilio/sms/incoming',smsFallback:origin+'/twilio/sms/fallback',smsStatus:origin+'/twilio/sms/status',
 browserVoice:origin+'/twilio/voice/outbound',usageAlert:origin+'/twilio/usage-alert',media:origin+'/twilio/media/',
});
const mask=s=>s?s.slice(0,6)+'…'+s.slice(-4):null;

export async function phoneStatus(env,origin,access){
 const [creds,cfg]=await Promise.all([getCreds(env),getConfig(env)]);
 const base={connected:!!creds,number:cfg.number,numberDisplay:formatPhone(cfg.number),access,texting:textingState(cfg,creds),
  browserCalling:!!(creds?.apiKeySid&&creds?.appSid&&cfg.number),inboundEnabled:cfg.calls.inboundEnabled,outboundEnabled:cfg.calls.outboundEnabled};
 if(access!=='admin')return base;
 const users=(await env.DB.prepare('SELECT id,username,name,role,disabled,comm_access,forward_phone,ring_browser FROM users ORDER BY created_at').all()).results;
 const failed=(await env.DB.prepare("SELECT count(*) n FROM comm_webhooks WHERE status='failed'").first()).n;
 return {...base,provider:'twilio',accountSidHint:mask(creds?.accountSid),accountName:creds?.accountName||null,accountType:creds?.accountType||null,
  connectedAt:creds?.connectedAt||null,numberSid:cfg.numberSid,messagingServiceSid:cfg.messagingServiceSid,webhooks:webhookUrls(origin),
  config:{hours:cfg.hours,calls:cfg.calls,messaging:{...cfg.messaging},retention:cfg.retention,budget:cfg.budget,prices:cfg.prices,ai:cfg.ai,migration:cfg.migration},
  users,failedWebhooks:failed};
}
// Texting is allowed only once the number is registered for business texting (A2P 10DLC or toll-free verification)
// or an owner has confirmed registration manually.
export function textingState(cfg,creds){
 const reg=cfg.messaging.registration;
 const approved=reg?.status==='approved'||!!cfg.messaging.registrationOverride;
 const ready=!!(creds&&cfg.number&&cfg.messaging.enabled&&approved);
 let reason=null;
 if(!creds)reason='Connect the phone provider first';else if(!cfg.number)reason='Choose the business phone number';else if(!cfg.messaging.enabled)reason='Texting is turned off in Settings';else if(!approved)reason='Business texting registration is not approved yet';
 return {ready,reason,registration:reg||null,override:cfg.messaging.registrationOverride||null};
}

export async function connectPhone(env,user,origin,body){
 const accountSid=String(body?.accountSid||'').trim(),authToken=String(body?.authToken||'').trim();
 if(!provider.validCredentials({accountSid,authToken}))throw httpError(400,'Account SID starts with AC and has 34 characters; the Auth Token has 32. Copy both from the Twilio Console home page.');
 const creds={accountSid,authToken};
 const account=await provider.fetchAccount(creds);
 if(account.status!=='active')throw httpError(400,'This Twilio account is '+account.status+'. Use an active account.');
 const old=await getCreds(env);
 if(old?.accountSid===accountSid&&old.apiKeySid){creds.apiKeySid=old.apiKeySid;creds.apiKeySecret=old.apiKeySecret;}
 else{
  if(old?.apiKeySid)await provider.deleteApiKey(old,old.apiKeySid);
  try{const k=await provider.createApiKey(creds,'Jobfather browser calling');creds.apiKeySid=k.sid;creds.apiKeySecret=k.secret;}catch{/* browser calling stays off; phones still work */}
 }
 const urls=webhookUrls(origin);
 creds.appSid=await provider.ensureVoiceApp(creds,{sid:old?.accountSid===accountSid?old.appSid:null,voiceUrl:urls.browserVoice,statusCallback:urls.callStatus});
 Object.assign(creds,{accountName:account.name,accountType:account.type,connectedAt:new Date().toISOString()});
 await setSecret(env,CREDS_KEY,creds);
 const cfg=await getConfig(env);cfg.origin=origin;
 await saveConfig(env,cfg);
 if(cfg.numberSid)await applyNumber(env,cfg,creds,origin).catch(()=>{});
 await audit(env.DB,user.id,'phone.connected',account.name+' ('+account.type+')');
 return {account};
}

export async function testPhone(env){
 const creds=await getCreds(env);if(!creds)throw httpError(400,'Not connected');
 const account=await provider.fetchAccount(creds);
 const numbers=await provider.listNumbers(creds);
 return {ok:true,account,numbers:numbers.length,browserCalling:!!(creds.apiKeySid&&creds.appSid)};
}
export async function listProviderNumbers(env){
 const creds=await getCreds(env);if(!creds)throw httpError(400,'Not connected');
 return provider.listNumbers(creds);
}
async function applyNumber(env,cfg,creds,origin){
 const u=webhookUrls(origin);
 await provider.configureNumber(creds,cfg.numberSid,u);
 await provider.ensureVoiceApp(creds,{sid:creds.appSid,voiceUrl:u.browserVoice,statusCallback:u.callStatus});
}
// The active number can be changed at any time without code changes (e.g. after porting from Grasshopper).
export async function selectNumber(env,user,origin,body){
 const creds=await getCreds(env);if(!creds)throw httpError(400,'Not connected');
 const n=(await provider.listNumbers(creds)).find(x=>x.sid===body?.numberSid);
 if(!n)throw httpError(400,'That number is not in this Twilio account');
 const cfg=await getConfig(env);
 Object.assign(cfg,{number:n.number,numberSid:n.sid,origin,messagingServiceSid:null});
 cfg.messaging.registration=null;cfg.messaging.registrationOverride=null;
 await applyNumber(env,cfg,creds,origin);
 await saveConfig(env,cfg);
 await refreshRegistration(env).catch(()=>{});
 await audit(env.DB,user.id,'phone.number_selected',n.number);
 return {number:n.number};
}
export async function refreshRegistration(env){
 const [creds,cfg]=await Promise.all([getCreds(env),getConfig(env)]);
 if(!creds||!cfg.number)throw httpError(400,'Choose the business phone number first');
 const r=await provider.registrationStatus(creds,{number:cfg.number,numberSid:cfg.numberSid});
 cfg.messaging.registration={...r,checkedAt:new Date().toISOString()};
 cfg.messagingServiceSid=r.messagingServiceSid||null;
 await saveConfig(env,cfg);
 return cfg.messaging.registration;
}
// Manual confirmation for cases the API can't see (e.g. registration held by a reseller). Owner-only and audited.
export async function confirmRegistration(env,user,body){
 const cfg=await getConfig(env);
 if(body?.clear){cfg.messaging.registrationOverride=null;}
 else{
  const note=String(body?.note||'').trim();
  if(body?.confirm!=='I confirm this number is registered for business texting'||note.length<5)throw httpError(400,'Type the confirmation sentence exactly and describe where the registration was approved');
  cfg.messaging.registrationOverride={at:new Date().toISOString(),userId:user.id,note:note.slice(0,300)};
 }
 await saveConfig(env,cfg);
 await audit(env.DB,user.id,body?.clear?'phone.registration_override_cleared':'phone.registration_override',body?.note||'');
 return textingState(cfg,await getCreds(env));
}

const t=v=>typeof v==='string'&&/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v);
const bool=v=>v===true||v===false;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const text=(v,max)=>typeof v==='string'&&v.length<=max;
// Validated settings updates, section by section.
export async function updatePhoneConfig(env,user,body){
 const cfg=await getConfig(env),section=body?.section,v=body?.values||{};
 const bad=m=>{throw httpError(400,m);};
 if(section==='hours'){
  try{new Intl.DateTimeFormat('en-US',{timeZone:v.tz});}catch{bad('Unknown time zone');}
  for(const d of ['sun','mon','tue','wed','thu','fri','sat']){const x=v.days?.[d];if(!x||!bool(x.closed)||!t(x.open)||!t(x.close)||(!x.closed&&x.open>=x.close))bad('Check the hours for '+d);}
  cfg.hours={tz:v.tz,days:v.days};
 }else if(section==='calls'){
  const c={...cfg.calls};
  for(const k of ['inboundEnabled','outboundEnabled','ringBrowsers','voicemailEnabled','transcription','recording','menuEnabled','allowInternational'])if(k in v){if(!bool(v[k]))bad('Invalid '+k);c[k]=v[k];}
  if('ringStrategy' in v){if(!['simultaneous','sequential'].includes(v.ringStrategy))bad('Invalid ring strategy');c.ringStrategy=v.ringStrategy;}
  if('afterHours' in v){if(!['voicemail','forward'].includes(v.afterHours))bad('Invalid after-hours setting');c.afterHours=v.afterHours;}
  if('ringTimeout' in v){if(!int(v.ringTimeout,10,60))bad('Ring time must be 10–60 seconds');c.ringTimeout=v.ringTimeout;}
  if('voicemailMaxSeconds' in v){if(!int(v.voicemailMaxSeconds,30,300))bad('Voicemail length must be 30–300 seconds');c.voicemailMaxSeconds=v.voicemailMaxSeconds;}
  if('maxCallMinutesPerDay' in v){if(!int(v.maxCallMinutesPerDay,10,5000))bad('Daily call minutes must be 10–5000');c.maxCallMinutesPerDay=v.maxCallMinutesPerDay;}
  for(const k of ['greeting','afterHoursGreeting','voicemailGreeting','recordingDisclosure','menuPrompt'])if(k in v){if(!text(v[k],600))bad('Greeting too long');c[k]=v[k].trim();}
  if(c.recording&&!c.recordingDisclosure)bad('Recording needs a disclosure message');
  if('forwardNumbers' in v){
   if(!Array.isArray(v.forwardNumbers)||v.forwardNumbers.length>5)bad('Up to 5 forwarding numbers');
   c.forwardNumbers=v.forwardNumbers.map(f=>{const n=normalizePhone(f?.number);if(!n)bad('Invalid forwarding number: '+(f?.number||''));if(n===cfg.number)bad('Don’t forward the business number to itself');return {label:String(f.label||'').slice(0,60),number:n};});
  }
  cfg.calls=c;
 }else if(section==='messaging'){
  const m={...cfg.messaging};
  for(const k of ['enabled','requireExplicitTransactionalConsent'])if(k in v){if(!bool(v[k]))bad('Invalid '+k);m[k]=v[k];}
  for(const k of ['quietStart','quietEnd'])if(k in v){if(!t(v[k]))bad('Use HH:MM for quiet hours');m[k]=v[k];}
  if('maxPerDay' in v){if(!int(v.maxPerDay,1,5000))bad('Daily text limit must be 1–5000');m.maxPerDay=v.maxPerDay;}
  if('maxPerContactPerDay' in v){if(!int(v.maxPerContactPerDay,1,50))bad('Per-contact limit must be 1–50');m.maxPerContactPerDay=v.maxPerContactPerDay;}
  if('optOutFooter' in v){if(!text(v.optOutFooter,80)||!/stop/i.test(v.optOutFooter))bad('The opt-out footer must mention STOP');m.optOutFooter=v.optOutFooter.trim();}
  cfg.messaging=m;
 }else if(section==='retention'){
  const r={...cfg.retention};
  for(const [k,[min,max]] of Object.entries({recordingsDays:[1,3650],voicemailDays:[1,3650],messagesDays:[30,3650],callLogDays:[30,3650],webhookDays:[7,365]}))if(k in v){if(!int(v[k],min,max))bad('Retention for '+k+' must be '+min+'–'+max+' days');r[k]=v[k];}
  cfg.retention=r;
 }else if(section==='budget'){
  const b={...cfg.budget};
  if('monthlyAlertDollars' in v){if(v.monthlyAlertDollars!==null&&!int(v.monthlyAlertDollars,1,100000))bad('Alert amount must be a whole number of dollars');b.monthlyAlertDollars=v.monthlyAlertDollars;}
  if('hardStopAutomationsDollars' in v){if(v.hardStopAutomationsDollars!==null&&!int(v.hardStopAutomationsDollars,1,100000))bad('Pause amount must be a whole number of dollars');b.hardStopAutomationsDollars=v.hardStopAutomationsDollars;}
  const creds=await getCreds(env);
  if(creds&&'monthlyAlertDollars' in v){
   try{b.alertTriggerSid=await provider.setUsageTrigger(creds,{existingSid:b.alertTriggerSid,dollars:b.monthlyAlertDollars,callbackUrl:webhookUrls(cfg.origin||'').usageAlert});}
   catch(e){b.alertTriggerError=e.message;}
  }
  cfg.budget=b;
 }else if(section==='prices'){
  const p={...cfg.prices};
  for(const k of Object.keys(p))if(k in v){if(typeof v[k]!=='number'||!(v[k]>=0&&v[k]<100))bad('Invalid price');p[k]=v[k];}
  cfg.prices=p;
 }else if(section==='ai'){
  // Paid AI stays off. Enabling needs explicit owner approval AND a configured provider; none ships with Jobfather yet.
  if(v.enabled===true)bad('The AI receptionist cannot be turned on yet: no AI provider is configured, and paid AI services need your explicit approval first. Calls use the phone menu / voicemail instead.');
  const a={...cfg.ai,enabled:false};
  if('faq' in v){if(!Array.isArray(v.faq)||v.faq.length>30)bad('Up to 30 FAQ entries');a.faq=v.faq.map(f=>({q:String(f.q||'').slice(0,200),a:String(f.a||'').slice(0,600)})).filter(f=>f.q&&f.a);}
  cfg.ai=a;
 }else if(section==='migration'){
  const key=String(v.step||'');if(!/^[a-z0-9_]{2,40}$/.test(key))bad('Invalid step');
  cfg.migration={...cfg.migration,[key]:v.done?{done:true,at:new Date().toISOString(),by:user.username}:{done:false}};
 }else bad('Unknown settings section');
 await saveConfig(env,cfg);
 await audit(env.DB,user.id,'phone.settings.'+section,'');
 return cfg;
}

export async function updateEmployee(env,user,id,body){
 const u=await env.DB.prepare('SELECT id,username FROM users WHERE id=?').bind(id).first();
 if(!u)throw httpError(404,'User not found');
 const sets=[],args=[];
 if('comm_access' in body){if(!['none','agent','manager'].includes(body.comm_access))throw httpError(400,'Invalid access level');sets.push('comm_access=?');args.push(body.comm_access);}
 if('forward_phone' in body){const n=body.forward_phone?normalizePhone(body.forward_phone):null;if(body.forward_phone&&!n)throw httpError(400,'Invalid cell number');sets.push('forward_phone=?');args.push(n);}
 if('ring_browser' in body){sets.push('ring_browser=?');args.push(body.ring_browser?1:0);}
 if(!sets.length)throw httpError(400,'Nothing to update');
 await env.DB.prepare('UPDATE users SET '+sets.join(',')+' WHERE id=?').bind(...args,id).run();
 await audit(env.DB,user.id,'phone.employee_updated',u.username+': '+Object.keys(body).join(','));
}

// Custom greeting audio (mp3/wav, up to 1.5 MB), served to the provider by an unguessable URL.
export async function uploadGreeting(env,user,body){
 const field=body?.field;
 if(!['greetingMediaToken','afterHoursMediaToken','voicemailMediaToken'].includes(field))throw httpError(400,'Invalid greeting');
 const cfg=await getConfig(env);
 if(body.remove){cfg.calls[field]=null;await saveConfig(env,cfg);return {ok:true};}
 if(!['audio/mpeg','audio/mp3','audio/wav','audio/x-wav'].includes(body.contentType))throw httpError(400,'Upload an MP3 or WAV file');
 let bytes;try{bytes=Uint8Array.from(atob(String(body.data||'')),c=>c.charCodeAt(0));}catch{throw httpError(400,'Invalid file');}
 if(!bytes.length||bytes.length>1500000)throw httpError(400,'Greeting files must be under 1.5 MB (about 90 seconds of MP3)');
 const token=randomToken(24);
 await env.DB.prepare("INSERT INTO comm_media(id,token,kind,content_type,data,size) VALUES (?,?,'greeting',?,?,?)").bind(newId(),token,body.contentType==='audio/mp3'?'audio/mpeg':body.contentType,bytes,bytes.length).run();
 cfg.calls[field]=token;await saveConfig(env,cfg);
 await audit(env.DB,user.id,'phone.greeting_uploaded',field);
 return {token};
}

export async function disconnectPhone(env,user,{releaseNumber=true}={}){
 const [creds,cfg]=await Promise.all([getCreds(env),getConfig(env)]);
 if(creds){
  if(releaseNumber&&cfg.numberSid)await provider.configureNumber(creds,cfg.numberSid,{voice:'',voiceFallback:'',callStatus:'',sms:'',smsFallback:''}).catch(()=>{});
  if(cfg.budget.alertTriggerSid)await provider.setUsageTrigger(creds,{existingSid:cfg.budget.alertTriggerSid,dollars:null}).catch(()=>{});
  if(creds.appSid)await provider.deleteVoiceApp(creds,creds.appSid);
  if(creds.apiKeySid)await provider.deleteApiKey(creds,creds.apiKeySid);
 }
 cfg.budget.alertTriggerSid=null;
 await saveConfig(env,cfg);
 await removeSetting(env,CREDS_KEY);
 await audit(env.DB,user.id,'phone.disconnected','');
}
