// Test support for the phone system: an in-memory fake of the Twilio REST API and signed webhook posting.
import {makeClient} from './helpers.js';
import {signature} from '../src/comms/twilio.js';

export const SID='AC'+'1'.repeat(32),TOKEN='a'.repeat(32),NUMBER='+15855550100',NUMBER_SID='PN'+'2'.repeat(32);
const realFetch=globalThis.fetch;
export function restoreFetch(){globalThis.fetch=realFetch;}

export function fakeTwilio({campaign='VERIFIED',numbers=[{sid:NUMBER_SID,phone_number:NUMBER}]}={}){
 const state={calls:[],messages:[],numberConfig:{},keys:0,apps:0,triggers:[],deletedRecordings:[],campaign,failNextMessage:null};
 let seq=0;
 const fetch=async(url,init={})=>{
  url=String(url);const method=init.method||'GET';
  const params=init.body?Object.fromEntries(new URLSearchParams(init.body)):{};
  const all=init.body?[...new URLSearchParams(init.body)]:[];
  state.calls.push({method,url,params});
  if(!String(init.headers?.Authorization||'').startsWith('Basic '+btoa(SID+':'+TOKEN)))return Response.json({message:'Authenticate',code:20003},{status:401});
  let m;
  if(url.endsWith('/Accounts/'+SID+'.json'))return Response.json({friendly_name:'Garbage Gladiators',status:'active',type:'Full'});
  if(url.endsWith('/Keys.json')&&method==='POST')return Response.json({sid:'SK'+String(++state.keys).padStart(32,'0'),secret:'s'.repeat(32)});
  if(/\/Keys\/SK/.test(url)&&method==='DELETE')return new Response(null,{status:204});
  if(url.endsWith('/Applications.json')&&method==='POST')return Response.json({sid:'AP'+String(++state.apps).padStart(32,'0')});
  if((m=/\/Applications\/(AP\w+)\.json$/.exec(url)))return method==='DELETE'?new Response(null,{status:204}):Response.json({sid:m[1]});
  if(url.includes('/IncomingPhoneNumbers.json'))return Response.json({incoming_phone_numbers:numbers.map(n=>({...n,friendly_name:n.phone_number,capabilities:{voice:true,sms:true,mms:true}}))});
  if((m=/\/IncomingPhoneNumbers\/(PN\w+)\.json$/.exec(url))){state.numberConfig[m[1]]=params;return Response.json({sid:m[1]});}
  if(url.startsWith('https://messaging.twilio.com/v1/Services?'))return Response.json({services:[{sid:'MG'+'3'.repeat(32),friendly_name:'Low volume mixed'}]});
  if(/\/Services\/MG\w+\/PhoneNumbers/.test(url))return Response.json({phone_numbers:numbers.map(n=>({sid:n.sid,phone_number:n.phone_number}))});
  if(/\/Compliance\/Usa2p/.test(url))return Response.json({compliance:state.campaign?[{campaign_status:state.campaign}]:[]});
  if(url.endsWith('/Messages.json')){
   if(state.failNextMessage){const f=state.failNextMessage;state.failNextMessage=null;return Response.json(f.body,{status:f.status});}
   const sid='SM'+String(++seq).padStart(32,'0');state.messages.push({sid,...params,media:all.filter(([k])=>k==='MediaUrl').map(([,v])=>v)});
   return Response.json({sid,status:'queued',num_segments:'1'});
  }
  if(url.endsWith('/Calls.json'))return Response.json({sid:'CA'+String(++seq).padStart(32,'0'),status:'queued'});
  if((m=/\/Recordings\/(RE\w+)\.mp3$/.exec(url)))return new Response(new Uint8Array([73,68,51,4]),{headers:{'Content-Type':'audio/mpeg'}});
  if((m=/\/Recordings\/(RE\w+)\.json$/.exec(url))&&method==='DELETE'){state.deletedRecordings.push(m[1]);return new Response(null,{status:204});}
  if(url.includes('/Usage/Records/ThisMonth.json'))return Response.json({usage_records:[{category:'totalprice',count:'1',usage:'3.21',usage_unit:'usd',price:'3.21'},{category:'sms',count:'40',usage:'40',price:'0.33'},{category:'calls',count:'12',usage:'55',price:'0.62'}]});
  if(url.includes('/Usage/Records/Monthly.json'))return Response.json({usage_records:[{start_date:new Date().toISOString().slice(0,10),price:'3.21'}]});
  if(url.endsWith('/Usage/Triggers.json')){const sid='UT'+String(++seq).padStart(32,'0');state.triggers.push({sid,...params});return Response.json({sid});}
  if(/\/Usage\/Triggers\/UT/.test(url))return new Response(null,{status:204});
  return Response.json({message:'Not found in fake: '+method+' '+url},{status:404});
 };
 return {state,fetch};
}

// A signed-in owner with Twilio connected and the number selected.
export async function connected(opts={}){
 const c=makeClient();await c.signIn();
 const tw=fakeTwilio(opts);globalThis.fetch=tw.fetch;
 const r=await c.call('comms/connect','POST',{accountSid:SID,authToken:TOKEN});
 if(r.status!==200)throw new Error('connect failed '+JSON.stringify(r.body));
 const n=await c.call('comms/number','POST',{numberSid:NUMBER_SID});
 if(n.status!==200)throw new Error('number failed '+JSON.stringify(n.body));
 // Open all day so tests don't depend on the clock, unless a test changes it.
 const days=Object.fromEntries(['sun','mon','tue','wed','thu','fri','sat'].map(d=>[d,{open:'00:00',close:'23:59',closed:false}]));
 await c.call('comms/config','POST',{section:'hours',values:{tz:'America/New_York',days}});
 await c.call('comms/config','POST',{section:'messaging',values:{quietStart:'00:00',quietEnd:'00:00'}});
 return {c,tw,post:(path,params,query='',{sign=true}={})=>postWebhook(c,path,params,query,{sign})};
}
export async function postWebhook(c,path,params,query='',{sign=true}={}){
 const url='https://jobfather.test/twilio/'+path+(query?'?'+query:'');
 const headers={'Content-Type':'application/x-www-form-urlencoded'};
 if(sign)headers['X-Twilio-Signature']=await signature(TOKEN,url,params);
 const res=await c.raw('/twilio/'+path+(query?'?'+query:''),{method:'POST',headers,body:new URLSearchParams(params).toString()});
 return {status:res.status,text:await res.text(),type:res.headers.get('Content-Type')};
}
