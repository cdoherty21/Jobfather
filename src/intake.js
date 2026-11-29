// Website quote form → Requests. The WordPress site (Gravity Forms) posts each submission here server-to-server
// with a shared key. Clients are matched by email or phone, or created. Re-sent submissions are ignored.
import {getSecret,setSecret,getPlain,setPlain} from './settings.js';
import {randomToken,safeEqual} from './security.js';
import {audit} from './auth.js';

const KEY='website_intake',LAST='website_intake_last';
const httpError=(status,message)=>Object.assign(new Error(message),{status});
const clip=(s,n)=>String(s??'').trim().slice(0,n);
const digits=s=>String(s||'').replace(/\D/g,'').slice(-10);

export async function intakeStatus(env,origin){
 let s=await getSecret(env,KEY);
 if(!s){s={key:randomToken(24)};await setSecret(env,KEY,s);}
 return {endpoint:origin+'/intake/website',key:s.key,last:await getPlain(env,LAST),snippet:snippet(origin+'/intake/website',s.key)};
}
export async function rotateIntakeKey(env,user,origin){
 await setSecret(env,KEY,{key:randomToken(24)});
 await audit(env.DB,user.id,'integration.website.key_rotated','');
 return intakeStatus(env,origin);
}

export function snippet(endpoint,key){
 return `<?php
/**
 * Sends Garbage Gladiators website quote requests (Gravity Forms) to the office scheduling system.
 * Add with the free "Code Snippets" plugin (or the theme's functions.php). Change 1 to the form ID if different.
 * The website and the normal email notification keep working exactly as before.
 */
add_action( 'gform_after_submission_1', function ( $entry, $form ) {
\t$fields = array();
\tforeach ( $form['fields'] as $field ) {
\t\t$fields[] = array(
\t\t\t'id'    => (string) $field->id,
\t\t\t'label' => $field->label,
\t\t\t'type'  => $field->type,
\t\t\t'value' => $field->get_value_export( $entry, (string) $field->id, true ),
\t\t);
\t}
\t$response = wp_remote_post( '${endpoint}', array(
\t\t'timeout' => 8,
\t\t'headers' => array( 'Content-Type' => 'application/json', 'X-Intake-Key' => '${key}' ),
\t\t'body'    => wp_json_encode( array(
\t\t\t'entry_id'     => (string) rgar( $entry, 'id' ),
\t\t\t'form_id'      => (string) rgar( $form, 'id' ),
\t\t\t'submitted_at' => rgar( $entry, 'date_created' ),
\t\t\t'fields'       => $fields,
\t\t) ),
\t) );
\t$code = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
\tif ( $code < 200 || $code >= 300 ) {
\t\terror_log( 'Quote request was not delivered to the office system: ' . ( is_wp_error( $response ) ? $response->get_error_message() : wp_remote_retrieve_body( $response ) ) );
\t}
}, 10, 2 );
`;
}

