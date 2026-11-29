// Bring clients over from a spreadsheet (CSV): previous jobs lists, another app's export, a contacts file.
// Two steps from the same endpoint: { csv } previews what would happen; { csv, commit:true } adds the new clients.
// The server re-checks everything on commit, so the preview can't be edited into something it shouldn't do.
// Nothing is sent to anyone: no texts, emails or automations fire for imported clients. They stay out of
// QuickBooks unless the person importing asks for them to be sent (qb_sync_needed).
import {levelOf} from './team.js';
import {audit} from './auth.js';
import {findClientMatches} from './intake.js';
import {parseAddress,cleanParts,formatAddress,addressKey} from './address.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
const MAX_BYTES=2_000_000,MAX_ROWS=2000;
export const clip=(v,n)=>{const s=String(v??'').replace(/\s+/g,' ').trim();return s&&!/^[-–—]$/.test(s)?s.slice(0,n):'';};
const digits=s=>String(s||'').replace(/\D/g,'');

// RFC 4180-style CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF or LF, BOM.
export function parseCsv(text){
 const s=String(text||'').replace(/^﻿/,''),rows=[];let row=[],cell='',q=false;
 for(let i=0;i<s.length;i++){
  const ch=s[i];
  if(q){if(ch==='"'){if(s[i+1]==='"'){cell+='"';i++;}else q=false;}else cell+=ch;continue;}
  if(ch==='"')q=true;
  else if(ch===','){row.push(cell);cell='';}
  else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&s[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell='';}
  else cell+=ch;
 }
 if(cell!==''||row.length){row.push(cell);rows.push(row);}
 return rows.filter(r=>r.some(c=>c.trim()));
}

// Column names people (and other apps) commonly use, compared without case, spaces or punctuation.
export const ALIASES={
 name:['name','clientname','client','customer','customername','fullname','displayname','contactname'],
 first:['firstname','first','givenname'],last:['lastname','last','surname','familyname'],
 company:['company','companyname','business','businessname','organization','organisation'],
 phone:['phone','phonenumber','mobile','mobilephone','cell','cellphone','mainphone','telephone','tel'],
 email:['email','emailaddress','mail'],
 street:['street','streetaddress','address','address1','addressline1','serviceaddress','siteaddress','billingaddress','billingstreet'],
 unit:['unit','apt','apartment','suite','address2','addressline2'],
 city:['city','town','billingcity'],state:['state','province','region','billingstate'],zip:['zip','zipcode','postalcode','postcode','billingzip'],
 other:['otheraddresses','additionaladdresses','otherproperties'],
 notes:['notes','note','comments','comment','clientnotes'],
 source:['leadsource','source','jobsource','referralsource','howtheyfoundus'],
 since:['clientsince','since','firstjob','firstjobdate','customersince','createdat','created'],
};
export const norm=h=>String(h||'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function mapColumns(header){
 const map={};
 header.forEach((h,i)=>{const n=norm(h);for(const [k,names] of Object.entries(ALIASES))if(names.includes(n)&&!(k in map))map[k]=i;});
 return map;
}

// "2026-01-02", "1/2/26", "01/02/2026" → "2026-01-02 12:00:00"; anything else (or a future date) → null.
function sinceDate(v,now=new Date()){
 const s=clip(v,40);if(!s)return null;let y,m,d;
 let x=/^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
 if(x)[y,m,d]=[+x[1],+x[2],+x[3]];
 else if((x=/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(s)))[m,d,y]=[+x[1],+x[2],x[3].length===2?2000+ +x[3]:+x[3]];
 else return null;
 const t=new Date(Date.UTC(y,m-1,d,12));
 if(t.getUTCMonth()!==m-1||y<1990||t>now)return null;
 return t.toISOString().slice(0,10)+' 12:00:00';
}

