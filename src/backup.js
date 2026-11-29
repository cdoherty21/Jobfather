// Owner-only data export: every business table as one JSON file the owner can keep offline.
// Passwords, sessions, two-step secrets, encrypted integration keys and media tokens are never included.
// For point-in-time restores, Cloudflare D1 Time Travel keeps 7 days of history on the free plan (see docs/BACKUPS.md).
import {audit} from './auth.js';

const SKIP=new Set(['sessions','login_attempts','login_challenges','password_resets','settings','comm_media','brand_assets','d1_migrations','_cf_KV','sqlite_sequence']);
const SAFE_SETTINGS=['company','junk'];
const USER_COLUMNS='id,username,name,email,role,access,approved,disabled,created_at';

export async function exportData(env,user){
 if(user.role!=='owner')return new Response(JSON.stringify({error:'Owners only'}),{status:403,headers:{'Content-Type':'application/json'}});
 const tables=(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()).results.map(r=>r.name).filter(n=>!SKIP.has(n));
 const out={format:'jobfather-export',version:1,exportedAt:new Date().toISOString(),tables:{}};
 for(const t of tables){
  // Photo files are left out (they'd make the file huge); their details are kept.
  const cols=t==='users'?USER_COLUMNS:t==='job_photos'?'id,job_id,kind,caption,content_type,size,width,height,storage,drive_id,shared,uploaded_by,created_at':t==='expense_receipts'?'expense_id,content_type,size,drive_id,uploaded_by,created_at':t==='catalog_items'?'id,kind,name,description,category,unit,price_cents,cost_cents,taxable,addon,active,package_items,image_type,position,created_at,updated_at':'*';
  out.tables[t]=(await env.DB.prepare(`SELECT ${cols} FROM "${t.replace(/"/g,'')}" LIMIT 100000`).all()).results;
 }
 const settings=(await env.DB.prepare(`SELECT key,value FROM settings WHERE key IN (${SAFE_SETTINGS.map(()=>'?').join(',')})`).bind(...SAFE_SETTINGS).all()).results;
 out.tables.settings=settings.map(s=>({key:s.key,value:JSON.parse(s.value)}));
 out.counts=Object.fromEntries(Object.entries(out.tables).map(([k,v])=>[k,v.length]));
 await audit(env.DB,user.id,'data.exported',Object.values(out.counts).reduce((a,b)=>a+b,0)+' rows');
 const name='jobfather-export-'+out.exportedAt.slice(0,10)+'.json';
 return new Response(JSON.stringify(out),{headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':`attachment; filename="${name}"`,'Cache-Control':'no-store'}});
}
