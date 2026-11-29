// Client email replies: read new messages from the connected Gmail inbox (only when the owner granted read access),
// keep the ones from known clients next to the emails we sent, and let staff reply in the same Gmail thread.
// Mail from people who aren't clients is never stored. Efficient: Gmail's history API returns only what's new.
import {getSecret,getPlain,setPlain} from './settings.js';
import {accessToken,GMAIL_READ_SCOPE,googleApiError} from './google.js';
import {notify} from './notify.js';
import {levelOf} from './team.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const API='https://gmail.googleapis.com/gmail/v1/users/me/';
const STATE='gmail_sync';
const PER_RUN=15;

export async function gmail(env,path){
 const s=await accessToken(env);
 const res=await fetch(API+path,{headers:{Authorization:'Bearer '+s.tokens.accessToken}});
 const data=await res.json().catch(()=>({}));
 if(!res.ok){const e=googleApiError('gmail',res.status,data);if(res.status===404)e.status=404;throw e;}
 return data;
}
const b64=s=>{const bin=atob(String(s||'').replace(/-/g,'+').replace(/_/g,'/'));const bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);return new TextDecoder().decode(bytes);};
function plainText(payload){
 if(!payload)return '';
 if(payload.mimeType==='text/plain'&&payload.body?.data)return b64(payload.body.data);
 for(const p of payload.parts||[]){const t=plainText(p);if(t)return t;}
 if(payload.mimeType==='text/html'&&payload.body?.data)return b64(payload.body.data).replace(/<style[\s\S]*?<\/style>/gi,'').replace(/<br\s*\/?>/gi,'\n').replace(/<\/p>/gi,'\n').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
 return '';
}
// Keep the new part of a reply: drop the quoted earlier message.
export function stripQuoted(text){
 const lines=String(text||'').replace(/\r/g,'').split('\n'),out=[];
 for(const l of lines){if(/^On .+wrote:\s*$/.test(l.trim())||/^-{2,}\s*Original Message/i.test(l.trim())||/^From:\s.+/.test(l.trim())&&out.length)break;if(l.startsWith('>'))continue;out.push(l);}
 return out.join('\n').trim().slice(0,5000);
}
const header=(m,n)=>(m.payload?.headers||[]).find(h=>h.name.toLowerCase()===n)?.value||'';
const addr=v=>(/<([^>]+)>/.exec(v)?.[1]||v).trim().toLowerCase();

export async function gmailEnabled(env){const g=await getSecret(env,'google_calendar').catch(()=>null);return !!(g?.tokens&&String(g.scope||'').includes(GMAIL_READ_SCOPE));}

