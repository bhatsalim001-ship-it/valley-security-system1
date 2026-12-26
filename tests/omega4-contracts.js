'use strict';
// node tests/omega4-contracts.js /path/to/pristine-checkout
// With one tree only, print an inventory for review. Compare multisets so
// loss of a repeated item (e.g. one option in a radio group) is visible too.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const pages = ['index','login','register','upload-photo','verification','offline'];
function scan(root) {
  const read = file => fs.readFileSync(path.join(root,'public',file),'utf8');
  const inventory={};
  const select = (text,re) => [...text.matchAll(re)].map(m=>m[1]).sort();
  let js = read('app.js') + '\n' + read('portrait-studio.js') + '\n' + read('firm-config.js');
  for(const page of pages) {
    // Compare the actual server-rendered portal, including its shared head.
    const document = page === 'verification' && root === path.resolve(__dirname,'..')
      ? require('../lib/publicSite').createPublicSite().cardPortal : read(page+'.html');
    const html=document.replace(/<!--[\s\S]*?-->/g,'');
    const markup=html.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi,(_,s)=>{js+='\n'+s;return '';})
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,'');
    // Restrict form checks to tags so ordinary prose (e.g. "for") is not a field.
    // Exclude the obsolete keyword meta tag from form-field comparisons.
    const tags=(markup.replace(/<meta\s+name="keywords"[^>]*>/gi,'').match(/<[a-z][^>]*>/gi)||[]).join('\n');
    inventory[page]={
      ids:select(markup,/\sid="([^"]+)"/g),
      fields:select(tags,/\s((?:name|type|required|pattern|accept|autocomplete|for|value|formaction|method|action)(?:="[^"]*")?)(?=[\s>])/g),
      data:select(markup,/\s(data-[\w-]+="[^"]*")/g),
      actions:select(markup,/\s(on\w+="[^"]+")/g),
      classes:select(markup,/\sclass="([^"]+)"/g).flatMap(s=>s.split(/\s+/)).sort(),
      dialogs:select(markup,/<[^>]*id="([^"]+)"[^>]*role="dialog"/g)
    };
  }
  inventory.scripts={
    selectors:select(js,/(?:getElementById|querySelector(?:All)?|closest)\(\s*['"`]([^'"`]+)['"`]/g),
    events:select(js,/addEventListener\(\s*['"]([^'"]+)/g),
    api:select(js,/['"`](\/api\/[^'"`? ]+)/g),
    storage:select(js,/((?:local|session)Storage\.\w+\(['"`][^'"`]+)/g),
    dynamic:select(js,/\sid="([^"]+)"/g),
    renderers:select(js,/function ((?:render|print|export|open|show|populate|load|init)\w*)\(/g)
  };
  return inventory;
}
const actual=scan(path.resolve(__dirname,'..'));
if(!process.argv[2]) console.log(JSON.stringify(actual,null,2));
else {
  const original=scan(process.argv[2]);
  const missing=[];
  for (const [area,groups] of Object.entries(original)) {
    for (const [group,values] of Object.entries(groups)) {
      const available=[...actual[area][group]];
      for(const item of values) {
        const i=available.indexOf(item);
        if(i<0) missing.push([area,group,item]);
        else available.splice(i,1);
      }
    }
  }
  assert.deepEqual(missing,[]);
  console.log('Existing markup and script references retained across all six documents.');
}
