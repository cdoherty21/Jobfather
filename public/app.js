const $=s=>document.querySelector(s), view=$('#view'), notice=$('#notice');
const money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
function el(tag,text,parent){const x=document.createElement(tag);if(text!=null)x.textContent=text;if(parent)parent.append(x);return x;}
async function api(path,method='GET',body){const r=await fetch('/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw Error(data.error||'Request failed');return data;}
const modules={
 customers:['name','email','phone'],
 properties:['customer_id','address'],
 requests:['customer_id','description','status'],
 quotes:['customer_id','property_id','total_cents','estimated_cost_cents','status'],
 jobs:['customer_id','quote_id','property_id','title','scheduled_start','scheduled_end','status'],
 invoices:['job_id','total_cents','status'],
 expenses:['job_id','category','amount_cents','weight_lb'],
 payments:['invoice_id','amount_cents','provider','reference','created_at']
};
const readOnly=new Set(['payments']);
const columns=t=>t==='invoices'?[...modules.invoices,'paid_cents']:modules[t];
const statuses={requests:['new','reviewing','quoted','closed'],quotes:['draft','sent','approved','declined','expired'],jobs:['unscheduled','scheduled','in_progress','completed','cancelled'],invoices:['draft','sent','void']};
const links={customer_id:'customers',property_id:'properties',quote_id:'quotes',job_id:'jobs'};
const title=s=>s.replace(/_id$/,'').replace(/_cents$/,' ($)').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
let current='dashboard',page=0,version=0;
async function formFor(table,record,parent,refresh){
 const form=el('form',null,parent),controls={};
 for(const k of modules[table]){
 const label=el('label',title(k),form);let input;
 if(k==='status'||links[k]){input=el('select',null,label);el('option','Select…',input).value='';const items=k==='status'?statuses[table].map(s=>({id:s,name:s})):await api(links[k]+'?limit=100');for(const row of items){const opt=el('option',row.name||row.title||row.address||row.id,input);opt.value=row.id;}if(record&&links[k])input.disabled=true;}
 else{input=el('input',null,label);if(k.endsWith('_cents')||k==='weight_lb'){input.type='number';input.min='0';input.step=k.endsWith('_cents')?'0.01':'any';}else if(k.startsWith('scheduled_'))input.type='datetime-local';else if(k==='email')input.type='email';}
 let v=record?.[k];if(v!=null){if(k.endsWith('_cents'))v=v/100;if(k.startsWith('scheduled_')){const d=new Date(v);v=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);}input.value=v;}
 controls[k]=input;
 }
 const save=el('button',record?'Save changes':'Create record',form);save.type='submit';
 form.addEventListener('submit',async e=>{e.preventDefault();save.disabled=true;notice.textContent='';try{const body={};for(const [k,x] of Object.entries(controls)){if(x.disabled)continue;if(!x.value){if(record&&!['status'].includes(k)&&!k.endsWith('_cents'))body[k]=null;continue;}body[k]=k.endsWith('_cents')?Math.round(Number(x.value)*100):k==='weight_lb'?Number(x.value):k.startsWith('scheduled_')?new Date(x.value).toISOString():x.value;}await api(table+(record?'/'+record.id:''),record?'PATCH':'POST',body);notice.textContent='Saved.';await refresh();}catch(err){notice.textContent=err.message;}finally{save.disabled=false;}});
}
async function records(table,root){const rows=await api(table+'?limit=50&offset='+page*50);const toolbar=el('div',null,root);toolbar.className='toolbar';const editor=el('div',null,root);const add=readOnly.has(table)?{}:el('button','New '+title(table).replace(/s$/,''),toolbar);add.onclick=()=>{editor.replaceChildren();formFor(table,null,editor,()=>render()).catch(e=>notice.textContent=e.message);};
 const wrap=el('div',null,root);wrap.className='panel table-wrap';const t=el('table',null,wrap),head=el('tr',null,el('thead',null,t));for(const k of columns(table))el('th',title(k),head);el('th','Action',head);const tb=el('tbody',null,t);
 for(const row of rows){const tr=el('tr',null,tb);for(const k of columns(table)){const v=row[k];const td=el('td',v==null?'—':k.endsWith('_cents')?money(v):k.startsWith('scheduled_')?new Date(v).toLocaleString():v,tr);if(k==='phone'&&v){td.replaceChildren();const a=el('a',v,td);a.href='tel:'+String(v).replace(/[^+0-9]/g,'');}}const actions=el('td',null,tr);const locked=readOnly.has(table)||(table==='invoices'&&['partial','paid'].includes(row.status));const edit=locked?{}:el('button','Edit',actions);edit.onclick=()=>{editor.replaceChildren();formFor(table,row,editor,()=>render()).catch(e=>notice.textContent=e.message);};if(table==='quotes'){const items=el('button','Line items',actions);items.onclick=()=>{editor.replaceChildren();lineItems(row,editor).catch(e=>notice.textContent=e.message);};}if(table==='invoices'&&['sent','partial'].includes(row.status)){const pay=el('button','Record payment',actions);pay.onclick=()=>{editor.replaceChildren();paymentForm(row,editor);};}if(table==='quotes'&&row.status==='approved'){const convert=el('button','Create job',actions);convert.onclick=()=>{editor.replaceChildren();const f=el('form',null,editor);const input=el('input',null,el('label','Job title',f));input.required=true;input.maxLength=200;el('button','Convert approved quote',f).type='submit';f.onsubmit=async e=>{e.preventDefault();try{await api('workflows/quote-to-job','POST',{id:row.id,title:input.value});notice.textContent='Job created.';current='jobs';page=0;await render();}catch(err){notice.textContent=err.message;}};};}if(table==='jobs'&&row.status==='completed'&&row.quote_id){const invoice=el('button','Create invoice',actions);invoice.onclick=async()=>{invoice.disabled=true;try{await api('workflows/job-to-invoice','POST',{id:row.id});notice.textContent='Draft invoice created.';current='invoices';page=0;await render();}catch(err){notice.textContent=err.message;}finally{invoice.disabled=false;}};}}
 if(!rows.length)el('p','No records on this page.',wrap);const prev=el('button','Previous',toolbar),next=el('button','Next',toolbar);prev.disabled=page===0;next.disabled=rows.length<50;prev.onclick=()=>{page--;render();};next.onclick=()=>{page++;render();};el('span','Page '+(page+1),toolbar);
}
async function dashboard(root){const d=await api('dashboard');const grid=el('div',null,root);grid.className='cards';for(const [label,value] of [['Customers',d.customers],['Active jobs',d.activeJobs],['Approved quotes',money(d.approvedQuoteCents)],['Outstanding invoices',money(d.outstandingInvoiceCents)]]){const c=el('div',null,grid);c.className='card';el('span',label,c);el('strong',value,c);}el('h2','Your command center',root);el('p','Create customers, record requests, prepare quotes and schedule jobs using the navigation. External services are not connected.',root);}
function estimator(root){const f=el('form',null,root),fields={};const defaults={workers:3,hours:8,days:1,wageCents:2000,weightLb:1000,disposalCentsPerLb:5.2,mileageCents:0,overheadCents:0,marginBps:4500};const names={wageCents:'Hourly wage (cents)',disposalCentsPerLb:'Disposal cents per pound',marginBps:'Target margin (basis points; 4500 = 45%)',mileageCents:'Travel cost (cents)',overheadCents:'Other costs (cents)',weightLb:'Weight (lb)'};
 for(const [k,v] of Object.entries(defaults)){const input=el('input',null,el('label',names[k]||title(k),f));input.type='number';input.min='0';input.step='any';input.required=true;input.value=v;fields[k]=input;}el('button','Calculate',f).type='submit';const result=el('div',null,root);result.className='panel';f.onsubmit=async e=>{e.preventDefault();try{const d=await api('estimate','POST',Object.fromEntries(Object.entries(fields).map(([k,x])=>[k,Number(x.value)])));result.replaceChildren();for(const [k,v] of Object.entries(d))el('p',k.replace('Cents','')+': '+money(v),result);}catch(e){notice.textContent=e.message;}};}
async function schedule(root){const jobs=await api('jobs?limit=100');const sorted=jobs.filter(j=>j.scheduled_start).sort((a,b)=>a.scheduled_start.localeCompare(b.scheduled_start));const panel=el('div',null,root);panel.className='panel';el('p','Schedule preview — first 100 job records. Edit dates from Jobs.',panel);for(const j of sorted)el('p',new Date(j.scheduled_start).toLocaleString()+' · '+j.title+' · '+j.status,panel);if(!sorted.length)el('p','No scheduled jobs.',panel);}
async function lineItems(quote,root){
 const panel=el('div',null,root);panel.className='panel';el('h2','Line items',panel);
 const editable=quote.status==='draft';if(!editable)el('p','Line items are locked because this quote is '+quote.status+'.',panel);
 const items=await api('quote_line_items?limit=100&quote_id='+encodeURIComponent(quote.id));
 const reload=async()=>{root.replaceChildren();await lineItems((await api('quotes/'+encodeURIComponent(quote.id))),root);};
 const wrap=el('div',null,panel);wrap.className='table-wrap';const t=el('table',null,wrap),head=el('tr',null,el('thead',null,t));
 for(const h of ['Description','Qty','Unit price','Line total','Type','Action'])el('th',h,head);const tb=el('tbody',null,t);
 let form,controls,editing=null;
 for(const it of items){const tr=el('tr',null,tb);el('td',it.description,tr);el('td',String(it.quantity),tr);el('td',money(it.unit_price_cents),tr);
 const counted=!it.optional||it.selected;el('td',counted?money(Math.round(it.quantity*it.unit_price_cents)):'—',tr);el('td',it.optional?(it.selected?'Optional · selected':'Optional · not selected'):'Required',tr);
 const act=el('td',null,tr);if(editable){const e=el('button','Edit',act);e.onclick=()=>{editing=it;controls.description.value=it.description;controls.quantity.value=it.quantity;controls.unit_price.value=it.unit_price_cents/100;controls.optional.checked=!!it.optional;save.textContent='Save line item';};
 if(it.optional){const tog=el('button',it.selected?'Unselect':'Select',act);tog.onclick=async()=>{try{await api('quote_line_items/'+it.id,'PATCH',{selected:!it.selected});await reload();}catch(err){notice.textContent=err.message;}};}}}
 if(!items.length)el('p','No line items yet.',panel);
 const sum=items.filter(i=>!i.optional||i.selected).reduce((n,i)=>n+Math.round(i.quantity*i.unit_price_cents),0);
 el('p','Line item total: '+money(sum)+' · Quote total on record: '+money(quote.total_cents),panel);
 if(!editable)return;
 form=el('form',null,root);controls={};
 controls.description=el('input',null,el('label','Description',form));controls.description.required=true;controls.description.maxLength=4000;
 controls.quantity=el('input',null,el('label','Quantity',form));Object.assign(controls.quantity,{type:'number',min:'0.01',step:'any',required:true,value:'1'});
 controls.unit_price=el('input',null,el('label','Unit price ($)',form));Object.assign(controls.unit_price,{type:'number',min:'0',step:'0.01',required:true});
 const ol=el('label','Optional item',form);controls.optional=el('input',null,ol);controls.optional.type='checkbox';
 const save=el('button','Add line item',form);save.type='submit';
 form.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{const body={description:controls.description.value,quantity:Number(controls.quantity.value),unit_price_cents:Math.round(Number(controls.unit_price.value)*100),optional:controls.optional.checked};
 if(editing)await api('quote_line_items/'+editing.id,'PATCH',body);else await api('quote_line_items','POST',{...body,quote_id:quote.id,position:items.length,selected:!body.optional});notice.textContent='Line item saved.';await reload();}catch(err){notice.textContent=err.message;}finally{save.disabled=false;}};
 if(items.length){const recalc=el('button','Set quote total from line items',root);recalc.onclick=async()=>{recalc.disabled=true;try{const r=await api('workflows/quote-recalculate','POST',{id:quote.id});notice.textContent='Quote total set to '+money(r.total_cents)+'.';await render();}catch(err){notice.textContent=err.message;recalc.disabled=false;}};}
}
function paymentForm(invoice,root){
 const balance=invoice.total_cents-(invoice.paid_cents||0);const f=el('form',null,root);el('p','Balance due: '+money(balance),f);
 const amount=el('input',null,el('label','Amount ($)',f));Object.assign(amount,{type:'number',min:'0.01',step:'0.01',max:String(balance/100),required:true,value:String(balance/100)});
 const provider=el('select',null,el('label','Method',f));for(const m of ['cash','check','other'])el('option',m,provider).value=m;
 const reference=el('input',null,el('label','Reference (check #, optional)',f));reference.maxLength=200;
 const key=crypto.randomUUID();const save=el('button','Record payment',f);save.type='submit';
 f.onsubmit=async e=>{e.preventDefault();save.disabled=true;try{const r=await api('workflows/record-payment','POST',{id:invoice.id,amount_cents:Math.round(Number(amount.value)*100),provider:provider.value,reference:reference.value.trim()||null,key});notice.textContent=r.duplicate?'Payment was already recorded.':'Payment recorded.';await render();}catch(err){notice.textContent=err.message;save.disabled=false;}};
}
const pages=['dashboard','customers','properties','requests','quotes','jobs','schedule','invoices','payments','expenses','estimator','integrations'];
for(const p of pages){const b=el('button',title(p),$('#nav'));b.dataset.page=p;b.onclick=()=>{current=p;page=0;notice.textContent='';render();};}
async function render(){const token=++version;$('#heading').textContent=title(current);for(const b of $('#nav').children)b.classList.toggle('active',b.dataset.page===current);const root=el('div');view.replaceChildren(root);try{if(current==='dashboard')await dashboard(root);else if(current==='estimator')estimator(root);else if(current==='schedule')await schedule(root);else if(current==='integrations'){for(const t of ['Stripe — not connected','QuickBooks — not connected','Grasshopper — phone links only; no automated sync']){const p=el('div',t,root);p.className='panel';}}else await records(current,root);}catch(e){if(token===version)notice.textContent=e.message;}}
render();