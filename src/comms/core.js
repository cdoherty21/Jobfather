// Provider-neutral communications core: configuration, phone numbers, caller identification, permissions,
// counters and business-hours math.
import {getSecret,getPlain,setPlain} from '../settings.js';

export const CREDS_KEY='phone_provider',CONFIG_KEY='phone_config';
export const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const newId=()=>crypto.randomUUID();

const DAYS=['sun','mon','tue','wed','thu','fri','sat'];
const day=(open,close,closed=false)=>({open,close,closed});
export const DEFAULT_CONFIG={
 provider:'twilio',number:null,numberSid:null,messagingServiceSid:null,origin:null,
 hours:{tz:'America/New_York',days:{sun:day('08:00','20:00'),mon:day('08:00','20:00'),tue:day('08:00','20:00'),wed:day('08:00','20:00'),thu:day('08:00','20:00'),fri:day('08:00','20:00'),sat:day('08:00','20:00')}},
 calls:{
  inboundEnabled:true,outboundEnabled:true,ringStrategy:'simultaneous',ringTimeout:20,ringBrowsers:true,
  forwardNumbers:[],          // [{label, number}] extra numbers (e.g. personal cells) rung during business hours
  afterHours:'voicemail',     // voicemail | forward
  greeting:'Thanks for calling Garbage Gladiators. Please hold while we connect you.',
  greetingMediaToken:null,
  afterHoursGreeting:'Thanks for calling Garbage Gladiators. We are closed right now. Please leave your name, number, address and what you need removed, and we will call you back.',
  afterHoursMediaToken:null,
  voicemailGreeting:'Sorry we missed you. Please leave your name, number, address and what you need removed after the tone, and we will call you back.',
  voicemailMediaToken:null,
  voicemailEnabled:true,voicemailMaxSeconds:120,transcription:false,
  recording:false,recordingDisclosure:'This call may be recorded for quality and training purposes.',
  menuEnabled:false,menuPrompt:'Press 1 to speak with our team, or press 2 to leave a message.',
  allowInternational:false,maxCallMinutesPerDay:300,
 },
 messaging:{
  enabled:true,quietStart:'20:00',quietEnd:'08:00',maxPerDay:200,maxPerContactPerDay:6,
  requireExplicitTransactionalConsent:false,optOutFooter:'Reply STOP to opt out.',
  registrationOverride:null,  // {at,userId,note} when the owner confirms registration manually
  registration:null,          // last status from the provider
 },
 retention:{recordingsDays:90,voicemailDays:180,messagesDays:1095,callLogDays:1095,webhookDays:30},
 budget:{monthlyAlertDollars:25,alertTriggerSid:null,hardStopAutomationsDollars:null},
 prices:{voiceInboundPerMin:0.0085,voiceOutboundPerMin:0.014,browserPerMin:0.004,smsPerSegment:0.0083,smsCarrierFee:0.003,mmsPerMessage:0.022,mmsCarrierFee:0.005,recordingPerMin:0.0025,transcriptionPerMin:0.05,numberPerMonth:1.15,campaignPerMonth:2.0},
 ai:{enabled:false,approvedAt:null,provider:null,faq:[],collect:['name','address','items','preferred_date']},
 migration:{},                // Grasshopper porting checklist state {stepKey: {done,at,by}}
};

function merge(base,over){
 if(!over||typeof over!=='object'||Array.isArray(over))return over===undefined?base:over;
 const out={...base};for(const [k,v] of Object.entries(over))out[k]=base&&typeof base[k]==='object'&&!Array.isArray(base[k])&&base[k]?merge(base[k],v):v;
 return out;
}
export async function getConfig(env){return merge(DEFAULT_CONFIG,await getPlain(env,CONFIG_KEY)||{});}
export async function saveConfig(env,cfg){await setPlain(env,CONFIG_KEY,cfg);return cfg;}
export async function getCreds(env){return getSecret(env,CREDS_KEY).catch(()=>null);}

// ---- Phone numbers ----
// Non-US/Canada NANP area codes (Caribbean etc.) are billed internationally and are a common toll-fraud target.
const NANP_INTERNATIONAL=new Set(['242','246','264','268','284','345','441','473','649','658','664','721','758','767','784','809','829','849','868','869','876']);
const PREMIUM=new Set(['900','976']);
export function normalizePhone(raw){
 if(raw==null)return null;
 const s=String(raw).trim();
 if(!s||s.length>40)return null;
 const plus=s.startsWith('+');
 const digits=s.replace(/[^0-9]/g,'');
 let e;
 if(plus)e='+'+digits;
 else if(digits.length===10)e='+1'+digits;
 else if(digits.length===11&&digits[0]==='1')e='+'+digits;
 else return null;
 if(!/^\+[1-9][0-9]{7,14}$/.test(e))return null;
 if(e.startsWith('+1')&&!/^\+1[2-9][0-9]{2}[2-9][0-9]{6}$/.test(e))return null;
 return e;
}
export const formatPhone=e=>/^\+1[0-9]{10}$/.test(e||'')?'('+e.slice(2,5)+') '+e.slice(5,8)+'-'+e.slice(8):(e||'');
// Outbound call/text destination check: blocks premium, N11 and (by default) international destinations.
export function destinationAllowed(e164,{allowInternational=false}={}){
 if(!e164)return {ok:false,reason:'Enter a valid phone number'};
 if(e164.startsWith('+1')){
  const area=e164.slice(2,5);
  if(PREMIUM.has(area))return {ok:false,reason:'Premium-rate numbers are blocked'};
  if(/^[2-9]11$/.test(area))return {ok:false,reason:'That number cannot be dialed'};
  if(NANP_INTERNATIONAL.has(area)&&!allowInternational)return {ok:false,reason:'International destinations are blocked (Settings → Phone → Calls)'};
  return {ok:true};
 }
 return allowInternational?{ok:true}:{ok:false,reason:'International destinations are blocked (Settings → Phone → Calls)'};
}

