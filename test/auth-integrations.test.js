import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import {makeClient} from './helpers.js';
import {setSecret,setPlain} from '../src/settings.js';
import {hmacHex} from '../src/security.js';

const PASSWORD='integration-test-password-0123456789';
const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});

async function signedIn(){const c=makeClient();assert.equal((await c.signIn()).status,200);return c;}
async function sentInvoice(c,total=50000,email='ap@acme.test'){
 const cust=(await c.call('customers','POST',{name:"Acme's Storage",email})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:total})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Garage cleanout'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed',scheduled_start:'2026-12-01T15:00:00.000Z',scheduled_end:'2026-12-01T17:00:00.000Z'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoices/'+encodeURIComponent(inv),'PATCH',{status:'sent'});
 return {cust,job,inv};
}

test('signed-out requests are blocked or redirected to login',async()=>{
 const c=makeClient();
 assert.equal((await c.call('customers')).status,401);
 const page=await c.raw('/');assert.equal(page.status,302);assert.equal(page.headers.get('Location'),'/login');
 assert.equal((await c.raw('/login')).status,200);
 assert.equal((await c.raw('/style.css')).status,200);
});

test('first sign-in creates the owner from DEV_PASSWORD; wrong password rejected',async()=>{
 const c=makeClient();
 assert.equal((await c.signIn('owner','wrong-password-123456')).status,401);
 const r=await c.signIn();assert.equal(r.status,200);assert.equal(r.body.user.role,'owner');
 assert.equal((await c.call('auth/me')).body.username,'owner');
 const cookie=(await c.raw('/api/auth/me')).status;assert.equal(cookie,200);
 assert.equal((await c.raw('/login')).status,302,'signed-in users skip the login page');
});

test('session cookie is secure and httpOnly',async()=>{
 const c=makeClient();
 const res=await worker.fetch(new Request('https://jobfather.test/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://jobfather.test'},body:JSON.stringify({username:'owner',password:PASSWORD})}),c.env);
 const set=res.headers.get('Set-Cookie');
 assert.match(set,/^__Host-jf_session=/);assert.match(set,/Secure/);assert.match(set,/HttpOnly/);assert.match(set,/SameSite=Lax/);
});

test('login is rate limited after repeated failures',async()=>{
 const c=makeClient();await c.signIn();c.logout();
 for(let i=0;i<5;i++)assert.equal((await c.signIn('owner','bad-password-xxxxxx')).status,401);
 assert.equal((await c.signIn()).status,429);
});

test('change password and username',async()=>{
 const c=await signedIn();
 assert.equal((await c.call('account/password','POST',{current:'nope',next:'a-brand-new-password'})).status,400);
 assert.equal((await c.call('account/password','POST',{current:PASSWORD,next:'short'})).status,400);
 assert.equal((await c.call('account/password','POST',{current:PASSWORD,next:'a-brand-new-password'})).status,200);
 assert.equal((await c.call('customers')).status,200,'current session kept');
 assert.equal((await c.call('account','PATCH',{username:'connor',name:'Connor'})).status,200);
 c.logout();
 assert.equal((await c.signIn('owner',PASSWORD)).status,401,'DEV_PASSWORD no longer works once an account exists');
 assert.equal((await c.signIn('connor','a-brand-new-password')).status,200);
 assert.equal((await c.call('account','PATCH',{username:'bad name!'})).status,400);
});

test('owner manages team; members cannot; disabled members are signed out',async()=>{
 const c=await signedIn();
 const created=await c.call('users','POST',{username:'partner',name:'Business Partner',password:'partner-temp-password',role:'member'});
 assert.equal(created.status,201);
 assert.equal((await c.call('users','POST',{username:'PARTNER',password:'another-password-1'})).status,409);
 const p=makeClient();p.env.DB=c.env.DB;
 assert.equal((await p.signIn('partner','partner-temp-password')).status,200);
 assert.equal((await p.call('customers')).status,200);
 assert.equal((await p.call('users')).status,403);
 assert.equal((await c.call('users/'+created.body.id,'PATCH',{disabled:true})).status,200);
 assert.equal((await p.call('customers')).status,401);
 const owner=(await c.call('auth/me')).body;
 assert.equal((await c.call('users/'+owner.id,'PATCH',{role:'member'})).status,400,'last owner protected');
 const log=(await c.call('audit')).body.map(r=>r.action);
 assert.ok(log.includes('user.created')&&log.includes('login'));
});

