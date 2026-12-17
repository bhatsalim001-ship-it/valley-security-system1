'use strict';
const path = require('node:path');
// Serve only the files used by this interface. npm ci checks the locked package integrity.
const assets = new Map([
  ['jetbrains-mono.woff2','@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2'],
  ['playfair-display.woff2','@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2'],
  ['lucide.min.js', 'lucide/dist/umd/lucide.min.js'],
  ['qrious.min.js', 'qrious/dist/qrious.min.js'],
  ['jsQR.js', 'jsqr/dist/jsQR.js'],
  ['JsBarcode.all.min.js', 'jsbarcode/dist/JsBarcode.all.min.js'],
  ['html2canvas.min.js', 'html2canvas/dist/html2canvas.min.js'],
  ['jszip.min.js', 'jszip/dist/jszip.min.js'],
  ['cropper.min.css', 'cropperjs/dist/cropper.min.css'],
  ['cropper.min.js', 'cropperjs/dist/cropper.min.js']
].map(([name,file])=>[name,path.resolve(__dirname,'../node_modules',file)]));
function serve(req,res) {
  const file=assets.get(req.params.file);
  if (!file) return res.sendStatus(404);
  res.set('Cache-Control','public, max-age=86400, must-revalidate');
  res.sendFile(file);
}
module.exports={assets,serve};
