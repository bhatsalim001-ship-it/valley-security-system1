'use strict';
// Browser output remains in memory. Exercise JSZip, selection handling and a real PNG render.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer } = require('./lib/testEnv');

async function run(directory) {
  console.log(directory ? "Directory" : "Card checklist");
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = ['Jordan Example','Casey Example','Morgan Example'].map((name,i)=>({
    id:'VSA-972'+i,employeeCode:'VSA-972'+i,name,fullName:name,department:'Example',designation:'Guard',
    status:i===2?'Suspended':'Active',documents:{}
  }));
  const [a,b,c] = employees;
  const fixture = await startIsolatedServer({port:4492,seedDb:{employees}});
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
    const page = await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>d.dismiss());
    await page.goto(fixture.baseUrl+'/login.html');
    await page.fill('#email',fixture.users[0].email);
    await page.fill('#password',fixture.passes.superAdmin);
    await page.press('#password','Enter');
    await page.waitForSelector('#view-dashboard');
    await page.click('[data-view=id-cards]');
    await page.click('#id-employees-list-box [data-id="'+a.id+'"] .id-checklist-item-info');
    await page.waitForFunction(id=>document.getElementById('printable-id-single').dataset.printEmployee===id &&
      !!window.html2canvas && !!window.JSZip,a.id);
    if (directory) {
      await page.click('[data-view=employees]');
      await page.waitForSelector('.directory-select-item[data-id="'+b.id+'"]');
    }
    await page.evaluate(directory=>{
      window.downloadZip=directory?triggerBulkDownload:triggerIdBulkDownload;
      window.archives=[];
      window.liveArchives=new Map();
      const create=URL.createObjectURL.bind(URL);
      const release=URL.revokeObjectURL.bind(URL);
      URL.createObjectURL=blob=>{
        const url=create(blob);
        window.liveArchives.set(url,blob);
        return url;
      };
      URL.revokeObjectURL=url=>{
        window.liveArchives.delete(url);
        release(url);
      };
      window.realCapture=window.html2canvas;
      window.simpleCapture=async()=>document.createElement('canvas');
      window.html2canvas=window.simpleCapture;
      HTMLAnchorElement.prototype.click=function(){
        if (this.download.endsWith('.zip')) {
          window.zipName=this.download;
          window.zipUrl=this.href;
          window.archives.push(window.liveArchives.get(this.href));
        }
      };
    },directory);
    const select = (...rows)=>page.evaluate(({ids,directory})=>{
      if (directory) VSA_STATE.selectedEmployeeIds=ids;
      else VSA_STATE.idSelectedEmployeeIds=ids;
    },{ids:rows.map(row=>row.id),directory});
    const download = ()=>page.evaluate(()=>window.downloadZip());
    const count = ()=>page.evaluate(()=>window.archives.length);
    const clean = async ()=>{
      assert.equal(await page.isEnabled(directory?'#btn-bulk-download':'#btn-id-bulk-download'),true);
      assert.equal(await page.locator('[data-card-capture]').count(),0);
      assert.equal(await page.locator('#printable-id-bulk > *').count(),0);
    };
    let state = 'unavailable';
    await page.route('**/api/employees/'+b.id,route=>{
      if (state==='unavailable') return route.fulfill({status:503,json:{error:'Unavailable'}});
      if (state==='mismatch') return route.fulfill({json:a});
      return route.continue();
    });
    await select(a,b);
    await download();
    console.log('ZIPs after second record failed',await count());
    assert.equal(await count(),0);
    await clean();
    state='mismatch';
    await download();
    assert.equal(await count(),0);
    state='ready';
    await select(a,c);
    await download();
    assert.equal(await count(),0);
    await select(a);
    await page.route('**/api/employees/'+a.id,route=>route.fulfill({json:{...a,status:'Suspended'}}),{times:1});
    await download();
    assert.equal(await count(),0);
    console.log('PASS unavailable, mismatched and newly suspended employees block ZIP creation');

    await select(a,b);
    await page.evaluate(()=>{
      let calls=0;
      window.html2canvas=async()=>{
        if (++calls===2) throw Error('Synthetic image failure');
        return window.simpleCapture();
      };
    });
    await download();
    assert.equal(await count(),0);
    await clean();
    await page.evaluate(()=>{
      window.html2canvas=()=>new Promise(resolve=>{window.releaseCapture=()=>resolve(document.createElement('canvas'));});
      window.pendingZip=window.downloadZip();
    });
    await page.waitForFunction(()=>!!window.releaseCapture);
    await select(b);
    await page.evaluate(async()=>{window.releaseCapture(); await window.pendingZip;});
    assert.equal(await count(),0);
    await clean();
    console.log('PASS rendering failure and changed selection discard partial content and restore controls');

    await page.evaluate(()=>{window.html2canvas=window.realCapture;});
    if (directory) {
      await select();
      await page.check('.directory-select-item[data-id="'+b.id+'"]');
      await page.click('#btn-bulk-surface-duplex');
      await page.click('#btn-bulk-download');
      await page.waitForSelector('#btn-bulk-download:enabled',{timeout:30000});
    } else {
      await page.click('#btn-single-preview-duplex');
      await page.waitForSelector('#printable-id-single .visual-id-card-render');
      await download();
    }
    assert.equal(await count(),1);
    assert.match(await page.evaluate(()=>window.zipName),directory?/^VSA_Bulk_ID_Cards_\d{4}-\d{2}-\d{2}\.zip$/:/^VSA_ID_Cards_Batch\.zip$/);
    const files = await page.evaluate(async()=>{
      const zip=await JSZip.loadAsync(window.archives[0]);
      return Promise.all(Object.values(zip.files).map(async file=>{
        const image=await createImageBitmap(await file.async('blob'));
        return {name:file.name,width:image.width,height:image.height};
      }));
    });
    assert.deepEqual(files.map(f=>f.name).sort(),['Back','Front'].map(side=>'VSA_ID_'+b.id+'_Casey_Example_'+side+'.png'));
    assert.ok(files.every(f=>f.width>500 && f.height>500));
    await clean();
    await page.waitForFunction(()=>!window.liveArchives.has(window.zipUrl));
    await page.evaluate(()=>{
      window.html2canvas=()=>new Promise(resolve=>{window.releaseLastCapture=()=>resolve(document.createElement('canvas'));});
      window.lastZip=window.downloadZip();
    });
    await page.waitForFunction(()=>!!window.releaseLastCapture);
    await page.click('[data-view=dashboard]');
    await page.waitForSelector('#view-dashboard');
    await page.evaluate(async()=>{window.releaseLastCapture(); await window.lastZip;});
    assert.equal(await count(),1);
    await clean();
    console.log('PASS navigation away cancelled an in-progress ZIP');
    assert.deepEqual(errors,[]);
    console.log('PASS real duplex archive contains exactly two decodable PNGs for the selected employee');
  } finally {await browser?.close(); await fixture.stop();}
}
run(true).then(()=>run(false)).catch(e=>{console.error(e);process.exitCode=1;});