test('state-changing requests need same origin',async()=>{
 const c=await signedIn();
 const res=await c.raw('/api/customers',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.test'},body:'{"name":"x"}'});
 assert.equal(res.status,403);
 const login=await c.raw('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
 assert.equal(login.status,403);
});

test('stripe connect creates a webhook and stores key encrypted',async()=>{
 const c=await signedIn();const calls=[];
 globalThis.fetch=async(url,init={})=>{calls.push([init.method||'GET',String(url)]);
  if(String(url).endsWith('/account'))return Response.json({id:'acct_1',settings:{dashboard:{display_name:'Garbage Gladiators'}}});
  if(String(url).includes('webhook_endpoints?limit'))return Response.json({data:[{id:'we_old',url:'https://jobfather.test/webhooks/stripe'}]});
  if(init.method==='DELETE')return Response.json({deleted:true});
  if(String(url).endsWith('/webhook_endpoints')){assert.match(init.body,/url=https%3A%2F%2Fjobfather.test%2Fwebhooks%2Fstripe/);return Response.json({id:'we_new',secret:'whsec_test'});}
  return new Response('{}',{status:404});};
 assert.equal((await c.call('integrations/stripe','POST',{secretKey:'pk_live_nope'})).status,400);
 const r=await c.call('integrations/stripe','POST',{secretKey:'sk_test_1234567890abcdef'});
 assert.equal(r.status,200);assert.equal(r.body.account,'Garbage Gladiators');assert.equal(r.body.mode,'test');
 assert.ok(calls.some(([m,u])=>m==='DELETE'&&u.endsWith('we_old')),'old webhook replaced');
 const stored=await c.env.DB.prepare("SELECT value FROM settings WHERE key='stripe'").first();
 assert.ok(!stored.value.includes('sk_test'),'secret not stored in plain text');
 assert.equal((await c.call('integrations')).body.stripe.connected,true);
});

test('stripe webhook records card payment once and marks invoice paid',async()=>{
 const c=await signedIn();const {inv}=await sentInvoice(c,50000);
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc',mode:'test',accountName:'GG'});
 const event=JSON.stringify({type:'checkout.session.completed',data:{object:{id:'cs_1',payment_status:'paid',amount_total:50000,payment_intent:'pi_123',metadata:{invoice_id:inv}}}});
 const t=Math.floor(Date.now()/1000),sig=await hmacHex('whsec_abc',t+'.'+event);
 const post=(sigHeader)=>c.raw('/webhooks/stripe',{method:'POST',headers:{'Stripe-Signature':sigHeader,'Content-Type':'application/json'},body:event});
 assert.equal((await post('t='+t+',v1=deadbeef')).status,400);
 assert.equal((await post('t='+(t-1000)+',v1='+sig)).status,400,'old timestamp rejected');
 assert.equal((await post('t='+t+',v1='+sig)).status,200);
 assert.equal((await post('t='+t+',v1='+sig)).status,200,'replay accepted but ignored');
 const invoice=(await c.call('invoices/'+encodeURIComponent(inv))).body;
 assert.equal(invoice.status,'paid');assert.equal(invoice.paid_cents,50000);
 assert.equal((await c.call('payments?invoice_id='+encodeURIComponent(inv))).body.length,1);
});

test('payment link and public pay page',async()=>{
 const c=await signedIn();const {inv}=await sentInvoice(c,12345);
 const link=(await c.call('invoices/'+encodeURIComponent(inv)+'/pay-link','POST',{})).body.url;
 assert.match(link,/^https:\/\/jobfather.test\/pay\/[A-Za-z0-9_-]{20,}$/);
 assert.equal((await c.call('invoices/'+encodeURIComponent(inv)+'/pay-link','POST',{})).body.url,link,'stable link');
 const anon=makeClient();anon.env.DB=c.env.DB;
 const page=await anon.raw(new URL(link).pathname);const html=await page.text();
 assert.equal(page.status,200);assert.match(html,/\$123\.45/);assert.match(html,/Acme&#39;s Storage/);assert.match(html,/isn’t available yet/);
 assert.equal((await anon.raw('/pay/not-a-real-token-123456789')).status,404);
 const checkout=await anon.raw(new URL(link).pathname+'/checkout',{method:'POST',headers:{Origin:'https://evil.test'}});
 assert.equal(checkout.status,403);
});

test('stripe checkout session uses invoice balance',async()=>{
 const c=await signedIn();const {inv}=await sentInvoice(c,20000);
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:5000,provider:'cash',key:'cash-key-0001'});
 await setSecret(c.env,'stripe',{secretKey:'sk_test_x',webhookSecret:'whsec_abc'});
 let body;globalThis.fetch=async(url,init)=>{body=init.body;return Response.json({url:'https://checkout.stripe.com/c/pay/cs_1'});};
 const link=(await c.call('invoices/'+encodeURIComponent(inv)+'/pay-link','POST',{})).body.url;
 const res=await c.raw(new URL(link).pathname+'/checkout',{method:'POST',headers:{Origin:'https://jobfather.test'}});
 assert.equal(res.status,303);assert.equal(res.headers.get('Location'),'https://checkout.stripe.com/c/pay/cs_1');
 assert.match(body,/unit_amount%5D=15000/);assert.match(body,/metadata%5Binvoice_id%5D=/);
});

test('quickbooks: keys, oauth state check, and sync of customer, invoice and payment',async()=>{
 const c=await signedIn();
 assert.equal((await c.call('integrations/quickbooks','POST',{clientId:'short',clientSecret:'x',environment:'production'})).status,400);
 assert.equal((await c.call('integrations/quickbooks','POST',{clientId:'ABcd1234ABcd1234ABcd1234ABcd',clientSecret:'secretsecretsecretsecretsecret12',environment:'sandbox'})).status,200);
 const start=await c.raw('/oauth/quickbooks/start');
 assert.equal(start.status,302);const loc=new URL(start.headers.get('Location'));
 assert.equal(loc.host,'appcenter.intuit.com');assert.equal(loc.searchParams.get('redirect_uri'),'https://jobfather.test/oauth/quickbooks/callback');
 const bad=await c.raw('/oauth/quickbooks/callback?state=wrong&code=x&realmId=123');
 assert.match(bad.headers.get('Location'),/qb_error=/);

 const {inv}=await sentInvoice(c,25000);
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:25000,provider:'check',reference:'1001',key:'check-key-0001'});
 await setSecret(c.env,'quickbooks',{clientId:'id',clientSecret:'sec',environment:'sandbox',realmId:'999',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()-1,refreshExpiresAt:Date.now()+1e9}});
 await setPlain(c.env,'quickbooks_options',{itemId:'7',autoSync:true});
 const posts=[];
 globalThis.fetch=async(url,init={})=>{
  url=String(url);
  if(url.includes('oauth2/v1/tokens'))return Response.json({access_token:'at2',refresh_token:'rt2',expires_in:3600,x_refresh_token_expires_in:8640000});
  assert.equal(init.headers.Authorization,'Bearer at2','refreshed token used');
  assert.ok(url.startsWith('https://sandbox-quickbooks.api.intuit.com/v3/company/999/'));
  if(url.includes('/customer?'))return Response.json({Fault:{Error:[{code:'6240',Message:'Duplicate Name Exists Error'}]}},{status:400});
  if(url.includes('/query?')){assert.match(decodeURIComponent(url),/DisplayName = 'Acme\\'s Storage'/);return Response.json({QueryResponse:{Customer:[{Id:'55'}]}});}
  const body=JSON.parse(init.body);posts.push([url.split('/').pop().split('?')[0],body]);
  if(url.includes('/invoice?'))return Response.json({Invoice:{Id:'101'}});
  if(url.includes('/payment?'))return Response.json({Payment:{Id:'202'}});
  throw new Error('unexpected '+url);
 };
 const r=await c.call('integrations/quickbooks/sync','POST',{});
 assert.deepEqual(r.body,{customers:1,invoices:1,payments:1,errors:0});
 const [invPost,payPost]=posts.map(p=>p[1]);
 assert.equal(invPost.CustomerRef.value,'55');assert.equal(invPost.Line[0].Amount,250);assert.equal(invPost.Line[0].SalesItemLineDetail.ItemRef.value,'7');
 assert.equal(payPost.TotalAmt,250);assert.equal(payPost.Line[0].LinkedTxn[0].TxnId,'101');assert.equal(payPost.PaymentRefNum,'1001');
 const again=await c.call('integrations/quickbooks/sync','POST',{});
 assert.deepEqual(again.body,{customers:0,invoices:0,payments:0,errors:0},'nothing re-sent');
 const status=(await c.call('integrations')).body.quickbooks;
 assert.equal(status.connected,true);assert.equal(status.lastSync.invoices,0);
});

