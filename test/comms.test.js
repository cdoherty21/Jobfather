import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {makeClient} from './helpers.js';
import {connected,fakeTwilio,postWebhook,restoreFetch,SID,TOKEN,NUMBER,NUMBER_SID} from './comms-helpers.js';
import {signature,accessToken} from '../src/comms/twilio.js';
import {normalizePhone,destinationAllowed,isBusinessOpen,inQuietHours,nextSendTime,DEFAULT_CONFIG} from '../src/comms/core.js';
import {render} from '../src/comms/automations.js';
import {createRequestFromIntake} from '../src/comms/ai-receptionist.js';
import worker from '../src/index.js';

afterEach(restoreFetch);
const CALLER='+15855550199';
// Runs the scheduled job and waits for its background work to finish.
async function runCron(c){const ps=[];await worker.scheduled({},c.env,{waitUntil:p=>ps.push(p)});await Promise.all(ps);}

// ---------- Unit: numbers, signatures, tokens, hours ----------
test('phone normalization and validation',()=>{
 assert.equal(normalizePhone('(585) 555-0199'),'+15855550199');
 assert.equal(normalizePhone('1-585-555-0199'),'+15855550199');
 assert.equal(normalizePhone('+44 20 7946 0958'),'+442079460958');
 for(const bad of ['555-0199','(085) 555-0199','585-055-0199','abc',null,''])assert.equal(normalizePhone(bad),null,String(bad));
});
test('destination rules block premium, N11 and international by default',()=>{
 assert.ok(destinationAllowed('+15855550199').ok);
 assert.ok(destinationAllowed('+14165550199').ok,'Canada allowed');
 assert.equal(destinationAllowed('+19005550199').ok,false);
 assert.equal(destinationAllowed('+18765550199').ok,false,'Jamaica (NANP international) blocked');
 assert.equal(destinationAllowed('+442079460958').ok,false);
 assert.ok(destinationAllowed('+442079460958',{allowInternational:true}).ok);
});
test('webhook signature matches the documented algorithm',async()=>{
 const url='https://example.com/twilio/sms/incoming?x=1',params={From:'+15855550199',Body:'hi',MessageSid:'SM1'};
 const expected=createHmac('sha1',TOKEN).update(url+'Bodyhi'+'From+15855550199'+'MessageSidSM1').digest('base64');
 assert.equal(await signature(TOKEN,url,params),expected);
});
test('browser calling access token is a valid HS256 JWT with a voice grant',async()=>{
 const t=await accessToken({accountSid:SID,apiKeySid:'SK1',apiKeySecret:'secret',appSid:'AP1',identity:'u_abc'});
 const [h,p,s]=t.split('.');
 assert.equal(createHmac('sha256','secret').update(h+'.'+p).digest('base64url'),s);
 const payload=JSON.parse(Buffer.from(p,'base64url'));
 assert.equal(payload.iss,'SK1');assert.equal(payload.sub,SID);assert.equal(payload.grants.identity,'u_abc');assert.equal(payload.grants.voice.outgoing.application_sid,'AP1');
 assert.ok(payload.exp>payload.iat);
});
test('business hours and quiet hours in the business time zone',()=>{
 const cfg=structuredClone(DEFAULT_CONFIG);
 assert.equal(isBusinessOpen(cfg,new Date('2026-12-01T15:00:00Z')),true,'10am Eastern');
 assert.equal(isBusinessOpen(cfg,new Date('2026-12-02T03:00:00Z')),false,'10pm Eastern');
 assert.equal(inQuietHours(cfg,new Date('2026-12-02T03:00:00Z')),true);
 const next=nextSendTime(cfg,new Date('2026-12-02T03:00:00Z'));
 assert.equal(next.toISOString(),'2026-12-02T13:00:00.000Z','8am Eastern next morning');
});
test('templates fill known fields and drop unknown ones',()=>{
 assert.equal(render('Hi {{first_name}}, {{nope}}see you {{date}}.',{first_name:'Donna',date:'Friday'}),'Hi Donna, see you Friday.');
});

