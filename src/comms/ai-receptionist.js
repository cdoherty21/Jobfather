// Optional AI receptionist — prepared, OFF by default, and not connected to any paid AI service.
//
// Design: an AI provider would implement `answer(call)` and drive a conversation that collects the fields in
// cfg.ai.collect (name, address, items, preferred date), answers cfg.ai.faq, and can transfer to staff. When it
// finishes it calls `createRequestFromIntake` below, which is fully implemented and tested today.
//
// Until an owner explicitly approves a paid provider (and one is implemented), `available()` is false and calls use
// the conventional phone menu / voicemail. Enabling is refused in setup.js.
import {normalizePhone,conversationFor,newId} from './core.js';

export function available(cfg){return !!(cfg.ai?.enabled&&cfg.ai?.approvedAt&&cfg.ai?.provider&&PROVIDERS[cfg.ai.provider]);}
const PROVIDERS={}; // none shipped: no paid AI service is connected.

// Turns collected intake data into a client (matched by phone, never duplicated) and a new request.
export async function createRequestFromIntake(env,{phone,name,address,items,preferredDate,notes}){
 const p=normalizePhone(phone);
 if(!p)throw Object.assign(new Error('A valid phone number is required'),{status:400});
 let customer=await env.DB.prepare('SELECT id FROM customers WHERE phone_e164=? ORDER BY created_at DESC LIMIT 1').bind(p).first();
 if(!customer){customer={id:newId()};await env.DB.prepare('INSERT INTO customers(id,name,phone,lead) VALUES (?,?,?,1)').bind(customer.id,String(name||'Phone caller').slice(0,200),p).run();}
 if(address){
  const has=await env.DB.prepare('SELECT 1 FROM properties WHERE customer_id=? AND lower(address)=lower(?)').bind(customer.id,String(address)).first();
  if(!has)await env.DB.prepare('INSERT INTO properties(id,customer_id,address) VALUES (?,?,?)').bind(newId(),customer.id,String(address).slice(0,300)).run();
 }
 const description=['Phone intake'+(items?': '+items:''),preferredDate?'Preferred date: '+preferredDate:'',notes||''].filter(Boolean).join('\n').slice(0,4000);
 const id=newId();
 await env.DB.prepare("INSERT INTO requests(id,customer_id,description,status,source,location) VALUES (?,?,?,'new','phone',?)").bind(id,customer.id,description,address?String(address).slice(0,200):null).run();
 await conversationFor(env,p);
 return {requestId:id,customerId:customer.id};
}
