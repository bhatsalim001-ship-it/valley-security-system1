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
  } finally {if (pg) await pg.end(); await fixture.stop();}
}
run().catch(err=>{console.error(err); process.exitCode=1;});
