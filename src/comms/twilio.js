// Twilio provider. Everything Twilio-specific lives here so another programmable-phone provider (e.g. Telnyx)
// can implement the same functions. Uses Twilio's documented REST APIs over fetch (the Twilio Node SDK does not
// run on Cloudflare Workers) and TwiML for call control.
import {b64url,safeEqual} from '../security.js';

export const name='twilio';
const API='https://api.twilio.com/2010-04-01';
const MSG='https://messaging.twilio.com/v1';
const enc=new TextEncoder();
const httpError=(status,message,extra={})=>Object.assign(new Error(message),{status,...extra});

export function validCredentials({accountSid,authToken}){
 return /^AC[0-9a-f]{32}$/.test(accountSid||'')&&/^[0-9a-f]{32}$/.test(authToken||'');
}

// REST call with HTTP Basic auth. Errors carry Twilio's message and code but never the credentials.
async function rest(creds,method,url,params){
 const body=params?new URLSearchParams():null;
 if(params)for(const [k,v] of Object.entries(params)){if(v==null)continue;if(Array.isArray(v))v.forEach(x=>body.append(k,String(x)));else body.append(k,String(v));}
 let res;
 try{res=await fetch(url,{method,headers:{Authorization:'Basic '+btoa(creds.accountSid+':'+creds.authToken),Accept:'application/json',...(body?{'Content-Type':'application/x-www-form-urlencoded'}:{})},body:body?body.toString():undefined});}
 catch{throw httpError(502,'Could not reach Twilio. Check the connection and try again.');}
 if(res.status===204)return {};
 const data=await res.json().catch(()=>({}));
 if(!res.ok){
  const msg=res.status===401?'Twilio rejected the Account SID or Auth Token':('Twilio: '+String(data.message||'request failed ('+res.status+')').slice(0,300));
  throw httpError(res.status===401?400:502,msg,{code:data.code,providerStatus:res.status});
 }
 return data;
}
const acct=(creds,path)=>API+'/Accounts/'+creds.accountSid+'/'+path;

// ---- Webhook signatures: base64(HMAC-SHA1(authToken, url + sorted(key+value)...)) ----
async function hmacSha1Base64(key,msg){
 const k=await crypto.subtle.importKey('raw',enc.encode(key),{name:'HMAC',hash:'SHA-1'},false,['sign']);
 return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC',k,enc.encode(msg)))));
}
export async function signature(authToken,url,params){
 const keys=Object.keys(params).sort();
 return hmacSha1Base64(authToken,url+keys.map(k=>k+params[k]).join(''));
}
export async function verifySignature(authToken,url,params,given){
 if(!given||!authToken)return false;
 return safeEqual(await signature(authToken,url,params),given);
}

