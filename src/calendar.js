import {getCompany} from './documents.js';
// Read-only iCalendar feed of scheduled jobs, for subscribing from Google Calendar, Apple Calendar or Outlook.
import {getPlain,setPlain} from './settings.js';
import {randomToken,safeEqual} from './security.js';

const KEY='calendar_feed';
export async function calendarUrl(env,origin,rotate=false){
 let s=await getPlain(env,KEY);
 if(!s||rotate){s={token:randomToken(24)};await setPlain(env,KEY,s);}
 return origin+'/calendar/'+s.token+'.ics';
}
const esc=s=>String(s??'').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n');
const stamp=d=>new Date(d).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
function fold(line){const out=[];while(line.length>73){out.push(line.slice(0,73));line=' '+line.slice(73);}out.push(line);return out.join('\r\n');}

export async function calendarFeed(env,origin,token){
 const s=await getPlain(env,KEY);
 if(!s||!/^[A-Za-z0-9_-]{20,64}$/.test(token)||!safeEqual(token,s.token))return new Response('Not found',{status:404});
 const jobs=(await env.DB.prepare("SELECT j.*,c.name customer_name,c.phone,p.address FROM jobs j LEFT JOIN customers c ON c.id=j.customer_id LEFT JOIN properties p ON p.id=j.property_id WHERE j.scheduled_start IS NOT NULL AND j.status<>'cancelled' AND j.scheduled_start>=? ORDER BY j.scheduled_start LIMIT 1000").bind(new Date(Date.now()-90*86400000).toISOString()).all()).results;
 const now=stamp(Date.now());
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Jobfather//Schedule//EN','CALSCALE:GREGORIAN','METHOD:PUBLISH','X-WR-CALNAME:'+esc(((await getCompany(env)).name||'Company')+' jobs'),'REFRESH-INTERVAL;VALUE=DURATION:PT1H','X-PUBLISHED-TTL:PT1H'];
 for(const j of jobs){
  const start=Date.parse(j.scheduled_start),end=j.scheduled_end?Date.parse(j.scheduled_end):start+(j.all_day?86400000:2*3600000);
  const day=t=>new Date(t).toISOString().slice(0,10).replace(/-/g,'');
  lines.push('BEGIN:VEVENT','UID:'+esc(j.id)+'@garbagegladiators','DTSTAMP:'+now,...(j.all_day?['DTSTART;VALUE=DATE:'+day(start),'DTEND;VALUE=DATE:'+day(end)]:['DTSTART:'+stamp(start),'DTEND:'+stamp(end)]),
   'SUMMARY:'+esc(j.title+(j.customer_name?' — '+j.customer_name:'')),
   ...(j.address?['LOCATION:'+esc(j.address)]:[]),
   'DESCRIPTION:'+esc(['Status: '+j.status.replace('_',' '),j.phone?'Phone: '+j.phone:'',origin+'/#/jobs/'+encodeURIComponent(j.id)].filter(Boolean).join('\n')),
   'STATUS:'+(j.status==='completed'?'CONFIRMED':'CONFIRMED'),'END:VEVENT');
 }
 lines.push('END:VCALENDAR');
 return new Response(lines.map(fold).join('\r\n')+'\r\n',{headers:{'Content-Type':'text/calendar; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