// Maps form fields by type and label, so small edits to the form (reordering, new fields) don't break it.
export function parseSubmission(body){
 const fields=Array.isArray(body?.fields)?body.fields.slice(0,60):[];
 const used=new Set();
 // Prefer the field type Gravity Forms reports; fall back to the label. Each field is used once.
 const pick=(types,label)=>{const f=fields.find(f=>f&&!used.has(f)&&types.includes(String(f.type||'').toLowerCase()))||fields.find(f=>f&&!used.has(f)&&label&&label.test(String(f.label||'').toLowerCase()));if(f)used.add(f);return f;};
 const val=f=>f?clip(f.value,4000):'';
 const name=val(pick(['name'],/^(your |full )?name\b/));
 const email=val(pick(['email'],/e-?mail/));
 const phone=val(pick(['phone'],/phone/));
 const photoField=pick(['fileupload'],/photo|picture|image|file/);
 const consentField=pick(['consent'],/consent|text messages/);
 const description=val(pick(['textarea'],/describe|description|details|message/));
 const referral=val(pick([],/find us|hear about|referr/));
 const location=val(pick([],/city|town|location|address|zip/));
 let photos=[];
 if(photoField?.value){
  const raw=String(photoField.value);
  try{const j=JSON.parse(raw);if(Array.isArray(j))photos=j;}catch{photos=raw.split(/[,\s]+/);}
  photos=photos.map(String).filter(u=>/^https:\/\/[^\s"<>]+$/i.test(u)).slice(0,20).map(u=>u.slice(0,500));
 }
 return {name:clip(name,200),email:/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)?clip(email,200):null,phone:clip(phone,40)||null,
  description,location:clip(location,200)||null,referral:clip(referral,200)||null,smsConsent:consentField?(consentField.value&&!/^(0|false|no)$/i.test(String(consentField.value).trim())?1:0):null,photos};
}

export async function websiteIntake(request,env){
 const s=await getSecret(env,KEY).catch(()=>null);
 if(!s||!safeEqual(request.headers.get('X-Intake-Key')||'',s.key))return Response.json({error:'Unauthorized'},{status:401});
 const text=await request.text();
 if(text.length>100000)return Response.json({error:'Too large'},{status:413});
 let body;try{body=JSON.parse(text);}catch{return Response.json({error:'Invalid JSON'},{status:400});}
 const r=await createWebsiteRequest(env,body);
 return Response.json(r,{status:r.duplicate?200:201});
}

// Clients already on file with this email (any capitals) or phone (last 10 digits, so "+1 (917) 374-0185" matches
// "9173740185"). Used by the website form and email intake, and to warn before a client is added by hand.
export async function findClientMatches(db,{email,phone}={},{excludeId=null,limit=5}={}){
 const out=new Map();
 const add=(rows,how)=>{for(const r of rows){if(r.id===excludeId)continue;const x=out.get(r.id)||{id:r.id,name:r.name,email:r.email,phone:r.phone,lead:!!r.lead,match:[]};if(!x.match.includes(how))x.match.push(how);out.set(r.id,x);}};
 const e=String(email||'').trim();
 if(e)add((await db.prepare('SELECT id,name,email,phone,lead FROM customers WHERE lower(email)=lower(?) ORDER BY created_at LIMIT ?').bind(e,limit+1).all()).results,'email');
 const d=digits(phone);
 if(d.length===10){
  const rows=(await db.prepare("SELECT id,name,email,phone,lead FROM customers WHERE phone IS NOT NULL AND replace(replace(replace(replace(replace(replace(phone,'-',''),' ',''),'(',''),')',''),'.',''),'+','') LIKE ? ORDER BY created_at LIMIT ?").bind('%'+d,limit+5).all()).results;
  add(rows.filter(c=>digits(c.phone)===d),'phone');
 }
 return [...out.values()].slice(0,limit);
}

// opts.externalId / opts.emailLink are used when the request was read from the form's notification email.
export async function createWebsiteRequest(env,body,opts={}){
 const p=parseSubmission(body),db=env.DB;
 const entry=clip(body?.entry_id,80),externalId=opts.externalId||(entry?'gf:'+clip(body?.form_id||'1',20)+':'+entry:null);
 if(externalId){const dup=await db.prepare('SELECT id FROM requests WHERE external_id=?').bind(externalId).first();if(dup)return {id:dup.id,duplicate:true};}
 if(!p.name&&!p.email&&!p.phone)throw httpError(400,'Submission has no name, email or phone');
 // Match an existing client by email, then by phone; otherwise create one.
 const found=await findClientMatches(db,p);
 let cust=found.find(c=>c.match.includes('email'))||found[0]||null;
 let created=false;
 if(!cust){
  const id=crypto.randomUUID();
  // A new person from the website is a lead until a quote or job is made for them (kept off the client list and out of QuickBooks).
  await db.prepare('INSERT INTO customers(id,name,email,phone,lead) VALUES (?,?,?,?,1)').bind(id,p.name||p.email||p.phone,p.email,p.phone).run();
  cust={id};created=true;
 }else{
  // The same submission can arrive twice (website snippet and notification email): same client, same words, recently.
  if(p.description){const twin=await db.prepare("SELECT id FROM requests WHERE customer_id=? AND source='website' AND description=? AND created_at>=datetime('now','-2 hours') LIMIT 1").bind(cust.id,p.description).first();
   if(twin){if(opts.emailLink)await db.prepare('UPDATE requests SET email_link=coalesce(email_link,?) WHERE id=?').bind(opts.emailLink,twin.id).run();return {id:twin.id,customerId:cust.id,duplicate:true,photos:p.photos};}}
  // Fill in contact details the client record is missing; never overwrite existing ones.
  await db.prepare('UPDATE customers SET email=coalesce(email,?),phone=coalesce(phone,?) WHERE id=? AND ((email IS NULL AND ? IS NOT NULL) OR (phone IS NULL AND ? IS NOT NULL))').bind(p.email,p.phone,cust.id,p.email,p.phone).run();
 }
 const id=crypto.randomUUID();
 try{
  await db.prepare("INSERT INTO requests(id,customer_id,description,status,source,location,referral,sms_consent,photos,external_id,email_link) VALUES (?,?,?,'new','website',?,?,?,?,?,?)")
   .bind(id,cust.id,p.description||'Quote request from the website (no description given)',p.location,p.referral,p.smsConsent,p.photos.length?JSON.stringify(p.photos):null,externalId,opts.emailLink||null).run();
 }catch(e){
  if(externalId&&/UNIQUE/i.test(e.message))return {id:(await db.prepare('SELECT id FROM requests WHERE external_id=?').bind(externalId).first()).id,duplicate:true};
  throw e;
 }
 // Texting consent from the website form's checkbox is recorded for the business phone line.
 if(p.smsConsent===1&&p.phone){const {normalizePhone}=await import('./comms/core.js');const {setConsent}=await import('./comms/messaging.js');const ph=normalizePhone(p.phone);if(ph)await setConsent(env,ph,{transactional:'opted_in',marketing:'opted_in'},'website form checkbox (entry '+(entry||'?')+')');}
 await setPlain(env,LAST,{at:new Date().toISOString(),name:p.name||p.email||p.phone});
 await audit(db,null,'request.website',(p.name||'')+(created?' (new client)':' (existing client)'));
 return {id,customerId:cust.id,newClient:created,photos:p.photos};
}

// "Send test request" from Settings: runs the same path as a real submission.
export async function testIntake(env,user){
 const r=await createWebsiteRequest(env,{entry_id:'test-'+Date.now(),form_id:'test',fields:[
  {type:'name',label:'Name',value:'Test Customer (website form test)'},{type:'email',label:'Email',value:'test@example.com'},{type:'phone',label:'Phone',value:'585-555-0100'},
  {type:'text',label:'Name of city or town your location is in.',value:'Penfield'},{type:'textarea',label:'Describe what you need to have done, please.',value:'TEST — this is a sample request created from Settings to check the website connection. You can archive it.'},
  {type:'select',label:'How did you find us?',value:'Search Engine'}]});
 await audit(env.DB,user.id,'integration.website.test','');
 return r;
}
