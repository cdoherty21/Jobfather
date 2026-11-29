// Minimal D1-compatible shim over node:sqlite for integration tests. Applies real migrations.
import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';
const dir=new URL('../migrations/',import.meta.url);
const reads=/^\s*(SELECT|WITH|PRAGMA)\b/i;
// before: apply only migration files whose name sorts before it (e.g. '0035'), to test the app updating an older database.
export function createD1({before=null}={}){
 const db=new DatabaseSync(':memory:');
 for(const f of readdirSync(dir).filter(f=>f.endsWith('.sql')&&(!before||f<before)).sort())db.exec(readFileSync(new URL(f,dir),'utf8'));
 const exec=(sql,args)=>{const s=db.prepare(sql);if(reads.test(sql))return {results:s.all(...args).map(r=>({...r})),meta:{changes:0}};const r=s.run(...args);return {results:[],meta:{changes:Number(r.changes)}};};
 const stmt=(sql,args=[])=>({sql,args,bind:(...a)=>stmt(sql,a),async first(){const r=exec(sql,args).results;return r[0]??null;},async all(){return exec(sql,args);},async run(){return exec(sql,args);}});
 return {raw:db,prepare:sql=>stmt(sql),async batch(list){db.exec('BEGIN');try{const out=list.map(s=>exec(s.sql,s.args));db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