export async function syncReplies(env){
 if(!await gmailEnabled(env))return {skipped:true};
 const g=await getSecret(env,'google_calendar');const me=String(g.email||'').toLowerCase();
 const st=await getPlain(env,STATE)||{};
 // First run: start from now (old mail isn't imported).
 if(!st.historyId){const p=await gmail(env,'profile');await setPlain(env,STATE,{historyId:p.historyId,startedAt:new Date().toISOString()});return {started:true};}
 let h;
 try{h=await gmail(env,'history?'+new URLSearchParams({startHistoryId:st.historyId,historyTypes:'messageAdded',labelId:'INBOX',maxResults:'100'}));}
 catch(e){if(e.status===404){const p=await gmail(env,'profile');await setPlain(env,STATE,{...st,historyId:p.historyId});return {reset:true};}throw e;}
 const ids=[...new Set((h.history||[]).flatMap(x=>(x.messagesAdded||[]).map(m=>m.message.id)))];
 // Message ids already looked at (stored or not), so a batch of non-client mail can't stall the sync.
 const seen=new Set(st.seen||[]);
 const er=await import('./emailrequests.js');const reqCfg=await er.emailRequestSettings(env);
 let saved=0,done=0,left=0,requests=0;
 for(const id of ids){
  if(seen.has(id))continue;
  if(done>=PER_RUN){left++;continue;}
  done++;seen.add(id);
  if(await env.DB.prepare('SELECT 1 FROM email_log WHERE provider_id=?').bind(id).first())continue;
  const m=await gmail(env,'messages/'+encodeURIComponent(id)+'?format=full');
  if((m.labelIds||[]).some(l=>['DRAFT','SPAM','TRASH'].includes(l)))continue;
  // The website form's notification email → a new client request. Checked before the "sent by me" rules: many
  // websites send these from the business's own address to itself, which Gmail labels both Sent and Inbox.
  if(er.isRequestEmail(reqCfg,m)){const r=await er.importRequestEmail(env,m);if(r.id&&!r.duplicate)requests++;continue;}
  if((m.labelIds||[]).includes('SENT'))continue;
  const from=addr(header(m,'from'));if(!from||from===me)continue;
  // Which client? Our own thread first, then the sender's address.
  const mine=m.threadId?await env.DB.prepare("SELECT customer_id FROM email_log WHERE thread_id=? AND customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 1").bind(m.threadId).first():null;
  const c=mine?.customer_id?{id:mine.customer_id}:await env.DB.prepare('SELECT id FROM customers WHERE lower(email)=? ORDER BY created_at LIMIT 1').bind(from).first();
  if(!c)continue;
  const subject=header(m,'subject').slice(0,300)||'(no subject)',body=stripQuoted(plainText(m.payload))||String(m.snippet||'').slice(0,500);
  // (kind/status keep the table's original values; direction='in' marks a received email.)
  const r=await env.DB.prepare("INSERT INTO email_log(id,customer_id,to_email,subject,body,kind,status,provider_id,direction,thread_id,message_id,from_email,created_at) VALUES (?,?,?,?,?,'manual','sent',?,'in',?,?,?,?)")
   .bind(crypto.randomUUID(),c.id,me,subject,body,id,m.threadId||null,header(m,'message-id').slice(0,300)||null,from,new Date(Number(m.internalDate)||Date.now()).toISOString().replace('T',' ').slice(0,19)).run()
   .catch(e=>{if(/UNIQUE/i.test(e.message))return {meta:{changes:0}};throw e;});
  if(r.meta.changes){saved++;const n=await env.DB.prepare('SELECT name FROM customers WHERE id=?').bind(c.id).first();await notify(env,{kind:'email',title:'Email from '+(n?.name||from)+': '+subject,body:body.slice(0,200),link:'#/comms?view=email',dedupeKey:'email:'+id});}
 }
 // Only move past what was handled; anything left waits for the next run.
 await setPlain(env,STATE,{...st,historyId:left?st.historyId:(h.historyId||st.historyId),seen:left?[...seen].slice(-500):[],lastRunAt:new Date().toISOString()});
 return {saved,requests,checked:done,remaining:left};
}

export async function inbox(env,user,url){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 const only=url.searchParams.get('unread')==='1';
 const rows=(await env.DB.prepare(`SELECT l.id,l.customer_id,c.name customer_name,l.from_email,l.to_email,l.subject,l.body,l.direction,l.thread_id,l.message_id,l.read_at,l.created_at
  FROM email_log l LEFT JOIN customers c ON c.id=l.customer_id WHERE l.direction='in'${only?' AND l.read_at IS NULL':''} ORDER BY l.created_at DESC LIMIT 100`).all()).results;
 return {enabled:await gmailEnabled(env),state:await getPlain(env,STATE),unread:(await env.DB.prepare("SELECT count(*) n FROM email_log WHERE direction='in' AND read_at IS NULL").first()).n,items:rows};
}
export async function markRead(env,user,id){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 await env.DB.prepare("UPDATE email_log SET read_at=datetime('now') WHERE id=? AND direction='in' AND read_at IS NULL").bind(id).run();
 return {ok:true};
}
// Reply to a client's email in the same Gmail thread.
export async function replyTo(env,user,id,b,origin){
 if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');
 const e=await env.DB.prepare("SELECT * FROM email_log WHERE id=? AND direction='in'").bind(id).first();if(!e?.customer_id)throw httpError(404,'Email not found');
 const {emailClient}=await import('./marketing.js');
 const subject=/^re:/i.test(e.subject)?e.subject:'Re: '+e.subject;
 const r=await emailClient(env,user,e.customer_id,{subject,body:b?.body,threadId:e.thread_id,inReplyTo:e.message_id},origin);
 await markRead(env,user,id);
 return r;
}
