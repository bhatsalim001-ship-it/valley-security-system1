'use strict';
// This project serves static browser files and runs directly in Node. No transpilation.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createRequire}=require('node:module');
const {assets}=require('../lib/browserAssets');
if (process.argv.includes('--production')) {
  try {
    require('../lib/productionConfig').validateProductionConfig(process.env);
    console.log('Production settings and directory checks passed. Verify persistence, TLS and database access separately.');
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
const sources=['server.js','formProcessor.js'];
for (const folder of ['lib','services','public','scripts','tests','benchmarks']) {
  for(const f of fs.readdirSync(folder,{recursive:folder!=='public'})){
    if(f.endsWith('.js')) sources.push(path.join(folder,f));
  }
}
for(const f of fs.readdirSync('.')) if(f.endsWith('.test.js')) sources.push(f);
for (const file of sources) {
  const source = fs.readFileSync(file,'utf8');
  new vm.Script(source,{filename:file});
  // Detect incomplete release bundles without executing the server or loading .env.
  if (file === 'server.js' || file === 'formProcessor.js' || /^(lib|services)[/\\]/.test(file)) {
    const local = createRequire(path.resolve(file));
    for (const [,request] of source.matchAll(/\brequire\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g)) {
      local.resolve(request);
    }
  }
}
let inline=0, structured=0;
const {createPublicSite, origin, paths}=require('../lib/publicSite');
const site=createPublicSite();
const urls=[...fs.readFileSync('public/sitemap.xml','utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
if(JSON.stringify(urls.sort())!==JSON.stringify(paths.map(route=>origin+route).sort())) throw Error('Stale public sitemap');
const documents=fs.readdirSync('public').filter(f=>f.endsWith('.html') && f!=='verification.html')
  .map(name=>[name,fs.readFileSync(path.join('public',name),'utf8')]);
documents.push(...site.html,['card verification',site.cardPortal],['missing page',site.notFound]);
for(const [name,html] of documents) {
  if(site.html.has(name) && (!html.includes('rel="canonical" href="'+origin+name+'"') ||
    !html.includes('application/ld+json'))) throw Error('Missing public metadata for '+name);
  for(const [,attrs,code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/ig)) {
    if (/\stype\s*=\s*["']application\/(?:ld\+)?json["']/i.test(attrs)) {
      try { JSON.parse(code); } catch (err) {
        throw new Error(`Invalid inline JSON in ${name}: ${err.message}`);
      }
      structured++;
    } else if (code.trim()) {
      new vm.Script(code,{filename:name});
      inline++;
    }
  }
  for (const [,url] of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/ig)) {
    const file=url.split('?')[0].replace(/^\//,'');
    if (file.startsWith('https:')) continue;
    if (file.startsWith('assets/')? !assets.has(file.slice(7)) : !fs.existsSync(path.join('public',file))) throw Error('Missing asset in '+name+' '+url);
  }
}
for(const file of assets.values())fs.accessSync(file,fs.constants.R_OK);
for(const name of Object.keys(require('../package.json').dependencies))require.resolve(name);
require('bcrypt');require('sharp');
console.log('Release validation passed',sources.length,'JS files,',inline,'inline scripts,',structured,'JSON blocks,',assets.size,'package assets and native module loading.');
