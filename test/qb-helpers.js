// In-memory stand-in for the QuickBooks Online API: stores entities, tracks SyncTokens, answers the queries the app uses.
export function fakeQuickBooks(){
 const db={Customer:new Map(),Invoice:new Map(),Payment:new Map(),Purchase:new Map()};let seq=100,clock=Date.parse('2026-01-01T00:00:00Z');
 const calls=[];
 const save=(type,obj)=>{const id=obj.Id||String(++seq);const prev=db[type].get(id);
  if(prev&&String(obj.SyncToken)!==String(prev.SyncToken))return {error:{code:'5010',Message:'Stale Object Error'}};
  const rec={...(obj.sparse&&prev?prev:{}),...obj,Id:id,SyncToken:String(prev?Number(prev.SyncToken)+1:0),MetaData:{LastUpdatedTime:new Date(clock+=1000).toISOString()}};delete rec.sparse;
  db[type].set(id,rec);return {rec};};
 const fetch=async(url,init={})=>{
  url=String(url);calls.push([init.method||'GET',url]);
  if(url.includes('oauth2/v1/tokens'))return Response.json({access_token:'at2',refresh_token:'rt2',expires_in:3600,x_refresh_token_expires_in:8640000});
  const m=/\/v3\/company\/999\/([a-z]+)(?:\/(\d+))?\?(.*)$/.exec(url);if(!m)throw new Error('unexpected '+url);
  const [,entity,id,qs]=m,params=new URLSearchParams(qs);
  if(entity==='query'){
   const q=params.get('query');
   let r;
   if((r=/from Customer where DisplayName = '(.*)'$/.exec(q))){const name=r[1].replace(/\\'/g,"'");return Response.json({QueryResponse:{Customer:[...db.Customer.values()].filter(c=>c.DisplayName===name)}});}
   if((r=/from Customer where Metadata.LastUpdatedTime >= '(.+?)' orderby .* startposition (\d+) maxresults (\d+)/.exec(q))){
    const list=[...db.Customer.values()].filter(c=>c.MetaData.LastUpdatedTime>=new Date(r[1]).toISOString()).sort((a,b)=>a.MetaData.LastUpdatedTime.localeCompare(b.MetaData.LastUpdatedTime));
    return Response.json({QueryResponse:{Customer:list.slice(Number(r[2])-1,Number(r[2])-1+Number(r[3]))}});}
   if(/from Account/.test(q))return Response.json({QueryResponse:{Account:[{Id:'35',Name:'Checking',AccountType:'Bank'},{Id:'80',Name:'Dump Fees',AccountType:'Expense'},{Id:'81',Name:'Labor',AccountType:'Cost of Goods Sold'}]}});
   if(/from Item/.test(q))return Response.json({QueryResponse:{Item:[{Id:'7',Name:'Junk Removal'}]}});
   throw new Error('query '+q);
  }
  const type=entity[0].toUpperCase()+entity.slice(1);
  if(init.method==='GET'||!init.method){const rec=db[type].get(id);return rec?Response.json({[type]:rec}):Response.json({Fault:{Error:[{code:'610',Message:'Not found'}]}},{status:400});}
  const body=JSON.parse(init.body);
  if(params.get('operation')==='void'){const prev=db[type].get(body.Id);db[type].set(body.Id,{...prev,Voided:true,SyncToken:String(Number(prev.SyncToken)+1)});return Response.json({[type]:db[type].get(body.Id)});}
  if(type==='Customer'&&!body.Id&&[...db.Customer.values()].some(c=>c.DisplayName===body.DisplayName))return Response.json({Fault:{Error:[{code:'6240',Message:'Duplicate Name Exists Error'}]}},{status:400});
  const r=save(type,body);
  if(r.error)return Response.json({Fault:{Error:[r.error]}},{status:400});
  return Response.json({[type]:r.rec});
 };
 return {db,calls,fetch,addCustomer:(name,email)=>save('Customer',{DisplayName:name,PrimaryEmailAddr:email?{Address:email}:undefined}).rec};
}
