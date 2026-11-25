// Development workflow actions. No external payments or accounting calls.
export async function workflow(db,action,input){
 if(!input||typeof input!=='object'||Array.isArray(input))return {status:400,body:{error:'Invalid input'}};
 const sourceId=input.id;
 if(typeof sourceId!=='string'||sourceId.length>200||!sourceId.trim())return {status:400,body:{error:'Source ID required'}};
 if(action==='quote-to-job'){
 const title=typeof input.title==='string'?input.title.trim():'';
 if(!title||title.length>200)return {status:400,body:{error:'Job title required'}};
 const id='quote-job:'+sourceId;
 // Single conditional write prevents repeat conversion and copies customer/property server-side.
 const result=await db.prepare("INSERT INTO jobs(id,customer_id,quote_id,property_id,title,status) SELECT ?,q.customer_id,q.id,q.property_id,?,'unscheduled' FROM quotes q WHERE q.id=? AND q.status='approved' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.quote_id=q.id)").bind(id,title,sourceId).run();
 if(!result.meta.changes)return {status:409,body:{error:'Quote must be approved and not already linked to a job'}};
 return {status:201,body:{id}};
 }
 if(action==='job-to-invoice'){
 const id='job-invoice:'+sourceId;
 const result=await db.prepare("INSERT INTO invoices(id,job_id,total_cents,status) SELECT ?,j.id,q.total_cents,'draft' FROM jobs j JOIN quotes q ON q.id=j.quote_id AND q.customer_id=j.customer_id WHERE j.id=? AND j.status='completed' AND q.status='approved' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id=j.id)").bind(id,sourceId).run();
 if(!result.meta.changes)return {status:409,body:{error:'Job must be completed, linked to an approved quote and not already invoiced'}};
 return {status:201,body:{id}};
 }
 return {status:404,body:{error:'Unknown workflow'}};
}
