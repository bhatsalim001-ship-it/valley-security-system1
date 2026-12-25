'use strict';
// Use the safe runner for JSON or an empty, isolated loopback fixture for PostgreSQL.
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { startIsolatedServer, loginApi } = require('./lib/testEnv');
const { resolveDatabaseUrlForRuntime } = require('../lib/security');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL);
  const {url} = resolveDatabaseUrlForRuntime();
  if (url) assert.equal(process.env.VSA_EMPTY_FIXTURE,'1');
  const pg = url ? new Client(url) : null;
  const fixture = await startIsolatedServer({port:4473});
  const {baseUrl,users,passes} = fixture;
  try {
    if (pg) {
      await pg.connect();
      for (const u of users) await pg.query('INSERT INTO users (email,password,data) VALUES ($1,$2,$3)',
        [u.email,u.password,{role:u.role,name:u.name,active:true}]);
    }
    const admin = await loginApi(baseUrl,users[0].email,passes.superAdmin);
    const hr = await loginApi(baseUrl,users[2].email,passes.hr);
    const viewer = await loginApi(baseUrl,users[4].email,passes.viewer);
    const request = (path,method='GET',body,tag,session=admin) => fetch(baseUrl+'/api/employees'+path,{
      method, headers:{...session.headers,...(tag ? {'If-Match':tag}:{})}, body:JSON.stringify(body)
    });
    const create = async name => {
      const res = await request('','POST',{name,department:'North',designation:'Guard',status:'Pending'});
      assert.equal(res.status,201);
      return '/'+(await res.json()).id;
    };
    const a = await create('Jordan Example');
    const b = await create('Casey Example');
    const load = async path => {
      const res = await request(path);
      assert.equal(res.status,200);
      return {tag:res.headers.get('etag'),row:await res.json()};
    };
    const initial = await load(a);
    const decided = await request('/bulk-status','POST',{employeeIds:[a.slice(1)],pendingOnly:true,status:'Active'},null,hr);
    assert.equal(decided.status,200);
    const reject = (path,tag) => request(path+'?pendingOnly=true','DELETE',undefined,tag);
    const approve = (path,tag) => request(path+'?pendingOnly=true','PUT',{name:'Approved Example',status:'Active'},tag);
    const staleDelete = await reject(a,initial.tag);
    console.log('Stale rejection response',staleDelete.status);
    assert.equal(staleDelete.status,412);
    assert.equal((await approve(a,initial.tag)).status,412);
    const active = await load(a);
    assert.equal(active.row.status,'Active');
    assert.notEqual(active.tag,initial.tag);
    assert.equal((await reject(a,active.tag)).status,409);
    assert.equal((await approve(a,active.tag)).status,409);
    assert.equal((await reject(b)).status,428);
    assert.equal((await approve(b)).status,428);
    assert.equal((await reject(b,'*')).status,412);
    assert.equal((await reject(b,active.tag)).status,412);
    assert.equal((await request(b,'DELETE',undefined,active.tag,viewer)).status,403);
    console.log('PASS changed status, mismatched identity, missing preconditions and permissions');

    const edits = await Promise.all(['First Example','Second Example'].map(name =>
      request(a,'PUT',{name},active.tag)));
    assert.equal(edits.filter(r=>r.status===200).length,1);
    assert.ok([409,412].includes(edits.find(r=>!r.ok).status));
    const winner = await edits.find(r=>r.ok).json();
    const updated = await load(a);
    assert.equal(updated.row.name,winner.name);
    assert.notEqual(updated.tag,active.tag);
    assert.equal((await request(a,'PUT',{name:'Stale Example'},active.tag)).status,412);
    assert.equal((await load(a)).row.name,winner.name);
    console.log('PASS concurrent edits commit once and reject stale submissions before overwriting a later change');

    const pending = await load(b);
    assert.equal((await approve(b,pending.tag)).status,200);
    assert.equal((await load(b)).row.status,'Active');
    const c = await create('Robin Example');
    const deleted = await reject(c,(await load(c)).tag);
    assert.equal(deleted.status,200);
    assert.equal((await deleted.json()).employeeId,c.slice(1));
    assert.equal((await request(c)).status,404);
    const racing = await create('Overlap Example');
    const token = (await load(racing)).tag;
    const competing = await Promise.all([approve(racing,token),reject(racing,token)]);
    assert.equal(competing.filter(r=>r.ok).length,1);
    assert.ok([404,409,412].includes(competing.find(r=>!r.ok).status));
    if (competing[0].ok) assert.equal((await load(racing)).row.status,'Active');
    else assert.equal((await request(racing)).status,404);
    console.log('PASS simultaneous pending approval and rejection have a single winner');
    console.log('PASS fresh pending approval and confirmed rejection');

    if (process.env.OMEGA_BROWSER === '1') {
      const catalog = await fetch(baseUrl+'/api/classifications',{method:'POST',headers:admin.headers,
        body:JSON.stringify({departments:['North'],designations:['Guard'],manpowerTypes:[]})});
      assert.equal(catalog.status,200);
      const browser = await require('playwright').chromium.launch({executablePath:process.env.CHROME_PATH});
      try {
        const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'});
        page.setDefaultTimeout(8500);
        const errors = [];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('dialog',d=>d.dismiss());
        await page.goto(baseUrl+'/login.html');
        await page.fill('#email',users[0].email);
        await page.fill('#password',passes.superAdmin);
        await page.press('#password','Enter');
        await page.waitForSelector('#view-dashboard');
        await page.evaluate(()=>{window.vsaConfirm=async()=>true;});
        const path = await create('Review Example');
        const edit = id => page.evaluate(id=>{location.hash='emp-registration?mode=edit&id='+id;},id.slice(1));
        await edit(path);
        await page.waitForSelector('#btn-reg-reject');
        const newer = await request('/bulk-status','POST',{employeeIds:[path.slice(1)],pendingOnly:true,status:'Active'},null,hr);
        assert.equal(newer.status,200);
        const deletion = page.waitForResponse(r=>r.request().method()==='DELETE');
        await page.click('#btn-reg-reject');
        assert.equal((await deletion).status(),412);
        const retry = page.locator('#reg-load-retry');
        await retry.waitFor();
        assert.equal(await page.locator('#employee-registration-form').evaluate(el=>el.inert),true);
        await retry.click();
        await page.waitForSelector('#btn-reg-save');
        assert.equal(await page.isVisible('#btn-reg-reject'),false);
        assert.equal(await page.inputValue('#reg-status'),'Active');
        await page.fill('#reg-name','Draft Example');
        const changed = await request(path,'PUT',{name:'Current Example'},(await load(path)).tag);
        assert.equal(changed.status,200);
        const save = page.waitForResponse(r=>r.request().method()==='PUT');
        const submit = () => page.evaluate(() => document.getElementById('employee-registration-form')
          .dispatchEvent(new SubmitEvent('submit',{cancelable:true})));
        await submit();
        assert.equal((await save).status(),412);
        await retry.waitFor();
        assert.match(await page.innerText('#reg-load-status'),/discard this draft/);
        assert.equal(await page.inputValue('#reg-name'),'Draft Example');
        assert.equal((await load(path)).row.name,'Current Example');
        await retry.click();
        await page.waitForFunction(()=>document.getElementById('reg-name').value==='Current Example');
        await page.fill('#reg-name','Revised Example');
        await submit();
        await page.waitForSelector('#view-employees');
        assert.equal((await load(path)).row.name,'Revised Example');
        const newPending = await create('Pending Example');
        await edit(newPending);
        await page.waitForSelector('#btn-reg-approve');
        const invalidFields = await page.evaluate(() => {
          const form = document.getElementById('employee-registration-form');
          const details = {'reg-father':'Sample Parent','reg-mobile':'9000000012','reg-dob':'1994-01-20',
            'reg-joining-date':'2024-01-10','reg-curr-address':'Sample Residence'};
          for (const [id,value] of Object.entries(details)) document.getElementById(id).value=value;
          for (const select of form.querySelectorAll('select[required]')) {
            if (!select.value) select.value=Array.from(select.options).find(o=>o.value)?.value || '';
          }
          return Array.from(form.querySelectorAll(':invalid'),el=>el.id);
        });
        assert.deepEqual(invalidFields,[]);
        const approved = page.waitForResponse(r=>r.request().method()==='PUT');
        await page.click('#btn-reg-approve');
        assert.equal((await approved).status(),200);
        await page.waitForSelector('#view-employees');
        assert.equal((await load(newPending)).row.status,'Active');
        console.log('PASS approval after native form validation');
        assert.deepEqual(errors,[]);
        console.log('PASS stale browser decisions and edits, draft kept until explicit reload, fresh save accepted');
      } finally {await browser.close();}
    }
  } finally { if (pg) await pg.end(); await fixture.stop(); }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
