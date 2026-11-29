import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret} from '../src/settings.js';
import {hmacHex} from '../src/security.js';
import {connected,restoreFetch} from './comms-helpers.js';

const ORIGIN='https://jobfather.test';
const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;restoreFetch();});

async function setup(c){
 const cust=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com',phone:'585-555-0199'})).body.id;
 const prop=(await c.call('properties','POST',{customer_id:cust,address:'14 Elm Street, Penfield, NY'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,property_id:prop,total_cents:0})).body.id;
 const base=(await c.call('quote_line_items','POST',{quote_id:q,description:'Full truck load',quantity:1,unit_price_cents:50000,position:0})).body.id;
 const addon=(await c.call('quote_line_items','POST',{quote_id:q,description:'Hot tub removal',quantity:1,unit_price_cents:20000,optional:true,selected:false,position:1})).body.id;
 await c.call('workflows/quote-recalculate','POST',{id:q});
 return {cust,prop,q,base,addon};
}
const form=(c,path,fields,{origin=ORIGIN}={})=>{
 const body=new URLSearchParams();for(const [k,v] of Object.entries(fields))for(const x of [].concat(v))body.append(k,x);
 return c.raw(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',...(origin?{Origin:origin}:{}),'CF-Connecting-IP':'203.0.113.9','User-Agent':'TestBrowser/1.0'},body:body.toString()});
};
const hubPath=url=>new URL(url).pathname;

test('sending a quote creates an expiring hub link; client views, picks add-ons and signs',async()=>{
 const c=makeClient();await c.signIn();
 const {cust,q,addon}=await setup(c);
 assert.equal((await c.call('quotes/'+q+'/send','POST',{})).status,200);
 const sent=(await c.call('quotes/'+q)).body;
 assert.equal(sent.status,'sent');assert.ok(sent.valid_until&&sent.sent_at);
 const r=(await c.call('quotes/'+q+'/send','POST',{message:'Thanks for having us out!'})).body;
 assert.match(r.url,/^https:\/\/jobfather\.test\/hub\/[A-Za-z0-9_-]{43}\/quotes\//);
 assert.deepEqual(r.results,{},'no channel requested: nothing claimed as delivered');
 const links=(await c.env.DB.prepare('SELECT token_hash FROM hub_links').all()).results;
 assert.equal(links.length,2);assert.ok(!r.url.includes(links[0].token_hash),'only a hash is stored');

 // Overview and quote page, GG-branded, no Jobfather name.
 const token=hubPath(r.url).split('/')[2];
 const home=await c.raw('/hub/'+token);
 assert.equal(home.status,200);
 const html=await home.text();
 assert.match(html,/Hi Jane/);assert.match(html,/Garbage Gladiators/);assert.ok(!/jobfather/i.test(html.replace(/\/hub\/[^"]+/g,'')),'no Jobfather branding');
 assert.match(home.headers.get('Content-Security-Policy'),/form-action 'self' https:\/\/checkout\.stripe\.com/);
 // Browsers send Origin: null on form posts from no-referrer pages, which would break approval; same-origin keeps the link private.
 assert.equal(home.headers.get('Referrer-Policy'),'same-origin');
 const page=await (await c.raw(hubPath(r.url))).text();
 assert.match(page,/Thanks for having us out!/);assert.match(page,/Hot tub removal/);assert.match(page,/\$500\.00/);
 // First view is tracked and notifies the team once.
 await c.raw(hubPath(r.url));
 assert.ok((await c.call('quotes/'+q)).body.viewed_at);
 let n=(await c.call('notifications')).body;
 assert.equal(n.items.filter(x=>x.kind==='quote_viewed').length,1);assert.ok(n.unread>=1);
 await c.call('notifications/read','POST',{});assert.equal((await c.call('notifications')).body.unread,0);

 // Cross-site posts are rejected; signature and agreement are required.
 assert.equal((await form(c,hubPath(r.url)+'/approve',{signer:'Jane Smith',agree:'1'},{origin:'https://evil.test'})).status,403);
 let res=await form(c,hubPath(r.url)+'/approve',{signer:'Jane Smith'});
 assert.equal(res.status,303);assert.match(decodeURIComponent(res.headers.get('Location').replace(/\+/g,' ')),/tick the box/);
 res=await form(c,hubPath(r.url)+'/approve',{signer:'Jane Smith',agree:'1',item:addon});
 assert.equal(res.status,303);assert.match(res.headers.get('Location'),/approved=1/);
 const approved=(await c.call('quotes/'+q)).body;
 assert.equal(approved.status,'approved');assert.equal(approved.total_cents,70000,'add-on chosen by the client is included');
 const act=(await c.call('quotes/'+q+'/activity')).body;
 const sig=act.signatures[0];
 assert.equal(sig.signer_name,'Jane Smith');assert.equal(sig.ip,'203.0.113.9');assert.equal(sig.user_agent,'TestBrowser/1.0');
 assert.equal(sig.total_cents,70000);assert.equal(sig.items.length,2);assert.match(sig.document_hash,/^[A-Za-z0-9_-]{43}$/);assert.ok(sig.terms.length>10);
 assert.deepEqual(act.events.map(e=>e.kind).slice(0,4),['job_created','approved','viewed','sent']);
 // Approval rule: job created automatically, linked and ready to schedule.
 const jobs=(await c.call('jobs?quote_id='+q)).body;
 assert.equal(jobs.length,1);assert.equal(jobs[0].status,'unscheduled');assert.equal(jobs[0].customer_id,cust);assert.equal(jobs[0].title,'Jane Smith','named after the client');
 n=(await c.call('notifications')).body;assert.ok(n.items.some(x=>x.kind==='quote_approved'&&/approved quote/.test(x.title)));
 // Can't approve twice.
 res=await form(c,hubPath(r.url)+'/approve',{signer:'Jane Smith',agree:'1'});
 assert.match(decodeURIComponent(res.headers.get('Location').replace(/\+/g,' ')),/no longer be approved/);
 assert.equal((await c.call('quotes/'+q+'/activity')).body.signatures.length,1);
});

test('hub links: other clients’ quotes, revoked and expired links are refused',async()=>{
 const c=makeClient();await c.signIn();
 const {cust,q}=await setup(c);
 const other=(await c.call('customers','POST',{name:'Bob Other'})).body.id;
 const otherQuote=(await c.call('quotes','POST',{customer_id:other,total_cents:1000,status:'sent'})).body.id;
 const r=(await c.call('quotes/'+q+'/send','POST',{})).body;
 const token=hubPath(r.url).split('/')[2];
 assert.equal((await c.raw('/hub/'+token+'/quotes/'+otherQuote)).status,404,'another client’s quote');
 assert.equal((await c.raw('/hub/'+'x'.repeat(43))).status,404,'unknown token');
 assert.equal((await c.call('customers/'+cust+'/hub')).body.activeLinks,1);
 assert.equal((await c.call('customers/'+cust+'/hub-revoke','POST',{})).body.revoked,1);
 assert.equal((await c.raw('/hub/'+token)).status,404,'revoked link');
 const fresh=(await c.call('customers/'+cust+'/hub-link','POST',{})).body;
 assert.equal((await c.raw(hubPath(fresh.url))).status,200);
 await c.env.DB.prepare("UPDATE hub_links SET expires_at=datetime('now','-1 minute')").run();
 const gone=await c.raw(hubPath(fresh.url));assert.equal(gone.status,404);assert.match(await gone.text(),/expired/);
 // Signed-out visitors never reach the staff API through the hub.
 c.logout();assert.equal((await c.call('quotes/'+q+'/activity')).status,401);
});

test('decline, request changes, expiry and revisions',async()=>{
 const c=makeClient();await c.signIn();
 const {q}=await setup(c);
 let r=(await c.call('quotes/'+q+'/send','POST',{})).body;
 let res=await form(c,hubPath(r.url)+'/changes',{note:''});
 assert.match(decodeURIComponent(res.headers.get('Location').replace(/\+/g,' ')),/what you’d like changed/);
 res=await form(c,hubPath(r.url)+'/changes',{note:'Can you also take the old fridge?'});
 assert.match(res.headers.get('Location'),/done=changes/);
 let qq=(await c.call('quotes/'+q)).body;assert.equal(qq.changes_requested,1);assert.equal(qq.client_note,'Can you also take the old fridge?');
 // Staff revise: the sent version is kept; the quote returns to draft as version 2.
 assert.equal((await c.call('quotes/'+q+'/revise','POST',{})).body.version,2);
 qq=(await c.call('quotes/'+q)).body;assert.equal(qq.status,'draft');assert.equal(qq.changes_requested,0);
 let act=(await c.call('quotes/'+q+'/activity')).body;
 assert.equal(act.revisions[0].version,1);assert.equal(act.revisions[0].snapshot.items.length,2);
 assert.equal((await c.call('quotes/'+q+'/revise','POST',{})).status,409,'drafts can’t be revised');
 await c.call('quote_line_items','POST',{quote_id:q,description:'Fridge',quantity:1,unit_price_cents:7500,position:2});
 await c.call('workflows/quote-recalculate','POST',{id:q});
 r=(await c.call('quotes/'+q+'/send','POST',{})).body;
 // Expired quotes can't be approved.
 await c.env.DB.prepare("UPDATE quotes SET valid_until=datetime('now','-1 day') WHERE id=?").bind(q).run();
 res=await form(c,hubPath(r.url)+'/approve',{signer:'Jane Smith',agree:'1'});
 assert.match(decodeURIComponent(res.headers.get('Location').replace(/\+/g,' ')),/expired/);
 await c.env.DB.prepare("UPDATE quotes SET valid_until=datetime('now','+1 day') WHERE id=?").bind(q).run();
 res=await form(c,hubPath(r.url)+'/decline',{note:'Went with a friend'});
 assert.match(res.headers.get('Location'),/done=declined/);
 qq=(await c.call('quotes/'+q)).body;assert.equal(qq.status,'declined');assert.equal(qq.client_note,'Went with a friend');
 act=(await c.call('quotes/'+q+'/activity')).body;
 assert.ok(['declined','changes_requested','revised'].every(k=>act.events.some(e=>e.kind===k)));
});

test('deposits: checkout on approval, webhook records once, applied to the invoice',async()=>{
 const c=makeClient();await c.signIn();
 const {q}=await setup(c);
 await c.call('quotes/'+q,'PATCH',{deposit_cents:10000});
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',mode:'test',accountName:'GG'});
 const stripeCalls=[];
 globalThis.fetch=async(url,init)=>{url=String(url);if(url.startsWith('https://api.stripe.com/')){stripeCalls.push({url,body:new URLSearchParams(init.body)});return Response.json({id:'cs_dep',url:'https://checkout.stripe.com/c/pay/cs_dep'});}return realFetch(url,init);};
 const r=(await c.call('quotes/'+q+'/send','POST',{})).body;
 const page=await (await c.raw(hubPath(r.url))).text();
 assert.match(page,/Approve and pay \$100\.00 deposit/);
 const res=await form(c,hubPath(r.url)+'/approve',{signer:'Jane Smith',agree:'1'});
 assert.equal(res.status,303);assert.equal(res.headers.get('Location'),'https://checkout.stripe.com/c/pay/cs_dep');
 const body=stripeCalls.at(-1).body;
 assert.equal(body.get('line_items[0][price_data][unit_amount]'),'10000');assert.equal(body.get('metadata[kind]'),'deposit');assert.equal(body.get('metadata[quote_id]'),q);
 // Signed webhook records the deposit exactly once.
 const event=JSON.stringify({type:'checkout.session.completed',data:{object:{id:'cs_dep',payment_status:'paid',amount_total:10000,payment_intent:'pi_dep',metadata:{kind:'deposit',quote_id:q,app:'gg-billing'}}}});
 const t=Math.floor(Date.now()/1000),sig=await hmacHex('whsec_abc',t+'.'+event);
 for(let i=0;i<2;i++)assert.equal((await c.raw('/webhooks/stripe',{method:'POST',headers:{'Stripe-Signature':'t='+t+',v1='+sig,'Content-Type':'application/json'},body:event})).status,200);
 let act=(await c.call('quotes/'+q+'/activity')).body;
 assert.equal(act.depositPaidCents,10000);assert.equal(act.deposits.length,1);
 assert.ok((await c.call('notifications')).body.items.some(n=>n.kind==='deposit'));
 // Paid deposit: no more deposit button on the quote page.
 assert.ok(!/Pay \$100\.00 deposit/.test(await (await c.raw(hubPath(r.url))).text()));
 // Complete the job and invoice it: the deposit becomes a payment, and sending the invoice makes it partially paid.
 const job=(await c.call('jobs?quote_id='+q)).body[0].id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 let invoice=(await c.call('invoices/'+encodeURIComponent(inv))).body;
 assert.equal(invoice.paid_cents,10000);assert.equal(invoice.total_cents,50000);assert.equal(invoice.status,'draft');
 await c.call('invoices/'+encodeURIComponent(inv),'PATCH',{status:'sent'});
 invoice=(await c.call('invoices/'+encodeURIComponent(inv))).body;assert.equal(invoice.status,'partial');
 act=(await c.call('quotes/'+q+'/activity')).body;assert.equal(act.deposits[0].applied_invoice_id,inv);
 const pays=(await c.call('payments?invoice_id='+encodeURIComponent(inv))).body;assert.equal(pays.length,1);assert.equal(pays[0].reference,'Deposit');
});

test('quote delivery by email (Gmail) and text, never faked when not set up',async()=>{
 const c=makeClient();await c.signIn();
 const {q}=await setup(c);
 // Nothing connected: both channels report why, and the link is still created.
 let r=(await c.call('quotes/'+q+'/send','POST',{sms:true,email:true})).body;
 assert.equal(r.results.email.ok,false);assert.match(r.results.email.reason,/Connect Google/);
 assert.equal(r.results.sms.ok,false);
 let opts=(await c.call('hub/delivery-options')).body;assert.equal(opts.email.ready,false);assert.equal(opts.sms.ready,false);
 // Google connected without the send permission: asks to reconnect.
 await setSecret(c.env,'google_calendar',{clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope:'https://www.googleapis.com/auth/calendar.events openid email',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}});
 assert.match((await c.call('hub/delivery-options')).body.email.reason,/Reconnect Google/);
 await setSecret(c.env,'google_calendar',{clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope:'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.send openid email',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}});
 const sent=[];
 globalThis.fetch=async(url,init)=>{url=String(url);if(url.startsWith('https://gmail.googleapis.com/')){sent.push({url,auth:init.headers.Authorization,raw:JSON.parse(init.body).raw});return Response.json({id:'msg1'});}return realFetch(url,init);};
 r=(await c.call('quotes/'+q+'/send','POST',{email:true,message:'Here’s the price we talked about.'})).body;
 assert.deepEqual(r.results,{email:{ok:true}});
 assert.equal(sent.length,1);assert.equal(sent[0].auth,'Bearer at');
 const mime=Buffer.from(sent[0].raw.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8');
 assert.match(mime,/^From: "Garbage Gladiators" <office@garbagegladiators\.org>/m);
 assert.match(mime,/^To: <jane@example\.com>/m);assert.match(mime,/^Subject: Your quote from Garbage Gladiators/m);
 const parts=mime.split(/\r\n\r\n/).slice(1).map(p=>p.split('\r\n--')[0]);
 const text=Buffer.from(parts[1].replace(/\r\n/g,''),'base64').toString('utf8');
 assert.match(text,/Here’s the price we talked about\./);assert.ok(text.includes(r.url));assert.ok(!/jobfather/i.test(text.replace(r.url,'')));
 assert.ok((await c.call('quotes/'+q+'/activity')).body.events.some(e=>e.detail==='Sent by email'));
});

test('quote delivery by text uses the business number and is not duplicated by the automation',async()=>{
 const {c,tw}=await connected();
 await c.call('comms/automations/quote_delivery','POST',{enabled:true});
 const {q}=await setup(c);
 const r=(await c.call('quotes/'+q+'/send','POST',{sms:true})).body;
 assert.deepEqual(r.results,{sms:{ok:true}});
 assert.equal(tw.state.messages.length,1);
 assert.equal(tw.state.messages[0].To,'+15855550199');
 assert.ok(tw.state.messages[0].Body.includes(r.url));
 // Let the automation engine process the quote.sent event: it must not text the quote a second time.
 const {processEvents}=await import('../src/comms/automations.js');const {processOutbox}=await import('../src/comms/messaging.js');
 await processEvents(c.env);await processOutbox(c.env,{immediate:true});
 assert.equal(tw.state.messages.length,1);
});

test('client can request new work from the hub',async()=>{
 const c=makeClient();await c.signIn();
 const {cust}=await setup(c);
 const link=(await c.call('customers/'+cust+'/hub-link','POST',{})).body;
 const res=await form(c,hubPath(link.url)+'/request',{description:'Old couch and two mattresses'});
 assert.equal(res.status,303);assert.match(res.headers.get('Location'),/sent=1/);
 const reqs=(await c.call('requests?customer_id='+cust)).body;
 assert.equal(reqs.length,1);assert.equal(reqs[0].source,'hub');assert.equal(reqs[0].description,'Old couch and two mattresses');
 assert.ok((await c.call('notifications')).body.items.some(n=>n.kind==='request'));
 await c.call('hub/settings','POST',{allowRequests:false});
 await form(c,hubPath(link.url)+'/request',{description:'Another'});
 assert.equal((await c.call('requests?customer_id='+cust)).body.length,1,'requests can be switched off');
});
