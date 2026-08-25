import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const APPLY = process.argv.includes('--apply');
const REFRESH_DERIVED = process.argv.includes('--refresh-derived');
const UPSTREAM_CONFIG = JSON.parse(await fs.readFile(path.join(ROOT, 'config/upstream-sync.json'), 'utf8'));
const UPSTREAM_REF = `${UPSTREAM_CONFIG.remote}/${UPSTREAM_CONFIG.branch}`;

async function buildPngConversionsBelow(relativeRoot, webp) {
    const conversions = [];
    const root = path.join(ROOT, relativeRoot);

    async function walk(directory) {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
            const absolutePath = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                await walk(absolutePath);
                continue;
            }
            if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.png')) continue;

            const source = path.relative(ROOT, absolutePath).split(path.sep).join('/');
            conversions.push({
                source,
                output: source.replace(/\.png$/i, '.webp'),
                webp,
            });
        }
    }

    await walk(root);
    return conversions;
}

const CONVERSIONS = [
    ...['MAP Black', 'MAP Blue', 'MAP Crimson', 'MAP Nulled'].map((name) => ({
        source: `src/assets/images/Maps/Earth Textures/${name}.png`,
        output: `src/assets/images/Maps/Earth Textures/${name}.webp`,
        width: 4096,
        height: 2048,
        webp: { quality: 84, alphaQuality: 90, smartSubsample: true, effort: 6 },
    })),
    {
        source: 'src/assets/images/Maps/Utility/MAP Normal.png',
        output: 'src/assets/images/Maps/Utility/MAP Normal.avif',
        width: 4096,
        height: 2048,
        avif: { quality: 95, chromaSubsampling: '4:4:4', effort: 8 },
        refreshFromUpstream: true,
        legacyOutputs: ['src/assets/images/Maps/Utility/MAP Normal.webp'],
    },
    {
        source: 'src/assets/images/Maps/Utility/Alpha.png',
        output: 'src/assets/images/Maps/Utility/Alpha.webp',
        webp: { lossless: true, effort: 6 },
    },
    ...['Pattern Blue', 'Pattern Crimson', 'Pattern Dark', 'Pattern Nulled'].map((name) => ({
        source: `src/assets/images/Background Pattern/${name}.png`,
        output: `src/assets/images/Background Pattern/${name}.webp`,
        width: 2048,
        height: 1024,
        webp: { quality: 82, alphaQuality: 90, smartSubsample: true, effort: 6 },
    })),
    {
        source: 'src/assets/images/Maps/Cloud Textures/Cloud Map 2.png',
        output: 'src/assets/images/Maps/Cloud Textures/Cloud Map 2.webp',
        width: 2048,
        height: 1024,
        webp: { quality: 92, alphaQuality: 95, smartSubsample: true, effort: 6 },
        refreshFromUpstream: true,
    },
    ...['Cloud Map 1', 'Cloud Map 3', 'Cloud Map 4'].map((name) => ({
        source: `src/assets/images/Maps/Cloud Textures/${name}.png`,
        output: `src/assets/images/Maps/Cloud Textures/${name}.webp`,
        webp: { quality: 82, alphaQuality: 90, smartSubsample: true, effort: 6 },
    })),
    {
        source: 'src/assets/images/Maps/Cloud Textures/Cloud Map 5.jpg',
        output: 'src/assets/images/Maps/Cloud Textures/Cloud Map 5.webp',
        webp: { quality: 82, smartSubsample: true, effort: 6 },
    },
    ...[
        'src/assets/images/Misc/Celestial Panels/Moon.png',
        'src/assets/images/Misc/Celestial Panels/Orbit.png',
        'src/assets/images/Misc/Celestial Panels/Mars.png',
        'src/assets/images/Misc/UI/Border.png',
        'src/assets/images/Website Logo.png',
        'src/assets/images/Misc/Hacked.png',
        'src/assets/images/Icons/Mode Icons/Interactive Worldview.png',
        'src/assets/images/Icons/Worldview Icons/Switch to Globe Icon.png',
        'src/assets/images/Icons/Eras Icons/The Fall of Overwatch.png',
        'src/assets/images/Icons/Eras Icons/The World of Conflict.png',
        'src/assets/images/Icons/Eras Icons/The Null Sector Invasion.png',
        'src/assets/images/Icons/Eras Icons/The Reign of Talon.png',
        'src/assets/images/Icons/Music Icons/Playing Icon.png',
        'src/assets/images/Icons/Worldview Icons/Rotation Icon.png',
        'src/assets/images/Icons/Worldview Icons/Train Icon.png',
        'src/assets/images/Icons/Music Icons/Music Icon.png',
        'src/assets/images/Misc/Website Icons/Website Crimson.png',
        'src/assets/images/Misc/Website Icons/Website Nulled.png',
        'src/assets/images/Misc/Website Icons/Website.png',
        'src/assets/images/Misc/Atlas News.png',
    ].map((source) => ({
        source,
        output: source.replace(/\.png$/i, '.webp'),
        webp: { quality: 82, alphaQuality: 90, smartSubsample: true, effort: 6 },
    })),
    ...[
        'src/assets/images/Misc/GIFs/loading.gif',
        'src/assets/images/Misc/GIFs/loading asset.gif',
    ].map((source) => ({
        source,
        output: source.replace(/\.gif$/i, '.webp'),
        animated: true,
        webp: { quality: 82, alphaQuality: 90, effort: 6, loop: 0 },
    })),
    ...[
        'Connection Codex',
        'Data Archive',
        'Dialogue Theater',
        'Hero Biography',
        'Interactive Worldview',
        'Official Resources',
        'Story Timeline',
        'Undivided',
    ].map((name) => ({
        source: `src/assets/images/Menu/${name}.png`,
        output: `src/assets/images/Menu/${name}.webp`,
        webp: { quality: 84, alphaQuality: 90, smartSubsample: true, effort: 6 },
    })),
    ...['Connection Codex', 'Interactive Worldview'].map((name) => ({
        source: `src/assets/images/Menu Hover/${name}.png`,
        output: `src/assets/images/Menu Hover/${name}.webp`,
        webp: { quality: 84, alphaQuality: 90, smartSubsample: true, effort: 6 },
    })),
    ...(await fs.readdir(path.join(ROOT, 'src/assets/images/Music')))
        .filter((name) => name.toLowerCase().endsWith('.png'))
        .map((name) => ({
            source: `src/assets/images/Music/${name}`,
            output: `src/assets/images/Music/${name.replace(/\.png$/i, '.webp')}`,
            webp: { quality: 82, alphaQuality: 90, smartSubsample: true, effort: 6 },
        })),
    ...(await fs.readdir(path.join(ROOT, 'src/assets/images/Theater/Scene')))
        .filter((name) => name.toLowerCase().endsWith('.png'))
        .map((name) => ({
            source: `src/assets/images/Theater/Scene/${name}`,
            output: `src/assets/images/Theater/Scene/${name.replace(/\.png$/i, '.webp')}`,
            webp: { quality: 82, alphaQuality: 90, smartSubsample: true, effort: 6 },
        })),
    ...(await fs.readdir(path.join(ROOT, 'src/assets/images/World View')))
        .filter((name) => name.toLowerCase().endsWith('.png'))
        .map((name) => ({
            source: `src/assets/images/World View/${name}`,
            output: `src/assets/images/World View/${name.replace(/\.png$/i, '.webp')}`,
            webp: { quality: 84, alphaQuality: 90, smartSubsample: true, effort: 6 },
        })),
    ...(await buildPngConversionsBelow('src/assets/images/Bios', {
        quality: 82,
        alphaQuality: 90,
        smartSubsample: true,
        effort: 6,
    })),
    ...(await Promise.all([
        'src/assets/images/Filters/Heroes',
        'src/assets/images/Filters/NPCs',
        'src/assets/images/Filters/Factions',
    ].map((relativeRoot) => buildPngConversionsBelow(relativeRoot, {
        quality: 84,
        alphaQuality: 92,
        smartSubsample: true,
        effort: 6,
    })))).flat(),
    ...(await buildPngConversionsBelow('src/assets/images/Filters/Flags', {
        quality: 84,
        alphaQuality: 92,
        smartSubsample: true,
        effort: 6,
    })),
    ...(await buildPngConversionsBelow('src/assets/images/Theater/Renders', {
        quality: 84,
        alphaQuality: 92,
        smartSubsample: true,
        effort: 6,
    })),
];

