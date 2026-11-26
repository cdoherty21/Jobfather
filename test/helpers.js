import worker from '../src/index.js';
import {createD1} from './d1.js';
const PASSWORD='integration-test-password-0123456789';
const origin='https://jobfather.test';
export function makeClient(extraEnv={}){
 const env={DB:createD1(),DEV_PASSWORD:PASSWORD,APP_ENCRYPTION_KEY:'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',ASSETS:{fetch:async()=>new Response('asset')},...extraEnv};
 let cookie='';
 const raw=async(path,init={})=>{
  const headers={...(init.headers||{})};if(cookie)headers.Cookie=cookie;
  const res=await worker.fetch(new Request(origin+path,{...init,headers,redirect:'manual'}),env);
  const set=res.headers.get('Set-Cookie');if(set)cookie=set.split(';')[0];
  return res;
 };
 const call=async(path,method='GET',body)=>{
  const init={method,headers:{}};
  if(body!==undefined){init.headers['Content-Type']='application/json';init.headers.Origin=origin;init.body=JSON.stringify(body);}
  const res=await raw('/api/'+path,init);
  return {status:res.status,body:await res.json()};
 };
 const signIn=async(username='owner',password=PASSWORD)=>call('auth/login','POST',{username,password});
 return {env,call,raw,signIn,logout:()=>{cookie='';}};
}
