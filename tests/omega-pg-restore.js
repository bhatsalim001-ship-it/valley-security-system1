'use strict';
// Private synthetic cluster only. See docs/omega/DATABASE.md for prerequisites.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { Pool } = require('pg');
const migrator = require('../lib/migrator');
const base = require('./lib/fixtureBase');
const { startIsolatedServer, loginApi, VALID_PDF_BUF, TINY_PNG_DATA_URI } = require('./lib/testEnv');

function manifest(root) {
  const files = fs.readdirSync(root, { recursive: true }).sort();
  return files.filter(name => fs.statSync(path.join(root, name)).isFile()).map(name => [
    name, createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')
  ]);
}

async function run() {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const bin = process.env.OMEGA_PG_BIN;
  assert.ok(bin && path.isAbsolute(bin), 'Set OMEGA_PG_BIN to the PostgreSQL bin directory');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'omega-restore-'));
  const mount = path.join(scratch, 'mount');
  const pg = path.join(mount, 'cluster');
  const backup = path.join(scratch, 'snapshot');
  const password = randomBytes(32).toString('hex');
  const credentials = path.join(scratch, 'password');
  const url = 'postgresql://postgres:' + password + '@127.0.0.1:55451/';
  const testUrl = url + 'vsa_test_restore?sslmode=disable';
  const dirs = { VSA_DOCS_DIR:path.join(mount,'docs'), VSA_BULK_ARTIFACTS_DIR:path.join(mount,'bulk') };
  const renderSmoke = process.env.OMEGA_RENDER_SMOKE === '1';
  const pgCtl = args => execFileSync(path.join(bin, 'pg_ctl'), ['-D', pg, '-w', ...args]);
  let running = false;
  function start() {
    // Every client uses authenticated loopback TCP. Avoid the extra local
    // socket so this drill also runs on hosts without Unix socket support.
    pgCtl(['-l',path.join(scratch,'cluster.log'),'-o',"-h 127.0.0.1 -p 55451 -c unix_socket_directories=''",'start']);
    running = true;
  }
  function stop() {
    pgCtl(['-m','fast','stop']);
    running = false;
  }
  async function withDatabase(connectionString, work) {
    const client = new Pool({connectionString, max:2});
    try { return await work(client); } finally { await client.end(); }
  }
  async function withApp(work,port=4548) {
    const fixture = await startIsolatedServer({port,extraEnv:{
      ...dirs, TEST_DATABASE_URL:testUrl, VSA_EMPTY_FIXTURE:'0'
    }});
    try {
      const {users,passes,baseUrl} = fixture;
      const {headers} = await loginApi(baseUrl,users[0].email,passes.superAdmin);
      await work(async (route, body, expected=200) => {
        const res = await fetch(baseUrl + route, {method:body ? 'POST' : 'GET', headers, body:JSON.stringify(body)});
        assert.equal(res.status,expected,route.split('?')[0]);
        return res.headers.get('content-type')?.includes('application/json') ? res.json() : Buffer.from(await res.arrayBuffer());
      },baseUrl);
    } finally {
      const exit = once(fixture.serverProc, 'exit');
      fixture.serverProc.kill('SIGTERM');
      assert.equal((await exit)[0],0);
      await fixture.stop();
    }
  }
  try {
    for (const dir of Object.values(dirs)) fs.mkdirSync(dir, {recursive:true, mode:0o700});
    fs.writeFileSync(credentials,password,{mode:0o600});
    execFileSync(path.join(bin,'initdb'), ['-D',pg,'--no-locale','--encoding=UTF8','-U','postgres',
      '--auth-host=scram-sha-256','--auth-local=trust','--pwfile='+credentials]);
    if (renderSmoke) {
      execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
        '-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1',
        '-keyout','server.key','-out','server.crt'], { cwd:pg, stdio:'ignore' });
      fs.chmodSync(path.join(pg,'server.key'),0o600);
      fs.appendFileSync(path.join(pg,'postgresql.conf'),'\nssl = on\n');
    }
    start();
    await withDatabase(url+'postgres?sslmode=disable',db => db.query('CREATE DATABASE vsa_test_restore'));
    process.env.VSA_EMPTY_FIXTURE='1';
    process.env.TEST_DATABASE_URL=testUrl;
    await withDatabase(testUrl,async db => {
      await base(db);
      await migrator.migrateUp(db);
      const {users}=await require('./lib/testEnv').createSeedUsers();
      const u=users[0];
      await db.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [u.email,u.password,{role:u.role,name:u.name,active:true}]);
    });
    let id, photo, download, pdf, auditCount;
    await withApp(async request=>{
      const emp = await request('/api/employees',{name:'Recovery Example',status:'Active',
        designation:'Guard',department:'Test',documents:{photo:TINY_PNG_DATA_URI}},201);
      id=emp.id;
      photo=await request('/api/employees/'+id+'/photo');
      assert.ok(photo.length);
      await request('/api/employees/'+id+'/documents',{categoryCode:'aadhaar',
        contentBase64:VALID_PDF_BUF.toString('base64'),filename:'fixture.pdf',mimeType:'application/pdf'},201);
      let {job}=await request('/api/bulk-jobs',{employeeIds:[id],requirePhoto:true},202);
      for(let i=0;i<100 && ['QUEUED','RUNNING'].includes(job.status);i++) {
        await new Promise(resolve=>setTimeout(resolve,100));
        job=(await request('/api/bulk-jobs/'+job.id)).job;
      }
      assert.equal(job.status,'COMPLETED');
      download=job.downloadUrl;
      pdf=await request(download);
      assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
    });
    const countAudit = async db => Number((await db.query('SELECT count(*) AS n FROM audit_logs')).rows[0].n);
    auditCount=await withDatabase(testUrl,countAudit);
    assert.ok(auditCount>0);
    stop();
    const original=manifest(mount);
    fs.cpSync(mount,backup,{recursive:true});
    assert.deepEqual(manifest(backup),original);
    // Leave the old tree intact. Remount restored bytes at the original paths.
    fs.renameSync(mount,path.join(scratch,'original'));
    fs.cpSync(backup,mount,{recursive:true});
    assert.deepEqual(manifest(mount),original);
    start();
    await withDatabase(testUrl,async db=>{
      await migrator.verifyInstalledRelease(db);
      assert.equal(await countAudit(db),auditCount);
      assert.equal((await db.query('SELECT employee_id FROM id_cards')).rows[0].employee_id,id);
    });
    await withApp(async request=>{
      assert.equal((await request('/api/employees/'+id)).name,'Recovery Example');
      assert.deepEqual(await request('/api/employees/'+id+'/photo'),photo);
      const docs=await request('/api/employees/'+id+'/documents');
      assert.deepEqual(await request(docs.documents[0].signedUrl),VALID_PDF_BUF);
      assert.deepEqual(await request(download),pdf);
      const next=await request('/api/employees',{name:'Sequence Example',status:'Active',designation:'Guard'},201);
      assert.notEqual(next.id,id);
    });
    await withApp(async (request, first) => {
      const {project} = await request('/api/deployment-projects',
        {name:'Restored project',location:'Test',department:'Test'},201);
      await withApp(async (_, second) => {
        const submit = url => fetch(url+'/api/public/register', {
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({name:'Concurrent Example',mobile:'9000000001',
            deploymentProjectId:project.id,deploymentProjectSlug:project.slug})
        });
        const replies = await Promise.all([submit(first),submit(second)]);
        assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
        await withDatabase(testUrl,async db=>{
          const rows = await db.query("SELECT id FROM employees WHERE data->>'mobile'='9000000001'");
          assert.equal(rows.rowCount,1);
          assert.equal((await db.query('SELECT id FROM id_cards WHERE employee_id=$1',[rows.rows[0].id])).rowCount,1);
        });
      },4549);
    });
    if (renderSmoke) {
      await require('./lib/renderSmoke')({pg, dirs, id, download});
    }
    console.log('PASS simultaneous registration on two restored application workers created one employee and one card');
    console.log('PASS PostgreSQL cold restore,',original.length,'file hashes, schema, audit count, administrator login, card ownership, media, document, PDF and next employee ID');
  } finally {
    if (running) stop();
    fs.rmSync(scratch,{recursive:true,force:true});
  }
}

run().catch(err=>{console.error(err.message);process.exitCode=1;});
