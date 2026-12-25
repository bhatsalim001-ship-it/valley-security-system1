'use strict';
// Check single-card output using only an empty loopback fixture. PDF bytes stay in memory.
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { PDFParse } = require('pdf-parse');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL);
  const {url} = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE,'1');
  const pg = url ? new Client(url) : null;
  const fixture = await startIsolatedServer({port:4491});
  const {baseUrl,users,passes} = fixture;
  try {
    if (pg) {
      await pg.connect();
      for (const u of users) await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [u.email,u.password,{role:u.role,name:u.name,active:true}]);
    }
    const admin = await loginApi(baseUrl,users[0].email,passes.superAdmin);
    const hr = await loginApi(baseUrl,users[2].email,passes.hr);
    const request = (path,body,method='POST',session=admin) =>
      fetch(baseUrl+'/api/'+path,{method,headers:session.headers,body:JSON.stringify(body)});
    const create = async (name,status='Active')=>{
      const res=await request('employees',{name,status,designation:'Guard',department:'North'});
      assert.equal(res.status,201);
      return res.json();
    };
    const pdf = (data,session)=>request('cards/export-pdf',data,'POST',session);
    const gone = await create('Removed Example');
    assert.equal((await request('employees/'+gone.id,undefined,'DELETE')).status,200);
    const removed = await pdf({employeeId:gone.id,employee:gone});
    console.log('Export after removal',removed.status,removed.headers.get('content-type'));
    assert.equal(removed.status,404);
    assert.equal((await pdf({employee:gone})).status,404);
    assert.equal((await pdf({employee:{name:'No Selection'}})).status,400);

    const active = await create('Current Example');
    const pending = await create('Pending Example','Pending');
    const suspended = await create('Suspended Example','Suspended');
    const archived = await create('Archived Example');
    assert.equal((await request('employees/'+archived.id+'/archive',{reason:'Fixture'})).status,200);
    assert.equal((await pdf({employeeId:active.id,employee:pending})).status,400);
    assert.equal((await pdf({employeeId:active.id},hr)).status,403);
    for (const employee of [pending,suspended,archived]) {
      const response = await pdf({employeeId:employee.id,employee:{...employee,status:'Active'}});
      assert.equal(response.status,409);
      assert.match(response.headers.get('content-type'),/json/);
    }
    console.log('PASS deleted, mismatched, unauthorized, pending, suspended and archived card requests blocked');

    const good = await pdf({employee:{id:active.id,name:'Old Example'},side:'front'});
    assert.equal(good.status,200);
    const parser = new PDFParse({data:new Uint8Array(await good.arrayBuffer())});
    try {
      const output = await parser.getText();
      assert.match(output.text,/current\s+example/i);
      assert.doesNotMatch(output.text,/old\s+example/i);
    } finally {await parser.destroy();}
    console.log('PASS persisted name and ID take precedence over a cached copy');

    const validate = require('../services/pdfGenerator').validateEmployeeForBatchPdf;
    for (const stale of [{status:undefined},{status:'Unknown'},{canonicalStatus:'SUSPENDED'},{isArchived:true}]) {
      assert.equal(validate({...active,...stale}).valid,false);
    }
    assert.equal(validate({...active,documents:{photo:'/api/employees/'+active.id+'/photo'}},{requirePhoto:true}).valid,false);
    if (pg) {
      for (const change of ["status='Suspended'", "canonical_status='SUSPENDED'", 'is_archived=true']) {
        await pg.query('UPDATE employees SET '+change+' WHERE id=$1',[active.id]);
        assert.equal((await pdf({employeeId:active.id})).status,409);
        assert.equal((await request('cards/export-sheet-pdf',{employeeIds:[active.id]})).status,400);
        const detail=await request('employees/'+active.id,undefined,'GET');
        assert.equal(detail.status,200);
        assert.equal(detail.headers.get('x-vsa-card-eligible'),'false');
        await pg.query("UPDATE employees SET status='Active', canonical_status='ACTIVE', is_archived=false WHERE id=$1",[active.id]);
      }
      console.log('PASS inconsistent relational status, canonical status or archived flag blocks browser and vector output');
    }
    const other = await create('Transfer Example');
    assert.equal((await request('employees/'+other.id,{department:'South'},'PUT')).status,200);
    const batch = {employeeIds:[active.id,pending.id,suspended.id,archived.id,gone.id,other.id],filters:{department:'North'}};
    for (const path of ['cards/export-sheet-pdf','bulk-jobs']) {
      assert.equal((await request(path,batch,'POST',hr)).status,403);
      for (const bad of [{}, {employeeIds:null}, {filters:{deparment:'North'}}, {...batch,allowInactive:true},
        {...batch,allowInactive:'false'}, {...batch,duplexMode:'invalid'}]) {
        assert.equal((await request(path,bad)).status,400);
      }
    }
    const obsolete = {employeeIds:[active.id], templateId:'tpl-default', templateVersionId:99999};
    assert.equal((await request('cards/export-sheet-pdf',obsolete)).status,404);
    const sheet = await request('cards/export-sheet-pdf',batch);
    assert.equal(sheet.status,200);
    assert.equal(sheet.headers.get('x-vsa-succeeded-count'),'1');
    assert.equal(sheet.headers.get('x-vsa-failed-count'),'5');
    await sheet.arrayBuffer();
    const queued = await request('bulk-jobs',batch);
    assert.equal(queued.status,202);
    let {job} = await queued.json();
    for (let i=0;i<100 && ['QUEUED','RUNNING'].includes(job.status);i++) {
      await new Promise(resolve=>setTimeout(resolve,100));
      job = (await (await request('bulk-jobs/'+job.id,undefined,'GET')).json()).job;
    }
    assert.equal(job.status,'COMPLETED_WITH_ERRORS');
    assert.equal(job.succeededItems,1);
    assert.equal(job.failedItems,5);
    assert.equal(job.failures.find(f=>f.employeeId===other.id).reasons[0],'ROSTER_CHANGED');
    assert.equal(Object.hasOwn(job,'artifactPath'),false);
    const download=()=>fetch(baseUrl+job.downloadUrl,{headers:admin.headers});
    const bytes=Buffer.from(await (await download()).arrayBuffer());
    assert.equal(require('node:crypto').createHash('sha256').update(bytes).digest('hex'),job.artifactSha256);
    bytes[0]^=1;
    const file=require('node:path').join(fixture.bulkDir,require('node:path').basename(job.artifactFilename));
    require('node:fs').writeFileSync(file,bytes);
    assert.equal((await download()).status,409);
    console.log('PASS active-only synchronous and async batch, moved rows, partial counts, private paths and damaged file refusal');
  } finally {if (pg) await pg.end(); await fixture.stop();}
}
run().catch(err=>{console.error(err); process.exitCode=1;});