const UNUSED = [
    'src/assets/images/Maps/Utility/Gradient.png',
    'src/assets/images/Maps/Pattern Overlay/Pattern Blue.png',
    'src/assets/images/Maps/Pattern Overlay/Pattern Crimson.png',
    'src/assets/images/Maps/Pattern Overlay/Pattern Dark.png',
    'src/assets/images/Maps/Pattern Overlay/Pattern Nulled.png',
    // Editable design source is recoverable from upstream Git history and is
    // not a browser runtime asset.
    'src/assets/images/Archive/Events/Takeover.pdn',
];

function absolute(relativePath) {
    return path.join(ROOT, relativePath);
}

async function exists(file) {
    try {
        await fs.access(file);
        return true;
    } catch {
        return false;
    }
}

async function readUpstreamBlob(relativePath) {
    return await new Promise((resolve, reject) => {
        const child = spawn('git', ['show', `${UPSTREAM_REF}:${relativePath}`], {
            cwd: ROOT,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const chunks = [];
        let stderr = '';
        child.stdout.on('data', (chunk) => chunks.push(chunk));
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => {
            if (code === 0) resolve(Buffer.concat(chunks));
            else reject(new Error(`unable to read ${relativePath} from ${UPSTREAM_REF}: ${stderr.trim()}`));
        });
    });
}

async function convert(entry, sourceBuffer = null) {
    const source = absolute(entry.source);
    const output = absolute(entry.output);
    const input = sourceBuffer || source;
    const before = sourceBuffer ? sourceBuffer.length : (await fs.stat(source)).size;

    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.rm(output, { force: true });
    if (entry.animated) {
        if (sourceBuffer) throw new Error(`animated refresh from Git is unsupported for ${entry.source}`);
        const workerPath = path.join(HERE, 'convert-animated-webp-worker.mjs');
        await new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [
                workerPath,
                source,
                output,
                JSON.stringify(entry.webp),
            ], { stdio: ['ignore', 'pipe', 'pipe'] });
            let stderr = '';
            child.stderr.setEncoding('utf8');
            child.stderr.on('data', (chunk) => { stderr += chunk; });
            child.once('error', reject);
            child.once('exit', (code) => {
                if (code === 0) resolve();
                else reject(new Error(`animated WebP worker failed for ${entry.source}: ${stderr.trim()}`));
            });
        });

        const after = (await fs.stat(output)).size;
        return { ...entry, before, after, saved: before - after };
    }

    const inputOptions = { limitInputPixels: false, animated: entry.animated === true };
    const sourceMetadata = await sharp(input, inputOptions).metadata();
    let pipeline = sharp(input, inputOptions);
    if (entry.width && entry.height) {
        pipeline = pipeline.resize(entry.width, entry.height, { fit: 'fill', kernel: sharp.kernel.lanczos3 });
    }
    // libvips/Sharp reports AVIF containers through the HEIF decoder name.
    const outputFormat = entry.avif ? 'heif' : 'webp';
    if (entry.avif) await pipeline.avif(entry.avif).toFile(output);
    else await pipeline.webp(entry.webp).toFile(output);

    const metadata = await sharp(output, { animated: entry.animated === true }).metadata();
    const expectedWidth = entry.width || sourceMetadata.width;
    const expectedHeight = entry.height || sourceMetadata.height;
    if (metadata.format !== outputFormat || metadata.width !== expectedWidth || metadata.height !== expectedHeight) {
        await fs.rm(output, { force: true });
        throw new Error(`validation failed for ${entry.output}`);
    }
    if (entry.animated && metadata.pages !== sourceMetadata.pages) {
        await fs.rm(output, { force: true });
        throw new Error(`animation frame validation failed for ${entry.output}`);
    }
    const after = (await fs.stat(output)).size;
    for (const legacyOutput of entry.legacyOutputs || []) {
        await fs.rm(absolute(legacyOutput), { force: true, maxRetries: 20, retryDelay: 250 });
    }
    return { ...entry, before, after, saved: before - after };
}