test('quickbooks sync errors are recorded per record',async()=>{
 const c=await signedIn();const {inv}=await sentInvoice(c);
 await setSecret(c.env,'quickbooks',{clientId:'id',clientSecret:'sec',environment:'production',realmId:'1',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+1e6,refreshExpiresAt:Date.now()+1e9}});
 await setPlain(c.env,'quickbooks_options',{itemId:'7'});
 globalThis.fetch=async()=>Response.json({Fault:{Error:[{code:'500',Detail:'Business validation error'}]}},{status:400});
 const r=await c.call('integrations/quickbooks/sync','POST',{});
 assert.equal(r.body.errors,1);
 assert.match((await c.call('invoices/'+encodeURIComponent(inv))).body.qb_error,/Business validation error/);
 assert.equal((await c.call('integrations')).body.quickbooks.errors.length,1);
});

test('calendar feed lists scheduled jobs and rejects wrong tokens',async()=>{
 const c=await signedIn();await sentInvoice(c);
 const url=(await c.call('integrations')).body.calendar.url;
 const anon=makeClient();anon.env.DB=c.env.DB;
 const res=await anon.raw(new URL(url).pathname);const ics=await res.text();
 assert.equal(res.status,200);assert.match(res.headers.get('Content-Type'),/text\/calendar/);
 assert.match(ics,/BEGIN:VEVENT/);assert.match(ics,/DTSTART:20261201T150000Z/);assert.match(ics,/SUMMARY:Garage cleanout — Acme's Storage/);
 assert.equal((await anon.raw('/calendar/wrongwrongwrongwrongwrong.ics')).status,404);
 const rotated=(await c.call('integrations/calendar/rotate','POST',{})).body.url;
 assert.notEqual(rotated,url);assert.equal((await anon.raw(new URL(url).pathname)).status,404);
});

test('scheduled sync is a no-op when QuickBooks is not connected',async()=>{
 const c=await signedIn();let waited;
 await worker.scheduled({},c.env,{waitUntil:p=>{waited=p;}});
 assert.equal(await waited,null);
});

test('customer-facing pages carry only Garbage Gladiators branding',async()=>{
 const c=await signedIn();const {inv}=await sentInvoice(c);
 const link=(await c.call('invoices/'+encodeURIComponent(inv)+'/pay-link','POST',{})).body.url;
 const html=await (await c.raw(new URL(link).pathname)).text();
 assert.match(html,/gg-logo\.png/);assert.match(html,/gg-favicon\.ico/);
 assert.doesNotMatch(html,/jobfather/i);
});

test('customer domain serves only payment pages and builds payment links',async()=>{
 const c=makeClient({CUSTOMER_URL:'https://pay.gg.test/'});await c.signIn();const {inv}=await sentInvoice(c);
 const link=(await c.call('invoices/'+encodeURIComponent(inv)+'/pay-link','POST',{})).body.url;
 assert.match(link,/^https:\/\/pay\.gg\.test\/pay\//);
 const get=p=>worker.fetch(new Request('https://pay.gg.test'+p,{redirect:'manual'}),c.env);
 assert.equal((await get(new URL(link).pathname)).status,200);
 assert.equal((await get('/gg-logo.png')).status,200);
 for(const p of ['/','/login','/api/customers','/logo.webp','/app.js','/calendar/x.ics'])assert.equal((await get(p)).status,404,p);
});