// ---------- Connection setup ----------
test('connect: validates, stores credentials encrypted, creates API key and calling app; owners only',async()=>{
 const c=makeClient();await c.signIn();
 const tw=fakeTwilio();globalThis.fetch=tw.fetch;
 assert.equal((await c.call('comms/connect','POST',{accountSid:'AC123',authToken:'x'})).status,400);
 const r=await c.call('comms/connect','POST',{accountSid:SID,authToken:TOKEN});
 assert.equal(r.status,200);assert.equal(r.body.account.name,'Garbage Gladiators');
 const stored=(await c.env.DB.prepare("SELECT value FROM settings WHERE key='phone_provider'").first()).value;
 assert.ok(!stored.includes(TOKEN)&&!stored.includes(SID),'credentials encrypted at rest');
 const st=(await c.call('comms/status')).body;
 assert.equal(st.connected,true);assert.match(st.accountSidHint,/^AC1111…1111$/);
 assert.ok(!JSON.stringify(st).includes(TOKEN),'status never returns the token');
 assert.ok(tw.state.calls.some(x=>x.url.endsWith('/Keys.json')),'API key created');
 assert.ok(tw.state.calls.some(x=>x.url.endsWith('/Applications.json')&&x.params.VoiceUrl==='https://jobfather.test/twilio/voice/outbound'));
 // A member without phone access can't see settings or connect.
 await c.call('users','POST',{username:'crew1',password:'crew-member-password',role:'member'});
 const m=makeClient();m.env.DB=c.env.DB;await m.signIn('crew1','crew-member-password');
 assert.equal((await m.call('comms/connect','POST',{accountSid:SID,authToken:TOKEN})).status,403);
 assert.equal((await m.call('comms/status')).body.webhooks,undefined);
 assert.equal((await m.call('comms/conversations')).status,403);
});
test('choosing a number configures its webhooks and reads texting registration',async()=>{
 const {c,tw}=await connected();
 const conf=tw.state.numberConfig[NUMBER_SID];
 assert.equal(conf.VoiceUrl,'https://jobfather.test/twilio/voice/incoming');
 assert.equal(conf.SmsUrl,'https://jobfather.test/twilio/sms/incoming');
 assert.equal(conf.StatusCallback,'https://jobfather.test/twilio/voice/status');
 assert.equal(conf.VoiceFallbackUrl,'https://jobfather.test/twilio/voice/fallback');
 const st=(await c.call('comms/status')).body;
 assert.equal(st.number,NUMBER);assert.equal(st.texting.ready,true);assert.equal(st.texting.registration.status,'approved');
 assert.equal(st.messagingServiceSid,'MG'+'3'.repeat(32));
 assert.equal((await c.call('comms/test','POST',{})).body.ok,true);
});
test('texting stays blocked until registration is approved (or confirmed by an owner)',async()=>{
 const {c,tw}=await connected({campaign:'PENDING'});
 const st=(await c.call('comms/status')).body;
 assert.equal(st.texting.ready,false);assert.match(st.texting.reason,/registration/);
 const r=await c.call('comms/messages','POST',{to:CALLER,body:'Hello'});
 assert.equal(r.status,400);assert.match(r.body.error,/registration/);
 assert.equal(tw.state.messages.length,0,'nothing sent');
 assert.equal((await c.call('comms/registration/confirm','POST',{confirm:'yes',note:'x'})).status,400);
 const ok=await c.call('comms/registration/confirm','POST',{confirm:'I confirm this number is registered for business texting',note:'Approved under reseller account, campaign C123'});
 assert.equal(ok.body.ready,true);
 assert.equal((await c.call('comms/messages','POST',{to:CALLER,body:'Hello'})).status,201);
});

