import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';

const J=encodeURIComponent;
const PNG=Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47]),Buffer.alloc(100,1)]).toString('base64');

async function crew(c){
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');return cc;
}

test('catalog items: validation, inactive items hidden, packages, search, images',async()=>{
 const c=makeClient();await c.signIn();
 assert.equal((await c.call('catalog','POST',{name:''})).status,400);
 assert.equal((await c.call('catalog','POST',{name:'X',price_cents:-1})).status,400);
 const load=(await c.call('catalog','POST',{name:'Full truck load',category:'Loads',unit:'load',price_cents:55000,cost_cents:18000,description:'About 15 cubic yards'})).body.id;
 const mattress=(await c.call('catalog','POST',{kind:'product',name:'Mattress disposal fee',category:'Fees',price_cents:2500,cost_cents:1000,addon:true})).body.id;
 const old=(await c.call('catalog','POST',{name:'Old service',price_cents:100,active:false})).body.id;
 assert.equal((await c.call('catalog','POST',{kind:'package',name:'Empty pkg',package_items:[]})).status,400);
 assert.equal((await c.call('catalog','POST',{kind:'package',name:'Bad',package_items:[{item_id:'nope',quantity:1}]})).status,400);
 const pkg=(await c.call('catalog','POST',{kind:'package',name:'Move-out special',package_items:[{item_id:load,quantity:1},{item_id:mattress,quantity:2}]})).body.id;
 let list=(await c.call('catalog')).body;
 assert.ok(!list.some(i=>i.id===old),'inactive hidden by default');
 assert.ok((await c.call('catalog?all=1')).body.some(i=>i.id===old));
 assert.deepEqual((await c.call('catalog?q=mattress')).body.map(i=>i.name),['Mattress disposal fee']);
 assert.deepEqual(list.find(i=>i.id===pkg).package_items.map(p=>p.quantity),[1,2]);
 // Images
 assert.equal((await c.call('catalog/'+load+'/image','POST',{data:Buffer.from('GIF89a').toString('base64')})).status,400);
 assert.equal((await c.call('catalog/'+load+'/image','POST',{data:PNG})).status,200);
 const img=await c.raw('/api/catalog/'+load+'/image');assert.equal(img.status,200);assert.equal(img.headers.get('Content-Type'),'image/png');
 assert.equal((await c.call('catalog')).body.find(i=>i.id===load).has_image,true);
 // Crew can't see the catalog (prices) or change it.
 const cc=await crew(c);
 assert.equal((await cc.call('catalog')).status,403);
 assert.equal((await cc.call('catalog','POST',{name:'X'})).status,403);
 // Backups leave image bytes out.
 const exp=await (await c.raw('/api/admin/export')).json();
 assert.ok(!('image' in exp.tables.catalog_items[0]));
});

test('catalog lines on quotes: add-ons become optional, packages expand, costs carried to the invoice',async()=>{
 const c=makeClient();await c.signIn();
 const load=(await c.call('catalog','POST',{name:'Full truck load',unit:'load',price_cents:55000,cost_cents:18000})).body.id;
 const mattress=(await c.call('catalog','POST',{kind:'product',name:'Mattress disposal fee',price_cents:2500,cost_cents:1000,addon:true})).body.id;
 const pkg=(await c.call('catalog','POST',{kind:'package',name:'Move-out special',package_items:[{item_id:load,quantity:1},{item_id:mattress,quantity:2}]})).body.id;
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:0})).body.id;
 let r=(await c.call('catalog/add-lines','POST',{quote_id:q,item_id:load,quantity:2})).body;
 assert.equal(r.added,1);assert.equal(r.total_cents,110000);
 r=(await c.call('catalog/add-lines','POST',{quote_id:q,item_id:mattress})).body;
 assert.equal(r.total_cents,110000,'add-ons come in as optional, not counted until chosen');
 r=(await c.call('catalog/add-lines','POST',{quote_id:q,item_id:pkg})).body;
 assert.equal(r.added,2);
 const lines=(await c.call('quote_line_items?quote_id='+q)).body;
 assert.equal(lines.length,4);
 assert.deepEqual(lines.map(l=>[l.description,l.quantity,l.optional]),[['Full truck load',2,0],['Mattress disposal fee',1,1],['Full truck load',1,0],['Mattress disposal fee',2,1]]);
 assert.ok(lines.every(l=>l.catalog_item_id&&l.unit_cost_cents!=null));
 // A hand-typed line has no known cost: reported, not counted as $0.
 await c.call('quote_line_items','POST',{quote_id:q,description:'Stairs',quantity:1,unit_price_cents:3000,position:9});
 const cost=(await c.call('quotes/'+q+'/catalog-cost')).body;
 assert.equal(cost.costCents,54000);assert.equal(cost.linesWithoutCost,1);
 // Approve, convert, invoice: catalog links and costs carry over.
 await c.call('workflows/quote-recalculate','POST',{id:q});
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Move-out'})).body.id;
 await c.call('jobs/'+J(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 const il=(await c.call('invoice_line_items?invoice_id='+J(inv))).body;
 assert.equal(il.length,3,'optional add-ons not chosen are left out');
 assert.ok(il.filter(l=>l.catalog_item_id===load).length===2);
 assert.equal(il.find(l=>l.description==='Stairs').unit_cost_cents,null);
 // Catalog lines on a draft invoice; locked once sent.
 assert.equal((await c.call('catalog/add-lines','POST',{invoice_id:inv,item_id:mattress})).body.added,1);
 await c.call('invoices/'+J(inv),'PATCH',{status:'sent'});
 assert.equal((await c.call('catalog/add-lines','POST',{invoice_id:inv,item_id:mattress})).status,409);
 // Inactive items can't be added.
 await c.call('catalog/'+mattress,'PATCH',{kind:'product',name:'Mattress disposal fee',price_cents:2500,active:false});
 const q2=(await c.call('quotes','POST',{customer_id:cust,total_cents:0})).body.id;
 assert.equal((await c.call('catalog/add-lines','POST',{quote_id:q2,item_id:mattress})).status,404);
});

