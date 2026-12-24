'use strict';
// Real Express handlers and PDF parsing with an isolated synthetic employee.
const assert = require('node:assert/strict');
const { PDFParse } = require('pdf-parse');
const { startIsolatedServer, loginApi, TINY_PNG_DATA_URI } = require('./lib/testEnv');

async function getPages(response) {
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/pdf/);
  const reader = new PDFParse({data:new Uint8Array(await response.arrayBuffer())});
  try {
    return (await reader.getText()).pages.map(p=>p.text.replace(/\s+/g,' ').trim());
  } finally {
    await reader.destroy();
  }
}

async function main() {
  if (process.env.VSA_TEST_MODE !== '1' || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) {
    throw new Error('Use npm run test:print in a clean project directory.');
  }
  const f = await startIsolatedServer({port:4287});
  try {
    const admin = await loginApi(f.baseUrl, f.users[0].email, f.passes.superAdmin);
    const post = (url, data) => fetch(f.baseUrl+url, {method:'POST',headers:admin.headers, body:JSON.stringify(data)});
    const created = await post('/api/employees', {name:'Sample Person', department:'Test Office',
      mobile:'9000000028', status:'Active', designation:'Security Guard',
      documents:{photo:TINY_PNG_DATA_URI,signature:TINY_PNG_DATA_URI}});
    assert.equal(created.status,201);
    const {id} = await created.json();
    for (const [layoutType, orientation] of [['9up', 'horizontal'], ['10up', 'vertical'], ['unknown', 'horizontal'], ['8up', 'diagonal']]) {
      const invalid = await post('/api/cards/export-sheet-pdf', { employeeIds: [id], layoutType, orientation });
      assert.equal(invalid.status, 400);
      assert.match((await invalid.json()).error, /A4/);
    }
    for (const sheet of [false,true]) {
      const url = sheet ? '/api/cards/export-sheet-pdf' : '/api/cards/export-pdf';
      const data = sheet ? {employeeIds:[id], layoutType:'8up'} : {employeeId:id};
      const print = async (choice={}) => getPages(await post(url,{...data,...choice}));
      const implicit = await print();
      const front = await print(sheet ? {duplexMode:'front-only'} : {side:'front'});
      const back = await print(sheet ? {duplexMode:'back-only'} : {side:'back'});
      const both = await print(sheet ? {duplexMode:'duplex-mirrored'} : {side:'duplex'});
      assert.deepEqual([implicit.length,front.length,back.length,both.length],[1,1,1,2]);
      assert.deepEqual(implicit,front);
      assert.notEqual(front[0],back[0]);
      assert.deepEqual(both,[front[0],back[0]]);
      console.log('PASS',sheet?'A4 sheet':'CR80 single card','default front, explicit front, back, two-sided page count and text order');
    }
    for (const orientation of ['horizontal','vertical','portrait','landscape']) {
      const file = await post('/api/cards/export-pdf',{employeeId:id,orientation,issueDate:'2026-12-16'});
      assert.equal(file.status,200);
      const parser = new PDFParse({data:new Uint8Array(await file.arrayBuffer())});
      try {
        const page = (await parser.getInfo({parsePageInfo:true})).pages[0];
        assert.equal(page.width>page.height,['landscape','horizontal'].includes(orientation));
      } finally {await parser.destroy();}
    }
    assert.equal((await post('/api/cards/export-pdf',{employeeId:id,orientation:'unknown'})).status,400);
    console.log('PASS landscape and portrait PDF geometry with all four labels, invalid orientation denied');
    const initial = await post('/api/bulk-jobs',{employeeIds:[id], layoutType:'8up'});
    assert.ok(initial.ok);
    let job = (await initial.json()).job;
    for(let attempt=0; attempt<80 && ['QUEUED','RUNNING'].includes(job.status); attempt++) {
      await new Promise(resolve=>setTimeout(resolve,125));
      const res=await fetch(f.baseUrl+'/api/bulk-jobs/'+encodeURIComponent(job.id),{headers:admin.headers});
      job=(await res.json()).job;
    }
    assert.equal(job.status,'COMPLETED');
    assert.equal(new URL(job.downloadUrl,f.baseUrl).origin,f.baseUrl);
    assert.equal((await getPages(await fetch(f.baseUrl+job.downloadUrl,{headers:admin.headers}))).length,1);
    console.log('PASS queued job with one employee defaults to one page');
  } finally {await f.stop();}
}
main().catch(e=>{console.error(e.message.slice(0,150),e.stack.split('\n').find(v=>v.includes('print-sides.js')));process.exitCode=1;});
