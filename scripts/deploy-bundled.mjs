// Deploys with the files in public/ bundled into the Worker instead of uploaded as static assets.
// Use this where the asset-upload step is not possible (e.g. behind a credential-injecting proxy).
// Normal deploys: `npm run deploy` (wrangler deploy with [assets]).
import {readFileSync,readdirSync,writeFileSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
const root=resolve(new URL('..',import.meta.url).pathname);
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.webp':'image/webp','.png':'image/png','.ico':'image/x-icon','.webmanifest':'application/manifest+json'};
const binary=new Set(['.webp','.png','.ico']);
const files={};
for(const f of readdirSync(join(root,'public'))){const ext=f.slice(f.lastIndexOf('.'));files['/'+f]=binary.has(ext)?[types[ext],readFileSync(join(root,'public',f)).toString('base64'),1]:[types[ext]||'text/plain; charset=utf-8',readFileSync(join(root,'public',f),'utf8')];}
files['/']=files['/index.html'];
const dir=mkdtempSync(join(tmpdir(),'jobfather-deploy-'));
writeFileSync(join(dir,'entry.mjs'),`import app from ${JSON.stringify(join(root,'src/index.js'))};
const files=${JSON.stringify(files)};
const ASSETS={async fetch(req){const f=files[new URL(req.url).pathname];if(!f)return new Response('Not found',{status:404});const body=f[2]?Uint8Array.from(atob(f[1]),c=>c.charCodeAt(0)):f[1];return new Response(req.method==='HEAD'?null:body,{headers:{'Content-Type':f[0],...(f[2]?{'Cache-Control':'public, max-age=86400'}:{})}});}};
export default {fetch:(req,env,ctx)=>app.fetch(req,{...env,ASSETS},ctx),scheduled:(ev,env,ctx)=>app.scheduled(ev,{...env,ASSETS},ctx)};
`);
let toml=readFileSync(join(root,'wrangler.toml'),'utf8')
 .replace(/^main = .*$/m,'main = "./entry.mjs"')
 .replace(/^\[assets\][\s\S]*?(?=^\[)/m,'')
 .replace(/^migrations_dir = .*$/m,'migrations_dir = '+JSON.stringify(join(root,'migrations')));
writeFileSync(join(dir,'wrangler.toml'),toml);
execFileSync(join(root,'node_modules/.bin/wrangler'),['deploy',...process.argv.slice(2)],{cwd:dir,stdio:'inherit'});
