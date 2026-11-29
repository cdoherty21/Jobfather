// Bring past jobs over from a spreadsheet: each row becomes a completed job with its invoice and payment, so client
// history and revenue reports include work done before Jobfather. Same two steps as the client import:
// { csv } previews, { csv, commit:true } saves; the server re-checks everything on commit.
// Clients are matched by phone, email or name, and created when they aren't on file yet.
// Imported records are history, not live work: no texts, emails, calendar events, invoice reminders or
// automations, and they stay out of QuickBooks unless asked (qb_skip / qb_sync_needed).
import {levelOf} from './team.js';
import {audit} from './auth.js';
import {findClientMatches} from './intake.js';
import {formatAddress,addressKey,parseAddress} from './address.js';
import {parseCsv,ALIASES as CLIENT_ALIASES,norm,clip,readAddress} from './clientimport.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const MAX_BYTES=2_000_000,MAX_ROWS=2000;
const digits=s=>String(s||'').replace(/\D/g,'');
// Same place whether the unit was typed with the street or on its own ("12 Elm St, Apt 4" vs "12 Elm St" + "Apt 4").
const placeKey=p=>{const x=typeof p==='string'?parseAddress(p):p;return x?addressKey({...x,street:[x.street,x.unit].filter(Boolean).join(' '),unit:null}):'';};

const ALIASES={
 ...CLIENT_ALIASES,
 name:['name','clientname','client','customer','customername','fullname','contactname'],
 date:['date','jobdate','servicedate','completed','completeddate','start','startdate','day'],
 end:['enddate','end','finished','finisheddate'],
 title:['service','jobtype','type','title','job','junkormoving','servicetype','work'],
 price:['price','amount','total','revenue','charged','jobtotal','invoicetotal'],
 scrap:['scrapincome','scrap','recyscrap','recycling','recyclingscrap','recyclingandscrap','scrapmetal','scraprevenue'],
 method:['paymentmethod','paymenttype','payment','paidby','paidwith','method','status'],
 notes:['notes','note','description','details','comments','jobnotes','instructions'],
};
export function mapJobColumns(header){
 const map={};
 header.forEach((h,i)=>{const n=norm(h);for(const [k,names] of Object.entries(ALIASES))if(names.includes(n)&&!(k in map))map[k]=i;});
 return map;
}

// "1/2/26", "2026-01-02", "1/2 - 1/3 2026", "2/11/26 & 2/14/26", "4/22/26 - 4/26/26" → first and last day.
export function parseJobDates(text,now=new Date()){
 const s=String(text||'');const found=[];
 const yearAlone=/(?:^|\s)(\d{4})\s*$/.exec(s)?.[1];
 const re=/(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2})(?!\d))?/g;let m;
 while((m=re.exec(s)))found.push(m[1]?{y:+m[1],mo:+m[2],d:+m[3]}:{y:m[6]?(m[6].length===2?2000+ +m[6]:+m[6]):null,mo:+m[4],d:+m[5]});
 if(!found.length)return {error:'No date'};
 const fallback=found.slice().reverse().find(x=>x.y)?.y||(yearAlone?+yearAlone:null);
 const days=[];
 for(const x of found){
  const y=x.y||fallback;if(!y)return {error:'Date has no year'};
  const t=new Date(Date.UTC(y,x.mo-1,x.d));
  if(t.getUTCMonth()!==x.mo-1||t.getUTCDate()!==x.d)return {error:'Date “'+s.trim()+'” isn’t a real date'};
  if(y<1990)return {error:'Date “'+s.trim()+'” is too far back'};
  if(t>now)return {error:'Date “'+s.trim()+'” is in the future'};
  days.push(t);
 }
 days.sort((a,b)=>a-b);
 const iso=t=>t.toISOString().slice(0,10);
 return {start:iso(days[0]),end:iso(days[days.length-1])};
}

function money(v){
 const s=String(v??'').trim();if(!/\d/.test(s))return {cents:0};// blank, "-", "$ -" (spreadsheet zero)
 if(/^\(.*\)$/.test(s)||/^-\s*\$?\d/.test(s))return {error:'Price can’t be negative'};
 const n=Number(s.replace(/[$,\s]/g,''));
 if(!Number.isFinite(n)||n>10_000_000)return {error:'Price “'+s+'” isn’t a number'};
 return {cents:Math.round(n*100)};
}

