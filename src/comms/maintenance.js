// Scheduled upkeep: failed-webhook recovery, configurable data retention, provider spending alert intake.
import {audit} from '../auth.js';
import * as provider from './twilio.js';
import {getConfig,saveConfig,getCreds,hit} from './core.js';

// Replays failed non-call webhooks (texts, statuses, recordings). Voice webhooks answer live calls and can't be replayed.
export async function retryFailedWebhooks(env,handlers,{limit=20}={}){
 const rows=(await env.DB.prepare("SELECT * FROM comm_webhooks WHERE status='failed' AND attempts<5 ORDER BY id LIMIT ?").bind(limit).all()).results;
 let ok=0;
 for(const w of rows){
  const fn=handlers[w.kind];
  if(!fn){await env.DB.prepare("UPDATE comm_webhooks SET attempts=99,error='Not replayable' WHERE id=?").bind(w.id).run();continue;}
  try{
   const p=JSON.parse(w.payload);
   await fn(env,p.params,new URLSearchParams(p.query||''));
   await env.DB.prepare("UPDATE comm_webhooks SET status='processed',processed_at=datetime('now'),attempts=attempts+1,error=NULL WHERE id=?").bind(w.id).run();ok++;
  }catch(e){await env.DB.prepare('UPDATE comm_webhooks SET attempts=attempts+1,error=? WHERE id=?').bind(String(e.message).slice(0,300),w.id).run();}
 }
 return ok;
}

// Deletes recordings at Twilio and old local records per Settings → Phone → Retention. Runs at most daily.
export async function applyRetention(env,{force=false}={}){
 if(!force&&!await hit(env,'retention:daily',86400,1))return null;
 const [cfg,creds]=await Promise.all([getConfig(env),getCreds(env)]);
 const r=cfg.retention,out={recordings:0};
 const expired=(await env.DB.prepare("SELECT id,recording_sid FROM comm_calls WHERE recording_sid IS NOT NULL AND ((recording_kind='voicemail' AND started_at<datetime('now',?)) OR (coalesce(recording_kind,'call')='call' AND started_at<datetime('now',?))) LIMIT 40")
  .bind('-'+r.voicemailDays+' days','-'+r.recordingsDays+' days').all()).results;
 for(const c of expired){
  try{if(creds)await provider.deleteRecording(creds,c.recording_sid);await env.DB.prepare('UPDATE comm_calls SET recording_sid=NULL,transcription=NULL WHERE id=?').bind(c.id).run();out.recordings++;}catch{}
 }
 await env.DB.batch([
  env.DB.prepare("DELETE FROM comm_messages WHERE created_at<datetime('now',?)").bind('-'+r.messagesDays+' days'),
  env.DB.prepare("DELETE FROM comm_calls WHERE started_at<datetime('now',?) AND recording_sid IS NULL").bind('-'+r.callLogDays+' days'),
  env.DB.prepare("DELETE FROM comm_webhooks WHERE created_at<datetime('now',?)").bind('-'+r.webhookDays+' days'),
  env.DB.prepare("DELETE FROM comm_media WHERE expires_at IS NOT NULL AND expires_at<datetime('now')"),
  env.DB.prepare("DELETE FROM comm_events WHERE processed_at IS NOT NULL AND processed_at<datetime('now','-30 days')"),
  env.DB.prepare("DELETE FROM comm_outbox WHERE created_at<datetime('now',?) AND status NOT IN ('queued','sending')").bind('-'+r.messagesDays+' days'),
  env.DB.prepare("DELETE FROM comm_counters WHERE window_start<datetime('now','-3 days')"),
 ]);
 return out;
}

// Twilio usage-trigger callback (spending alert configured in Settings).
export async function usageAlert(env,p){
 const cfg=await getConfig(env);
 cfg.budget={...cfg.budget,lastProviderAlertAt:new Date().toISOString(),lastProviderAlertValue:p.CurrentValue||null};
 await saveConfig(env,cfg);
 await audit(env.DB,null,'phone.spending_alert','Twilio reports $'+(p.CurrentValue||'?')+' this month (alert at $'+(p.TriggerValue||'?')+')');
}
