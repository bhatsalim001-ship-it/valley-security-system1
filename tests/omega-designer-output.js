'use strict';
// Synthetic designer preview. Intercept the output boundary, no file leaves the browser.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startIsolatedServer,loginApi } = require('./lib/testEnv');
async function run() {
  assert.equal(process.env.VSA_TEST_MODE,'1');
  assert.ok(!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL);
  const employees = ['Jordan','Casey','Morgan'].map((name,i)=>({
    id:'VSA-937'+i,employeeCode:'VSA-937'+i,name:name+' Example',fullName:name+' Example',
    designation:'Guard',department:'North',documents:{},status:i===2?'Suspended':'Active'
  }));
  const [a,b,c]=employees;
  const fixture=await startIsolatedServer({port:4494,seedDb:{employees}});
  const {users,passes,baseUrl}=fixture;
  let browser;
  try {
    const admin=await loginApi(baseUrl,users[0].email,passes.superAdmin);
    browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
    for (const [index,pass] of [[4,passes.viewer],[2,passes.hr],[0,passes.superAdmin]]) {
      const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
      page.setDefaultTimeout(11000);
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('dialog',dialog=>dialog.dismiss());
      await page.goto(baseUrl+'/login.html');
      await page.fill('#email',users[index].email);
      await page.fill('#password',pass);
      await page.press('#password','Enter');
      await page.waitForSelector('#view-dashboard');
      await page.evaluate(()=>{location.hash='templates';});
      await page.waitForSelector('#view-templates');
      const pick=async emp=>{
        await page.waitForFunction(id=>Array.from(document.querySelectorAll('#uice-preview-emp-select option')).some(o=>o.value===id),emp.id);
        await page.selectOption('#uice-preview-emp-select',emp.id);
        await page.waitForFunction(id=>UICE_STATE.previewEmp?.id===id,emp.id);
      };
      await pick(a);
      await page.evaluate(async()=>{
        await ensureHeavyLibs(['html2canvas','jszip']);
        window.realCapture=window.html2canvas;
        window.savedFiles=[];
        window.captured=[];
        window.html2canvas=async el=>{
          window.captured.push(el.innerText);
          return document.createElement('canvas');
        };
        HTMLAnchorElement.prototype.click=function(){
          window.savedFiles.push(this.download);
          if (this.href.startsWith('data:image/')) window.imageOutput=this.href;
        };
      });
      const exportCard=()=>page.evaluate(()=>exportUiceCardWithResolution({dpi:'1x',enforceGatekeeper:false}));
      const files=()=>page.evaluate(()=>window.savedFiles);
      const outputButtons=await page.evaluate(()=>['btn-uice-export-png','btn-uice-batch-export','btn-uice-print-sheet']
        .filter(id=>!document.getElementById(id).classList.contains('hidden')));
      console.log(users[index].role,'designer export actions',outputButtons.length);
      if (index!==0) {
        assert.equal(outputButtons.length,0);
        assert.equal((await exportCard()).success,false);
        assert.equal((await page.evaluate(()=>startUiceBatchExport({target:'all-approved'}))).success,false);
        assert.deepEqual(await files(),[]);
      } else {
        assert.equal(outputButtons.length,3);
        await pick(c);
        assert.equal((await exportCard()).success,false);
        await pick(a);
        await page.evaluate(()=>{
          let capture=0;
          window.html2canvas=()=> ++capture===1 ? Promise.resolve(document.createElement('canvas'))
            : new Promise(resolve=>{window.finishCard=()=>resolve(document.createElement('canvas'));});
          window.pendingCard=exportUiceCardWithResolution({side:'duplex',dpi:'1x',enforceGatekeeper:false});
        });
        await page.waitForFunction(()=>!!window.finishCard);
        await pick(b);
        assert.equal(await page.evaluate(async()=>{window.finishCard(); return (await window.pendingCard).success;}),false);
        assert.deepEqual(await files(),[]);
        assert.equal(await page.inputValue('#uice-preview-emp-select'),b.id);
        const update=await fetch(baseUrl+'/api/employees/'+b.id,{method:'PUT',headers:admin.headers,body:JSON.stringify({name:'Updated Example'})});
        assert.equal(update.status,200);
        await page.evaluate(()=>{
          window.html2canvas=async()=>{
            window.captured.push(UICE_STATE.previewEmp.name);
            return document.createElement('canvas');
          };
        });
        assert.equal((await exportCard()).success,true);
        assert.equal(await page.evaluate(()=>window.captured.at(-1)),'Updated Example');
        assert.equal((await files()).length,1);
        assert.ok((await files())[0].includes(b.id));
        console.log('PASS inactive selection and changed capture blocked, fresh designer employee used');
        const dimensions=await page.evaluate(async()=>{
          window.html2canvas=window.realCapture;
          const outcome=await exportUiceCardWithResolution({dpi:'300dpi',enforceGatekeeper:false});
          if (!outcome.success) return [];
          const image=new Image();
          image.src=window.imageOutput;
          await image.decode();
          return [image.width,image.height].sort((x,y)=>x-y);
        });
        assert.deepEqual(dimensions,[638,1011]);
        assert.equal((await files()).length,2);
        const request=page.waitForRequest('**/api/cards/export-pdf');
        const result=await page.evaluate(()=>exportUiceCardWithResolution({format:'pdf',enforceGatekeeper:false}));
        const body=(await request).postDataJSON();
        assert.equal(body.employeeId,b.id);
        assert.equal(Object.hasOwn(body,'employee'),false);
        assert.equal(result.success,true);
        assert.equal((await files()).length,3);
        console.log('PASS real 300 DPI PNG dimensions, server PDF and cancellation on second side');
        await page.evaluate(([a,b])=>{
          VSA_STATE.idSelectedEmployeeIds=[a.id,b.id];
          const objectURL=URL.createObjectURL;
          URL.createObjectURL=blob=>{
            if (blob.type==='application/zip') window.archive=blob;
            return objectURL.call(URL,blob);
          };
        },[a,b]);
        const batch=()=>page.evaluate(()=>startUiceBatchExport({target:'selected',format:'zip-300dpi',side:'duplex'}));
        const resultZip=await batch();
        assert.equal(resultZip.filesCount,4,JSON.stringify(resultZip));
        const entries=await page.evaluate(async()=>{
          const zip=await JSZip.loadAsync(window.archive);
          return Promise.all(Object.values(zip.files).map(async file=>{
            const bitmap=await createImageBitmap(await file.async('blob'));
            return [file.name,[bitmap.width,bitmap.height].sort((x,y)=>x-y)];
          }));
        });
        assert.equal(entries.length,4);
        for (const side of ['Front','Back']) {
          for (const [id,name] of [[a.id,'Jordan'],[b.id,'Updated']]) {
            assert.deepEqual(entries.find(([n])=>n===id+'_'+name+'_Example_'+side+'_CR80_300dpi.png')?.[1],[638,1011]);
          }
        }
        const checkStopped=async outcome=>{
          assert.equal(outcome.success,false);
          assert.equal((await files()).length,4);
          assert.equal(await page.isDisabled('#btn-start-uice-batch'),false);
          assert.notEqual(await page.textContent('#uice-batch-progress-percent'),'100%');
          assert.equal(await page.locator('[data-card-capture="designer"]').count(),0);
        };
        await page.evaluate(()=>{
          window.html2canvas=async()=>{
            VSA_STATE.idSelectedEmployeeIds.reverse();
            return document.createElement('canvas');
          };
        });
        await checkStopped(await batch());
        await page.evaluate(()=>{
          window.html2canvas=async()=>document.createElement('canvas');
          window.originalZip=window.JSZip;
          window.JSZip=undefined;
        });
        await checkStopped(await batch());
        await page.evaluate(()=>{window.JSZip=window.originalZip;});
        const suspend=await fetch(baseUrl+'/api/employees/'+b.id,{method:'PUT',headers:admin.headers,body:JSON.stringify({status:'Suspended'})});
        assert.equal(suspend.status,200);
        await checkStopped(await batch());
        console.log('PASS current duplex ZIP pixels and filenames, changed selection, missing library, stale eligibility and cleanup');

        const designs=await page.evaluate(()=>{
          const tpl=UICE_STATE.template;
          const saved={...tpl,id:'tpl-test-current',activeVersionId:123};
          UICE_STATE.template=saved;
          try {
            const design=batchPdfDesign();
            saved.layouts={...saved.layouts,unsaved:true};
            let refused=false;
            try { batchPdfDesign(); } catch { refused=true; }
            return {design,refused};
          } finally { UICE_STATE.template=tpl; }
        });
        assert.deepEqual(designs,{design:{templateId:'tpl-test-current',templateVersionId:123},refused:true});
        await page.route('**/api/employees/'+a.id,async route=>{
          const response=await route.fetch();
          await route.fulfill({response,headers:{...response.headers(),'X-VSA-Card-Eligible':'false'}});
        });
        assert.equal(await page.evaluate(id=>readCurrentCardEmployee(id),a.id),null);
        await page.route('**/api/bulk-jobs/*',route=>route.fulfill({status:503,json:{error:'Fixture'}}));
        const interrupted=await page.evaluate(()=>startUiceBatchExport({target:'selected',format:'server-a4-pdf'}));
        assert.equal(interrupted.success,false);
        assert.match(interrupted.error,/Bulk Jobs/);
        assert.equal(await page.isDisabled('#btn-start-uice-batch'),false);
        assert.equal((await files()).length,4);
        console.log('PASS failed status request releases controls without downloading or queueing twice');

      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally {await browser?.close();await fixture.stop();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