async function main() {
    if (!APPLY) {
        console.log('[assets:optimize:core] dry run; pass --apply to generate optimized raster derivatives and remove replaced/unused source files');
        for (const entry of CONVERSIONS) console.log(`  convert ${entry.source} -> ${entry.output}`);
        for (const file of UNUSED) console.log(`  remove unused ${file}`);
        return;
    }

    const activeConversions = [];
    const missing = [];
    for (const entry of CONVERSIONS) {
        const sourceOnDisk = await exists(absolute(entry.source));
        if (sourceOnDisk || (REFRESH_DERIVED && entry.refreshFromUpstream)) {
            activeConversions.push({ entry, sourceOnDisk });
        }
        else if (!await exists(absolute(entry.output))) missing.push(`${entry.source} (and derived output)`);
    }
    if (missing.length) throw new Error(`expected source files are missing: ${missing.join(', ')}`);

    for (const { entry } of activeConversions) {
        await fs.rm(`${absolute(entry.output)}.tmp`, { force: true });
    }

    const results = [];
    for (const { entry, sourceOnDisk } of activeConversions) {
        const sourceBuffer = sourceOnDisk ? null : await readUpstreamBlob(entry.source);
        const result = await convert(entry, sourceBuffer);
        results.push(result);
        console.log(`[assets:optimize:core] ${entry.source}: ${result.before} -> ${result.after}`);
    }

    const unusedBytes = (
        await Promise.all(UNUSED.map(async (file) => await exists(absolute(file))
            ? (await fs.stat(absolute(file))).size
            : 0))
    ).reduce((sum, size) => sum + size, 0);

    for (const { entry, sourceOnDisk } of activeConversions) {
        if (sourceOnDisk) {
            await fs.rm(absolute(entry.source), { force: true, maxRetries: 20, retryDelay: 250 });
        }
    }
    for (const file of UNUSED) {
        await fs.rm(absolute(file), { force: true, maxRetries: 20, retryDelay: 250 });
    }
    await fs.rm(absolute('src/assets/images/Maps/Pattern Overlay'), { recursive: true, force: true });

    const before = results.reduce((sum, result) => sum + result.before, 0) + unusedBytes;
    const after = results.reduce((sum, result) => sum + result.after, 0);
    console.log(`[assets:optimize:core] converted ${results.length} textures (${before} -> ${after} bytes before unused removals); ${CONVERSIONS.length - activeConversions.length} already derived`);
    console.log(`[assets:optimize:core] removed ${UNUSED.length} unreferenced PNG files`);
}

await main();
