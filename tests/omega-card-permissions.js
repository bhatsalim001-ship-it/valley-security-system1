'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer,loginApi } = require('./lib/testEnv');

async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = ['Active','Suspended','Pending'].map((status,i)=>({
    id:'VSA-974'+i,employeeCode:'VSA-974'+i,name:'Sample Person '+i,department:'Example',
    designation:'Guard',status,documents:{}
  }));
  const [active,inactive,pending] = employees;
  const fixture = await startIsolatedServer({port:4493,seedDb:{employees}});
  const {users,passes,baseUrl} = fixture;
  let browser;
  try {
    const admin = await loginApi(baseUrl,users[0].email,passes.superAdmin);
    const change = async data=>{
      const saved=await fetch(baseUrl+'/api/employees/'+active.id,{
        method:'PUT',headers:admin.headers,body:JSON.stringify(data)
      });
      assert.equal(saved.status,200);
    };
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    for (const [index,password] of [[4,passes.viewer],[2,passes.hr],[3,passes.op]]) {
      const page = await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
      page.setDefaultTimeout(9000);
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('dialog',d=>d.dismiss());
      await page.goto(baseUrl+'/login.html');
      await page.fill('#email',users[index].email);
      await page.fill('#password',password);
      await page.press('#password','Enter');
      await page.waitForSelector('#view-dashboard');
      await page.click('[data-view=id-cards]');
      const choose = emp=>page.click('#id-employees-list-box [data-id="'+emp.id+'"] .id-checklist-item-info');
      await choose(active);
      const controls = ['btn-print-id-card','btn-download-id-card','btn-download-id-pdf',
        'btn-id-bulk-print','btn-id-bulk-download','btn-id-bulk-pdf'];
      const visible = await page.evaluate(ids=>ids.filter(id=>!!document.getElementById(id).offsetWidth),controls);
      console.log(users[index].role,'visible export controls',visible.length);
      assert.deepEqual(visible,index===3?controls:[]);
      await page.evaluate(()=>{
        window.outputs=[];
        window.print=()=>window.outputs.push('print');
        window.html2canvas=async()=>document.createElement('canvas');
        HTMLAnchorElement.prototype.click=function(){window.outputs.push(this.download);};
      });
      const outputs = ()=>page.evaluate(()=>window.outputs);
      if (index!==3) {
        await page.evaluate(async()=>{
          VSA_STATE.idSelectedEmployeeIds=['VSA-9740'];
          await triggerIDCardPrint();
          await downloadIdCardImage();
          await triggerIdBulkPrint();
          await triggerIdBulkDownload();
        });
        assert.deepEqual(await outputs(),[]);
        assert.equal(await page.locator('#printable-id-single .visual-id-card-render').count(),0);
      } else {
        const ready = ()=>page.waitForFunction(id=>document.getElementById('printable-id-single').dataset.printEmployee===id,active.id);
        await ready();
        await page.evaluate(async()=>{await triggerIDCardPrint(); await downloadIdCardImage();});
        assert.deepEqual(await outputs(),['print','VSA_ID_Card_'+active.id+'.png']);
        await page.evaluate(()=>{window.outputs=[];});
        await change({name:'Updated Example'});
        await page.evaluate(()=>triggerIDCardPrint());
        assert.deepEqual(await outputs(),[]);
        await page.click('#id-preview-retry');
        await ready();
        assert.match(await page.innerText('#printable-id-single'),/updated example/i);
        await change({status:'Suspended'});
        await page.evaluate(()=>downloadIdCardImage());
        assert.deepEqual(await outputs(),[]);
        await page.waitForSelector('#id-preview-retry');
        assert.equal(await page.getAttribute('#printable-id-single','data-print-employee'),null);
        console.log('PASS operator output, changed employee revalidation and suspension after preview');
        await change({status:'Active'});
        for (const blocked of [inactive,pending]) {
          await choose(blocked);
          await page.locator('#id-preview-status').filter({hasText:/active employee/i}).waitFor();
          await page.evaluate(async ids=>{
            VSA_STATE.idSelectedEmployeeIds=ids;
            await triggerIdBulkPrint();
          },[active.id,blocked.id]);
          assert.equal(await page.locator('#printable-id-bulk > *').count(),0);
          assert.deepEqual(await outputs(),[]);
        }
        console.log('PASS suspended and pending previews and mixed-status browser print jobs blocked');
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally {await browser?.close(); await fixture.stop();}
}
run().catch(err=>{console.error(err);process.exitCode=1;});