// ---- Browser calling access token (JWT, HS256 with the API key secret) ----
export async function accessToken({accountSid,apiKeySid,apiKeySecret,appSid,identity,ttl=3600}){
 const now=Math.floor(Date.now()/1000);
 const header={alg:'HS256',typ:'JWT',cty:'twilio-fpa;v=1'};
 const payload={jti:apiKeySid+'-'+now,iss:apiKeySid,sub:accountSid,iat:now,nbf:now,exp:now+ttl,grants:{identity,voice:{incoming:{allow:true},outgoing:{application_sid:appSid}}}};
 const part=o=>b64url(enc.encode(JSON.stringify(o)));
 const unsigned=part(header)+'.'+part(payload);
 const key=await crypto.subtle.importKey('raw',enc.encode(apiKeySecret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return unsigned+'.'+b64url(await crypto.subtle.sign('HMAC',key,enc.encode(unsigned)));
}

// ---- Account setup ----
export async function fetchAccount(creds){
 const a=await rest(creds,'GET',API+'/Accounts/'+creds.accountSid+'.json');
 return {name:a.friendly_name,status:a.status,type:a.type};
}
export async function createApiKey(creds,friendlyName){
 const k=await rest(creds,'POST',acct(creds,'Keys.json'),{FriendlyName:friendlyName});
 return {sid:k.sid,secret:k.secret};
}
export async function deleteApiKey(creds,sid){await rest(creds,'DELETE',acct(creds,'Keys/'+sid+'.json')).catch(()=>{});}
// TwiML App: where Twilio asks what to do when a browser user places a call.
export async function ensureVoiceApp(creds,{sid,voiceUrl,statusCallback}){
 const params={FriendlyName:'Jobfather browser calling',VoiceUrl:voiceUrl,VoiceMethod:'POST',StatusCallback:statusCallback,StatusCallbackMethod:'POST'};
 if(sid){try{return (await rest(creds,'POST',acct(creds,'Applications/'+sid+'.json'),params)).sid;}catch(e){if(e.providerStatus!==404)throw e;}}
 return (await rest(creds,'POST',acct(creds,'Applications.json'),params)).sid;
}
export async function deleteVoiceApp(creds,sid){await rest(creds,'DELETE',acct(creds,'Applications/'+sid+'.json')).catch(()=>{});}
export async function listNumbers(creds){
 const r=await rest(creds,'GET',acct(creds,'IncomingPhoneNumbers.json?PageSize=100'));
 return (r.incoming_phone_numbers||[]).map(n=>({sid:n.sid,number:n.phone_number,friendlyName:n.friendly_name,capabilities:{voice:!!n.capabilities?.voice,sms:!!n.capabilities?.sms,mms:!!n.capabilities?.mms},voiceUrl:n.voice_url,smsUrl:n.sms_url}));
}
// Points the number's calls and texts at Jobfather.
export async function configureNumber(creds,numberSid,urls){
 await rest(creds,'POST',acct(creds,'IncomingPhoneNumbers/'+numberSid+'.json'),{
  VoiceUrl:urls.voice,VoiceMethod:'POST',VoiceFallbackUrl:urls.voiceFallback,VoiceFallbackMethod:'POST',StatusCallback:urls.callStatus,StatusCallbackMethod:'POST',
  SmsUrl:urls.sms,SmsMethod:'POST',SmsFallbackUrl:urls.smsFallback,SmsFallbackMethod:'POST'});
}

// ---- Messaging ----
export async function sendMessage(creds,{from,messagingServiceSid,to,body,mediaUrls=[],statusCallback}){
 const m=await rest(creds,'POST',acct(creds,'Messages.json'),{To:to,...(messagingServiceSid?{MessagingServiceSid:messagingServiceSid}:{From:from}),Body:body,MediaUrl:mediaUrls.length?mediaUrls:null,StatusCallback:statusCallback});
 return {sid:m.sid,status:m.status,segments:Number(m.num_segments)||null};
}
// A2P 10DLC / toll-free verification status for the selected number.
export async function registrationStatus(creds,{number,numberSid}){
 const tollFree=/^\+18(00|33|44|55|66|77|88)/.test(number||'');
 if(tollFree){
  const r=await rest(creds,'GET',MSG+'/Tollfree/Verifications?PageSize=20&TollfreePhoneNumberSid='+encodeURIComponent(numberSid));
  const v=(r.verifications||[])[0];
  const approved=v?.status==='TWILIO_APPROVED';
  return {type:'toll-free',status:approved?'approved':v?'pending':'not_registered',detail:v?('Toll-free verification: '+v.status):'No toll-free verification submitted',messagingServiceSid:null};
 }
 const services=(await rest(creds,'GET',MSG+'/Services?PageSize=50')).services||[];
 for(const s of services){
  const nums=(await rest(creds,'GET',MSG+'/Services/'+s.sid+'/PhoneNumbers?PageSize=100')).phone_numbers||[];
  if(!nums.some(n=>n.phone_number===number||n.sid===numberSid))continue;
  const campaigns=(await rest(creds,'GET',MSG+'/Services/'+s.sid+'/Compliance/Usa2p?PageSize=20')).compliance||[];
  const c=campaigns[0];
  const st=String(c?.campaign_status||'').toUpperCase();
  return {type:'10dlc',status:st==='VERIFIED'?'approved':c?(st==='FAILED'?'failed':'pending'):'not_registered',detail:c?('A2P 10DLC campaign: '+st):'Number is in messaging service "'+s.friendly_name+'" but no campaign is registered yet',messagingServiceSid:s.sid,messagingServiceName:s.friendly_name};
 }
 return {type:'10dlc',status:'not_registered',detail:'The number is not in a Messaging Service with a registered A2P 10DLC campaign yet',messagingServiceSid:null};
}

// ---- Calls ----
export async function createCall(creds,{to,from,twiml,statusCallback,timeout=25}){
 const c=await rest(creds,'POST',acct(creds,'Calls.json'),{To:to,From:from,Twiml:twiml,StatusCallback:statusCallback,StatusCallbackMethod:'POST',StatusCallbackEvent:['initiated','answered','completed'],Timeout:timeout});
 return {sid:c.sid,status:c.status};
}
// Downloads a recording or MMS file with the account credentials (media can require auth).
export async function fetchMedia(creds,url){
 if(!/^https:\/\/(api\.twilio\.com|[a-z0-9.-]+\.twiliocdn\.com|media\.twiliocdn\.com)\//.test(url))throw httpError(400,'Unsupported media location');
 const res=await fetch(url,{headers:{Authorization:'Basic '+btoa(creds.accountSid+':'+creds.authToken)},redirect:'follow'});
 if(!res.ok)throw httpError(res.status===404?404:502,'Media is no longer available');
 return res;
}
export const recordingUrl=(creds,sid)=>acct(creds,'Recordings/'+sid+'.mp3');
export async function deleteRecording(creds,sid){await rest(creds,'DELETE',acct(creds,'Recordings/'+sid+'.json')).catch(e=>{if(e.providerStatus!==404)throw e;});}

// ---- Usage & spending alerts ----
export async function usageThisMonth(creds){
 const r=await rest(creds,'GET',acct(creds,'Usage/Records/ThisMonth.json?PageSize=200'));
 const out={};for(const u of r.usage_records||[])out[u.category]={count:Number(u.count)||0,usage:Number(u.usage)||0,unit:u.usage_unit,price:Number(u.price)||0};
 return out;
}
export async function usageMonthlyTotals(creds,months=6){
 const r=await rest(creds,'GET',acct(creds,'Usage/Records/Monthly.json?Category=totalprice&PageSize='+months));
 return (r.usage_records||[]).map(u=>({month:String(u.start_date).slice(0,7),priceCents:Math.round((Number(u.price)||0)*100)}));
}
// Real Twilio-side alert: Twilio calls our webhook when this month's spend crosses the value (notification only).
export async function setUsageTrigger(creds,{existingSid,dollars,callbackUrl}){
 if(existingSid)await rest(creds,'DELETE',acct(creds,'Usage/Triggers/'+existingSid+'.json')).catch(()=>{});
 if(!dollars)return null;
 const t=await rest(creds,'POST',acct(creds,'Usage/Triggers.json'),{FriendlyName:'Jobfather monthly spend alert',UsageCategory:'totalprice',TriggerValue:String(dollars),TriggerBy:'price',Recurring:'monthly',CallbackUrl:callbackUrl,CallbackMethod:'POST'});
 return t.sid;
}

// ---- TwiML ----
const x=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const attrs=a=>Object.entries(a||{}).filter(([,v])=>v!=null&&v!==false).map(([k,v])=>' '+k+'="'+x(v)+'"').join('');
export const twiml={
 response:(...parts)=>'<?xml version="1.0" encoding="UTF-8"?><Response>'+parts.filter(Boolean).join('')+'</Response>',
 say:(text,a={})=>'<Say'+attrs({voice:'Polly.Joanna',...a})+'>'+x(text)+'</Say>',
 play:url=>'<Play>'+x(url)+'</Play>',
 pause:(len=1)=>'<Pause length="'+len+'"/>',
 hangup:()=>'<Hangup/>',
 redirect:url=>'<Redirect method="POST">'+x(url)+'</Redirect>',
 record:a=>'<Record'+attrs(a)+'/>',
 gather:(a,...inner)=>'<Gather'+attrs(a)+'>'+inner.join('')+'</Gather>',
 dial:(a,...targets)=>'<Dial'+attrs(a)+'>'+targets.join('')+'</Dial>',
 number:(n,a={})=>'<Number'+attrs(a)+'>'+x(n)+'</Number>',
 client:(identity,a={})=>'<Client'+attrs(a)+'><Identity>'+x(identity)+'</Identity></Client>',
 message:text=>'<Message>'+x(text)+'</Message>',
};
export const XML_HEADERS={'Content-Type':'text/xml; charset=utf-8','Cache-Control':'no-store'};