export function readAddress(get){
 let p={street:get('street'),unit:get('unit'),city:get('city'),state:get('state'),zip:get('zip')};
 // A whole address in one column ("12 Elm St, Penfield, NY 14526") is split into its parts.
 if(p.street&&!p.city&&!p.state&&!p.zip&&p.street.includes(','))p={...parseAddress(p.street),...(p.unit?{unit:p.unit}:{})};
 // "409 LaGrange Ave, Unit 208" in the street column: the unit goes in its own field, as it would when typed in.
 const u=/^(.*?),\s*((?:apt|apartment|unit|suite|ste|#|lot|bldg|building|fl|floor|rm|room)\b.*|#.*)$/i.exec(p.street||'');
 if(u&&!p.unit)p={...p,street:u[1],unit:u[2]};
 try{return cleanParts(p);}catch{return null;}
}

// Turns the CSV into one entry per data row: what would be saved, plus why a row would be skipped.
async function analyse(db,csv){
 if(typeof csv!=='string'||!csv.trim())throw httpError(400,'Choose a CSV file to import');
 if(csv.length>MAX_BYTES)throw httpError(413,'That file is too big. Split it into files under 2 MB.');
 const rows=parseCsv(csv);
 if(rows.length<2)throw httpError(400,'The file needs a header row and at least one client');
 if(rows.length-1>MAX_ROWS)throw httpError(400,'Up to '+MAX_ROWS+' clients per file. Split the file and import each part.');
 const cols=mapColumns(rows[0]);
 if(!('name' in cols)&&!('first' in cols)&&!('last' in cols)&&!('company' in cols))throw httpError(400,'Couldn’t find a name column. Name it “Name”, or use “First Name” and “Last Name”.');
 const seen={phone:new Map(),email:new Map(),name:new Map()},out=[];
 for(let i=1;i<rows.length;i++){
  const r=rows[i],get=k=>k in cols?clip(r[cols[k]],k==='notes'?4000:k==='other'?2000:200):'';
  const warnings=[];
  const person=get('name')||[get('first'),get('last')].filter(Boolean).join(' '),company=get('company');
  const name=(person&&company&&!person.toLowerCase().includes(company.toLowerCase())?person+' ('+company+')':person||company).slice(0,200);
  let email=get('email').split(/[,;\s]+/)[0]||'';
  if(email&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){warnings.push('Email “'+email+'” doesn’t look right, so it was left off');email='';}
  const phone=get('phone'),pd=digits(phone);
  if(phone&&!(pd.length===10||(pd.length===11&&pd[0]==='1')))warnings.push('Check the phone number');
  else if(pd&&/^[01]/.test(pd.slice(-10)))warnings.push('Check the phone number');
  const address=readAddress(get);
  if(!address&&(get('street')||get('city')||get('zip')))warnings.push('Address couldn’t be read, so it was left off');
  const others=[];
  for(const line of get('other').split('|').map(s=>s.trim()).filter(Boolean)){
   for(const one of line.split(/\s+&\s+/)){const p=(()=>{try{return cleanParts(parseAddress(one));}catch{return null;}})();
    if(p&&addressKey(p)!==addressKey(address)&&!others.some(o=>addressKey(o)===addressKey(p)))others.push(p);}
  }
  const notes=[get('notes'),get('source')?'Lead source: '+get('source'):''].filter(Boolean).join('\n').slice(0,5000);
  const since=sinceDate(get('since'));
  if(get('since')&&!since)warnings.push('“Client since” date wasn’t understood; today’s date is used');
  const row={row:i+1,name,email:email||null,phone:phone||null,address:address?formatAddress(address):null,otherAddresses:others.map(formatAddress),notes:notes||null,since,warnings,status:'new',_address:address,_others:others};
  if(!name){row.status='error';row.reason='No name';out.push(row);continue;}
  // Same person twice in this file (by phone, email, or name when there's neither).
  const keys=[pd.length>=10?['phone',pd.slice(-10)]:null,email?['email',email.toLowerCase()]:null,!pd&&!email?['name',name.toLowerCase()]:null].filter(Boolean);
  const twin=keys.map(([k,v])=>seen[k].get(v)).find(Boolean);
  if(twin){row.status='duplicate';row.reason='Same client as row '+twin+' in this file';out.push(row);continue;}
  keys.forEach(([k,v])=>seen[k].set(v,row.row));
  // Already in Jobfather (clients and leads).
  const found=await findClientMatches(db,{email,phone},{limit:1});
  let match=found[0]?{id:found[0].id,name:found[0].name,by:found[0].match.join(' and ')}:null;
  if(!match&&!pd&&!email){const n=await db.prepare('SELECT id,name FROM customers WHERE name=? COLLATE NOCASE LIMIT 1').bind(name).first();if(n)match={id:n.id,name:n.name,by:'name'};}
  if(match){row.status='duplicate';row.reason='Already in Jobfather as '+match.name+' (same '+match.by+')';row.existingId=match.id;}
  out.push(row);
 }
 return out;
}

const publicRow=({_address,_others,...r})=>r;
const summary=rows=>({total:rows.length,new:rows.filter(r=>r.status==='new').length,duplicates:rows.filter(r=>r.status==='duplicate').length,errors:rows.filter(r=>r.status==='error').length,warnings:rows.filter(r=>r.warnings.length).length});

export async function importClients(env,user,body){
 if(levelOf(user)==='crew')throw httpError(403,'Ask an owner or office manager to import clients');
 const rows=await analyse(env.DB,body?.csv);
 if(!body?.commit)return {...summary(rows),rows:rows.map(publicRow)};
 const toQb=body.quickbooks===true?1:0,add=rows.filter(r=>r.status==='new'),D=env.DB;
 const stmts=[];
 for(const r of add){
  const id=crypto.randomUUID(),a=r._address;r.id=id;
  stmts.push(D.prepare('INSERT INTO customers(id,name,email,phone,notes,qb_sync_needed,lead,billing_street,billing_unit,billing_city,billing_state,billing_zip,billing_from_site,created_at) VALUES (?,?,?,?,?,?,0,?,?,?,?,?,?,coalesce(?,CURRENT_TIMESTAMP))')
   .bind(id,r.name,r.email,r.phone,r.notes,toQb,a?.street||null,a?.unit||null,a?.city||null,a?.state||null,a?.zip||null,a?1:0,r.since));
  // The insert trigger queues a "New client created" event; an old client isn't new, so no automation may act on it.
  // Same batch (one transaction), so the automation engine never sees it.
  stmts.push(D.prepare("DELETE FROM automation_events WHERE type='customer.created' AND entity_id=?").bind(id));
  for(const p of [a,...r._others].filter(Boolean))
   stmts.push(D.prepare('INSERT INTO properties(id,customer_id,address,street,unit,city,state,zip) VALUES (?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,formatAddress(p),p.street,p.unit,p.city,p.state,p.zip));
 }
 for(let i=0;i<stmts.length;i+=100)await D.batch(stmts.slice(i,i+100));
 const s=summary(rows);
 await audit(D,user.id,'customers.import',s.new+' added, '+(s.duplicates+s.errors)+' skipped'+(toQb?', sent to QuickBooks':''));
 return {...s,added:add.length,rows:rows.map(publicRow)};
}
