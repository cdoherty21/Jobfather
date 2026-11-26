// Usage & cost: Jobfather's own ESTIMATE from its call/text logs × a configurable price list, alongside the
// ACTUAL charges Twilio reports. Estimates can differ from Twilio's bill (carrier fees, taxes, rounding,
// usage outside Jobfather). App-level limits reduce spending but cannot stop Twilio from charging for usage.
import {getConfig,getCreds} from './core.js';
import * as provider from './twilio.js';

const monthStart=(d=new Date())=>d.toISOString().slice(0,7)+'-01 00:00:00';
const nextMonth=m=>{const [y,mo]=m.split('-').map(Number);return (mo===12?(y+1)+'-01':y+'-'+String(mo+1).padStart(2,'0'))+'-01 00:00:00';};

export async function monthUsage(env,month=new Date().toISOString().slice(0,7)){
 const from=month+'-01 00:00:00',to=nextMonth(month);
 const r=(await env.DB.batch([
  env.DB.prepare("SELECT coalesce(sum((duration+59)/60),0) n FROM comm_calls WHERE direction='in' AND started_at>=? AND started_at<?").bind(from,to),
  env.DB.prepare("SELECT coalesce(sum((duration+59)/60),0) n FROM comm_calls WHERE direction='out' AND leg IN ('client','pstn') AND started_at>=? AND started_at<?").bind(from,to),
  env.DB.prepare("SELECT coalesce(sum((duration+59)/60),0) n FROM comm_calls WHERE direction='out' AND leg='bridge' AND started_at>=? AND started_at<?").bind(from,to),
  env.DB.prepare("SELECT coalesce(sum((duration+59)/60),0) n FROM comm_calls WHERE ((direction='out' AND leg='client') OR (direction='in' AND answered_by='browser')) AND started_at>=? AND started_at<?").bind(from,to),
  env.DB.prepare("SELECT coalesce(sum(CASE WHEN num_media=0 THEN coalesce(segments,1) ELSE 0 END),0) sms,coalesce(sum(CASE WHEN num_media>0 THEN 1 ELSE 0 END),0) mms FROM comm_messages WHERE created_at>=? AND created_at<?").bind(from,to),
  env.DB.prepare("SELECT coalesce(sum((coalesce(recording_duration,0)+59)/60),0) n FROM comm_calls WHERE recording_sid IS NOT NULL AND started_at>=? AND started_at<?").bind(from,to),
  env.DB.prepare("SELECT coalesce(sum((coalesce(recording_duration,0)+59)/60),0) n FROM comm_calls WHERE transcription_status IS NOT NULL AND started_at>=? AND started_at<?").bind(from,to),
 ])).map(x=>x.results[0]);
 return {month,inboundMinutes:r[0].n,outboundMinutes:r[1].n,bridgeMinutes:r[2].n,browserMinutes:r[3].n,smsSegments:r[4].sms,mmsMessages:r[4].mms,recordingMinutes:r[5].n,transcriptionMinutes:r[6].n};
}
export function estimate(u,prices,{includeFixed=true}={}){
 const lines=[
  ['Incoming call minutes',u.inboundMinutes*prices.voiceInboundPerMin],
  ['Outgoing call minutes',(u.outboundMinutes+u.bridgeMinutes*2)*prices.voiceOutboundPerMin],
  ['Browser calling minutes',u.browserMinutes*prices.browserPerMin],
  ['Text segments (incl. carrier fees)',u.smsSegments*(prices.smsPerSegment+prices.smsCarrierFee)],
  ['Picture messages (incl. carrier fees)',u.mmsMessages*(prices.mmsPerMessage+prices.mmsCarrierFee)],
  ['Call recording',u.recordingMinutes*prices.recordingPerMin],
  ['Voicemail transcription',u.transcriptionMinutes*prices.transcriptionPerMin],
  ...(includeFixed?[['Phone number (monthly)',prices.numberPerMonth],['Texting campaign (monthly)',prices.campaignPerMonth]]:[]),
 ].map(([label,dollars])=>({label,dollars:Math.round(dollars*100)/100}));
 return {lines,totalDollars:Math.round(lines.reduce((n,l)=>n+l.dollars,0)*100)/100};
}
export async function monthEstimate(env,cfg){cfg=cfg||await getConfig(env);return estimate(await monthUsage(env),cfg.prices);}

