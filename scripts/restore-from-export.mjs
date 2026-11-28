#!/usr/bin/env node
// Turns a Jobfather backup file (Settings → Activity → Download backup) into SQL for a NEW, EMPTY database
// that already has all migrations applied. It never touches the live database. Usage:
//
//   node scripts/restore-from-export.mjs jobfather-export-2026-11-28.json > restore.sql
//   npx wrangler d1 create jobfather-restore
//   npx wrangler d1 migrations apply jobfather-restore --remote
//   npx wrangler d1 execute jobfather-restore --remote --file restore.sql
//
// What a backup can't bring back (by design it never contains them): passwords, two-step secrets, integration
// keys, photo/ticket/logo files. After restoring:
//  - the owner signs in with their username and the DEV_PASSWORD secret, then sets a new password;
//  - other team members get a password reset from Settings → Team;
//  - reconnect Stripe, QuickBooks, Google and Twilio in Settings → Integrations / Phone.
//
// Database triggers (which copy quote lines to invoices, queue automations, and so on) are dropped while the
// rows load and then recreated, so restoring doesn't duplicate lines or fire automations at customers.
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

// Tables whose rows depend on file data the backup leaves out.
export const NOT_RESTORED={job_photos:'photo files aren’t in backups',expense_receipts:'ticket photos aren’t in backups',brand_assets:'re-upload the logo'};

// Schema facts (triggers, foreign keys, columns) from the migrations, i.e. exactly what the new database has.
export function schemaFromMigrations(dir=new URL('../migrations/',import.meta.url)){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')).sort())db.exec(readFileSync(new URL(f,dir),'utf8'));
 const triggers=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").all().map(r=>({...r}));
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name);
 const fks={},cols={};
 for(const t of tables){fks[t]=db.prepare(`PRAGMA foreign_key_list("${t}")`).all().map(r=>({from:r.from,table:r.table}));cols[t]=new Set(db.prepare(`PRAGMA table_info("${t}")`).all().map(r=>r.name));}
 db.close();
 return {triggers,fks,cols};
}

const lit=v=>v==null?'NULL':typeof v==='number'?(Number.isFinite(v)?String(v):'NULL'):typeof v==='boolean'?(v?'1':'0'):typeof v==='object'?"'"+JSON.stringify(v).replace(/'/g,"''")+"'":"'"+String(v).replace(/'/g,"''")+"'";
const ident=s=>{if(!/^[a-z_][a-z0-9_]*$/i.test(s))throw new Error('Unexpected name in backup: '+s);return '"'+s+'"';};

export function buildRestoreSql(data,schema=schemaFromMigrations()){
 if(data?.format!=='jobfather-export'||!data.tables)throw new Error('This isn’t a Jobfather backup file');
 const {triggers,fks,cols}=schema;
 const present=Object.keys(data.tables).filter(t=>cols[t]&&!NOT_RESTORED[t]&&t!=='settings');
 // Parents before children (foreign keys), ignoring self-references which are filled in afterwards.
 const order=[],seen=new Set(),visiting=new Set();
 const visit=t=>{if(seen.has(t))return;if(visiting.has(t))return;visiting.add(t);for(const f of fks[t]||[])if(f.table!==t&&present.includes(f.table))visit(f.table);visiting.delete(t);seen.add(t);order.push(t);};
 present.sort().forEach(visit);
 const out=['-- Jobfather restore from backup made '+(data.exportedAt||'?'),'-- Run only against a NEW database with all migrations applied.','PRAGMA defer_foreign_keys = on;'];
 for(const t of triggers)out.push(`DROP TRIGGER IF EXISTS ${ident(t.name)};`);
 const later=[];
 for(const t of order){
  const rows=data.tables[t]||[];if(!rows.length)continue;
  const self=new Set((fks[t]||[]).filter(f=>f.table===t).map(f=>f.from));
  out.push(`-- ${t}: ${rows.length} rows`);
  for(const row0 of rows){
   const row={...row0};
   if(t==='users'){row.password_hash='!restored';}
   const keys=Object.keys(row).filter(k=>cols[t].has(k));
   if(t==='users'&&!keys.includes('password_hash'))keys.push('password_hash');
   const vals=keys.map(k=>self.has(k)?'NULL':lit(row[k]));
   out.push(`INSERT OR REPLACE INTO ${ident(t)}(${keys.map(ident).join(',')}) VALUES (${vals.join(',')});`);
   for(const k of self)if(row[k]!=null)later.push(`UPDATE ${ident(t)} SET ${ident(k)}=${lit(row[k])} WHERE id=${lit(row.id)};`);
  }
 }
 out.push(...later);
 // Business settings that are safe to keep (company details, junk removal rates); integration keys are never in backups.
 for(const s of data.tables.settings||[])out.push(`INSERT OR REPLACE INTO "settings"(key,value) VALUES (${lit(s.key)},${lit(JSON.stringify(s.value))});`);
 for(const t of triggers)out.push(t.sql.trim().replace(/;?$/,';'));
 return out.join('\n')+'\n';
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
 const file=process.argv[2];
 if(!file){console.error('Usage: node scripts/restore-from-export.mjs <backup.json> > restore.sql');process.exit(1);}
 const data=JSON.parse(readFileSync(file,'utf8'));
 process.stdout.write(buildRestoreSql(data));
 const skipped=Object.keys(NOT_RESTORED).filter(t=>data.tables[t]?.length);
 if(skipped.length)console.error('Not restored: '+skipped.map(t=>t+' ('+NOT_RESTORED[t]+')').join(', '));
 console.error('Done. After running it: sign in as the owner with the DEV_PASSWORD secret and set a new password.');
}
