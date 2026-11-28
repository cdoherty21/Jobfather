// Client email (1:1), email marketing consent & unsubscribe, audiences, campaigns, review requests and referrals.
// Rules: marketing emails only go to clients who opted in; marketing texts need recorded texting consent (enforced
// by the phone module). Campaigns are never sent automatically — someone previews the recipients and clicks Send.
// Sending is spread over small batches (Cloudflare's free plan allows ~50 outside calls per request).
import {audit} from './auth.js';
import {getCompany,brandLogo,brandStyle} from './documents.js';
import {sendEmail,documentEmail,validEmail,emailStatus} from './email.js';
import {randomToken,escapeHtml as e} from './security.js';
import {getPlain,setPlain} from './settings.js';
import {levelOf} from './team.js';
import {render} from './automations.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const requireManager=user=>{if(levelOf(user)==='crew')throw httpError(403,'Not available for crew accounts');};
const DAY=86400000,BATCH=20;
const sql=d=>new Date(d).toISOString().replace('T',' ').slice(0,19);
const first=n=>String(n||'').split(/\s+/)[0]||'there';
const origin=async env=>(await (await import('./comms/core.js')).getConfig(env).catch(()=>({}))).origin||'';
async function customerOr404(env,id){const c=await env.DB.prepare('SELECT * FROM customers WHERE id=?').bind(id).first();if(!c)throw httpError(404,'Client not found');return c;}
async function unsubUrl(env,c,base){
 let t=c.unsub_token;
 if(!t){t=randomToken(24);await env.DB.prepare('UPDATE customers SET unsub_token=? WHERE id=? AND unsub_token IS NULL').bind(t,c.id).run();t=(await env.DB.prepare('SELECT unsub_token FROM customers WHERE id=?').bind(c.id).first()).unsub_token;}
 const {customerOrigin}=await import('./stripe.js');
 return (customerOrigin(env)||base||await origin(env))+'/u/'+t;
}

// ---------- 1:1 email ----------
export async function emailClient(env,user,customerId,b,base){
 requireManager(user);
 const c=await customerOr404(env,customerId);
 const subject=typeof b?.subject==='string'?b.subject.trim():'',body=typeof b?.body==='string'?b.body.trim():'';
 if(!subject||subject.length>200)throw httpError(400,'Enter a subject');
 if(!body||body.length>10000)throw httpError(400,'Write a message');
 const co=await getCompany(env),ctx={first_name:first(c.name),customer_name:c.name,company:co.name,company_phone:co.phone,review_link:co.reviewLink||co.website||''};
 const text=render(body,ctx),subj=render(subject,ctx);
 const msg=documentEmail({company:co.name,logoUrl:null,heading:subj,intro:text,buttonLabel:'',url:null,footer:[co.name,co.phone].filter(Boolean).join(' · ')});
 // Replies stay in the client's Gmail thread.
 const thread=typeof b.threadId==='string'&&/^[A-Za-z0-9_-]{6,40}$/.test(b.threadId)?b.threadId:null,inReplyTo=typeof b.inReplyTo==='string'&&/^<[^<>\s]{3,300}>$/.test(b.inReplyTo)?b.inReplyTo:null;
 const r=await sendEmail(env,{to:c.email,subject:subj,fromName:co.name,replyTo:validEmail(co.email)?co.email:null,...msg,threadId:thread,headers:inReplyTo?{'In-Reply-To':inReplyTo,References:inReplyTo}:undefined,log:{customerId:c.id,kind:'manual',userId:user.id}});
 await audit(env.DB,user.id,'email.sent',c.id);
 return {id:r.id};
}
export async function clientEmails(env,user,customerId){
 requireManager(user);
 return (await env.DB.prepare("SELECT l.id,l.to_email,l.from_email,l.direction,l.body,l.read_at,l.subject,l.kind,l.status,l.error,l.created_at,coalesce(u.name,u.username) by_name FROM email_log l LEFT JOIN users u ON u.id=l.user_id WHERE l.customer_id=? ORDER BY l.created_at DESC LIMIT 50").bind(customerId).all()).results;
}