// ---------- Webhook security ----------
test('webhooks require a valid Twilio signature; repeated bad signatures are throttled',async()=>{
 const {c,post}=await connected();
 assert.equal((await post('sms/incoming',{MessageSid:'SM1',From:CALLER,To:NUMBER,Body:'hi'},'',{sign:false})).status,403);
 const forged=await c.raw('/twilio/sms/incoming',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','X-Twilio-Signature':'AAAA'},body:'From=%2B15855550199&Body=hi'});
 assert.equal(forged.status,403);
 assert.equal((await post('sms/incoming',{MessageSid:'SM2',From:CALLER,To:NUMBER,Body:'hi'})).status,200);
 for(let i=0;i<30;i++)await post('voice/status',{CallSid:'CA'+i,CallStatus:'completed'},'',{sign:false});
 assert.equal((await post('voice/status',{CallSid:'CAx',CallStatus:'completed'},'',{sign:false})).status,429);
});

// ---------- Inbound calls ----------
test('inbound call rings browsers and forwarding numbers simultaneously, with greeting',async()=>{
 const {c,post}=await connected();
 const me=(await c.call('auth/me')).body;
 await c.call('comms/employees/'+me.id,'POST',{forward_phone:'585-555-0123'});
 await c.call('comms/config','POST',{section:'calls',values:{forwardNumbers:[{label:'Truck',number:'(585) 555-0144'}]}});
 const r=await post('voice/incoming',{CallSid:'CA100',From:CALLER,To:NUMBER,CallStatus:'ringing'});
 assert.equal(r.status,200);assert.match(r.type,/xml/);
 assert.match(r.text,/<Say[^>]*>Thanks for calling Garbage Gladiators/);
 assert.match(r.text,/<Dial timeout="20" answerOnBridge="true" action="https:\/\/jobfather.test\/twilio\/voice\/dial-complete\?step=0&amp;total=1/);
 assert.match(r.text,new RegExp('<Client><Identity>u_'+me.id+'</Identity></Client>'));
 assert.match(r.text,/<Number>\+15855550144<\/Number><Number>\+15855550123<\/Number>/);
 const conv=(await c.call('comms/conversations')).body[0];
 assert.equal(conv.phone,CALLER);assert.equal(conv.customer_id,null,'unknown caller becomes an unassigned lead');
});
test('sequential ringing tries browsers, then each number, then voicemail',async()=>{
 const {c,post}=await connected();
 await c.call('comms/config','POST',{section:'calls',values:{ringStrategy:'sequential',forwardNumbers:[{label:'A',number:'585-555-0144'},{label:'B',number:'585-555-0155'}]}});
 const r=await post('voice/incoming',{CallSid:'CA200',From:CALLER,To:NUMBER});
 assert.match(r.text,/total=3/);assert.match(r.text,/<Client>/);assert.doesNotMatch(r.text,/<Number>/);
 const callId=decodeURIComponent(/call=([^"&]+)/.exec(r.text)[1]);
 const s1=await post('voice/dial-complete',{CallSid:'CA200',DialCallStatus:'no-answer'},'step=0&total=3&call='+callId);
 assert.match(s1.text,/<Number>\+15855550144<\/Number><\/Dial>/);
 const s2=await post('voice/dial-complete',{CallSid:'CA200',DialCallStatus:'busy'},'step=1&total=3&call='+callId);
 assert.match(s2.text,/<Number>\+15855550155<\/Number><\/Dial>/);
 const s3=await post('voice/dial-complete',{CallSid:'CA200',DialCallStatus:'no-answer'},'step=2&total=3&call='+callId);
 assert.match(s3.text,/<Record[^>]*maxLength="120"/);
});
test('after hours goes to the after-hours greeting and voicemail; recording adds a disclosure',async()=>{
 const {c,post}=await connected();
 const days=Object.fromEntries(['sun','mon','tue','wed','thu','fri','sat'].map(d=>[d,{open:'08:00',close:'20:00',closed:true}]));
 await c.call('comms/config','POST',{section:'hours',values:{tz:'America/New_York',days}});
 const r=await post('voice/incoming',{CallSid:'CA300',From:CALLER,To:NUMBER});
 assert.match(r.text,/We are closed right now/);assert.match(r.text,/<Record /);assert.doesNotMatch(r.text,/<Dial/);
 const open=Object.fromEntries(Object.keys(days).map(d=>[d,{open:'00:00',close:'23:59',closed:false}]));
 await c.call('comms/config','POST',{section:'hours',values:{tz:'America/New_York',days:open}});
 await c.call('comms/config','POST',{section:'calls',values:{recording:true}});
 const r2=await post('voice/incoming',{CallSid:'CA301',From:CALLER,To:NUMBER});
 assert.match(r2.text,/may be recorded/);assert.match(r2.text,/record="record-from-answer-dual"/);
});
test('missed call → voicemail → missed-call text (once per caller), voicemail playback and transcription',async()=>{
 const {c,tw,post}=await connected();
 await c.call('comms/automations/missed_call','POST',{enabled:true,timing:{delayMinutes:0}});
 await c.call('comms/config','POST',{section:'calls',values:{transcription:true}});
 const r=await post('voice/incoming',{CallSid:'CA400',From:CALLER,To:NUMBER});
 const callId=decodeURIComponent(/call=([^"&]+)/.exec(r.text)[1]);
 const vm=await post('voice/dial-complete',{CallSid:'CA400',DialCallStatus:'no-answer'},'step=0&total=1&call='+callId);
 assert.match(vm.text,/transcribe="true"/);
 await post('voice/voicemail-done',{CallSid:'CA400',RecordingDuration:'14'},'call='+callId);
 await post('voice/recording',{CallSid:'CA400',RecordingSid:'RE'+'4'.repeat(32),RecordingDuration:'14',RecordingStatus:'completed'},'kind=voicemail');
 await post('voice/transcription',{CallSid:'CA400',RecordingSid:'RE'+'4'.repeat(32),TranscriptionText:'Hi I have a couch to remove',TranscriptionStatus:'completed'});
 await post('voice/status',{CallSid:'CA400',CallStatus:'completed',CallDuration:'40'});
 const vms=(await c.call('comms/calls?filter=voicemail')).body;
 assert.equal(vms.length,1);assert.equal(vms[0].transcription,'Hi I have a couch to remove');
 assert.equal(tw.state.messages.length,1,'missed-call text sent');
 assert.match(tw.state.messages[0].Body,/Sorry we missed your call/);assert.match(tw.state.messages[0].Body,/Reply STOP to opt out/,'first message carries opt-out');
 assert.equal(tw.state.messages[0].To,CALLER);assert.equal(tw.state.messages[0].MessagingServiceSid,'MG'+'3'.repeat(32));
 const audio=await c.raw('/api/comms/recording/'+vms[0].id);
 assert.equal(audio.status,200);assert.equal(audio.headers.get('Content-Type'),'audio/mpeg');
 const unread=(await c.call('comms/unread')).body;assert.equal(unread.voicemail,1);
 // Second missed call from the same caller soon after: no second text.
 await post('voice/incoming',{CallSid:'CA401',From:CALLER,To:NUMBER});
 await post('voice/status',{CallSid:'CA401',CallStatus:'completed',CallDuration:'3'});
 assert.equal(tw.state.messages.length,1,'de-duplicated');
 assert.equal((await c.call('comms/calls?filter=missed')).body.length,1);
});
test('answered calls are not missed; call recordings are manager-only',async()=>{
 const {c,tw,post}=await connected();
 await c.call('comms/automations/missed_call','POST',{enabled:true});
 const r=await post('voice/incoming',{CallSid:'CA500',From:CALLER,To:NUMBER});
 const callId=decodeURIComponent(/call=([^"&]+)/.exec(r.text)[1]);
 await post('voice/dial-complete',{CallSid:'CA500',DialCallStatus:'completed',To:'client:u_x'},'step=0&total=1&call='+callId);
 await post('voice/recording',{CallSid:'CA500',RecordingSid:'RE'+'5'.repeat(32),RecordingDuration:'60',RecordingStatus:'completed'},'kind=call');
 await post('voice/status',{CallSid:'CA500',CallStatus:'completed',CallDuration:'65'});
 const call=(await c.call('comms/calls')).body[0];
 assert.equal(call.outcome,'answered');assert.equal(call.answered_by,'browser');assert.equal(tw.state.messages.length,0);
 await c.call('users','POST',{username:'agent1',password:'agent-member-password',role:'member'});
 const agentId=(await c.call('users')).body.find(u=>u.username==='agent1').id;
 await c.call('comms/employees/'+agentId,'POST',{comm_access:'agent'});
 const a=makeClient();a.env.DB=c.env.DB;await a.signIn('agent1','agent-member-password');
 assert.equal((await a.raw('/api/comms/recording/'+call.id)).status,403);
 await c.call('comms/employees/'+agentId,'POST',{comm_access:'manager'});
 assert.equal((await a.raw('/api/comms/recording/'+call.id)).status,200);
});

// ---------- Outbound calls ----------
test('browser outbound calls use the business caller ID and enforce toll-fraud rules',async()=>{
 const {c,post}=await connected();
 const me=(await c.call('auth/me')).body;
 const ok=await post('voice/outbound',{CallSid:'CA600',From:'client:u_'+me.id,To:'585-555-0199'});
 assert.match(ok.text,/<Dial callerId="\+15855550100"/);assert.match(ok.text,/<Number>\+15855550199<\/Number>/);
 for(const bad of ['+19005551234','+18765551234','+442079460958']){
  const r=await post('voice/outbound',{CallSid:'CA6'+bad.slice(-4),From:'client:u_'+me.id,To:bad});
  assert.doesNotMatch(r.text,/<Dial/,bad);assert.match(r.text,/<Hangup\/>/);
 }
 const stranger=await post('voice/outbound',{CallSid:'CA699',From:'client:u_00000000-0000-0000-0000-000000000000',To:'585-555-0199'});
 assert.match(stranger.text,/not allowed/);
 const tok=await c.call('comms/token');assert.equal(tok.status,200);assert.equal(tok.body.identity,'u_'+me.id);
});
test('"call my cell first" rings the employee then the customer from the business number',async()=>{
 const {c,tw}=await connected();
 assert.equal((await c.call('comms/calls/bridge','POST',{to:CALLER})).status,400,'needs a cell number');
 const me=(await c.call('auth/me')).body;
 await c.call('comms/employees/'+me.id,'POST',{forward_phone:'585-555-0123'});
 const r=await c.call('comms/calls/bridge','POST',{to:CALLER});
 assert.equal(r.status,200);
 const call=tw.state.calls.find(x=>x.url.endsWith('/Calls.json'));
 assert.equal(call.params.To,'+15855550123');assert.equal(call.params.From,NUMBER);
 assert.match(call.params.Twiml,/<Dial callerId="\+15855550100"[^>]*><Number>\+15855550199<\/Number>/);
});

// ---------- Texts & identification ----------
test('inbound text: unknown number → lead; duplicate delivery ignored; later client auto-links',async()=>{
 const {c,post}=await connected();
 const p={MessageSid:'SM700',From:CALLER,To:NUMBER,Body:'Can you take a fridge?',NumMedia:'1',MediaUrl0:'https://api.twilio.com/2010-04-01/Accounts/'+SID+'/Messages/SM700/Media/ME1',MediaContentType0:'image/jpeg'};
 await post('sms/incoming',p);await post('sms/incoming',p);
 let convs=(await c.call('comms/conversations')).body;
 assert.equal(convs.length,1);assert.equal(convs[0].unread,1);assert.equal(convs[0].customer_id,null);
 const detail=(await c.call('comms/conversations/'+convs[0].id)).body;
 assert.equal(detail.timeline.filter(t=>t.type==='message').length,1,'no duplicate message');
 assert.equal(detail.timeline[0].numMedia,1);
 assert.equal((await c.call('customers')).body.length,0,'no client created automatically');
 const cust=(await c.call('customers','POST',{name:'Donna Milazzo',phone:'585.555.0199'})).body.id;
 convs=(await c.call('comms/conversations')).body;
 assert.equal(convs[0].customer_id,cust,'linked when a client with that number is added');
 assert.equal((await c.call('comms/lookup?phone=(585)%20555-0199')).body.customer.name,'Donna Milazzo');
 await c.call('customers','POST',{name:'Donna M (dup)',phone:'+1 585 555 0199'});
 assert.equal((await c.call('comms/conversations/'+convs[0].id)).body.possibleDuplicates.length,2,'possible duplicate clients flagged');
});
test('outbound text: sends from the business line, delivery status updates, failures explained',async()=>{
 const {c,tw,post}=await connected();
 const r=await c.call('comms/messages','POST',{to:'585-555-0199',body:'Hi Donna, we can be there at 2.'});
 assert.equal(r.status,201);
 assert.equal(tw.state.messages[0].To,CALLER);assert.equal(tw.state.messages[0].StatusCallback,'https://jobfather.test/twilio/sms/status');
 assert.doesNotMatch(tw.state.messages[0].Body,/STOP/,'typed replies are sent as written');
 const sid=tw.state.messages[0].sid;
 await post('sms/status',{MessageSid:sid,MessageStatus:'delivered'});
 let d=(await c.call('comms/conversations/'+r.body.conversationId)).body;
 assert.equal(d.timeline.find(t=>t.type==='message').status,'delivered');
 await c.call('comms/messages','POST',{to:CALLER,body:'Second'});
 await post('sms/status',{MessageSid:tw.state.messages[1].sid,MessageStatus:'undelivered',ErrorCode:'30007'});
 const log=(await c.call('comms/outbox')).body.find(o=>o.body==='Second');
 assert.equal(log.status,'failed');assert.match(log.reason,/spam/);
});
test('STOP opts out (queued texts cancelled, further texts blocked); START opts back in',async()=>{
 const {c,tw,post}=await connected();
 await post('sms/incoming',{MessageSid:'SM800',From:CALLER,To:NUMBER,Body:'Stop'});
 const r=await c.call('comms/messages','POST',{to:CALLER,body:'Are you there?'});
 assert.equal(r.status,400);assert.match(r.body.error,/Opted out/);
 assert.equal(tw.state.messages.length,0);
 await post('sms/incoming',{MessageSid:'SM801',From:CALLER,To:NUMBER,Body:'START'});
 assert.equal((await c.call('comms/messages','POST',{to:CALLER,body:'Welcome back'})).status,201);
});
test('daily caps and international texting limits are enforced',async()=>{
 const {c,tw}=await connected();
 await c.call('comms/config','POST',{section:'messaging',values:{maxPerContactPerDay:2}});
 assert.equal((await c.call('comms/messages','POST',{to:CALLER,body:'1'})).status,201);
 assert.equal((await c.call('comms/messages','POST',{to:CALLER,body:'2'})).status,201);
 const third=await c.call('comms/messages','POST',{to:CALLER,body:'3'});
 assert.equal(third.status,400);assert.match(third.body.error,/limit/);
 const intl=await c.call('comms/messages','POST',{to:'+442079460958',body:'hi'});
 assert.equal(intl.status,400);assert.match(intl.body.error,/International/);
 assert.equal(tw.state.messages.length,2);
});

// ---------- Automations ----------
async function bookedJob(c,{phone='585-555-0199',start=new Date(Date.now()+2*86400000)}={}){
 const cust=(await c.call('customers','POST',{name:'Donna Milazzo',phone})).body.id;
 const job=(await c.call('jobs','POST',{customer_id:cust,title:'Garage cleanout',scheduled_start:start.toISOString(),scheduled_end:new Date(start.getTime()+7200000).toISOString()})).body.id;
 return {cust,job};
}
test('appointment confirmation and reschedule notices fire once per change',async()=>{
 const {c,tw}=await connected();
 await c.call('comms/automations/appointment_confirmation','POST',{enabled:true});
 await c.call('comms/automations/appointment_rescheduled','POST',{enabled:true});
 const {job}=await bookedJob(c);
 assert.equal(tw.state.messages.length,1);assert.match(tw.state.messages[0].Body,/^Hi Donna, your Garbage Gladiators appointment is confirmed for /);
 await c.call('jobs/'+job,'PATCH',{title:'Garage cleanout — full'});
 assert.equal(tw.state.messages.length,1,'unrelated edits send nothing');
 await c.call('jobs/'+job,'PATCH',{scheduled_start:new Date(Date.now()+3*86400000).toISOString(),scheduled_end:new Date(Date.now()+3*86400000+3600000).toISOString()});
 assert.equal(tw.state.messages.length,2);assert.match(tw.state.messages[1].Body,/has been moved to/);
 await runCron(c);
 assert.equal(tw.state.messages.length,2,'cron re-run does not duplicate');
});
test('disabled automations send nothing; customer exceptions are honored',async()=>{
 const {c,tw}=await connected();
 const {cust}=await bookedJob(c);
 assert.equal(tw.state.messages.length,0,'off by default');
 await c.call('comms/automations/appointment_confirmation','POST',{enabled:true});
 await c.call('comms/exceptions','POST',{customerId:cust,automationKey:'appointment_confirmation',excluded:true});
 await c.call('jobs','POST',{customer_id:cust,title:'Second visit',scheduled_start:new Date(Date.now()+5*86400000).toISOString()});
 assert.equal(tw.state.messages.length,0);
 const log=(await c.call('comms/outbox?automation=appointment_confirmation')).body;
 assert.equal(log[0].status,'skipped');assert.match(log[0].reason,/excluded/);
});
test('quiet hours hold automated texts until morning; typed replies still go out',async()=>{
 const {c,tw}=await connected();
 await c.call('comms/config','POST',{section:'messaging',values:{quietStart:'00:00',quietEnd:'23:59'}});
 await c.call('comms/automations/appointment_confirmation','POST',{enabled:true});
 await bookedJob(c);
 assert.equal(tw.state.messages.length,0);
 const log=(await c.call('comms/outbox')).body[0];assert.equal(log.status,'queued');assert.match(log.reason,/quiet hours/);
 assert.equal((await c.call('comms/messages','POST',{to:CALLER,body:'Typed reply'})).status,201);
});
test('marketing automations require marketing consent; website consent counts',async()=>{
 const {c,tw}=await connected();
 await c.call('comms/automations/review_request','POST',{enabled:true,timing:{afterHours:0}});
 const {job}=await bookedJob(c);
 await c.call('jobs/'+job,'PATCH',{status:'completed'});
 await runCron(c);
 assert.equal(tw.state.messages.length,0);
 assert.match((await c.call('comms/outbox?automation=review_request')).body[0].reason,/marketing consent/);
 const r=await c.call('comms/consent','POST',{phone:CALLER,marketing:'opted_in',source:'verbal on site visit'});
 assert.equal(r.body.marketing,'opted_in');
 const {job:job2}=await bookedJob(c,{start:new Date(Date.now()+86400000)});
 await c.call('jobs/'+job2,'PATCH',{status:'completed'});
 await runCron(c);
 assert.equal(tw.state.messages.length,1);assert.match(tw.state.messages[0].Body,/review/);assert.match(tw.state.messages[0].Body,/STOP/);
});
test('invoice delivery and reminders, payment confirmation, quote follow-ups (capped)',async()=>{
 const {c,tw}=await connected();
 for(const k of ['invoice_delivery','invoice_reminder','payment_confirmation','quote_delivery','quote_followup'])await c.call('comms/automations/'+k,'POST',{enabled:true,...(k==='invoice_reminder'?{timing:{afterDays:0,repeatDays:1,maxRepeats:2}}:{}),...(k==='quote_followup'?{timing:{afterDays:0,repeatDays:1,maxRepeats:1}}:{})});
 const cust=(await c.call('customers','POST',{name:'Marcus Bell',phone:'585-555-0177'})).body.id;
 const q=(await c.call('quotes','POST',{customer_id:cust,total_cents:40000})).body.id;
 await c.call('quotes/'+q,'PATCH',{status:'sent'});
 assert.match(tw.state.messages.at(-1).Body,/quote #\w+ is \$400\.00/);
 await runCron(c);await runCron(c);
 assert.equal(tw.state.messages.filter(m=>/checking in on your/.test(m.Body)).length,1,'follow-up capped at 1');
 await c.call('quotes/'+q,'PATCH',{status:'approved'});
 const job=(await c.call('workflows/quote-to-job','POST',{id:q,title:'Basement'})).body.id;
 await c.call('jobs/'+encodeURIComponent(job),'PATCH',{status:'completed'});
 const inv=(await c.call('workflows/job-to-invoice','POST',{id:job})).body.id;
 await c.call('invoices/'+encodeURIComponent(inv),'PATCH',{status:'sent'});
 assert.match(tw.state.messages.at(-1).Body,/invoice #\w+ for \$400\.00 is ready\. Reply here for payment options/);
 await runCron(c);
 assert.equal(tw.state.messages.filter(m=>/friendly reminder/.test(m.Body)).length,1);
 await c.call('workflows/record-payment','POST',{id:inv,amount_cents:40000,provider:'cash',key:'cash-key-0001'});
 assert.match(tw.state.messages.at(-1).Body,/received your payment of \$400\.00/);
 await runCron(c);
 assert.equal(tw.state.messages.filter(m=>/friendly reminder/.test(m.Body)).length,1,'no reminders once paid');
});
test('on-my-way button sends once per job per day',async()=>{
 const {c,tw}=await connected();
 const {job}=await bookedJob(c);
 assert.equal((await c.call('comms/on-my-way','POST',{jobId:job,eta:20})).status,200);
 assert.match(tw.state.messages[0].Body,/about 20 minutes/);
 assert.equal((await c.call('comms/on-my-way','POST',{jobId:job,eta:20})).status,409);
});
test('budget limit pauses automations but not typed messages',async()=>{
 const {c,tw}=await connected();
 await c.call('comms/config','POST',{section:'budget',values:{hardStopAutomationsDollars:1}});
 await c.call('comms/automations/appointment_confirmation','POST',{enabled:true});
 await bookedJob(c);
 assert.equal(tw.state.messages.length,0);
 assert.match((await c.call('comms/outbox')).body[0].reason,/paused/);
 assert.equal((await c.call('comms/messages','POST',{to:CALLER,body:'typed'})).status,201);
});

// ---------- Reliability ----------
test('failed webhook processing is logged and recovered by the scheduled job',async()=>{
 const {c,post}=await connected();
 const prepare=c.env.DB.prepare.bind(c.env.DB);let broken=true;
 c.env.DB.prepare=sql=>{if(broken&&sql.startsWith('INSERT OR IGNORE INTO comm_messages'))throw new Error('D1 temporarily unavailable');return prepare(sql);};
 const r=await post('sms/incoming',{MessageSid:'SM900',From:CALLER,To:NUMBER,Body:'hello?'});
 assert.equal(r.status,200,'Twilio gets a valid reply even when processing fails');
 assert.equal((await c.call('comms/webhooks/failed')).body.length,1);
 broken=false;
 await runCron(c);
 assert.equal((await c.call('comms/webhooks/failed')).body.length,0);
 const conv=(await c.call('comms/conversations')).body[0];
 assert.equal((await c.call('comms/conversations/'+conv.id)).body.timeline.filter(t=>t.type==='message').length,1);
});
test('voice webhook failure still answers the caller (voicemail fallback)',async()=>{
 const {c,post}=await connected();
 const prepare=c.env.DB.prepare.bind(c.env.DB);
 c.env.DB.prepare=sql=>{if(sql.includes('INTO comm_calls'))throw new Error('boom');return prepare(sql);};
 const r=await post('voice/incoming',{CallSid:'CA950',From:CALLER,To:NUMBER});
 assert.equal(r.status,200);assert.match(r.text,/<Record/);
});
test('transient provider errors retry; permanent ones are logged',async()=>{
 const {c,tw}=await connected();
 await c.call('comms/automations/appointment_confirmation','POST',{enabled:true});
 tw.state.failNextMessage={status:503,body:{message:'Service unavailable'}};
 await bookedJob(c);
 let log=(await c.call('comms/outbox')).body[0];assert.equal(log.status,'queued');assert.match(log.reason,/Retrying/);
 await c.env.DB.prepare("UPDATE comm_outbox SET scheduled_at=datetime('now','-1 minute')").run();
 await runCron(c);
 log=(await c.call('comms/outbox')).body[0];assert.equal(log.status,'sent');
 tw.state.failNextMessage={status:400,body:{message:'Invalid To number',code:21211}};
 const r=await c.call('comms/messages','POST',{to:'585-555-0166',body:'x'});
 assert.equal(r.status,400);assert.match(r.body.error,/Invalid To number/);
});

// ---------- Usage, retention, settings ----------
test('usage report separates estimate from actual Twilio charges; spending alert trigger is created',async()=>{
 const {c,tw,post}=await connected();
 await post('voice/incoming',{CallSid:'CA1000',From:CALLER,To:NUMBER});
 await post('voice/status',{CallSid:'CA1000',CallStatus:'completed',CallDuration:'125'});
 await c.call('comms/messages','POST',{to:CALLER,body:'hi'});
 await c.call('comms/config','POST',{section:'budget',values:{monthlyAlertDollars:20}});
 assert.equal(tw.state.triggers.at(-1).TriggerValue,'20');assert.equal(tw.state.triggers.at(-1).CallbackUrl,'https://jobfather.test/twilio/usage-alert');
 const u=(await c.call('comms/usage')).body;
 assert.equal(u.usage.inboundMinutes,3);assert.equal(u.usage.smsSegments,1);
 assert.equal(u.actual.totalDollars,3.21);assert.ok(u.estimate.totalDollars>0);
 assert.match(u.disclaimer,/cannot prevent Twilio from charging/);
 await post('usage-alert',{UsageTriggerSid:tw.state.triggers.at(-1).sid,CurrentValue:'21.50',TriggerValue:'20',DateFired:'2026-11-26'});
 assert.ok((await c.call('comms/usage')).body.alerts.some(a=>/Twilio sent a spending alert/.test(a)));
});
test('retention deletes expired recordings at the provider',async()=>{
 const {c,tw,post}=await connected();
 await post('voice/incoming',{CallSid:'CA1100',From:CALLER,To:NUMBER});
 await post('voice/recording',{CallSid:'CA1100',RecordingSid:'RE'+'9'.repeat(32),RecordingDuration:'10',RecordingStatus:'completed'},'kind=voicemail');
 await c.env.DB.prepare("UPDATE comm_calls SET started_at=datetime('now','-400 days')").run();
 const r=await c.call('comms/retention/run','POST',{});
 assert.equal(r.body.recordings,1);assert.deepEqual(tw.state.deletedRecordings,['RE'+'9'.repeat(32)]);
});
test('settings validation, AI receptionist stays off, number can change without redeploy',async()=>{
 const {c,tw}=await connected({numbers:[{sid:NUMBER_SID,phone_number:NUMBER},{sid:'PN'+'8'.repeat(32),phone_number:'+15855550888'}]});
 assert.equal((await c.call('comms/config','POST',{section:'calls',values:{ringTimeout:2}})).status,400);
 assert.equal((await c.call('comms/config','POST',{section:'calls',values:{forwardNumbers:[{number:NUMBER}]}})).status,400,'no forwarding loop');
 assert.equal((await c.call('comms/config','POST',{section:'messaging',values:{optOutFooter:'Bye'}})).status,400);
 const ai=await c.call('comms/config','POST',{section:'ai',values:{enabled:true}});
 assert.equal(ai.status,400);assert.match(ai.body.error,/explicit approval/);
 assert.equal((await c.call('comms/number','POST',{numberSid:'PN'+'8'.repeat(32)})).body.number,'+15855550888');
 assert.equal(tw.state.numberConfig['PN'+'8'.repeat(32)].VoiceUrl,'https://jobfather.test/twilio/voice/incoming');
 assert.equal((await c.call('comms/status')).body.number,'+15855550888');
});
test('disconnect removes credentials and releases the number',async()=>{
 const {c,tw}=await connected();
 assert.equal((await c.call('comms/disconnect','POST',{})).status,200);
 assert.equal(tw.state.numberConfig[NUMBER_SID].VoiceUrl,'');
 assert.equal((await c.call('comms/status')).body.connected,false);
 assert.equal((await postWebhook(c,'sms/incoming',{MessageSid:'SMz',From:CALLER,Body:'x'})).status,403,'webhooks rejected once disconnected');
});
test('AI intake helper creates a request without duplicating clients',async()=>{
 const c=makeClient();await c.signIn();
 const cust=(await c.call('customers','POST',{name:'Amy Santini',phone:'585-555-0123'})).body.id;
 const r=await createRequestFromIntake(c.env,{phone:'(585) 555-0123',name:'Amy',address:'14 Elm St',items:'couch, treadmill',preferredDate:'Friday'});
 assert.equal(r.customerId,cust);
 assert.equal((await c.call('customers')).body.length,1);
 const req=(await c.call('requests/'+r.requestId)).body;assert.match(req.description,/couch, treadmill/);assert.equal(req.source,'phone');
});
test('website form texting consent is recorded for the phone line',async()=>{
 const {c}=await connected();
 const key=(await c.call('integrations/website')).body.key;
 await c.raw('/intake/website',{method:'POST',headers:{'Content-Type':'application/json','X-Intake-Key':key},body:JSON.stringify({entry_id:'1',form_id:'1',fields:[{type:'name',label:'Name',value:'Bibi B'},{type:'phone',label:'Phone',value:'585-555-0188'},{type:'textarea',label:'Describe',value:'Hot tub'},{type:'consent',label:'Consent',value:'I agree'}]})});
 const conv=(await c.call('comms/conversations','POST',{phone:'585-555-0188'})).body.id;
 const d=(await c.call('comms/conversations/'+conv)).body;
 assert.equal(d.consent.marketing,'opted_in');assert.equal(d.consent.transactional,'opted_in');assert.match(d.consent.source,/website form/);
});
