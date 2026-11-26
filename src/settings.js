// Key/value settings. Secret values are AES-GCM encrypted with APP_ENCRYPTION_KEY.
import {encryptJson,decryptJson} from './security.js';

export async function getSecret(env,key){
 const row=await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
 return row?decryptJson(env,row.value):null;
}
export async function setSecret(env,key,value){
 await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key,await encryptJson(env,value)).run();
}
export async function getPlain(env,key){
 const row=await env.DB.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
 return row?JSON.parse(row.value):null;
}
export async function setPlain(env,key,value){
 await env.DB.prepare("INSERT INTO settings(key,value,updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key,JSON.stringify(value)).run();
}
export async function removeSetting(env,key){await env.DB.prepare('DELETE FROM settings WHERE key=?').bind(key).run();}
