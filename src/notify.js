// In-app notifications (the bell): client approved a quote, paid a deposit, asked for changes, sent a request…
// user_id NULL means everyone on the team. dedupe_key stops the same event notifying twice.
export async function notify(env,{kind,title,body=null,link=null,userId=null,dedupeKey=null}){
 try{
  await env.DB.prepare('INSERT OR IGNORE INTO notifications(id,user_id,kind,title,body,link,dedupe_key) VALUES (?,?,?,?,?,?,?)')
   .bind(crypto.randomUUID(),userId,kind,String(title).slice(0,200),body==null?null:String(body).slice(0,500),link,dedupeKey).run();
 }catch(e){console.error('notify',e);}
}
export async function listNotifications(env,user){
 // Crew accounts only see notifications addressed to them (team-wide ones can include prices).
 const scope=user.role!=='owner'&&user.access==='crew'?'user_id=?':'(user_id IS NULL OR user_id=?)';
 const [rows,read]=await Promise.all([
  env.DB.prepare('SELECT id,kind,title,body,link,created_at FROM notifications WHERE '+scope+' ORDER BY created_at DESC,id LIMIT 30').bind(user.id).all(),
  env.DB.prepare('SELECT last_read_at FROM notification_reads WHERE user_id=?').bind(user.id).first(),
 ]);
 const since=read?.last_read_at||'';
 const unread=(await env.DB.prepare('SELECT count(*) n FROM notifications WHERE '+scope+' AND created_at>?').bind(user.id,since).first()).n;
 return {unread,items:rows.results.map(r=>({...r,unread:r.created_at>since}))};
}
export async function markNotificationsRead(env,user){
 await env.DB.prepare("INSERT INTO notification_reads(user_id,last_read_at) VALUES (?,datetime('now')) ON CONFLICT(user_id) DO UPDATE SET last_read_at=excluded.last_read_at").bind(user.id).run();
}
