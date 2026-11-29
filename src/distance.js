// Driving distances for mileage: home base (where the trucks start) → job → dump → home base.
// Free services only: Photon finds an address on the map, OSRM gives the road distance. When OSRM can't be
// reached, the distance is estimated (straight line × 1.3, the same rule the day route uses). Both are cached.
import {addressKey} from './address.js';
import {getCompany} from './documents.js';

const R=3958.8,rad=x=>x*Math.PI/180;
const crow=(a,b)=>{const dLat=rad(b.lat-a.lat),dLon=rad(b.lon-a.lon);const h=Math.sin(dLat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(h));};
const key=a=>addressKey(a)||String(a||'').trim().toLowerCase();

export async function locate(env,address){
 const a=String(address||'').trim();if(!a)return null;
 const k=key(a);
 const hit=await env.DB.prepare("SELECT lat,lon,found FROM geo_cache WHERE address_key=? AND (found=1 OR at>datetime('now','-7 days'))").bind(k).first();
 if(hit)return hit.found?{lat:hit.lat,lon:hit.lon}:null;
 let p=null;
 try{
  const res=await fetch('https://photon.komoot.io/api/?'+new URLSearchParams({q:a,limit:'1',lang:'en'}),{headers:{'User-Agent':'GG-Operations/1.0',Accept:'application/json'},signal:AbortSignal.timeout?.(5000)});
  if(res.ok){const [lon,lat]=(await res.json()).features?.[0]?.geometry?.coordinates||[];if(Number.isFinite(lat)&&Number.isFinite(lon))p={lat,lon};}
  else return null;// a busy service: don't remember a miss
 }catch{return null;}
 await env.DB.prepare('INSERT OR REPLACE INTO geo_cache(address_key,address,lat,lon,found,at) VALUES (?,?,?,?,?,datetime(\'now\'))').bind(k,a.slice(0,300),p?.lat??null,p?.lon??null,p?1:0).run();
 return p;
}
// Road miles between two addresses (one way), or null when an address can't be found.
export async function driveMiles(env,from,to){
 if(!from||!to)return null;
 const pk=key(from)+'→'+key(to);
 const hit=await env.DB.prepare("SELECT miles,minutes,source FROM drive_cache WHERE pair_key=? AND (source='road' OR at>datetime('now','-1 day'))").bind(pk).first();
 if(hit)return hit;
 const [a,b]=[await locate(env,from),await locate(env,to)];
 if(!a||!b)return null;
 let out=null;
 try{
  const res=await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`,{headers:{'User-Agent':'GG-Operations/1.0'},signal:AbortSignal.timeout?.(6000)});
  const r=res.ok?(await res.json()).routes?.[0]:null;
  if(r&&Number.isFinite(r.distance))out={miles:Math.round(r.distance/1609.344*10)/10,minutes:Math.round(r.duration/60),source:'road'};
 }catch{}
 if(!out){const m=crow(a,b)*1.3;out={miles:Math.round(m*10)/10,minutes:Math.round(m/30*60),source:'estimate'};}
 await env.DB.prepare('INSERT OR REPLACE INTO drive_cache(pair_key,miles,minutes,source,at) VALUES (?,?,?,?,datetime(\'now\'))').bind(pk,out.miles,out.minutes,out.source).run();
 return out;
}
// Where trucks start: the home base, or else the business address.
export async function homeBase(env){const co=await getCompany(env);return (co.homeBase||co.address||'').trim()||null;}

// The loop for one job: home base → job, job → dump, dump → home base (each one way).
export async function tripLegs(env,jobAddress,siteId){
 const home=await homeBase(env);
 const site=siteId?await env.DB.prepare('SELECT id,name,address FROM disposal_sites WHERE id=?').bind(siteId).first():await env.DB.prepare('SELECT id,name,address FROM disposal_sites WHERE is_default=1 AND active=1').first();
 const dump=site?.address||null;
 const [homeToJob,jobToDump,dumpToHome]=await Promise.all([driveMiles(env,home,jobAddress),driveMiles(env,jobAddress,dump),driveMiles(env,dump,home)]);
 return {home,dump:site?{id:site.id,name:site.name,address:dump}:null,homeToJob,jobToDump,dumpToHome,
  missing:[!home&&'home base (Settings → Company)',!dump&&'dump site address (Settings → Junk removal)',home&&jobAddress&&!homeToJob&&'the job address'].filter(Boolean)};
}
// Fills "miles from your home base" on dump sites that have an address (runs with the background tasks).
export async function fillSiteMiles(env){
 const home=await homeBase(env);if(!home)return {filled:0};
 let filled=0;
 for(const s of (await env.DB.prepare("SELECT id,address FROM disposal_sites WHERE address IS NOT NULL AND trim(address)<>'' AND miles_from_shop IS NULL LIMIT 5").all()).results){
  const d=await driveMiles(env,home,s.address);
  if(d){await env.DB.prepare('UPDATE disposal_sites SET miles_from_shop=? WHERE id=? AND miles_from_shop IS NULL').bind(d.miles,s.id).run();filled++;}
 }
 return {filled};
}
