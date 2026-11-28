import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {makeClient} from './helpers.js';
import {setSecret} from '../src/settings.js';
import {syncReplies,stripQuoted} from '../src/inbox.js';

const realFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=realFetch;});
const G={clientId:'1-x.apps.googleusercontent.com',clientSecret:'s',email:'office@garbagegladiators.org',tokens:{accessToken:'at',refreshToken:'rt',expiresAt:Date.now()+3600000}};
const enc=s=>Buffer.from(s).toString('base64').replace(/\+/g,'-').replace(/\//g,'_');
function fakeGmail(){
 const state={history:'100',messages:{},added:[],sent:[]};
 const msg=(id,{from,subject,body,thread,labels=['INBOX'],messageId})=>{state.messages[id]={id,threadId:thread,labelIds:labels,internalDate:String(Date.now()),snippet:body.slice(0,50),payload:{mimeType:'multipart/alternative',headers:[{name:'From',value:from},{name:'Subject',value:subject},{name:'Message-ID',value:messageId||'<'+id+'@mail.test>'}],parts:[{mimeType:'text/plain',body:{data:enc(body)}}]}};state.added.push(id);};
 globalThis.fetch=async(url,init={})=>{const u=new URL(String(url));
  if(!u.hostname.includes('gmail'))return realFetch(url,init);
  const p=u.pathname.replace('/gmail/v1/users/me/','');
  if(p==='profile')return Response.json({historyId:state.history});
  if(p==='history'){const ids=state.added.splice(0);return Response.json({historyId:String(Number(state.history)+1),history:ids.map(id=>({messagesAdded:[{message:{id}}]}))});}
  if(p.startsWith('messages/send')){const body=JSON.parse(init.body);state.sent.push(body);return Response.json({id:'sent'+state.sent.length,threadId:body.threadId||'thr-new-'+state.sent.length});}
  if(p.startsWith('messages/')){const m=state.messages[decodeURIComponent(p.slice(9))];return m?Response.json(m):Response.json({error:{message:'not found'}},{status:404});}
  return Response.json({error:{message:'unexpected '+p}},{status:400});};
 return {state,msg};
}

test('client email replies: opt-in, only known clients kept, thread matching, reply in the same thread',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',{...G,scope:'https://www.googleapis.com/auth/gmail.send'});
 assert.deepEqual(await syncReplies(c.env),{skipped:true},'nothing read without permission');
 assert.equal((await c.call('inbox')).body.enabled,false);
 await setSecret(c.env,'google_calendar',{...G,scope:'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly'});
 const g=fakeGmail();
 assert.deepEqual(await syncReplies(c.env),{started:true},'first run starts from now');
 const jane=(await c.call('customers','POST',{name:'Jane Smith',email:'jane@example.com'})).body.id;
 await c.call('customers','POST',{name:'Bob',email:'Bob@Example.com'});
 assert.equal((await c.call('customers/'+jane+'/email','POST',{subject:'Your quote',body:'Hi Jane'})).status,201);
 const thread=g.state.sent[0]?(await c.env.DB.prepare("SELECT thread_id FROM email_log WHERE customer_id=?").bind(jane).first()).thread_id:null;
 assert.ok(thread,'sent email remembers its Gmail thread');
 g.msg('m1',{from:'"Jane S" <jane.other@personal.test>',subject:'Re: Your quote',body:'Looks good, Tuesday works.\n\nOn Mon, Nov 30 Garbage Gladiators wrote:\n> Hi Jane',thread});
 g.msg('m2',{from:'Bob <bob@example.com>',subject:'Question',body:'Do you take mattresses?',thread:'t-bob'});
 g.msg('m3',{from:'spam@stranger.test',subject:'Buy now',body:'Deals',thread:'t-x'});
 g.msg('m4',{from:'office@garbagegladiators.org',subject:'Re: Your quote',body:'our own copy',thread,labels:['SENT']});
 const r=await syncReplies(c.env);
 assert.equal(r.saved,2);
 const ib=(await c.call('inbox')).body;
 assert.equal(ib.unread,2);
 const fromJane=ib.items.find(x=>x.customer_id===jane);
 assert.equal(fromJane.body,'Looks good, Tuesday works.','quoted text removed');
 assert.ok(!JSON.stringify(ib.items).includes('stranger'),'mail from non-clients is never stored');
 assert.ok((await c.call('notifications')).body.items.some(n=>/Email from Jane Smith/.test(n.title)));
 assert.equal((await c.call('insights/dashboard')).body.emailsUnread,2);
 // Reply in the same thread.
 assert.equal((await c.call('inbox/'+fromJane.id+'/reply','POST',{body:'Great, see you Tuesday!'})).status,201);
 const sent=g.state.sent.at(-1);
 assert.equal(sent.threadId,thread);
 const mime=Buffer.from(sent.raw.replace(/-/g,'+').replace(/_/g,'/'),'base64').toString('utf8');
 assert.match(mime,/^In-Reply-To: <m1@mail\.test>/m);assert.match(mime,/^Subject: Re: Your quote/m);
 assert.equal((await c.call('inbox?unread=1')).body.items.length,1,'replied email marked read');
 assert.deepEqual((await c.call('customers/'+jane+'/emails')).body.map(e=>e.direction).sort(),['in','out','out']);
 // Running again doesn't duplicate.
 g.msg('m1',{from:'jane@example.com',subject:'dup',body:'dup',thread});
 assert.equal((await syncReplies(c.env)).saved,0);
});

test('a large batch of non-client mail can’t stall the sync',async()=>{
 const c=makeClient();await c.signIn();
 await setSecret(c.env,'google_calendar',{...G,scope:'https://www.googleapis.com/auth/gmail.readonly'});
 const g=fakeGmail();await syncReplies(c.env);
 await c.call('customers','POST',{name:'Ann',email:'ann@example.com'});
 for(let i=0;i<20;i++)g.msg('n'+i,{from:'news'+i+'@list.test',subject:'Newsletter',body:'x',thread:'tn'+i});
 g.msg('ann1',{from:'ann@example.com',subject:'Pickup?',body:'Can you come Friday?',thread:'ta'});
 const ids=[...g.state.added];
 // Gmail keeps returning the same history until we move past it.
 let total=0;for(let run=0;run<4;run++){g.state.added=[...ids];total+=(await syncReplies(c.env)).saved;}
 assert.equal(total,1,'the client email arrives after the newsletters are skipped');
});

test('quoted-reply stripping and access rules',async()=>{
 assert.equal(stripQuoted('Yes please\r\n\r\nOn Tue, Dec 1, 2026 at 9:00 AM Office <o@x.com> wrote:\r\n> earlier'),'Yes please');
 assert.equal(stripQuoted('Line one\n> quoted\nLine two'),'Line one\nLine two');
 const c=makeClient();await c.signIn();
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 assert.equal((await cc.call('inbox')).status,403);
 await setSecret(c.env,'google_calendar',{...G,scope:'https://www.googleapis.com/auth/gmail.send'});
 const start=await c.raw('/oauth/google/start?replies=1');
 assert.equal(start.status,302);assert.match(decodeURIComponent(start.headers.get('location')),/gmail\.readonly/);
 assert.doesNotMatch(decodeURIComponent((await c.raw('/oauth/google/start')).headers.get('location')),/gmail\.readonly/,'only asked for when turned on');
});
