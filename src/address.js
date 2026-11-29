// Address helpers shared by clients (billing address), properties (site addresses), documents and QuickBooks.
// Addresses are stored in parts (street, unit, city, state, zip) and as one formatted line for maps and calendars.
const STATES={alabama:'AL',alaska:'AK',arizona:'AZ',arkansas:'AR',california:'CA',colorado:'CO',connecticut:'CT',delaware:'DE','district of columbia':'DC',florida:'FL',georgia:'GA',hawaii:'HI',idaho:'ID',illinois:'IL',indiana:'IN',iowa:'IA',kansas:'KS',kentucky:'KY',louisiana:'LA',maine:'ME',maryland:'MD',massachusetts:'MA',michigan:'MI',minnesota:'MN',mississippi:'MS',missouri:'MO',montana:'MT',nebraska:'NE',nevada:'NV','new hampshire':'NH','new jersey':'NJ','new mexico':'NM','new york':'NY','north carolina':'NC','north dakota':'ND',ohio:'OH',oklahoma:'OK',oregon:'OR',pennsylvania:'PA','rhode island':'RI','south carolina':'SC','south dakota':'SD',tennessee:'TN',texas:'TX',utah:'UT',vermont:'VT',virginia:'VA',washington:'WA','west virginia':'WV',wisconsin:'WI',wyoming:'WY','puerto rico':'PR'};
const CODES=new Set(Object.values(STATES));
export const PARTS=['street','unit','city','state','zip'];
const clip=(v,n)=>{const s=String(v??'').replace(/\s+/g,' ').trim();return s?s.slice(0,n):null;};

// "New York" / "ny" / "NY" → "NY"; anything else is kept as typed (e.g. another country's region).
export function stateCode(s){const t=clip(s,40);if(!t)return null;const u=t.toUpperCase();if(CODES.has(u))return u;return STATES[t.toLowerCase()]||t;}

// Cleans user input into parts; returns null when every part is empty. Throws on clearly invalid values.
export function cleanParts(p){
 if(!p||typeof p!=='object')return null;
 const out={street:clip(p.street,200),unit:clip(p.unit,60),city:clip(p.city,100),state:stateCode(p.state),zip:clip(p.zip,20)};
 if(!Object.values(out).some(Boolean))return null;
 if(out.zip&&!/^[0-9A-Za-z -]{3,10}$/.test(out.zip))throw Object.assign(new Error('ZIP code looks wrong'),{status:400});
 if(!out.street)throw Object.assign(new Error('Enter the street address'),{status:400});
 return out;
}
// One line: "12 Elm St, Apt 4, Penfield, NY 14526".
export function formatAddress(p){
 if(!p)return '';
 return [p.street,p.unit,p.city,[p.state,p.zip].filter(Boolean).join(' ')].map(x=>String(x||'').trim()).filter(Boolean).join(', ');
}
// Best-effort split of an older one-line address into parts (used to pre-fill edit forms and for QuickBooks).
export function parseAddress(line){
 const parts=String(line||'').split(',').map(s=>s.trim()).filter(Boolean);
 if(!parts.length)return null;
 const out={street:parts[0],unit:null,city:null,state:null,zip:null};
 let rest=parts.slice(1);
 if(rest.length&&/^(usa|us|united states( of america)?)$/i.test(rest[rest.length-1]))rest=rest.slice(0,-1);
 const last=rest[rest.length-1]||'';
 const m=/^([A-Za-z .]{2,30}?)\s*(\d{5}(?:-\d{4})?)?$/.exec(last);
 if(rest.length>=2&&m&&(m[2]||CODES.has(stateCode(m[1])))){out.state=stateCode(m[1]);out.zip=m[2]||null;rest=rest.slice(0,-1);}
 else if(rest.length&&/^\d{5}(-\d{4})?$/.test(last)){out.zip=last;rest=rest.slice(0,-1);}
 if(rest.length){out.city=rest[rest.length-1];rest=rest.slice(0,-1);}
 if(rest.length)out.unit=rest.join(', ');
 return out;
}
// Comparable key: case, punctuation, common abbreviations and ZIP+4 don't matter.
const ABBR={street:'st',avenue:'ave',road:'rd',drive:'dr',lane:'ln',court:'ct',boulevard:'blvd',place:'pl',terrace:'ter',circle:'cir',highway:'hwy',parkway:'pkwy',north:'n',south:'s',east:'e',west:'w',apartment:'apt',suite:'ste',unit:'unit'};
export function addressKey(a){
 const p=typeof a==='string'?parseAddress(a):a;if(!p)return '';
 const norm=s=>String(s||'').toLowerCase().replace(/[.#,]/g,' ').split(/\s+/).filter(Boolean).map(w=>ABBR[w]||w).join(' ');
 return [norm(p.street),norm(p.unit),norm(p.city),norm(stateCode(p.state)),String(p.zip||'').slice(0,5)].join('|');
}
export const sameAddress=(a,b)=>{const x=addressKey(a),y=addressKey(b);return !!x&&x===y;};

// Billing address of a client row (customers.billing_*), or null.
export function billingOf(c){
 if(!c)return null;
 const p={street:c.billing_street,unit:c.billing_unit,city:c.billing_city,state:c.billing_state,zip:c.billing_zip};
 return p.street?p:null;
}
