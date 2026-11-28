import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret} from '../src/settings.js';
import {processCampaigns} from '../src/marketing.js';
import {connected,restoreFetch} from './comms-helpers.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;restoreFetch();});
const GOOGLE={clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',scope:'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.send openid email',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}};
function fakeGmail(prev=realFetch){
 const sent=[];
 globalThis.fetch=async(url,init)=>{url=String(url);if(url.startsWith('https://gmail.googleapis.com/')){const mime=Buffer.from(JSON.parse(init.body).raw.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8');sent.push(mime);return Response.json({id:'m'+sent.length});}return prev(url,init);};
 return sent;
}
const decode=mime=>{const parts=mime.split(/\r\n\r\n/);return Buffer.from(parts[2].split('\r\n--')[0].replace(/\r\n/g,''),'base64').toString('utf8');};

test('1:1 email from a client page is sent from Gmail and logged in the client’s history',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com'})).body.id;
 assert.match((await c.call('customers/'+cust+'/email','POST',{subject:'Hi',body:'Hello'})).body.error,/Connect Google/);
 assert.equal((await c.call('customers/'+cust+'/emails')).body.length,0,'nothing logged when email isn’t set up');
 await setSecret(c.env,'google_calendar',GOOGLE);
 const sent=fakeGmail();
 assert.equal((await c.call('customers/'+cust+'/email','POST',{subject:'Your pickup, {{first_name}}',body:'Hi {{first_name}}, see you Tuesday.'})).status,201);
 assert.match(sent[0],/^Subject: Your pickup, Jane/m);assert.match(decode(sent[0]),/Hi Jane, see you Tuesday\./);
 const log=(await c.call('customers/'+cust+'/emails')).body;
 assert.equal(log.length,1);assert.equal(log[0].kind,'manual');assert.equal(log[0].status,'sent');assert.equal(log[0].by_name,'Owner');
 // Quote emails are logged too.
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:5000})).body.id;
 await c.call('quotes/'+q+'/send','POST',{email:true});
 assert.deepEqual((await c.call('customers/'+cust+'/emails')).body.map(e=>e.kind),['quote','manual']);
});

test('email consent: opt-in needs a source, unsubscribe link works (incl. one-click), consent is logged',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Jane',email:'jane@example.com'})).body.id;
 assert.equal((await c.call('customers/'+cust+'/preferences','POST',{email_marketing:'opted_in'})).status,400);
 let p=(await c.call('customers/'+cust+'/preferences','POST',{email_marketing:'opted_in',source:'Asked in person',contact_pref:'text'})).body;
 assert.equal(p.email_marketing,'opted_in');assert.equal(p.contact_pref,'text');assert.equal(p.consent_log[0].source,'Asked in person');
 await setSecret(c.env,'google_calendar',GOOGLE);
 await c.call('company','POST',{reviewLink:'https://g.page/r/gg-review'});
 const sent=fakeGmail();
 await c.call('marketing/reviews','POST',{customerId:cust,channel:'email'});
 const unsub=/Unsubscribe: (https?:\/\/\S+)/.exec(decode(sent[0]))[1];
 assert.match(sent[0],/^List-Unsubscribe: <https:\/\/jobfather\.test\/u\/[A-Za-z0-9_-]+>/m);assert.match(sent[0],/^List-Unsubscribe-Post: List-Unsubscribe=One-Click/m);
 const path=new URL(unsub).pathname;
 c.logout();
 const page=await c.raw(path);assert.equal(page.status,200);assert.match(await page.text(),/Unsubscribe\?/);
 assert.equal((await c.call('customers/'+cust+'/preferences')).status,401);
 const done=await c.raw(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'List-Unsubscribe=One-Click'});
 assert.equal(done.status,200);assert.match(await done.text(),/unsubscribed/);
 assert.equal((await c.raw('/u/not-a-real-token-1234567890')).status,404);
 await c.signIn();
 p=(await c.call('customers/'+cust+'/preferences')).body;
 assert.equal(p.email_marketing,'opted_out');assert.equal(p.consent_log[0].source,'Unsubscribe link');
 assert.match((await c.call('marketing/reviews','POST',{customerId:cust,channel:'email',force:true})).body.error,/unsubscribed/);
});

