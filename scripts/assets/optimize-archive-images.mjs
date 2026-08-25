import { createRequire } from 'node:module';
import { readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');
sharp.cache(false);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ARCHIVE_ROOT = path.join(REPO_ROOT, 'src/assets/images/Archive');
const APPLY = process.argv.includes('--apply');

async function findPngs(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const nested = await Promise.all(entries.map(async (entry) => {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) return findPngs(absolute);
        return entry.isFile() && entry.name.toLowerCase().endsWith('.png') ? [absolute] : [];
    }));
    return nested.flat();
}

async function removeStaleTemps(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) return removeStaleTemps(absolute);
        if (entry.isFile() && entry.name.endsWith('.webp.tmp')) {
            await rm(absolute, { force: true });
        }
    }));
}

function webpOptionsFor(source) {
    const relative = path.relative(ARCHIVE_ROOT, source).replaceAll('\\', '/');
    const isPortrait = relative.startsWith('Heroes/') || relative.startsWith('Factions/');
    return {
        quality: isPortrait ? 86 : 84,
        alphaQuality: 92,
        effort: 5,
        smartSubsample: true,
    };
}

async function convertOne(source) {
    const target = source.replace(/\.png$/i, '.webp');
    const sourceInfo = await sharp(source).metadata();
    const sourceBytes = (await stat(source)).size;

    const output = await sharp(source)
        .webp(webpOptionsFor(source))
        .toBuffer();

    const targetInfo = await sharp(output).metadata();
    const targetBytes = output.byteLength;
    if (targetInfo.format !== 'webp'
        || targetInfo.width !== sourceInfo.width
        || targetInfo.height !== sourceInfo.height
        || targetBytes <= 0) {
        throw new Error(`invalid output for ${path.relative(REPO_ROOT, source)}`);
    }

    await rm(target, { force: true });
    await writeFile(target, output);
    await rm(source);
    return { sourceBytes, targetBytes };
}

await removeStaleTemps(ARCHIVE_ROOT);
const sources = await findPngs(ARCHIVE_ROOT);
const sourceBytes = (await Promise.all(sources.map(async (file) => (await stat(file)).size)))
    .reduce((sum, bytes) => sum + bytes, 0);

if (!APPLY) {
    console.log(`[assets:archive] ${sources.length} PNG files (${(sourceBytes / 1024 / 1024).toFixed(2)} MiB)`);
    console.log('[assets:archive] dry run; pass --apply to convert, validate, and remove PNG sources');
    process.exit(0);
}

let convertedSourceBytes = 0;
let convertedTargetBytes = 0;
let nextIndex = 0;
let completed = 0;
const workerCount = Math.min(4, sources.length);

async function runWorker() {
    while (nextIndex < sources.length) {
        const index = nextIndex;
        nextIndex += 1;
        const result = await convertOne(sources[index]);
        convertedSourceBytes += result.sourceBytes;
        convertedTargetBytes += result.targetBytes;
        completed += 1;
        if (completed % 25 === 0 || completed === sources.length) {
            console.log(`[assets:archive] converted ${completed}/${sources.length}`);
        }
    }
}

await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

console.log(
    `[assets:archive] ${(convertedSourceBytes / 1024 / 1024).toFixed(2)} MiB -> `
    + `${(convertedTargetBytes / 1024 / 1024).toFixed(2)} MiB `
    + `(saved ${((convertedSourceBytes - convertedTargetBytes) / 1024 / 1024).toFixed(2)} MiB)`,
);
