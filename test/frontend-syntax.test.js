// Every app script must parse: a syntax error in one module would silently remove a whole feature from the app.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const VENDORED=new Set(['leaflet.js','qrcode.js','twilio-voice.min.js']);
test('front-end scripts have no syntax errors',()=>{
 const dir=mkdtempSync(join(tmpdir(),'jf-syntax-'));
 for(const f of readdirSync('public').filter(f=>f.endsWith('.js')&&!VENDORED.has(f))){
  const copy=join(dir,f.replace(/\.js$/,'.mjs'));writeFileSync(copy,readFileSync(join('public',f)));
  try{execFileSync(process.execPath,['--check',copy],{stdio:'pipe'});}
  catch(e){assert.fail(f+': '+String(e.stderr).split('\n').slice(0,5).join('\n'));}
 }
});
