'use strict';
// Use the safe runner or the same empty loopback fixture as omega-status.
// Set OMEGA_DOC_BROWSER=1 with optional Playwright for a stale open-profile check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Client } = require('pg');
const { startIsolatedServer, loginApi, VALID_PDF_BUF } = require('./lib/testEnv');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');
const vault = require('../services/documentStorage');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE, '1');
  assert.equal(process.env.NODE_ENV, 'test');
  assert.ok(!process.env.DATABASE_URL);
  const { url } = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE, '1');
  const pg = url ? new Client(url) : null;
  const fixture = await startIsolatedServer({ port:4472, extraEnv:{ PG_MAX_POOL:process.env.OMEGA_DOC_POOL || '4', TZ:'Asia/Kolkata' } });
  const { baseUrl, users, passes, docsDir, dbPath } = fixture;
  const files = () => fs.readdirSync(docsDir, {recursive:true}).filter(name => name.endsWith('.pdf')).sort();
  let browser;
  try {
    if (pg) {
      await pg.connect();
      for (const user of users) {
        await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
          [user.email,user.password,{ role:user.role, name:user.name, active:true }]);
      }
    }
    const staff = await loginApi(baseUrl, users[2].email, passes.hr);
    const viewer = await loginApi(baseUrl, users[4].email, passes.viewer);
    async function send(route, payload, expected = 200, session = staff, method = payload ? 'POST' : 'GET') {
      const res = await fetch(baseUrl + '/api/' + route, {
        method, headers:session.headers, body:JSON.stringify(payload)
      });
      const data = await res.json();
      if (expected) assert.equal(res.status,expected, route + ' returned ' + res.status);
      if (res.status >= 500) assert.deepEqual(Object.keys(data), ['error']);
      return { code:res.status, ...data };
    }
    const employee = await send('employees',{ name:'Test Example', status:'Active', designation:'Guard' },201);
    const route = 'employees/' + employee.id;
    const upload = route + '/documents';
    const category = upload + '/aadhaar/status';
    const payload = { categoryCode:'aadhaar', contentBase64:VALID_PDF_BUF.toString('base64'),
      filename:'example.pdf', mimeType:'application/pdf', expiresAt:'2028-02-29' };
    const statusPath = doc => 'documents/' + doc.docUid + '/status';
    await send(upload, payload, 403, viewer);
    await send(upload, { ...payload, expiresAt:'2027-02-29' },400);
    assert.equal(files().length,0);
    const v1 = await send(upload,{...payload, expectedDocUid:null},201);
    assert.equal(v1.document.expiresAt, payload.expiresAt);
    assert.equal(v1.document.versionNumber,1);
    assert.equal(files().length,1);
    await send(category,{ status:'VERIFIED',expectedDocUid:v1.document.docUid, expectedStatus:'UPLOADED' });
    const priorFiles = files();
    const checkOriginal = async () => {
      assert.deepEqual(files(),priorFiles);
      const all = (await send(upload)).documents;
      assert.equal(all.length,1);
      assert.equal(all[0].docUid,v1.document.docUid);
      assert.equal(all[0].isCurrent,true);
      assert.equal(all[0].status,'VERIFIED');
      assert.equal((await send(route)).documents.aadhaar,'Verified');
      const binary = await fetch(baseUrl+v1.signedUrl,{headers:staff.headers});
      assert.equal(binary.status,200);
      assert.deepEqual(Buffer.from(await binary.arrayBuffer()), VALID_PDF_BUF);
    };
    await checkOriginal();
    console.log('PASS role denial, calendar validity, profile sync and exact original bytes');
    if (pg) {
      // Fail late, after updating the current flag, replacement chain and projection.
      await pg.query(`ALTER TABLE audit_logs ADD CONSTRAINT omega_document_refusal
        CHECK (action NOT IN ('DOCUMENT_UPLOADED','DOCUMENT_STATUS_UPDATED')) NOT VALID`);
      await send(upload,payload,500);
      await send(statusPath(v1.document),{status:'REJECTED'},500);
      await send(upload+'/pan/status',{status:'MISSING'},500);
      await pg.query('ALTER TABLE audit_logs DROP CONSTRAINT omega_document_refusal');
    } else {
      const previousDir = process.env.VSA_DOCS_DIR;
      process.env.VSA_DOCS_DIR = docsDir;
      const before = fs.readFileSync(dbPath);
      let attempted = 0;
      const store = {
        usePostgres:false, readLocalDb:() => JSON.parse(before),
        writeLocalDb:staged => {
          attempted++;
          const log = staged.audit_logs[0];
          const current = staged.employee_documents.find(d=>d.docUid===log.target_id);
          assert.ok(current.isCurrent);
          assert.equal(staged.employees[0].documents[current.categoryCode].toUpperCase(),current.status);
          throw Error('Refused fixture write');
        }
      };
      try {
        await assert.rejects(vault.uploadEmployeeDocument(store,{
          employeeId:employee.id, categoryCode:'aadhaar', buffer:VALID_PDF_BUF,
          originalFilename:'test.pdf', declaredMime:'application/pdf'
        }),/Refused fixture write/);
        await assert.rejects(vault.updateDocumentStatus(store,v1.document.docUid,
          {status:'REJECTED'}),/Refused fixture write/);
        await assert.rejects(vault.setCategoryDocumentStatus(store,employee.id,'pan',
          {status:'MISSING'}),/Refused fixture write/);
        assert.equal(attempted,3);
        assert.deepEqual(fs.readFileSync(dbPath),before);
      } finally {
        if (previousDir === undefined) delete process.env.VSA_DOCS_DIR;
        else process.env.VSA_DOCS_DIR = previousDir;
      }
    }
    await checkOriginal();
    console.log('PASS refused replacement, review and metadata creation preserve version, file and profile');

    const competing = await Promise.all([1,2].map(() => send(upload,{
      ...payload, expectedDocUid:v1.document.docUid
    },0)));
    assert.deepEqual(competing.map(item=>item.code).sort(),[201,409]);
    const v2 = competing.find(item=>item.code===201).document;
    assert.equal(v2.versionNumber,2);
    await send(statusPath(v1.document),{status:'REJECTED'},409);
    await send(category,{status:'VERIFIED',expectedDocUid:v1.document.docUid},409);
    await send(category,{status:'VERIFIED',expectedDocUid:null},409);
    const reviews = await Promise.all(['VERIFIED','REJECTED'].map(status =>
      send(statusPath(v2),{ status,expectedStatus:'UPLOADED' },0,staff,'PATCH')));
    assert.deepEqual(reviews.map(item=>item.code).sort(),[200,409]);
    const latest = reviews.find(r=>r.code===200).document;
    assert.equal((await send(route)).documents.aadhaar.toUpperCase(),latest.status);
    const docs = (await send(upload)).documents;
    assert.equal(docs.length,2);
    assert.equal(docs[0].isCurrent,true);
    assert.equal(docs[1].isCurrent,false);
    assert.equal(docs[1].status,'VERIFIED');
    assert.equal(docs[1].replacedByDocId,docs[0].id);
    assert.equal(files().length,2);
    assert.deepEqual(Buffer.from(await (await fetch(baseUrl+v1.signedUrl,{headers:staff.headers})).arrayBuffer()),VALID_PDF_BUF);
    console.log('PASS competing replacements and reviews, stale rejection and superseded file retrieval');

    const pan = upload + '/pan/status';
    const meta = await Promise.all([1,2].map(() => send(pan,{status:'MISSING',expectedDocUid:null},0)));
    assert.deepEqual(meta.map(r=>r.code).sort(),[200,409]);
    const v34 = await Promise.all([1,2].map(() => send(upload,payload,201)));
    assert.deepEqual(v34.map(r=>r.document.versionNumber).sort(),[3,4]);
    const list = await send(upload+'?categoryCode=aadhaar');
    assert.deepEqual(list.currentDocuments.map(d=>d.versionNumber),[4]);
    assert.equal(files().length,4);
    console.log('PASS first-review race and compatible unconditioned version sequence');

    if (pg) {
      // A transport failure can arrive after the database has accepted COMMIT.
      // Exercise this branch with the real disposable fixture, dropping only the acknowledgement.
      const previousDir = process.env.VSA_DOCS_DIR;
      process.env.VSA_DOCS_DIR = docsDir;
      const connection = {
        async query(statement, values) {
          const result = await pg.query(statement, values);
          if (statement === 'COMMIT') throw Error('Fixture dropped acknowledgement');
          return result;
        },
        release() {}
      };
      try {
        await assert.rejects(vault.uploadEmployeeDocument({
          usePostgres:true, pool:{connect:async () => connection}
        }, { employeeId:employee.id, categoryCode:'other', buffer:VALID_PDF_BUF,
          originalFilename:'example.pdf', declaredMime:'application/pdf' }), /Fixture dropped acknowledgement/);
      } finally {
        if (previousDir === undefined) delete process.env.VSA_DOCS_DIR;
        else process.env.VSA_DOCS_DIR = previousDir;
      }
      const live = (await send(upload+'?categoryCode=other')).currentDocuments[0];
      const file = await fetch(baseUrl+live.signedUrl,{headers:staff.headers});
      assert.equal(file.status,200);
      assert.deepEqual(Buffer.from(await file.arrayBuffer()),VALID_PDF_BUF);
      console.log('PASS uncertain commit acknowledgement retains published bytes');
    }

    if (process.env.OMEGA_DOC_BROWSER === '1') {
      browser = await require('playwright').chromium.launch({executablePath:process.env.CHROME_PATH});
      const page = await browser.newPage({serviceWorkers:'block'});
      page.setDefaultTimeout(12000);
      const errors = [], profileWrites = [];
      page.on('pageerror',e=>errors.push(e.name));
      page.on('request',r=>{ if (r.method()==='PUT' && new URL(r.url()).pathname==='/api/'+route) profileWrites.push('PUT'); });
      await page.goto(baseUrl+'/login.html');
      await page.fill('#email',users[2].email);
      await page.fill('#password',passes.hr);
      await page.press('#password','Enter');
      await page.waitForSelector('#view-dashboard');
      await page.evaluate(id=>window.openEmployeeProfile(id,'documents'),employee.id);
      await page.waitForSelector('#profile-doc-aadhaar');
      const v5 = await send(upload,payload,201);
      const conflict = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/'+category && r.status()===409);
      await page.selectOption('#profile-doc-aadhaar','Verified');
      await conflict;
      await page.waitForSelector('.doc-vault-row[data-doc-uid="'+v5.document.docUid+'"] .btn-doc-verify');
      assert.equal(await page.inputValue('#profile-doc-aadhaar'),'Uploaded');
      assert.equal((await send(route)).documents.aadhaar,'Uploaded');
      assert.deepEqual(profileWrites,[]);
      assert.deepEqual(errors,[]);
      console.log('PASS Chromium stale category review refreshes the current document without a profile PUT');
    }
  } finally {
    await browser?.close();
    if (pg) await pg.end();
    await fixture.stop();
  }
}

run().catch(err=>{ console.error(err); process.exitCode=1; });