test('campaigns: audience preview shows who’s eligible, send needs the confirmed count, batches, results',async()=>{
 const c=makeClient();await c.signIn();
 const mk=async(name,email,consent)=>{const id=(await c.call('customers','POST',{name,email})).body.id;if(consent)await c.call('customers/'+id+'/preferences','POST',{email_marketing:consent,source:'Website form'});return id;};
 const a=await mk('Ann','ann@example.com','opted_in'),b=await mk('Ben','ben@example.com',null),d=await mk('Dee','dee@example.com','opted_out'),e2=await mk('Eve',null,'opted_in');
 for(let i=0;i<22;i++)await mk('Bulk '+i,'bulk'+i+'@example.com','opted_in');
 const aud=(await c.call('marketing/audience','POST',{channel:'email'})).body;
 const by=Object.fromEntries(aud.map(x=>[x.name,x]));
 assert.equal(by.Ann.eligible,true);assert.equal(by.Ben.reason,'Hasn’t agreed to marketing emails');assert.equal(by.Dee.reason,'Unsubscribed');assert.equal(by.Eve.reason,'No email address');
 assert.equal((await c.call('marketing/campaigns','POST',{name:'Spring',channel:'email',body:'x'})).status,400,'subject required');
 const id=(await c.call('marketing/campaigns','POST',{name:'Spring cleanout',channel:'email',subject:'Spring special for {{first_name}}',body:'Hi {{first_name}}, 10% off garage cleanouts this April.'})).body.id;
 const detail=(await c.call('marketing/campaigns/'+id)).body;
 const eligible=detail.audienceRows.filter(x=>x.eligible).length;
 assert.equal(eligible,23);
 assert.match((await c.call('marketing/campaigns/'+id+'/send','POST',{confirmCount:eligible})).body.error,/Connect Google/,'channel must be ready');
 await setSecret(c.env,'google_calendar',GOOGLE);
 const sent=fakeGmail();
 assert.equal((await c.call('marketing/campaigns/'+id+'/send','POST',{confirmCount:5})).status,409,'must confirm the exact count');
 let r=(await c.call('marketing/campaigns/'+id+'/send','POST',{confirmCount:eligible})).body;
 assert.equal(r.status,'sending');assert.equal(sent.length,20,'first batch only');
 assert.equal(r.recipients.filter(x=>x.status==='skipped').length,3);
 assert.equal((await c.call('marketing/campaigns/'+id+'/send','POST',{confirmCount:eligible})).status,409,'can’t send twice');
 await processCampaigns(c.env);
 assert.equal(sent.length,23);
 r=(await c.call('marketing/campaigns/'+id)).body;assert.equal(r.status,'sent');
 assert.ok(sent.every(m=>/List-Unsubscribe:/.test(m)));assert.match(decode(sent.find(m=>/Ann/.test(decode(m)))),/Hi Ann, 10% off/);
 assert.ok(!sent.some(m=>/ben@example|dee@example/.test(m)),'never to people without consent');
 // Responses within 30 days are counted.
 await c.call('requests','POST',{customer_id:a,description:'Garage please'});
 assert.equal((await c.call('marketing/campaigns/'+id)).body.responded,1);
 assert.equal((await c.call('marketing/campaigns')).body[0].sent,23);
 void b;void d;void e2;
});

test('text campaigns and review requests respect texting consent; reviews limited to once per 90 days',async()=>{
 const {c,tw}=await connected();
 await c.call('company','POST',{reviewLink:'https://g.page/r/gg-review'});
 const yes=(await c.call('customers','POST',{name:'Yolanda',phone:'585-555-0141'})).body.id;
 const no=(await c.call('customers','POST',{name:'Ned',phone:'585-555-0142'})).body.id;
 await c.env.DB.prepare("INSERT INTO comm_consent(phone,marketing,transactional) VALUES ('+15855550141','opted_in','opted_in')").run().catch(async()=>{await c.env.DB.prepare("UPDATE comm_consent SET marketing='opted_in' WHERE phone='+15855550141'").run();});
 const aud=(await c.call('marketing/audience','POST',{channel:'sms'})).body;
 assert.deepEqual(aud.map(x=>[x.name,x.eligible]).sort(),[['Ned',false],['Yolanda',true]]);
 const id=(await c.call('marketing/campaigns','POST',{name:'Winter',channel:'sms',body:'Hi {{first_name}}, snow season cleanout special from {{company}}!'})).body.id;
 await c.call('marketing/campaigns/'+id+'/send','POST',{confirmCount:1});
 const {processOutbox}=await import('../src/comms/messaging.js');await processOutbox(c.env,{immediate:true});
 assert.equal(tw.state.messages.filter(m=>/snow season/.test(m.Body)).length,1);assert.equal(tw.state.messages.find(m=>/snow season/.test(m.Body)).To,'+15855550141');
 assert.match((await c.call('marketing/reviews','POST',{customerId:no,channel:'sms'})).body.error,/consent|opt|agree/i);
 assert.equal((await c.call('marketing/reviews','POST',{customerId:yes,channel:'sms'})).status,200);
 assert.equal((await c.call('marketing/reviews','POST',{customerId:yes,channel:'sms'})).status,409,'once per 90 days');
 const rv=(await c.call('marketing/reviews')).body;
 assert.equal(rv.history.length,1);assert.equal(rv.history[0].name,'Yolanda');
});

test('referrals, conversation assignment and crew restrictions',async()=>{
 const c=makeClient();await c.signIn();
 const a=(await c.call('customers','POST',{name:'Referrer Rita'})).body.id;
 const b=(await c.call('customers','POST',{name:'New Nick'})).body.id;
 assert.equal((await c.call('customers/'+a+'/preferences','POST',{referred_by:a})).status,400);
 await c.call('customers/'+b+'/preferences','POST',{referred_by:a});
 const ref=(await c.call('marketing/referrals')).body;
 assert.equal(ref[0].name,'Referrer Rita');assert.equal(ref[0].referred,1);
 assert.deepEqual((await c.call('customers/'+a+'/preferences')).body.referrals.map(x=>x.name),['New Nick']);
 const conv=crypto.randomUUID();
 await c.env.DB.prepare("INSERT INTO comm_conversations(id,phone) VALUES (?,'+15855550111')").bind(conv).run();
 const mike=(await c.call('users','POST',{username:'mike',password:'member-password-123456',role:'member'})).body.id;
 assert.equal((await c.call('comms/conversations/'+conv+'/assign','POST',{userId:mike})).status,200);
 assert.equal((await c.env.DB.prepare('SELECT assigned_to FROM comm_conversations WHERE id=?').bind(conv).first()).assigned_to,mike);
 const m=makeClient();Object.assign(m.env,c.env);await m.signIn('mike','member-password-123456');
 assert.ok((await m.call('notifications')).body.items.some(n=>n.kind==='conversation'));
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 for(const p of ['marketing/campaigns','marketing/reviews','marketing/referrals','customers/'+a+'/emails'])assert.equal((await cc.call(p)).status,403,p);
});