test('custom fields: types validated, values per record, crew see only crew-visible job fields',async()=>{
 const c=makeClient();await c.signIn();
 assert.equal((await c.call('custom-fields','POST',{entity:'boat',label:'X',type:'text'})).status,400);
 assert.equal((await c.call('custom-fields','POST',{entity:'job',label:'Size',type:'select',options:['one']})).status,400);
 const gate=(await c.call('custom-fields','POST',{entity:'job',label:'Gate code',type:'text',crew_visible:true})).body.id;
 const size=(await c.call('custom-fields','POST',{entity:'job',label:'Truck size',type:'select',options:['Small','Large']})).body.id;
 const loads=(await c.call('custom-fields','POST',{entity:'job',label:'Loads',type:'number'})).body.id;
 const since=(await c.call('custom-fields','POST',{entity:'customer',label:'Customer since',type:'date'})).body.id;
 const vip=(await c.call('custom-fields','POST',{entity:'customer',label:'VIP',type:'checkbox'})).body.id;
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Garage'})).body.id;
 assert.equal((await c.call('custom-values/job/'+J(job),'POST',{values:{[size]:'Huge'}})).status,400);
 assert.equal((await c.call('custom-values/job/'+J(job),'POST',{values:{[loads]:'two'}})).status,400);
 assert.equal((await c.call('custom-values/customer/'+cust,'POST',{values:{[since]:'yesterday'}})).status,400);
 assert.equal((await c.call('custom-values/job/'+J(job),'POST',{values:{[since]:'2026-01-01'}})).status,400,'field belongs to clients, not jobs');
 let v=(await c.call('custom-values/job/'+J(job),'POST',{values:{[gate]:'#4521',[size]:'Large',[loads]:'2'}})).body;
 assert.deepEqual(v.map(f=>[f.label,f.value]),[['Gate code','#4521'],['Truck size','Large'],['Loads','2']]);
 v=(await c.call('custom-values/customer/'+cust,'POST',{values:{[since]:'2024-05-01',[vip]:true}})).body;
 assert.deepEqual(v.map(f=>f.value),['2024-05-01','true']);
 v=(await c.call('custom-values/customer/'+cust,'POST',{values:{[vip]:false}})).body;
 assert.equal(v.find(f=>f.id===vip).value,null,'unticking clears it');
 const cc=await crew(c);
 assert.equal((await cc.call('custom-values/job/'+J(job))).status,404,'not assigned yet');
 const carl=(await c.call('users')).body.find(u=>u.username==='carl').id;
 await c.call('jobs/'+J(job)+'/crew','POST',{userIds:[carl]});
 assert.deepEqual((await cc.call('custom-values/job/'+J(job))).body.map(f=>[f.label,f.value]),[['Gate code','#4521']],'crew see only crew-visible fields');
 assert.equal((await cc.call('custom-values/job/'+J(job),'POST',{values:{[gate]:'x'}})).status,403);
 assert.equal((await cc.call('custom-values/customer/'+cust)).status,403);
 // Turning a field off hides it but keeps the stored values.
 await c.call('custom-fields/'+loads,'PATCH',{label:'Loads',type:'number',active:false});
 assert.ok(!(await c.call('custom-values/job/'+J(job))).body.some(f=>f.id===loads));
 assert.equal((await c.env.DB.prepare('SELECT value FROM custom_values WHERE field_id=?').bind(loads).first()).value,'2');
});
