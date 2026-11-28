import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {makeClient} from './helpers.js';

const manifest=JSON.parse(readFileSync(new URL('../public/manifest.webmanifest',import.meta.url)));
const html=f=>readFileSync(new URL('../public/'+f,import.meta.url),'utf8');

test('manifest describes a standalone portrait app with required icons',()=>{
 assert.equal(manifest.display,'standalone');assert.equal(manifest.orientation,'portrait');
 assert.equal(manifest.start_url,'/');assert.equal(manifest.scope,'/');assert.ok(manifest.name&&manifest.short_name);
 assert.equal(manifest.background_color,manifest.theme_color);
 const sizes=manifest.icons.map(i=>i.sizes+':'+i.purpose);
 for(const s of ['192x192:any','512x512:any','512x512:maskable'])assert.ok(sizes.includes(s),s);
});

test('both entry pages carry the iOS standalone tags',()=>{
 for(const f of ['index.html','login.html']){
  const s=html(f);
  assert.match(s,/viewport-fit=cover/);assert.match(s,/maximum-scale=1/);
  assert.match(s,/apple-mobile-web-app-capable" content="yes"/);assert.match(s,/apple-mobile-web-app-status-bar-style/);
  assert.match(s,/apple-mobile-web-app-title" content="Jobfather"/);assert.match(s,/rel="manifest" href="\/manifest.webmanifest"/);
  assert.match(s,/rel="apple-touch-icon" sizes="180x180" href="\/apple-touch-icon.png"/);
 }
});

test('manifest, service worker and icons load without signing in; app data does not',async()=>{
 const c=makeClient();
 for(const p of ['/manifest.webmanifest','/sw.js','/icon-192.png','/icon-512.png','/icon-maskable-512.png','/apple-touch-icon.png'])assert.equal((await c.raw(p)).status,200,p);
 assert.equal((await c.raw('/app.js')).status,302,'app code still needs sign-in');
 assert.equal((await c.call('customers')).status,401);
});

test('service worker never caches data or dynamic routes',()=>{
 const sw=html('sw.js');
 const NEVER=new RegExp(/const NEVER = (\/.+\/);/.exec(sw)[1].slice(1,-1));
 for(const p of ['/u/abc','/brand/logo','/brand/theme.css','/api/expenses/x/receipt','/api/photos/x','/api/admin/export','/api/customers','/api/auth/me','/intake/website','/webhooks/stripe','/pay/abc','/print/quote/1','/oauth/google/callback','/calendar/x.ics','/hub/abc/quotes/1','/twilio/sms/incoming'])assert.ok(NEVER.test(p),p);
 for(const p of ['/','/app.js','/style.css','/icon-192.png'])assert.ok(!NEVER.test(p),p);
 assert.match(sw,/!res\.redirected/,'redirects (e.g. to login) are never cached');
});
