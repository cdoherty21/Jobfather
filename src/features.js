// Feature access and industry presets (commercial readiness). Modules can be switched off per company; the
// server refuses a switched-off module's API, and the app hides it. Nothing is deleted when a module is off.
// Junk removal keeps its own on/off switch (setting 'junk'), reported here as the 'junk' module.
import {getPlain,setPlain} from './settings.js';
import {audit} from './auth.js';

const httpError=(status,message)=>Object.assign(new Error(message),{status});
export const MODULES={
 phone:{label:'Phone & texting',hint:'Calls, texts, voicemail and the business number (Twilio).',api:/^\/api\/comms(\/|$)/,nav:['comms'],settings:['phone']},
 marketing:{label:'Marketing & reviews',hint:'Email/text campaigns, review requests and referrals.',api:/^\/api\/marketing(\/|$)/,nav:['marketing']},
 automations:{label:'Automations',hint:'Rules that follow up, remind and create work automatically.',api:/^\/api\/automations(\/|$)/,nav:['automations']},
 timesheets:{label:'Timesheets',hint:'Clock in/out, approvals and labor cost.',api:/^\/api\/time(\/|$)/,nav:['time']},
 catalog:{label:'Products & services',hint:'Price list used on quotes and invoices.',api:/^\/api\/catalog(\/|$)/,nav:['catalog']},
 junk:{label:'Junk removal tools',hint:'Load-based estimator, trucks, inventories and dump tickets.',api:/^\/api\/(junk\/(?!settings$)|inventory\/|jobs\/[^/]+\/(junk|vehicle)$)/,nav:[]},
};
export const INDUSTRIES={
 junk_removal:{label:'Junk removal',serviceName:'Junk removal services',junk:true},
 cleaning:{label:'Cleaning',serviceName:'Cleaning services',junk:false},
 landscaping:{label:'Lawn care & landscaping',serviceName:'Lawn care & landscaping services',junk:false},
 moving:{label:'Moving',serviceName:'Moving services',junk:false},
 handyman:{label:'Handyman & home repair',serviceName:'Handyman services',junk:false},
 other:{label:'Other service business',serviceName:'Services',junk:false},
};

let cache=null;
export const resetFeatureCache=()=>{cache=null;};
export async function disabledModules(env){
 if(cache&&cache.db===env.DB&&Date.now()-cache.at<30000)return cache.off;
 const [f,j]=await Promise.all([getPlain(env,'features'),getPlain(env,'junk')]);
 const off=[...(f?.off||[]).filter(k=>MODULES[k]&&k!=='junk'),...(j&&j.enabled===false?['junk']:[])];
 cache={db:env.DB,at:Date.now(),off};
 return off;
}
export async function moduleBlocked(env,path){
 const off=await disabledModules(env);
 return off.find(k=>MODULES[k].api.test(path))||null;
}
export async function getFeatures(env){
 const off=await disabledModules(env),f=await getPlain(env,'features')||{};
 return {industry:f.industry||null,industries:Object.entries(INDUSTRIES).map(([key,v])=>({key,label:v.label})),
  modules:Object.entries(MODULES).map(([key,m])=>({key,label:m.label,hint:m.hint,on:!off.includes(key)})),plan:{name:'Single company',billing:'off'}};
}
export async function saveFeatures(env,user,b){
 if(user.role!=='owner')throw httpError(403,'Only an owner can change features');
 const f=await getPlain(env,'features')||{};
 const off=new Set(f.off||[]);
 for(const [k,on] of Object.entries(b?.modules||{})){
  if(!MODULES[k])throw httpError(400,'Unknown feature');
  if(k==='junk'){const j=await getPlain(env,'junk')||{};await setPlain(env,'junk',{...j,enabled:!!on});continue;}
  on?off.delete(k):off.add(k);
 }
 const out={...f,off:[...off]};
 if(b?.industry!==undefined){
  const ind=INDUSTRIES[b.industry];if(!ind)throw httpError(400,'Choose an industry');
  out.industry=b.industry;
  if(b.applyPreset){
   const {getCompany}=await import('./documents.js');const co=await getCompany(env);
   await setPlain(env,'company',{...co,defaultServiceName:ind.serviceName});
   const j=await getPlain(env,'junk')||{};await setPlain(env,'junk',{...j,enabled:ind.junk});
  }
 }
 await setPlain(env,'features',out);cache=null;
 await audit(env.DB,user.id,'features.updated',JSON.stringify(b).slice(0,300));
 return getFeatures(env);
}
