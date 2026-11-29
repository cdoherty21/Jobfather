import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {parseCsv,mapColumns} from '../src/clientimport.js';

const CSV=[
 'First Name,Last Name,Company,Phone,Email,Street Address,City,State,Zip,Lead Source,Notes,Other Addresses,Client Since',
 'Taylor,Riggins,Valet Trash of Rochester,(585) 764-8110,,183 E Main St,Rochester,NY,14604,Contractor,"Pays by Venmo, ""P"" account","102 Court St, Rochester, NY 14604 | 22 Rivers Edge Dr, West Henrietta, NY 14586",2026-01-04',
 'Debbie,Kernoski,,(585) 469-9830,Magnetgirl@Example.com,272 Electric Ave,Rochester,NY,14613,Thumbtack,,,2/1/26',
 'Bridget,,,-,-,"5866 Allen Padgham Rd",Farmington,NY,14425,Family/Friend,,,',
 'Deb,K,,585.469.9830,,,,,,,,,',
 ',,,,,,,,,,only a note,,',
 'Steve,Brennan,,(583) 233-1945,brennan@hotmail,20 Tea Olive Ln,Fairport,NY,14450,Website,,,13/45/26',
].join('\r\n');

test('CSV parsing handles quotes, doubled quotes, commas and line breaks inside fields, BOM and blank lines',()=>{
 assert.deepEqual(parseCsv('﻿a,b\n"x, y","say ""hi"""\n\n"two\nlines",z\n'),[['a','b'],['x, y','say "hi"'],['two\nlines','z']]);
 const m=mapColumns(['Client','E-mail Address','Phone Number','ZIP Code','Address']);
 assert.equal(m.name,0);assert.equal(m.phone,2);assert.equal(m.zip,3);assert.equal(m.street,4);
});

test('client import: preview changes nothing; commit adds new clients with addresses, skips duplicates, stays out of QuickBooks',async()=>{
 const c=makeClient();await c.signIn();
 // Already on file: Debbie by phone.
 const existing=(await c.call('customers','POST',{name:'Debbie K.',phone:'585-469-9830'})).body.id;
 const before=(await c.call('customers?limit=100')).body.length;

 const p=await c.call('customers/import','POST',{csv:CSV});
 assert.equal(p.status,200);
 assert.deepEqual([p.body.total,p.body.new,p.body.duplicates,p.body.errors],[6,3,2,1]);
 const by=n=>p.body.rows.find(r=>r.name===n);
 assert.equal(by('Taylor Riggins (Valet Trash of Rochester)').status,'new');
 assert.equal(by('Debbie Kernoski').status,'duplicate');assert.match(by('Debbie Kernoski').reason,/Already in Jobfather as Debbie K\. \(same phone\)/);
 assert.equal(by('Deb K').status,'duplicate');
 assert.equal(p.body.rows.find(r=>r.row===6).status,'error');
 const steve=by('Steve Brennan');assert.equal(steve.status,'new');assert.equal(steve.email,null);
 assert.equal(steve.warnings.length,2,'bad email, unreadable date');
 assert.equal(by('Bridget').phone,null,'a dash means empty');
 assert.equal((await c.call('customers?limit=100')).body.length,before,'preview saves nothing');

 const r=await c.call('customers/import','POST',{csv:CSV,commit:true});
 assert.equal(r.status,200);assert.equal(r.body.added,3);
 const db=c.env.DB;
 const t=await db.prepare("SELECT * FROM customers WHERE name LIKE 'Taylor Riggins%'").first();
 assert.equal(t.phone_e164,'+15857648110');assert.equal(t.qb_sync_needed,0);assert.equal(t.lead,0);
 assert.equal(t.created_at,'2026-01-04 12:00:00');
 assert.equal(t.billing_city,'Rochester');assert.equal(t.billing_from_site,1);
 assert.equal(t.notes,'Pays by Venmo, "P" account\nLead source: Contractor');
 const props=(await db.prepare('SELECT address FROM properties WHERE customer_id=? ORDER BY address').bind(t.id).all()).results.map(x=>x.address);
 assert.deepEqual(props,['102 Court St, Rochester, NY 14604','183 E Main St, Rochester, NY 14604','22 Rivers Edge Dr, West Henrietta, NY 14586']);
 // Nothing queued for customers: no texts, no automation events.
 assert.equal((await db.prepare('SELECT count(*) n FROM comm_outbox').first()).n,0);
 assert.equal((await db.prepare("SELECT count(*) n FROM automation_events WHERE type='customer.created' AND entity_id<>?").bind(existing).first()).n,0);
 assert.match((await db.prepare("SELECT detail FROM audit_log WHERE action='customers.import'").first()).detail,/3 added, 3 skipped/);

 // Running the same file again adds nothing (everyone is now on file, Bridget matched by name).
 const again=await c.call('customers/import','POST',{csv:CSV,commit:true});
 assert.equal(again.body.added,0);
 // Opt-in: sent to QuickBooks.
 await c.call('customers/import','POST',{csv:'Name,Phone\nNew Person,585-222-3333',commit:true,quickbooks:true});
 assert.equal((await db.prepare("SELECT qb_sync_needed q FROM customers WHERE name='New Person'").first()).q,1);
});

test('client import: crew can’t import; bad files are explained',async()=>{
 const c=makeClient();await c.signIn();
 assert.equal((await c.call('customers/import','POST',{csv:''})).status,400);
 assert.match((await c.call('customers/import','POST',{csv:'Phone,Email\n585-111-2222,a@b.co'})).body.error,/name column/);
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('customers/import','POST',{csv:'Name\nX'})).status,403);
});
