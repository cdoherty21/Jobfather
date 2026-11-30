import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createD1} from './d1.js';
import {ensureSchema,SELF_MIGRATIONS} from '../src/selfmigrate.js';
import {makeClient} from './helpers.js';

const schema=async db=>(await db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name<>'d1_migrations' ORDER BY type,name").all()).results.map(r=>[r.type,r.name,String(r.sql||'').replace(/\s+/g,' ').trim()]);

test('the app’s own database update gives exactly the schema of the migration files, once, and is recorded',async()=>{
 const full=createD1(),old=createD1({before:'0035'});
 assert.equal(await old.prepare("SELECT 1 FROM sqlite_master WHERE name='job_income'").first(),null);
 old.raw.exec("CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE,applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)");
 await ensureSchema({DB:old});
 assert.deepEqual(await schema(old),await schema(full));
 assert.deepEqual((await old.prepare('SELECT name FROM d1_migrations').all()).results.map(r=>r.name),SELF_MIGRATIONS.map(m=>m.name));
 // Safe to run again (new Worker instance) and on an up-to-date database.
 await ensureSchema({DB:old});await ensureSchema({DB:full});
 assert.equal((await old.prepare('SELECT count(*) n FROM d1_migrations').first()).n,SELF_MIGRATIONS.length);
 // Data the updates add (the built-in Alpco dump site) matches too.
 assert.deepEqual(await old.prepare("SELECT id,name,address FROM disposal_sites").all().then(r=>r.results),await full.prepare("SELECT id,name,address FROM disposal_sites").all().then(r=>r.results));
});

test('a deploy onto the older database works straight away: first request updates it, then importing jobs works',async()=>{
 const c=makeClient({DB:createD1({before:'0035'})});
 await c.signIn();
 const r=await c.call('jobs/import','POST',{csv:'Client,Phone,Address,Date,Price,Payment Method,Scrap Income\nAl,585-111-2222,"1 Elm St, Penfield, NY 14526",3/3/26,$100,Cash,$20',commit:true});
 assert.equal(r.status,200);assert.equal(r.body.added,1);
 assert.equal((await c.env.DB.prepare('SELECT amount_cents n FROM job_income').first()).n,2000);
});
