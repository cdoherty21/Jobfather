// Outgoing email for customer documents. Provider: the connected Google account (Gmail API, send-only scope),
// so messages come from the business's own address and appear in its Sent folder. No extra service or cost.
import {getSecret} from './settings.js';
import {accessToken,GMAIL_SCOPE} from './google.js';
import {escapeHtml as e} from './security.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const validEmail=s=>typeof s==='string'&&s.length<=200&&/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(s.trim());

export async function emailStatus(env){
 const g=await getSecret(env,'google_calendar').catch(()=>null);
 if(!g?.tokens)return {ready:false,provider:'gmail',reason:'Connect Google in Settings → Integrations to email quotes and invoices'};
 if(!String(g.scope||'').includes(GMAIL_SCOPE))return {ready:false,provider:'gmail',from:g.email,reason:'Reconnect Google in Settings → Integrations and allow “Send email on your behalf”'};
 return {ready:true,provider:'gmail',from:g.email};
}

const b64url=bytes=>{let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
const b64=str=>{const bytes=new TextEncoder().encode(str);let s='';for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).replace(/.{76}/g,'$&\r\n');};
// RFC 2047 encoding for non-ASCII header text (names, subjects).
const hdr=s=>/^[\x20-\x7e]*$/.test(s)?s:'=?UTF-8?B?'+b64(s).replace(/\r\n/g,'')+'?=';
const clean=s=>String(s||'').replace(/[\r\n]+/g,' ').trim();

export function buildMime({from,fromName,to,subject,text,html,replyTo,headers={}}){
 const boundary='jf'+crypto.randomUUID().replace(/-/g,'');
 const lines=[
  'From: '+(fromName?'"'+hdr(clean(fromName).replace(/"/g,''))+'" ':'')+'<'+clean(from)+'>',
  'To: <'+clean(to)+'>',
  ...(replyTo?['Reply-To: <'+clean(replyTo)+'>']:[]),
  'Subject: '+hdr(clean(subject)),
  ...Object.entries(headers).map(([k,v])=>k+': '+clean(v)),
  'MIME-Version: 1.0',
  'Content-Type: multipart/alternative; boundary="'+boundary+'"',
  '',
  '--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',b64(text),
  '--'+boundary,'Content-Type: text/html; charset=UTF-8','Content-Transfer-Encoding: base64','',b64(html),
  '--'+boundary+'--',''];
 return lines.join('\r\n');
}

// log: {customerId, kind, userId, campaignId} records the email (sent or failed) in the client's history.
export async function sendEmail(env,{to,subject,text,html,fromName,replyTo,headers,log,threadId}){
 const record=(status,error,providerId,thread)=>log?env.DB.prepare('INSERT INTO email_log(id,customer_id,to_email,subject,body,kind,status,error,provider_id,campaign_id,user_id,thread_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
  .bind(crypto.randomUUID(),log.customerId||null,String(to||'').slice(0,200),String(subject).slice(0,300),String(text||'').slice(0,5000),log.kind||'manual',status,error?String(error).slice(0,300):null,providerId||null,log.campaignId||null,log.userId||null,thread||threadId||null).run().catch(e=>console.error('email log',e)):null;
 try{
  if(!validEmail(to))throw httpError(400,'The client has no valid email address');
  const st=await emailStatus(env);
  if(!st.ready)throw httpError(400,st.reason);
  const s=await accessToken(env);
  const raw=b64url(new TextEncoder().encode(buildMime({from:st.from,fromName,to:to.trim(),subject,text,html,replyTo,headers})));
  const res=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',headers:{Authorization:'Bearer '+s.tokens.accessToken,'Content-Type':'application/json'},body:JSON.stringify(threadId?{raw,threadId}:{raw})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){const {googleApiError}=await import('./google.js');throw googleApiError('gmail',res.status,data);}
  await record('sent',null,data.id,data.threadId);
  return {id:data.id,threadId:data.threadId||null,from:st.from};
 }catch(e){
  // Only log real attempts (a missing setup isn't an email that failed to send).
  if(validEmail(to)&&!/Connect Google|Reconnect Google/.test(e.message))await record('failed',e.message,null);
  throw e;
 }
}

// Simple branded email with one button. Customers only see the business's name and logo.
// extraLink: an optional second way to act, shown as a plain text link under the button (e.g. Pay through Venmo).
export function documentEmail({company,logoUrl,heading,intro,buttonLabel,url,footer,extraLink}){
 const text=[heading,'',intro,...(url?['',buttonLabel+': '+url]:[]),...(extraLink?['',extraLink.label+': '+extraLink.url]:[]),...(footer?['',footer]:[])].join('\n');
 const html=`<!doctype html><html><body style="margin:0;background:#f4f4f2;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1d2433">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px;padding:28px">
<tr><td align="center" style="padding-bottom:16px">${logoUrl?`<img src="${e(logoUrl)}" width="80" height="80" alt="${e(company)}" style="border-radius:50%">`:''}<div style="font-weight:700;font-size:17px;margin-top:8px">${e(company)}</div></td></tr>
<tr><td><h1 style="font-size:20px;margin:8px 0 12px">${e(heading)}</h1><p style="font-size:15px;line-height:1.55;margin:0 0 22px;white-space:pre-line">${e(intro)}</p>
${url?`<p style="margin:0 0 22px"><a href="${e(url)}" style="display:inline-block;background:#1f2329;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${e(buttonLabel)}</a></p>
<p style="font-size:12.5px;color:#667085;margin:0">If the button doesn’t work, copy this link into your browser:<br><a href="${e(url)}" style="color:#667085;word-break:break-all">${e(url)}</a></p>`:''}
${extraLink?`<p style="font-size:15px;margin:18px 0 0"><a href="${e(extraLink.url)}" style="color:#1f6feb;font-weight:600;text-decoration:underline">${e(extraLink.label)}</a>${extraLink.note?`<br><span style="font-size:12.5px;color:#667085">${e(extraLink.note)}</span>`:''}</p>`:''}
${footer?`<p style="font-size:12.5px;color:#667085;margin:18px 0 0;white-space:pre-line">${e(footer)}</p>`:''}</td></tr></table></td></tr></table></body></html>`;
 return {text,html};
}
