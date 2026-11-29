// In-app notifications (the bell): client approved a quote, paid a deposit, asked for changes, sent a request…
// user_id NULL means everyone on the team. dedupe_key stops the same event notifying twice.
export async function notify(env,{kind,title,body=null,link=null,userId=null,dedupeKey=null}){
 try{
  await env.DB.prepare('INSERT OR IGNORE INTO notifications(id,user_id,kind,title,body,link,dedupe_key) VALUES (?,?,?,?,?,?,?)')
   .bind(crypto.randomUUID(),userId,kind,String(title).slice(0,200),body==null?null:String(body).slice(0,500),link,dedupeKey).run();
 }catch(e){console.error('notify',e);}
}
// What people can switch off for themselves (Settings → Account). Each group covers one or more kinds.
export const NOTIFY_GROUPS={request:['New requests',['request']],quote_viewed:['A client opened a quote',['quote_viewed']],quote_approved:['A client approved a quote',['quote_approved']],
 quote_declined:['A client declined a quote or asked for changes',['quote_declined','quote_changes']],invoice_viewed:['A client opened an invoice',['invoice_viewed']],
 payment:['Payments, deposits and refunds',['payment','deposit','refund']],approval:['Automations waiting for approval',['approval']],escalation:['Follow-ups and overdue alerts',['escalation','automation']],
 assigned:['Jobs assigned to me',['assigned']],rescheduled:['Job time changes',['rescheduled']],conversation:['Conversations assigned to me',['conversation']],email:['Client email replies',['email']],team:['Team sign-ups and password help',['team']]};
const offKinds=user=>{let g=[];try{g=JSON.parse(user.notify_off||'[]');}catch{}return JSON.stringify(g.flatMap(k=>NOTIFY_GROUPS[k]?.[1]||[]));};
export async function notificationPrefs(env,user){
 const u=await env.DB.prepare('SELECT notify_off FROM users WHERE id=?').bind(user.id).first();
 let off=[];try{off=JSON.parse(u?.notify_off||'[]');}catch{}
 return Object.entries(NOTIFY_GROUPS).map(([key,[label]])=>({key,label,on:!off.includes(key)}));
}
export async function saveNotificationPrefs(env,user,b){
 const off=Object.keys(NOTIFY_GROUPS).filter(k=>b?.[k]===false);
 await env.DB.prepare('UPDATE users SET notify_off=? WHERE id=?').bind(off.length?JSON.stringify(off):null,user.id).run();
 return notificationPrefs(env,user);
}
export async function listNotifications(env,user){
 // Crew accounts only see notifications addressed to them (team-wide ones can include prices).
 const scope=(user.role!=='owner'&&user.access==='crew'?'user_id=?':'(user_id IS NULL OR user_id=?)')+' AND kind NOT IN (SELECT value FROM json_each(?))';
 const u=await env.DB.prepare('SELECT notify_off FROM users WHERE id=?').bind(user.id).first();const off=offKinds(u||{});
 const [rows,read]=await Promise.all([
  env.DB.prepare('SELECT id,kind,title,body,link,created_at FROM notifications WHERE '+scope+' ORDER BY created_at DESC,id LIMIT 30').bind(user.id,off).all(),
  env.DB.prepare('SELECT last_read_at FROM notification_reads WHERE user_id=?').bind(user.id).first(),
 ]);
 const since=read?.last_read_at||'';
 const unread=(await env.DB.prepare('SELECT count(*) n FROM notifications WHERE '+scope+' AND created_at>?').bind(user.id,off,since).first()).n;
 return {unread,items:rows.results.map(r=>({...r,unread:r.created_at>since}))};
}
export async function markNotificationsRead(env,user){
 await env.DB.prepare("INSERT INTO notification_reads(user_id,last_read_at) VALUES (?,datetime('now')) ON CONFLICT(user_id) DO UPDATE SET last_read_at=excluded.last_read_at").bind(user.id).run();
}
