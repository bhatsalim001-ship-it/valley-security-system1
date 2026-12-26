'use strict';

// Rebuild only the public marketing image variants from the existing artwork.
// The original JPEG remains the share image and the fallback for old browsers.
const sharp = require('sharp');
const path = require('node:path');
const root = path.join(__dirname, '..', 'public');
const image = name => path.join(root, 'img', name);

async function run() {
  for (const width of [768, 1344]) {
    const hero = sharp(image('creator-kashmir-dusk.jpg')).resize({width, withoutEnlargement:true});
    await hero.clone().avif({quality:57, effort:6}).toFile(image('kashmir-dusk-' + width + '.avif'));
    await hero.webp({quality:83, effort:6}).toFile(image('kashmir-dusk-' + width + '.webp'));
  }
  await sharp(path.join(root,'favicon.png')).resize(96,96).png({palette:true, colours:256}).toFile(image('agency-96.png'));
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