export async function usageReport(env){
 const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
 const now=new Date(),months=[];
 for(let i=0;i<6;i++){const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1));months.push(d.toISOString().slice(0,7));}
 const current=await monthUsage(env,months[0]);
 const est=estimate(current,cfg.prices);
 let actual=null,actualError=null,history=[];
 if(creds){
  try{
   const t=await provider.usageThisMonth(creds);
   actual={totalDollars:Math.round((t.totalprice?.price||0)*100)/100,calls:t.calls?.usage||0,sms:t.sms?.count||0,mms:t.mms?.count||0,recordings:t.recordings?.usage||0,transcriptions:t.transcriptions?.usage||0,fetchedAt:new Date().toISOString()};
   for(const h of await provider.usageMonthlyTotals(creds,6))await env.DB.prepare("INSERT INTO comm_usage_monthly(month,actual_cents,updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(month) DO UPDATE SET actual_cents=excluded.actual_cents,updated_at=excluded.updated_at").bind(h.month,h.priceCents).run();
  }catch(e){actualError=e.message;}
 }
 for(const m of months){
  const u=m===months[0]?current:await monthUsage(env,m);
  // Monthly fees only count for months with activity (or this month), so months before setup show $0.
  const active=m===months[0]||Object.entries(u).some(([k,v])=>k!=='month'&&v>0);
  const e=estimate(u,cfg.prices,{includeFixed:active});
  await env.DB.prepare("INSERT INTO comm_usage_monthly(month,estimate_cents,detail,updated_at) VALUES (?,?,?,datetime('now')) ON CONFLICT(month) DO UPDATE SET estimate_cents=excluded.estimate_cents,detail=excluded.detail,updated_at=excluded.updated_at").bind(m,Math.round(e.totalDollars*100),JSON.stringify(u)).run();
 }
 history=(await env.DB.prepare('SELECT month,estimate_cents,actual_cents,detail FROM comm_usage_monthly ORDER BY month DESC LIMIT 12').all()).results.map(r=>({month:r.month,estimateDollars:r.estimate_cents==null?null:r.estimate_cents/100,actualDollars:r.actual_cents==null?null:r.actual_cents/100,usage:r.detail?JSON.parse(r.detail):null}));
 const b=cfg.budget;
 const alerts=[];
 if(b.monthlyAlertDollars&&est.totalDollars>=b.monthlyAlertDollars)alerts.push('Estimated spend this month ($'+est.totalDollars.toFixed(2)+') has reached your $'+b.monthlyAlertDollars+' alert.');
 if(actual&&b.monthlyAlertDollars&&actual.totalDollars>=b.monthlyAlertDollars)alerts.push('Twilio reports $'+actual.totalDollars.toFixed(2)+' charged this month, over your $'+b.monthlyAlertDollars+' alert.');
 if(b.hardStopAutomationsDollars&&est.totalDollars>=b.hardStopAutomationsDollars)alerts.push('Automated texts are paused: the estimate reached your $'+b.hardStopAutomationsDollars+' limit. Typed messages and calls still work.');
 if(b.lastProviderAlertAt)alerts.push('Twilio sent a spending alert on '+b.lastProviderAlertAt.slice(0,10)+'.');
 return {usage:current,estimate:est,actual,actualError,history,alerts,budget:b,prices:cfg.prices,
  disclaimer:'Estimates are calculated by Jobfather from its own logs and the price list below; your Twilio invoice is the source of truth. Spending limits here pause Jobfather’s optional features but cannot prevent Twilio from charging for usage (for example calls placed outside Jobfather, carrier fees or taxes).'};
}
export {monthStart};