// ---- Identification & conversations ----
// Finds the client for a phone number. If several clients share it, the most recently created one is used
// and the match is flagged so an employee can check.
export async function identify(env,phone){
 if(!phone)return {customer:null,ambiguous:false};
 const rows=(await env.DB.prepare('SELECT id,name,email,phone FROM customers WHERE phone_e164=? ORDER BY created_at DESC LIMIT 3').bind(phone).all()).results;
 return {customer:rows[0]||null,ambiguous:rows.length>1};
}
export async function conversationFor(env,phone,{displayName}={}){
 if(!phone)throw httpError(400,'Invalid phone number');
 await env.DB.prepare("INSERT OR IGNORE INTO comm_conversations(id,phone,display_name,last_activity_at) VALUES (?,?,?,datetime('now'))").bind(newId(),phone,displayName||null).run();
 let conv=await env.DB.prepare('SELECT * FROM comm_conversations WHERE phone=?').bind(phone).first();
 if(!conv.customer_id){
  const {customer}=await identify(env,phone);
  if(customer){await env.DB.prepare('UPDATE comm_conversations SET customer_id=? WHERE id=? AND customer_id IS NULL').bind(customer.id,conv.id).run();conv={...conv,customer_id:customer.id};}
 }
 return conv;
}
export async function touchConversation(env,id,{preview,unread=0}){
 await env.DB.prepare("UPDATE comm_conversations SET last_activity_at=datetime('now'),last_preview=?,unread=unread+?,status='open' WHERE id=?").bind(preview==null?null:String(preview).slice(0,160),unread,id).run();
}

// ---- Permissions ----
// owner → admin; members → none | agent (calls & texts) | manager (+ recordings, voicemail, templates, logs).
const RANK={none:0,agent:1,manager:2,admin:3};
export async function commAccess(env,user){
 if(!user)return 'none';
 if(user.role==='owner')return 'admin';
 const r=await env.DB.prepare('SELECT comm_access FROM users WHERE id=?').bind(user.id).first();
 return r?.comm_access||'none';
}
export async function requireComm(env,user,level){
 const access=await commAccess(env,user);
 if(RANK[access]<RANK[level])throw httpError(403,level==='admin'?'Only an owner can change phone settings':'Your account does not have phone access. Ask an owner (Settings → Phone → Employee access).');
 return access;
}

// ---- Counters (rate limits, daily caps) ----
export async function hit(env,key,windowSeconds,limit,amount=1){
 const r=await env.DB.prepare('SELECT count,window_start FROM comm_counters WHERE key=?').bind(key).first();
 const fresh=!r||Date.parse(r.window_start+'Z')+windowSeconds*1000<Date.now();
 const count=(fresh?0:r.count)+amount;
 if(limit!=null&&count>limit)return false;
 await env.DB.prepare("INSERT INTO comm_counters(key,count,window_start) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET count=excluded.count,window_start=CASE WHEN ? THEN datetime('now') ELSE comm_counters.window_start END").bind(key,count,fresh?1:0).run();
 return true;
}

// ---- Time zones, business hours, quiet hours ----
export function localParts(date,tz){
 const f=new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const p=Object.fromEntries(f.formatToParts(date).map(x=>[x.type,x.value]));
 return {dow:DAYS.indexOf(p.weekday.toLowerCase().slice(0,3)),minutes:Number(p.hour)*60+Number(p.minute),date:p.year+'-'+p.month+'-'+p.day};
}
const mins=t=>{const [h,m]=String(t||'0:0').split(':').map(Number);return h*60+(m||0);};
export function isBusinessOpen(cfg,date=new Date()){
 const {dow,minutes}=localParts(date,cfg.hours.tz);
 const d=cfg.hours.days[DAYS[dow]];
 if(!d||d.closed)return false;
 return minutes>=mins(d.open)&&minutes<mins(d.close);
}
export function inQuietHours(cfg,date=new Date()){
 const {minutes}=localParts(date,cfg.hours.tz);
 const s=mins(cfg.messaging.quietStart),e=mins(cfg.messaging.quietEnd);
 return s<=e?minutes>=s&&minutes<e:minutes>=s||minutes<e;
}
// First time at or after `date` outside quiet hours (5-minute steps; at most 24h ahead).
export function nextSendTime(cfg,date=new Date()){
 let t=new Date(date);
 for(let i=0;i<300&&inQuietHours(cfg,t);i++)t=new Date(t.getTime()+5*60000);
 return t;
}
export const sqlTime=d=>new Date(d).toISOString().replace('T',' ').slice(0,19);
export const toDate=s=>s?new Date(/Z$|[+-]\d\d:?\d\d$/.test(s)?s:String(s).replace(' ','T')+'Z'):null;