// What happened to the money: paid (and how), still owed, or no charge.
function payment(method,cents){
 const m=clip(method,60);
 if(/not\s*paid|unpaid|owe|outstanding|due\b|pending/i.test(m))return cents>0?{kind:'unpaid',label:'Unpaid'}:{kind:'none',label:'No charge'};
 if(!cents||/^(free|no charge|comp|complimentary|n\/?a)$/i.test(m))return {kind:'none',label:'No charge'};
 const provider=/^cash$/i.test(m)?'cash':/^che(ck|que)$/i.test(m)?'check':'other';
 return {kind:'paid',provider,reference:(m||'Imported').slice(0,40),label:'Paid'+(m?' · '+m:''),warn:m?null:'No payment method given; recorded as paid'};
}
const titleOf=t=>{const s=clip(t,120);if(!s)return 'Junk removal';if(/^junk$/i.test(s))return 'Junk removal';return s;};

async function analyse(db,csv){
 if(typeof csv!=='string'||!csv.trim())throw httpError(400,'Choose a CSV file to import');
 if(csv.length>MAX_BYTES)throw httpError(413,'That file is too big. Split it into files under 2 MB.');
 const rows=parseCsv(csv);
 if(rows.length<2)throw httpError(400,'The file needs a header row and at least one job');
 if(rows.length-1>MAX_ROWS)throw httpError(400,'Up to '+MAX_ROWS+' jobs per file. Split the file and import each part.');
 const cols=mapJobColumns(rows[0]);
 if(!('name' in cols)&&!('first' in cols)&&!('last' in cols)&&!('company' in cols))throw httpError(400,'Couldn’t find a client name column. Name it “Client” or “Name”.');
 if(!('date' in cols))throw httpError(400,'Couldn’t find a date column. Name it “Date”.');
 const pending=[],pendingBy=new Map(),props=new Map(),seenJobs=new Map(),out=[];
 const existingProps=async id=>{if(!props.has(id))props.set(id,(await db.prepare('SELECT id,address,street,unit,city,state,zip FROM properties WHERE customer_id=?').bind(id).all()).results.map(p=>({id:p.id,key:placeKey(p.street?p:p.address)})));return props.get(id);};
 for(let i=1;i<rows.length;i++){
  const r=rows[i],get=k=>k in cols?clip(r[cols[k]],k==='notes'?4000:200):'';
  const warnings=[],row={row:i+1,warnings,status:'new'};out.push(row);
  const person=get('name')||[get('first'),get('last')].filter(Boolean).join(' '),company=get('company');
  const name=(person&&company&&!person.toLowerCase().includes(company.toLowerCase())?person+' ('+company+')':person||company).slice(0,200);
  let email=get('email').split(/[,;\s]+/)[0]||'';
  if(email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){warnings.push('Email “'+email+'” doesn’t look right, so it was left off');email='';}
  const phone=get('phone'),pd=digits(phone).slice(-10);
  const address=readAddress(get);
  if(!address&&(get('street')||get('city')||get('zip')))warnings.push('Address couldn’t be read, so it was left off');
  const dates=parseJobDates(get('date')+(get('end')?' - '+get('end'):''));
  const price=money(get('price')),pay=payment(get('method'),price.cents||0),scrap=money(get('scrap'));
  Object.assign(row,{client:name,phone:phone||null,email:email||null,address:address?formatAddress(address):null,date:dates.start||get('date')||null,endDate:dates.end&&dates.end!==dates.start?dates.end:null,title:titleOf(get('title')),priceCents:price.cents??null,payment:pay.label});
  if(!name){row.status='error';row.reason='No client name';continue;}
  if(dates.error){row.status='error';row.reason=dates.error;continue;}
  if(price.error){row.status='error';row.reason=price.error;continue;}
  if(scrap.error){row.status='error';row.reason='Scrap income: '+scrap.error.toLowerCase();continue;}
  row.scrapCents=scrap.cents||0;
  if(pay.warn)warnings.push(pay.warn);
  // Which client: on file (phone/email, then an exact name), earlier in this file, or new.
  const keys=[pd.length===10?'p:'+pd:null,email?'e:'+email.toLowerCase():null,'n:'+name.toLowerCase()].filter(Boolean);
  let cust=null;
  const found=pd.length===10||email?await findClientMatches(db,{email,phone},{limit:1}):[];
  if(found[0])cust={id:found[0].id,name:found[0].name,existing:true};
  if(!cust){const pk=keys.find(k=>pendingBy.has(k));if(pk)cust=pendingBy.get(pk);}
  if(!cust){const n=(await db.prepare('SELECT id,name FROM customers WHERE name=? COLLATE NOCASE LIMIT 2').bind(name).all()).results;if(n.length===1)cust={id:n[0].id,name:n[0].name,existing:true};}
  if(!cust){cust={id:crypto.randomUUID(),name,phone:phone||null,email:email||null,address,since:dates.start,existing:false,props:[]};pending.push(cust);}
  if(!cust.existing){keys.forEach(k=>{if(!pendingBy.has(k))pendingBy.set(k,cust);});if(dates.start<cust.since)cust.since=dates.start;if(!cust.phone&&phone)cust.phone=phone;if(!cust.email&&email)cust.email=email;if(!cust.address&&address)cust.address=address;}
  row.clientMatch=cust.existing?'On file as '+cust.name:'New client';
  // Same job twice (this file, or already in Jobfather): same client, day and price.
  const jk=cust.id+'|'+dates.start+'|'+(price.cents||0);
  if(seenJobs.has(jk)){row.status='duplicate';row.reason='Same job as row '+seenJobs.get(jk)+' in this file';continue;}
  seenJobs.set(jk,row.row);
  if(cust.existing&&await db.prepare("SELECT 1 FROM jobs WHERE customer_id=? AND substr(scheduled_start,1,10)=? AND coalesce(price_cents,0)=? LIMIT 1").bind(cust.id,dates.start,price.cents||0).first()){row.status='duplicate';row.reason='Already in Jobfather';continue;}
  // Where: an address the client already has, or a new one.
  let propertyId=null;
  if(address){
   const key=placeKey(address),list=cust.existing?await existingProps(cust.id):cust.props;
   let p=list.find(x=>x.key===key);
   if(!p){p={id:crypto.randomUUID(),key,parts:address,isNew:true};list.push(p);}
   propertyId=p.id;
  }
  const notes=[get('notes'),get('source')?'Lead source: '+get('source'):'',get('method')?'Payment: '+get('method'):''].filter(Boolean).join('\n');
  Object.assign(row,{_cust:cust,_propertyId:propertyId,_pay:pay,_dates:dates,_notes:notes||null});
 }
 return {rows:out,pending,props};
}

