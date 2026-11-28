import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('features: everything on by default; a switched-off module is hidden and refused by the server; nothing is deleted',async()=>{
 const c=makeClient();await c.signIn();
 let f=(await c.call('features')).body;
 assert.ok(f.modules.every(m=>m.on));assert.equal(f.plan.billing,'off');
 assert.deepEqual((await c.call('auth/me')).body.featuresOff,[]);
 const id=(await c.call('marketing/campaigns','POST',{name:'Spring',channel:'email',subject:'Hi',body:'x'})).body.id;
 f=(await c.call('features','POST',{modules:{marketing:false,timesheets:false}})).body;
 assert.equal(f.modules.find(m=>m.key==='marketing').on,false);
 const r=await c.call('marketing/campaigns');assert.equal(r.status,404);assert.equal(r.body.featureOff,'marketing');
 assert.equal((await c.call('time/status')).status,404);
 assert.deepEqual((await c.call('auth/me')).body.featuresOff.sort(),['marketing','timesheets']);
 assert.equal((await c.call('customers')).status,200,'core features unaffected');
 await c.call('features','POST',{modules:{marketing:true,timesheets:true}});
 assert.equal((await c.call('marketing/campaigns/'+id)).body.name,'Spring','data kept while off');
 // Junk removal uses its own switch; its settings stay reachable so it can be turned back on.
 await c.call('features','POST',{modules:{junk:false}});
 assert.equal((await c.call('junk/vehicles')).status,404);
 assert.equal((await c.call('junk/settings')).body.enabled,false);
 await c.call('junk/settings','POST',{enabled:true});
 assert.equal((await c.call('junk/vehicles')).status,200);
 assert.equal((await c.call('features','POST',{modules:{nope:false}})).status,400);
});

test('features are owner-only; crew can’t read them',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('users','POST',{username:'olive',password:'office-password-123456',role:'member',access:'office'});
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const oc=makeClient();Object.assign(oc.env,c.env);await oc.signIn('olive','office-password-123456');
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await oc.call('features')).status,200);
 assert.equal((await oc.call('features','POST',{modules:{marketing:false}})).status,403);
 assert.equal((await cc.call('features')).status,403);
 assert.equal((await oc.call('brand/logo','POST',{data:PNG})).status,403);
});

test('industry presets set the service name and trade tools without touching data',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 await c.call('features','POST',{industry:'landscaping'});
 assert.equal((await c.call('company')).body.defaultServiceName,'Junk removal services','only saved, not applied');
 await c.call('features','POST',{industry:'landscaping',applyPreset:true});
 assert.equal((await c.call('company')).body.defaultServiceName,'Lawn care & landscaping services');
 assert.equal((await c.call('junk/settings')).body.enabled,false);
 assert.equal((await c.call('features')).body.industry,'landscaping');
 assert.equal((await c.call('customers/'+cust)).body.name,'Jane');
 await c.call('features','POST',{industry:'junk_removal',applyPreset:true});
 assert.equal((await c.call('junk/settings')).body.enabled,true);
 assert.equal((await c.call('features','POST',{industry:'spaceships'})).status,400);
});

test('branding: uploaded logo and brand color reach customer pages; defaults unchanged until set',async()=>{
 const c=makeClient();await c.signIn();
 // Defaults: built-in logo, no theme.
 let logo=await c.raw('/brand/logo');assert.equal(logo.status,302);assert.equal(logo.headers.get('location'),'/gg-logo.png');
 assert.equal(await (await c.raw('/brand/theme.css')).text(),'');
 assert.equal((await c.call('brand/logo','POST',{data:Buffer.from('not an image').toString('base64')})).status,400);
 assert.equal((await c.call('company','POST',{brandColor:'red'})).status,400);
 const up=(await c.call('brand/logo','POST',{data:PNG})).body;assert.match(up.logo,/^\/brand\/logo\?v=/);
 await c.call('company','POST',{brandColor:'#2255aa'});
 // Customer-facing pages are public (no sign-in) and use the uploaded logo and color.
 c.logout();
 logo=await c.raw('/brand/logo');assert.equal(logo.status,200);assert.equal(logo.headers.get('content-type'),'image/png');
 assert.equal(await (await c.raw('/brand/theme.css')).text(),':root{--brand:#2255aa}');
 await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane',email:'jane@example.com'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:5000})).body.id;
 const doc=await (await c.raw('/print/quote/'+q)).text();
 assert.match(doc,/src="\/brand\/logo\?v=/);assert.match(doc,/href="\/brand\/theme.css\?c=2255aa"/);
 const link=(await c.call('customers/'+cust+'/hub-link','POST',{})).body;
 const url=link.url||link.link;
 if(url){const hub=await (await c.raw(new URL(url).pathname)).text();assert.match(hub,/\/brand\/logo\?v=/);assert.match(hub,/theme\.css/);assert.doesNotMatch(hub,/Jobfather/);}
 // Restoring the original logo.
 await c.call('brand/logo','POST',{remove:true});
 c.logout();assert.equal((await c.raw('/brand/logo')).status,302);
});

test('crew accounts still can’t open printable documents (regression guard for the request pipeline)',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:5000})).body.id;
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.raw('/print/quote/'+q)).status,403);
 assert.equal((await cc.raw('/oauth/quickbooks/start')).status,403);
 assert.equal((await cc.call('marketing/campaigns')).status,403);
});