// ---------- Preferences & consent ----------
export async function setPreferences(env,user,customerId,b){
 requireManager(user);
 const c=await customerOr404(env,customerId);
 if('contact_pref' in b){if(!['any','text','email','call'].includes(b.contact_pref))throw httpError(400,'Invalid preference');await env.DB.prepare('UPDATE customers SET contact_pref=? WHERE id=?').bind(b.contact_pref,c.id).run();}
 if('email_marketing' in b){
  if(!['opted_in','opted_out','unknown'].includes(b.email_marketing))throw httpError(400,'Invalid consent');
  if(b.email_marketing!==c.email_marketing){
   const source=typeof b.source==='string'&&b.source.trim()?b.source.trim().slice(0,200):'Recorded by staff';
   if(b.email_marketing==='opted_in'&&!b.source)throw httpError(400,'Say how the client agreed (e.g. “Asked in person on the job”)');
   await env.DB.batch([env.DB.prepare("UPDATE customers SET email_marketing=?,email_marketing_at=datetime('now') WHERE id=?").bind(b.email_marketing,c.id),
    env.DB.prepare('INSERT INTO email_consent_log(customer_id,status,source,user_id) VALUES (?,?,?,?)').bind(c.id,b.email_marketing,source,user.id)]);
  }
 }
 if('referred_by' in b){
  const r=b.referred_by||null;
  if(r){if(r===c.id)throw httpError(400,'A client can’t refer themselves');await customerOr404(env,r);}
  await env.DB.prepare('UPDATE customers SET referred_by=? WHERE id=?').bind(r,c.id).run();
 }
 await audit(env.DB,user.id,'client.preferences',c.id);
 return preferences(env,user,c.id);
}
export async function preferences(env,user,customerId){
 requireManager(user);
 const c=await env.DB.prepare('SELECT c.id,c.contact_pref,c.email_marketing,c.email_marketing_at,c.referred_by,r.name referred_by_name,c.phone_e164 FROM customers c LEFT JOIN customers r ON r.id=c.referred_by WHERE c.id=?').bind(customerId).first();
 if(!c)throw httpError(404,'Client not found');
 const sms=c.phone_e164?await env.DB.prepare('SELECT marketing,transactional FROM comm_consent WHERE phone=?').bind(c.phone_e164).first():null;
 const log=(await env.DB.prepare('SELECT status,source,created_at FROM email_consent_log WHERE customer_id=? ORDER BY id DESC LIMIT 5').bind(customerId).all()).results;
 const referrals=(await env.DB.prepare('SELECT id,name FROM customers WHERE referred_by=? ORDER BY name').bind(customerId).all()).results;
 return {...c,sms_marketing:sms?.marketing||'unknown',sms_service:sms?.transactional||'unknown',consent_log:log,referrals};
}
// Public unsubscribe page (link in every marketing email). GET shows a button; POST (or one-click) unsubscribes.
export async function unsubscribe(request,env,token){
 const co=await getCompany(env);
 const c=/^[A-Za-z0-9_-]{20,64}$/.test(token)?await env.DB.prepare('SELECT id,email_marketing FROM customers WHERE unsub_token=?').bind(token).first():null;
 const page=(body,status=200)=>new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Email preferences · ${e(co.name)}</title><link rel="stylesheet" href="/style.css">${brandStyle(co)}</head><body class="auth-body pay-body"><main class="auth-card pay-card"><div class="pay-brand"><img src="${e(brandLogo(co))}" alt="" width="96" height="96"><div><strong>${e(co.name)}</strong></div></div>${body}</main></body></html>`,
  {status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex','Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
 if(!c)return page('<h1>Link not recognized</h1><p class="muted">Please contact us and we’ll update your preferences.</p>',404);
 if(request.method==='POST'){
  if(c.email_marketing!=='opted_out')await env.DB.batch([env.DB.prepare("UPDATE customers SET email_marketing='opted_out',email_marketing_at=datetime('now') WHERE id=?").bind(c.id),env.DB.prepare("INSERT INTO email_consent_log(customer_id,status,source) VALUES (?,'opted_out','Unsubscribe link')").bind(c.id)]);
  await env.DB.prepare("UPDATE campaign_recipients SET status='skipped',reason='Unsubscribed' WHERE customer_id=? AND status='queued'").bind(c.id).run();
  return page('<h1>You’re unsubscribed</h1><p class="muted">You won’t get marketing emails from us anymore. We’ll still send quotes, invoices and appointment details for work you book.</p>');
 }
 return page(`<h1>Unsubscribe?</h1><p class="muted">Stop marketing emails (offers and news) from ${e(co.name)}. You’ll still get quotes, invoices and appointment details.</p><form method="post"><button class="btn primary pay-btn" type="submit">Unsubscribe</button></form>`);
}

// ---------- Audiences ----------
// Filters: {channel, inactiveDays, activeWithinDays, minSpentCents, minJobs, maxJobs, source, referredOnly}
export async function audience(env,a={}){
 const where=['1=1'],args=[];
 const n=(v,max)=>v!=null&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=max?Number(v):null;
 const inactive=n(a.inactiveDays,3650),within=n(a.activeWithinDays,3650),minSpent=n(a.minSpentCents,1e10),minJobs=n(a.minJobs,1000),maxJobs=n(a.maxJobs,1000);
 const last="(SELECT max(coalesce(j.scheduled_end,j.scheduled_start)) FROM jobs j WHERE j.customer_id=c.id AND j.status='completed')";
 const jobs="(SELECT count(*) FROM jobs j WHERE j.customer_id=c.id AND j.status='completed')";
 const spent="(SELECT coalesce(sum(i.total_cents),0) FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=c.id AND i.status IN ('sent','partial','paid'))";
 if(inactive!=null){where.push(`${last} IS NOT NULL AND ${last}<?`);args.push(new Date(Date.now()-inactive*DAY).toISOString());}
 if(within!=null){where.push(`${last}>=?`);args.push(new Date(Date.now()-within*DAY).toISOString());}
 if(minSpent!=null){where.push(`${spent}>=?`);args.push(minSpent);}
 if(minJobs!=null){where.push(`${jobs}>=?`);args.push(minJobs);}
 if(maxJobs!=null){where.push(`${jobs}<=?`);args.push(maxJobs);}
 if(a.source){where.push("EXISTS (SELECT 1 FROM requests r WHERE r.customer_id=c.id AND (r.source=? OR r.referral=?))");args.push(String(a.source),String(a.source));}
 if(a.referredOnly)where.push('c.referred_by IS NOT NULL');
 const rows=(await env.DB.prepare(`SELECT c.id,c.name,c.email,c.phone_e164,c.email_marketing,${jobs} jobs,${spent} spent,${last} last_job,(SELECT marketing FROM comm_consent x WHERE x.phone=c.phone_e164) sms_marketing FROM customers c WHERE ${where.join(' AND ')} ORDER BY c.name COLLATE NOCASE LIMIT 2000`).bind(...args).all()).results;
 const channel=a.channel==='sms'?'sms':'email';
 return rows.map(r=>{
  let ok=true,reason=null;
  if(channel==='email'){if(!validEmail(r.email)){ok=false;reason='No email address';}else if(r.email_marketing==='opted_out'){ok=false;reason='Unsubscribed';}else if(r.email_marketing!=='opted_in'){ok=false;reason='Hasn’t agreed to marketing emails';}}
  else{if(!r.phone_e164){ok=false;reason='No mobile number';}else if(r.sms_marketing==='opted_out'){ok=false;reason='Opted out of texts';}else if(r.sms_marketing!=='opted_in'){ok=false;reason='Hasn’t agreed to marketing texts';}}
  return {id:r.id,name:r.name,email:r.email,jobs:r.jobs,spentCents:r.spent,lastJob:r.last_job,eligible:ok,reason};
 });
}

// ---------- Campaigns ----------
function cleanCampaign(b){
 const name=typeof b?.name==='string'?b.name.trim():'';if(!name||name.length>120)throw httpError(400,'Name the campaign');
 const channel=b.channel==='sms'?'sms':'email';
 const body=typeof b.body==='string'?b.body.trim():'';if(!body||body.length>(channel==='sms'?600:10000))throw httpError(400,channel==='sms'?'Write the text (up to 600 characters)':'Write the email');
 const subject=channel==='email'?(typeof b.subject==='string'?b.subject.trim():''):null;if(channel==='email'&&(!subject||subject.length>200))throw httpError(400,'Enter a subject');
 const a=b.audience&&typeof b.audience==='object'?b.audience:{};
 const audienceJson=JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k])=>['inactiveDays','activeWithinDays','minSpentCents','minJobs','maxJobs','source','referredOnly'].includes(k))));
 return {name,channel,subject,body,audience:audienceJson};
}
export async function listCampaigns(env,user){
 requireManager(user);
 return (await env.DB.prepare(`SELECT c.*,(SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=c.id AND r.status='sent') sent,(SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=c.id AND r.status='queued') queued,
  (SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=c.id AND r.status='failed') failed,(SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=c.id AND r.status='skipped') skipped FROM campaigns c ORDER BY c.created_at DESC LIMIT 100`).all()).results
  .map(c=>({...c,audience:JSON.parse(c.audience)}));
}
export async function saveCampaign(env,user,id,b){
 requireManager(user);
 const x=cleanCampaign(b);
 if(id){const r=await env.DB.prepare("UPDATE campaigns SET name=?,channel=?,subject=?,body=?,audience=? WHERE id=? AND status='draft'").bind(x.name,x.channel,x.subject,x.body,x.audience,id).run();if(!r.meta.changes)throw httpError(409,'Only drafts can be edited');}
 else{id=crypto.randomUUID();await env.DB.prepare('INSERT INTO campaigns(id,name,channel,subject,body,audience,created_by) VALUES (?,?,?,?,?,?,?)').bind(id,x.name,x.channel,x.subject,x.body,x.audience,user.id).run();}
 return {id};
}
export async function campaignDetail(env,user,id){
 requireManager(user);
 const c=await env.DB.prepare('SELECT * FROM campaigns WHERE id=?').bind(id).first();if(!c)throw httpError(404,'Campaign not found');
 const audienceRows=c.status==='draft'?await audience(env,{...JSON.parse(c.audience),channel:c.channel}):null;
 const recipients=c.status==='draft'?null:(await env.DB.prepare('SELECT r.status,r.reason,r.sent_at,c.name,c.id FROM campaign_recipients r JOIN customers c ON c.id=r.customer_id WHERE r.campaign_id=? ORDER BY r.status,c.name').bind(id).all()).results;
 // Results: recipients who sent a request or booked a job within 30 days after the campaign went out.
 let results=null;
 if(c.sent_at){
  const till=sql(Date.parse(c.sent_at.replace(' ','T')+'Z')+30*DAY);
  results=(await env.DB.prepare(`SELECT count(DISTINCT r.customer_id) n FROM campaign_recipients r WHERE r.campaign_id=? AND r.status='sent' AND (EXISTS (SELECT 1 FROM requests q WHERE q.customer_id=r.customer_id AND q.created_at>=? AND q.created_at<?) OR EXISTS (SELECT 1 FROM quotes q WHERE q.customer_id=r.customer_id AND q.created_at>=? AND q.created_at<?))`).bind(id,c.sent_at,till,c.sent_at,till).first()).n;
 }
 return {...c,audience:JSON.parse(c.audience),audienceRows,recipients,responded:results};
}
export async function sendCampaign(env,user,id,b,base){
 requireManager(user);
 const c=await env.DB.prepare('SELECT * FROM campaigns WHERE id=?').bind(id).first();if(!c)throw httpError(404,'Campaign not found');
 if(c.status!=='draft')throw httpError(409,'This campaign was already sent');
 const rows=await audience(env,{...JSON.parse(c.audience),channel:c.channel});
 const ok=rows.filter(r=>r.eligible);
 // The person must confirm the exact number they saw in the preview.
 if(b?.confirmCount!==ok.length)throw httpError(409,'The audience changed — review the recipients again before sending ('+ok.length+' will receive it)');
 if(!ok.length)throw httpError(400,'Nobody in this audience can receive it');
 if(c.channel==='email'){const st=await emailStatus(env);if(!st.ready)throw httpError(400,st.reason);}
 else{const {getConfig,getCreds}=await import('./comms/core.js');const {textingState}=await import('./comms/setup.js');const s=textingState(await getConfig(env),await getCreds(env));if(!s.ready)throw httpError(400,s.reason||'Texting isn’t set up');}
 const r=await env.DB.prepare("UPDATE campaigns SET status='sending',sent_at=datetime('now'),sent_by=? WHERE id=? AND status='draft'").bind(user.id,id).run();
 if(!r.meta.changes)throw httpError(409,'This campaign was already sent');
 for(const x of rows)await env.DB.prepare('INSERT OR IGNORE INTO campaign_recipients(campaign_id,customer_id,status,reason) VALUES (?,?,?,?)').bind(id,x.id,x.eligible?'queued':'skipped',x.reason).run();
 await audit(env.DB,user.id,'campaign.sent',c.name+' → '+ok.length);
 await processCampaigns(env,base);
 return campaignDetail(env,user,id);
}
export async function cancelCampaign(env,user,id){
 requireManager(user);
 await env.DB.prepare("UPDATE campaign_recipients SET status='skipped',reason='Campaign stopped' WHERE campaign_id=? AND status='queued'").bind(id).run();
 const r=await env.DB.prepare("UPDATE campaigns SET status='cancelled' WHERE id=? AND status IN ('draft','sending')").bind(id).run();
 if(!r.meta.changes)throw httpError(409,'Nothing to stop');
 await audit(env.DB,user.id,'campaign.cancelled',id);
 return {ok:true};
}
// Sends a small batch of queued campaign messages; called after Send and by the cron until done.
export async function processCampaigns(env,base){
 const rows=(await env.DB.prepare("SELECT r.campaign_id,r.customer_id,c.channel,c.subject,c.body,c.name campaign_name,u.name,u.email,u.phone_e164,u.email_marketing,u.unsub_token FROM campaign_recipients r JOIN campaigns c ON c.id=r.campaign_id JOIN customers u ON u.id=r.customer_id WHERE r.status='queued' AND c.status='sending' LIMIT ?").bind(BATCH).all()).results;
 if(rows.length){
  const co=await getCompany(env);
  for(const x of rows){
   const done=(status,reason)=>env.DB.prepare("UPDATE campaign_recipients SET status=?,reason=?,sent_at=CASE WHEN ?='sent' THEN datetime('now') ELSE sent_at END WHERE campaign_id=? AND customer_id=?").bind(status,reason?String(reason).slice(0,200):null,status,x.campaign_id,x.customer_id).run();
   const ctx={first_name:first(x.name),customer_name:x.name,company:co.name,company_phone:co.phone,review_link:co.reviewLink||co.website||''};
   try{
    if(x.channel==='email'){
     if(x.email_marketing!=='opted_in'){await done('skipped','No longer opted in');continue;}
     const unsub=await unsubUrl(env,{id:x.customer_id,unsub_token:x.unsub_token},base);
     const text=render(x.body,ctx);
     const msg=documentEmail({company:co.name,logoUrl:null,heading:render(x.subject,ctx),intro:text,buttonLabel:'',url:null,footer:[co.name,co.phone,co.address].filter(Boolean).join(' · ')+'\n\nDon’t want these emails? Unsubscribe: '+unsub});
     await sendEmail(env,{to:x.email,subject:render(x.subject,ctx),fromName:co.name,replyTo:validEmail(co.email)?co.email:null,...msg,headers:{'List-Unsubscribe':'<'+unsub+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'},log:{customerId:x.customer_id,kind:'campaign',campaignId:x.campaign_id}});
     await done('sent',null);
    }else{
     const {enqueue}=await import('./comms/messaging.js');
     const q=await enqueue(env,{to:x.phone_e164,body:render(x.body,ctx),category:'marketing',automationKey:'campaign:'+x.campaign_id,dedupeKey:'campaign:'+x.campaign_id+':'+x.customer_id,customerId:x.customer_id});
     await done(q.skipped?'skipped':'sent',q.skipped||(q.duplicate?'Already queued':null));
    }
   }catch(err){await done(err.status>=400&&err.status<500?'skipped':'failed',err.message);}
  }
 }
 // Campaigns with nothing left in the queue are finished.
 await env.DB.prepare("UPDATE campaigns SET status='sent' WHERE status='sending' AND NOT EXISTS (SELECT 1 FROM campaign_recipients r WHERE r.campaign_id=campaigns.id AND r.status='queued')").run();
 return rows.length;
}

// ---------- Review requests ----------
const REVIEW_DEFAULT={email_subject:'How did we do? — {{company}}',email_body:'Hi {{first_name}},\n\nThanks for choosing {{company}}! If you were happy with the job, would you take a minute to leave us a review? It really helps a small local business.\n\n{{review_link}}\n\nThank you!',sms_body:'Hi {{first_name}}, thanks for choosing {{company}}! If we did a great job, would you leave us a quick review? {{review_link}}'};
export async function reviewSettings(env){return {...REVIEW_DEFAULT,...(await getPlain(env,'review_templates')||{}),reviewLink:(await getCompany(env)).reviewLink||''};}
export async function saveReviewSettings(env,user,b){
 requireManager(user);
 const out={};for(const k of Object.keys(REVIEW_DEFAULT)){const v=typeof b?.[k]==='string'?b[k].trim():'';if(!v||v.length>2000)throw httpError(400,'Fill in every template');if(!v.includes('{{review_link}}')&&k!=='email_subject')throw httpError(400,'Include {{review_link}} so clients can find the review page');out[k]=v;}
 await setPlain(env,'review_templates',out);return reviewSettings(env);
}
export async function reviewCandidates(env,user){
 requireManager(user);
 return (await env.DB.prepare(`SELECT j.id job_id,j.title,coalesce(j.scheduled_end,j.scheduled_start) done_at,c.id customer_id,c.name,c.email,c.phone_e164,c.email_marketing,
   (SELECT max(created_at) FROM review_requests r WHERE r.customer_id=c.id AND r.status<>'failed') last_asked
  FROM jobs j JOIN customers c ON c.id=j.customer_id WHERE j.status='completed' AND coalesce(j.scheduled_end,j.scheduled_start)>=? ORDER BY done_at DESC LIMIT 100`).bind(new Date(Date.now()-45*DAY).toISOString()).all()).results;
}
export async function reviewHistory(env,user){
 requireManager(user);
 return (await env.DB.prepare('SELECT r.*,c.name,coalesce(u.name,u.username) by_name FROM review_requests r JOIN customers c ON c.id=r.customer_id LEFT JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC LIMIT 100').all()).results;
}
export async function requestReview(env,user,b,base){
 requireManager(user);
 const c=await customerOr404(env,b?.customerId);
 const channel=b.channel==='sms'?'sms':'email';
 const s=await reviewSettings(env);
 if(!s.reviewLink)throw httpError(400,'Add your Google review link in Settings → Company first');
 const recent=await env.DB.prepare("SELECT 1 FROM review_requests WHERE customer_id=? AND status<>'failed' AND created_at>=?").bind(c.id,sql(Date.now()-90*DAY)).first();
 if(recent&&!b.force)throw httpError(409,'This client was asked for a review in the last 90 days');
 const co=await getCompany(env),ctx={first_name:first(c.name),customer_name:c.name,company:co.name,company_phone:co.phone,review_link:s.reviewLink};
 const log=(status,reason)=>env.DB.prepare('INSERT INTO review_requests(id,customer_id,job_id,channel,status,reason,user_id) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),c.id,b.jobId||null,channel,status,reason,user.id).run();
 if(channel==='email'){
  if(c.email_marketing==='opted_out')throw httpError(400,'This client unsubscribed from our emails');
  const unsub=await unsubUrl(env,c,base);
  const msg=documentEmail({company:co.name,logoUrl:null,heading:render(s.email_subject,ctx),intro:render(s.email_body,ctx).replace(s.reviewLink,'').trim(),buttonLabel:'Leave a review',url:s.reviewLink,footer:'Don’t want these emails? Unsubscribe: '+unsub});
  try{await sendEmail(env,{to:c.email,subject:render(s.email_subject,ctx),fromName:co.name,...msg,headers:{'List-Unsubscribe':'<'+unsub+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'},log:{customerId:c.id,kind:'review',userId:user.id}});}
  catch(err){if(!(err.status>=400&&err.status<500))await log('failed',err.message);throw err;}
  await log('sent',null);
 }else{
  if(!c.phone_e164)throw httpError(400,'The client has no mobile number');
  const {enqueue,processOutbox}=await import('./comms/messaging.js');
  const q=await enqueue(env,{to:c.phone_e164,body:render(s.sms_body,ctx),category:'marketing',automationKey:'review',dedupeKey:'review:'+c.id+':'+new Date().toISOString().slice(0,10),customerId:c.id,userId:user.id});
  if(q.skipped)throw httpError(400,q.skipped);
  const [o]=q.id?await processOutbox(env,{ids:[q.id]}):[];
  if(o&&!['sent','queued'].includes(o.status))throw httpError(400,'Text not sent: '+(o.reason||o.status));
  await log(o?.status==='queued'?'queued':'sent',null);
 }
 await audit(env.DB,user.id,'review.requested',c.id+' '+channel);
 return {ok:true};
}

// ---------- Referrals ----------
export async function referralReport(env,user){
 requireManager(user);
 return (await env.DB.prepare(`SELECT r.id,r.name,count(c.id) referred,group_concat(c.name,', ') names,
   coalesce(sum((SELECT coalesce(sum(i.total_cents),0) FROM invoices i JOIN jobs j ON j.id=i.job_id WHERE j.customer_id=c.id AND i.status IN ('sent','partial','paid'))),0) sales
  FROM customers c JOIN customers r ON r.id=c.referred_by GROUP BY r.id ORDER BY referred DESC,sales DESC LIMIT 200`).all()).results;
}
