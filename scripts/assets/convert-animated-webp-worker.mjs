import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const [source, output, webpJson] = process.argv.slice(2);
if (!source || !output || !webpJson) {
    throw new Error('usage: convert-animated-webp-worker.mjs <source> <output> <webp-options-json>');
}

const inputOptions = { limitInputPixels: false, animated: true };
const sourceMetadata = await sharp(source, inputOptions).metadata();
await sharp(source, inputOptions).webp(JSON.parse(webpJson)).toFile(output);
const outputMetadata = await sharp(output, { animated: true }).metadata();

if (
    outputMetadata.format !== 'webp'
    || outputMetadata.width !== sourceMetadata.width
    || outputMetadata.height !== sourceMetadata.height
    || outputMetadata.pages !== sourceMetadata.pages
) {
    throw new Error(`animated WebP validation failed for ${source}`);
}
