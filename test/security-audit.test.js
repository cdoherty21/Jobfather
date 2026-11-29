// Broad security sweep over every API route the router knows about: signed-out requests are refused, crew
// accounts can only reach their allow-list, cross-site writes are refused, and responses carry security headers.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeClient} from './helpers.js';
import {crewAllowed} from '../src/team.js';

const src=readFileSync(new URL('../src/index.js',import.meta.url),'utf8')+readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
const ID='00000000-0000-4000-8000-000000000000';
// Literal routes plus regex routes with a sample id filled in.
const literal=[...new Set([...src.matchAll(/path==='(\/api\/[^']+)'/g)].map(m=>m[1]))];
const patterns=[...new Set([...src.matchAll(/\/\^\\\/api\\\/([^$]+)\$\//g)].map(m=>m[1]))].map(p=>'/api/'+p
 .replace(/\(\[0-9a-f-\]\{36\}\)|\(\[\^\/\]\+\)|\[\^\/\]\+|\(\[A-Za-z0-9_-\]\+\)/g,ID).replace(/\((?:\\\/)?([a-z-]+)(?:\|[^)]*)?\)\??/g,(m,a)=>m.includes('\\/')?'/'+a:a).replace(/\\\//g,'/').replace(/\\\./g,'.').replace(/[()?]/g,''))
 .filter(p=>/^[\/a-z0-9._-]+$/i.test(p));
const routes=[...new Set([...literal,...patterns,'/api/customers','/api/jobs','/api/invoices','/api/payments','/api/expenses','/api/quotes'])];
// Sign-in, sign-up, forgot password and the reset/invite link work without a session (by design).
const PUBLIC=new Set(['/api/auth/login','/api/auth/mfa','/api/auth/signup','/api/auth/forgot','/api/auth/reset','/api/auth/link']);

test('the sweep found the app’s routes',()=>{
 assert.ok(routes.length>80,'found '+routes.length+' routes');
 for(const r of ['/api/admin/export','/api/search','/api/ops/usage','/api/features','/api/junk/estimate','/api/numbering'])assert.ok(routes.includes(r),r);
});

test('every API route refuses signed-out requests',async()=>{
 const c=makeClient();
 for(const p of routes){if(PUBLIC.has(p))continue;
  for(const method of ['GET','POST']){
   const r=await c.raw(p,{method,headers:method==='POST'?{'Content-Type':'application/json',Origin:'https://jobfather.test'}:{},body:method==='POST'?'{}':undefined});
   assert.equal(r.status,401,method+' '+p+' → '+r.status);
  }
 }
});

test('crew accounts are refused everywhere outside their allow-list',async()=>{
 const c=makeClient();await c.signIn();
 await c.call('users','POST',{username:'carl',password:'crew-password-123456',role:'member',access:'crew'});
 const cc=makeClient();Object.assign(cc.env,c.env);await cc.signIn('carl','crew-password-123456');
 let checked=0;
 for(const p of routes){
  for(const method of ['GET','POST']){
   if(crewAllowed(p,method)||PUBLIC.has(p))continue;
   const r=await cc.raw(p,{method,headers:method==='POST'?{'Content-Type':'application/json',Origin:'https://jobfather.test'}:{},body:method==='POST'?'{}':undefined});
   assert.equal(r.status,403,'crew '+method+' '+p+' → '+r.status);checked++;
  }
 }
 assert.ok(checked>150,'checked '+checked);
});

test('cross-site and non-JSON writes are refused before any route runs',async()=>{
 const c=makeClient();await c.signIn();
 for(const p of ['/api/customers','/api/features','/api/numbering','/api/brand/logo','/api/ops/retention','/api/users']){
  assert.equal((await c.raw(p,{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://evil.test'},body:'{}'})).status,403,'cross-site '+p);
  assert.equal((await c.raw(p,{method:'POST',headers:{'Content-Type':'text/plain',Origin:'https://jobfather.test'},body:'{}'})).status,403,'text/plain '+p);
 }
 assert.equal((await c.raw('/api/customers',{method:'DELETE'})).status,405);
});

test('security headers on the app, API and customer pages',async()=>{
 const c=makeClient();await c.signIn();
 const app=await c.raw('/');
 const csp=app.headers.get('content-security-policy')||'';
 assert.match(csp,/default-src 'self'/);assert.match(csp,/frame-ancestors 'none'/);assert.doesNotMatch(csp,/unsafe-eval/);
 assert.equal(app.headers.get('x-content-type-options'),'nosniff');
 const api=await c.raw('/api/auth/me');
 assert.equal(api.headers.get('x-content-type-options'),'nosniff');assert.match(api.headers.get('cache-control')||'',/no-store/);
 const cust=(await c.call('customers','POST',{name:'Jane'})).body.id;
 const link=(await c.call('customers/'+cust+'/hub-link','POST',{})).body;
 const hub=await c.raw(new URL(link.url).pathname);
 assert.match(hub.headers.get('content-security-policy'),/style-src 'self'/);assert.doesNotMatch(hub.headers.get('content-security-policy'),/unsafe-inline/);
 assert.equal(hub.headers.get('x-frame-options'),'DENY');
 assert.match(hub.headers.get('cache-control'),/no-store/);
});
