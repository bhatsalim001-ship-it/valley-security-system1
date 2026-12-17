const globals = require('globals');
const rules = {
  'no-undef':'error','no-dupe-args':'error','no-dupe-keys':'error','no-unreachable':'error',
  'no-func-assign':'error','no-const-assign':'error','no-dupe-class-members':'error',
  'no-async-promise-executor':'error','no-unsafe-finally':'error','no-debugger':'error',
  'no-self-assign':'error','no-duplicate-case':'error'
};
module.exports=[
  {files:['server.js','formProcessor.js','lib/*.js','services/*.js','scripts/check*.js','scripts/init-local.js','tests/audit-regression.js','tests/lib/fixtureSchema.js'],languageOptions:{sourceType:'commonjs',globals:globals.node},rules},
  {files:['public/*.js'],languageOptions:{sourceType:'script', globals:{...globals.browser, ...globals.serviceworker,
    QRious:'readonly',lucide:'readonly',FIRM_CONFIG:'readonly',Cropper:'readonly',JSZip:'readonly',html2canvas:'readonly',
    JsBarcode:'readonly',jsQR:'readonly',SelfieSegmentation:'readonly'}},rules}
];
