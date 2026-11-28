// Quote and invoice numbers shown to people. Records get sequential numbers (migration 0019); older code paths
// that only have an id fall back to the short id.
export const shortId=id=>String(id||'').replace(/^([a-z-]+:)+/,'').slice(0,6).toUpperCase();
export const num=x=>x&&typeof x==='object'?(x.number!=null?String(x.number):shortId(x.id)):shortId(x);

const httpError=(status,message)=>Object.assign(new Error(message),{status});
// Next quote/invoice number. Owners can move it forward (e.g. to continue from the numbers used in Jobber),
// never back to a number that's already taken.
export async function getNumbering(env){
 const rows=(await env.DB.prepare("SELECT d.kind,d.next,(CASE d.kind WHEN 'quote' THEN (SELECT max(number) FROM quotes) ELSE (SELECT max(number) FROM invoices) END) highest FROM doc_counters d").all()).results;
 return Object.fromEntries(rows.map(r=>[r.kind,{next:r.next,highest:r.highest}]));
}
export async function saveNumbering(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change numbering');
 const cur=await getNumbering(env);
 for(const kind of ['quote','invoice']){
  if(b?.[kind]==null||b[kind]==='')continue;
  const n=Number(b[kind]);
  if(!Number.isSafeInteger(n)||n<1||n>999999999)throw httpError(400,'Enter a whole number for the next '+kind+' number');
  if(cur[kind]?.highest!=null&&n<=cur[kind].highest)throw httpError(400,'The next '+kind+' number must be higher than '+cur[kind].highest+' (already used)');
  await env.DB.prepare('UPDATE doc_counters SET next=? WHERE kind=?').bind(n,kind).run();
 }
 const {audit}=await import('./auth.js');await audit(env.DB,user.id,'numbering.updated',JSON.stringify(b).slice(0,100));
 return getNumbering(env);
}
