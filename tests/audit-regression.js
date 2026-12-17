'use strict';
// Runs against temporary JSON by default, or an explicitly empty disposable loopback database.
const {startIsolatedServer, loginApi, TINY_PNG_DATA_URI}=require('./lib/testEnv');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {Client}=require('pg');
const {resolveDatabaseUrlForRuntime}=require('../lib/security');
const {spawnSync}=require('node:child_process');
async function run(){
  const pg=!!process.env.TEST_DATABASE_URL;
  const options={port:4163};
  if(pg){
    assert.equal(process.env.VSA_EMPTY_FIXTURE,'1');
    resolveDatabaseUrlForRuntime({...process.env,VSA_TEST_MODE:'1'});
  }
  const fixture=await startIsolatedServer(options);
  const {baseUrl,users,passes,dbPath}=fixture;
  const client=pg?new Client(process.env.TEST_DATABASE_URL):null;
  let total=0;
  function check(cond,label){assert.ok(cond,label);total++; console.log('PASS',label);}
  try{
    if(pg){
      await client.connect();
      for(const u of users) await client.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',[u.email,u.password,{role:u.role,name:u.name,active:true}]);
    }
    const staff=await loginApi(baseUrl,users[0].email,passes.superAdmin);
    const viewer=await loginApi(baseUrl,users[4].email,passes.viewer);
    const call=async(path,session,method='GET',payload,headers={})=>{
      const res=await fetch(baseUrl+path,{method,headers:{'Content-Type':'application/json',...session?.headers,...headers},body:JSON.stringify(payload)});
      const data=res.headers.get('content-type')?.includes('application/json')?await res.json():null;
      return {code:res.status,data,headers:res.headers};
    };
    if(!pg) {
      const data=JSON.parse(fs.readFileSync(dbPath));
      const legacy=require('node:crypto').randomBytes(20).toString('hex');
      data.users.push({id:31,email:'legacy@example.invalid',active:true,role:'ADMIN',password:legacy});
      fs.writeFileSync(dbPath,JSON.stringify(data));
      check((await call('/api/login',null,'POST',{email:'legacy@example.invalid',password:legacy})).code===401,'Legacy plaintext login refused');
    }
    check((await call('/api/me',staff)).data?.user?.role==='SUPER_ADMIN','Password login and live role');
    check((await call('/api/employees')).code===401,'Directory requires a login');
    const reg=await call('/api/public/register',null,'POST',{name:'Fixture Candidate',mobile:'9000000011',status:'Active',verificationStatus:'VERIFIED',department:'Test Dept'});
    check(reg.code===200,'Registration accepted');
    const id=reg.data.employeeId, path='/api/employees/'+id;
    const record=(await call(path,staff)).data, qr=record.secureToken;
    const verify='/api/verify-card?id='+id+'&token='+qr;
    check(record.status==='Pending'&&record.verificationStatus==='PENDING'&&!!qr,'Registration cannot self-approve');
    check((await call(verify)).data.verdict==='PENDING_VERIFICATION','Pending QR verdict');
    check((await call(path,viewer,'PUT',{status:'Active'})).code===403,'Read-only role cannot approve');
    check((await call(path,null,'DELETE')).code===401,'Anonymous delete refused');
    check((await call('/api/cards/export-pdf',viewer,'POST',{employeeId:id})).code===403,'Read-only role cannot export a card');
    check((await call(path,staff,'PUT',{status:'Unlisted'})).code===400,'Unknown status rejected');
    check((await call(path,staff,'PUT',{status:'Rejected',verificationStatus:'VERIFIED'})).data?.verificationStatus==='REJECTED','Rejection cannot retain verified state');
    const change=await call('/api/employees/bulk-status',staff,'POST',{employeeIds:[id],status:'Active'});
    check(change.code===200 && (await call(path,staff)).data.verificationStatus==='VERIFIED','Authorized bulk approval persists');
    check((await call(verify)).data.valid===true,'Approved QR valid');
    const bad=await call('/api/verify-card?id='+id+'&token=invalid');
    const unknown=await call('/api/verify-card?id=VSA-000000&token=invalid');
    check(bad.code===401&&unknown.code===401&&bad.data.verdict===unknown.data.verdict&&!bad.data.guard&&!unknown.data.guard,'Unknown and invalid QR return same denial');
    check((await call(path)).code===401&&(await call('/api/employees/VSA-000000')).code===401,'Missing credentials give uniform denial');
    const upload=token=>call('/api/upload-photo-by-token',null,'POST',{employeeId:id,token,photoBase64:TINY_PNG_DATA_URI});
    check((await upload(qr)).code===403,'Verification QR cannot update photo');
    check((await call(path+'/photo-invitation',viewer,'POST',{})).code===403,'Invitation requires employee update permission');
    const link=await call(path+'/photo-invitation',staff,'POST',{});
    check(link.code===200&&link.data.expiresInHours===24,'Staff can issue time-limited invitation');
    const token=new URLSearchParams(new URL(link.data.url).hash.slice(1)).get('token');
    check((await call('/api/get-employee-by-token?id='+id,null,'GET',undefined,{'X-Photo-Invitation':token})).code===200,'Bound photo invitation accepted');
    const results=await Promise.all([upload(token),upload(token)]);
    check(results.map(r=>r.code).sort().join(',')==='200,403','Exactly one concurrent upload accepted');
    check((await upload(token)).code===403,'Consumed invitation cannot overwrite photo');
    const media=await call(path+'/photo?token='+qr);
    check(media.code===200&&media.headers.get('cache-control').includes('no-store'),'Authorized photo not cacheable');
    check((await call(path+'/signature?token='+qr)).code===401,'Signatures require staff permission');
    const publicRecord=(await call(verify)).data;
    check(!['bloodGroup','mobile','fatherName','joiningDate','secureToken'].some(k=>k in publicRecord.guard),'Public result excludes private fields');
    const view=(await call(path+'/profile',viewer)).data;
    check(view.employee && !JSON.stringify(view).includes(qr) && !view.auditLogs.length,'Viewer profile hides QR and audit history');
    const filtered=await call('/api/employees?search=Fixture&department=Test%20Dept&page=1&limit=10&fields=summary',viewer);
    check(filtered.code===200&&JSON.stringify(filtered.data).includes(id)&&!JSON.stringify(filtered.data).includes(qr),'Directory search, filter and summary redact QR');
    check((await call('/api/db/import',staff,'POST',{employees:[]})).code===403,'Snapshot replacement disabled');
    check((await call(verify)).headers.get('x-robots-tag').includes('noindex'),'Personal response excludes indexing');
    check((await call(path,staff,'PUT',{status:'Suspended'})).code===200 && !(await call(verify)).data.valid && (await call(path+'/photo?token='+qr)).code===401,'Suspended employee QR and photo blocked');
    if (pg) {
      const row=(await client.query('SELECT canonical_status, verification_status FROM employees WHERE id=$1',[id])).rows[0];
      check(row.canonical_status==='SUSPENDED' && row.verification_status!=='VERIFIED','PostgreSQL relational and JSON state agree');
      const schema=await client.query("SELECT contype, count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace GROUP BY contype");
      console.log('Fixture constraints',JSON.stringify(schema.rows));
    }
    const proj=await call('/api/deployment-projects',staff,'POST',{name:'Synthetic site',location:'Test district',department:'Test Unit'});
    const site=proj.data?.project?.id;
    check(proj.code===201 && !!site,'Deployment and location created');
    const candidate=await call('/api/public/register',null,'POST',{name:'Second Candidate',mobile:'9000000022',deploymentProjectId:site});
    const cid=candidate.data.employeeId;
    check(candidate.code===200&&!!cid,'Candidate assigned to project');
    const grouped=[cid,id];
    const remove=target=>call('/api/employees/bulk-delete',staff,'POST',{employeeIds:grouped,rejectedProjectId:target});
    check((await remove(site)).code===409,'Pending candidates protected from rejected-only deletion');
    const reject=await call('/api/employees/bulk-status',staff,'POST',{employeeIds:grouped,pendingProjectId:site,status:'Rejected'});
    check(reject.data.count===1 && (await call(path,staff)).data.status==='Suspended','Project rejection only affects pending candidates at that site');
    check((await remove('different-site')).code===409,'Wrong site cannot remove rejected candidate');
    check((await remove(site)).data?.count===1 && (await call('/api/employees/'+cid,staff)).code===404,'Confirmed scoped deletion returns actual count');
    check((await call('/api/employees/'+cid,staff,'DELETE')).code===404,'Repeated deletion reports missing record');
    check((await call(path,staff,'DELETE')).code===200 && (await call(path,staff)).code===404,'Authorized fixture deletion persists');
    check((await call('/api/logout',viewer,'POST',{})).code===200 && (await call('/api/me',viewer)).code===401,'Old session denied after logout');
    if(pg)await client.query("UPDATE users SET is_active=false WHERE email=$1",[users[0].email]);
    else {const data=JSON.parse(fs.readFileSync(dbPath)); data.users=data.users.slice(1); fs.writeFileSync(dbPath,JSON.stringify(data));}
    check((await call('/api/me',staff)).code===401,pg?'Disabled account denied':'Removed account denied');
    const boot=spawnSync(process.execPath,['server.js'],{env:{NODE_ENV:'production',PATH:process.env.PATH,DATABASE_URL:'',JWT_SECRET:'',KILL_SWITCH_KEY:'',PUBLIC_ORIGIN:''},timeout:5000,encoding:'utf8'});
    check(boot.status===1 && boot.stderr.includes('Production requires'),'Production fails closed with missing settings');
    console.log('TOTAL',pg?'PostgreSQL':'JSON',total);
  } finally {if(client)await client.end();await fixture.stop();}
}
run().catch(e=>{console.error(e.message,e.stack.split('\n')[1]);process.exitCode=1;});