const publicRow=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!k.startsWith('_')));
const summary=(rows,pending)=>({total:rows.length,new:rows.filter(r=>r.status==='new').length,duplicates:rows.filter(r=>r.status==='duplicate').length,errors:rows.filter(r=>r.status==='error').length,warnings:rows.filter(r=>r.warnings.length).length,
 newClients:pending.filter(c=>rows.some(r=>r.status==='new'&&r._cust===c)).length,
 paidCents:rows.filter(r=>r.status==='new'&&r._pay.kind==='paid').reduce((a,r)=>a+r.priceCents,0),scrapCents:rows.filter(r=>r.status==='new').reduce((a,r)=>a+(r.scrapCents||0),0),unpaidCents:rows.filter(r=>r.status==='new'&&r._pay.kind==='unpaid').reduce((a,r)=>a+r.priceCents,0)});

export async function importJobs(env,user,body){
 if(levelOf(user)==='crew')throw httpError(403,'Ask an owner or office manager to import jobs');
 const {rows,pending,props}=await analyse(env.DB,body?.csv);
 const s=summary(rows,pending);
 if(!body?.commit)return {...s,rows:rows.map(publicRow)};
 const D=env.DB,toQb=body.quickbooks===true,add=rows.filter(r=>r.status==='new');
 const noon=d=>d+' 12:00:00',dayStart=d=>d+'T00:00:00.000Z',nextDay=d=>new Date(Date.parse(d+'T00:00:00Z')+86400000).toISOString();
 const chunks=[];let cur=[],ids=[];
 const flush=()=>{if(!cur.length)return;
  // Inserts queue "booked", "created" and "payment" events; old work isn't news, so none may reach automations or texts.
  for(let i=0;i<ids.length;i+=50){const part=ids.slice(i,i+50),q=part.map(()=>'?').join(',');
   cur.push(D.prepare('DELETE FROM automation_events WHERE entity_id IN ('+q+')').bind(...part),D.prepare('DELETE FROM comm_events WHERE entity_id IN ('+q+')').bind(...part));}
  chunks.push(cur);cur=[];ids=[];};
 // New clients (only those with a job being added) and their addresses.
 for(const c of pending){
  if(!add.some(r=>r._cust===c))continue;
  // The file's addresses are where the work was done (service addresses), so new clients get no billing address.
  cur.push(D.prepare('INSERT INTO customers(id,name,email,phone,qb_sync_needed,lead,created_at) VALUES (?,?,?,?,?,0,?)')
   .bind(c.id,c.name,c.email,c.phone,toQb?1:0,noon(c.since)));
  ids.push(c.id);
  if(cur.length>=60)flush();
 }
 const used=new Set(add.map(r=>r._propertyId).filter(Boolean));
 for(const list of [...props.values(),...pending.map(c=>c.props)])for(const p of list)if(p.isNew&&used.has(p.id)){
  const owner=add.find(r=>r._propertyId===p.id)._cust.id;
  cur.push(D.prepare('INSERT INTO properties(id,customer_id,address,street,unit,city,state,zip,service_only) VALUES (?,?,?,?,?,?,?,?,1)').bind(p.id,owner,formatAddress(p.parts),p.parts.street,p.parts.unit,p.parts.city,p.parts.state,p.parts.zip));
  if(cur.length>=60)flush();
 }
 flush();
 for(const r of add){
  const jobId=crypto.randomUUID(),{start,end}=r._dates,pay=r._pay;
  cur.push(D.prepare("INSERT INTO jobs(id,customer_id,property_id,title,price_cents,scheduled_start,scheduled_end,all_day,status,instructions,imported) VALUES (?,?,?,?,?,?,?,1,'completed',?,1)")
   .bind(jobId,r._cust.id,r._propertyId,r.title,r.priceCents,dayStart(start),nextDay(end),r._notes));
  cur.push(D.prepare('UPDATE jobs SET gcal_sync_needed=0 WHERE id=?').bind(jobId));
  // Scrap and recycling money: revenue from the job, recorded on its own (never on the client's invoice).
  if(r.scrapCents>0)cur.push(D.prepare("INSERT INTO job_income(id,job_id,kind,amount_cents,note,imported,created_at) VALUES (?,?,'scrap',?,'Recycling & scrap',1,?)").bind(crypto.randomUUID(),jobId,r.scrapCents,noon(end)));
  ids.push(jobId);
  if(pay.kind!=='none'){
   const invId=crypto.randomUUID();
   cur.push(D.prepare('INSERT INTO invoices(id,job_id,total_cents,subtotal_cents,status,created_at,imported,qb_skip) VALUES (?,?,?,?,?,?,1,?)').bind(invId,jobId,r.priceCents,r.priceCents,pay.kind==='paid'?'paid':'sent',noon(start),toQb?0:1));
   // The database adds the line item (job title × price) itself.
   ids.push(invId);
   if(pay.kind==='paid'){const payId=crypto.randomUUID();
    cur.push(D.prepare('INSERT INTO payments(id,invoice_id,amount_cents,provider,reference,created_at,imported,qb_skip) VALUES (?,?,?,?,?,?,1,?)').bind(payId,invId,r.priceCents,pay.provider,pay.reference,noon(end),toQb?0:1));
    ids.push(payId);}
  }
  if(cur.length>=60)flush();
 }
 flush();
 for(const c of chunks)await D.batch(c);
 await audit(D,user.id,'jobs.import',s.new+' jobs added ('+s.newClients+' new clients), '+(s.duplicates+s.errors)+' skipped'+(toQb?', sent to QuickBooks':''));
 return {...s,added:add.length,rows:rows.map(publicRow)};
}
