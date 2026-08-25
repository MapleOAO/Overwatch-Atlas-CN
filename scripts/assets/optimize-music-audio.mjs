import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MUSIC_REL = 'src/assets/audio/music';
const MUSIC_ROOT = path.join(ROOT, MUSIC_REL);
const MANIFEST_PATH = path.join(ROOT, 'config', 'generated-music-audio.json');
const UPSTREAM_CONFIG_PATH = path.join(ROOT, 'config', 'upstream-sync.json');
const VERSION = 2;
const BITRATE = '56k';
const CHANNELS = 2;
const CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.ATLAS_AUDIO_WORKERS) || 3));

if (!ffmpegPath) throw new Error('ffmpeg-static did not provide an executable path');

function toPosix(value) {
    return value.split(path.sep).join('/');
}

function sha256(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = createReadStream(file);
        stream.on('error', reject);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

function spawnWithStderr(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd: ROOT, ...options });
        let stderr = '';
        child.stderr?.on('data', (chunk) => {
            if (stderr.length < 16000) stderr += String(chunk);
        });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve(child);
            else reject(new Error(`${command} exited ${code}: ${stderr.trim()}`));
        });
    });
}

function runCapture(command, args) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
        const chunks = [];
        let stderr = '';
        child.stdout.on('data', (chunk) => chunks.push(chunk));
        child.stderr.on('data', (chunk) => {
            if (stderr.length < 16000) stderr += String(chunk);
        });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve(Buffer.concat(chunks));
            else reject(new Error(`${command} exited ${code}: ${stderr.trim()}`));
        });
    });
}

async function runFfmpeg(args) {
    await spawnWithStderr(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
}

async function readManifest() {
    try {
        const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
        if (manifest.version === VERSION && manifest.files && typeof manifest.files === 'object') return manifest;
    } catch (_) {}
    return { version: VERSION, codec: 'libopus', bitrate: BITRATE, channels: CHANNELS, files: {} };
}

async function upstreamRef() {
    const config = JSON.parse(await fs.readFile(UPSTREAM_CONFIG_PATH, 'utf8'));
    return `${config.remote}/${config.branch}`;
}

async function listUpstreamMp3s(ref) {
    const raw = await runCapture('git', ['-c', 'core.quotepath=false', 'ls-tree', '-rz', ref, '--', MUSIC_REL]);
    return raw.toString('utf8').split('\0').filter(Boolean).map((record) => {
        const tab = record.indexOf('\t');
        const meta = record.slice(0, tab).split(/\s+/);
        return { blob: meta[2], source: record.slice(tab + 1) };
    }).filter((entry) => entry.source.toLowerCase().endsWith('.mp3'));
}

async function extractBlob(ref, relative, output) {
    const child = spawn('git', ['show', `${ref}:${relative}`], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
        if (stderr.length < 16000) stderr += String(chunk);
    });
    const completed = new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`git show exited ${code}: ${stderr.trim()}`));
        });
    });
    await Promise.all([pipeline(child.stdout, createWriteStream(output)), completed]);
}

async function replaceOutput(source, temporary, output) {
    const backup = `${output}.atlas-backup-${process.pid}`;
    let hadOutput = false;
    try {
        await fs.access(output);
        hadOutput = true;
        await fs.rename(output, backup);
    } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
    }
    try {
        await fs.rename(temporary, output);
        if (source) await fs.unlink(source);
        if (hadOutput) await fs.unlink(backup);
    } catch (error) {
        try { await fs.rm(output, { force: true }); } catch (_) {}
        if (hadOutput) {
            try { await fs.rename(backup, output); } catch (_) {}
        }
        throw error;
    }
}

async function optimize(entry, ref, manifest) {
    const outputRelative = entry.source.replace(/\.mp3$/i, '.ogg');
    const output = path.join(ROOT, outputRelative);
    const localSource = path.join(ROOT, entry.source);
    const record = manifest.files[outputRelative];
    try {
        await fs.access(output);
        if (record?.sourceGitBlob === entry.blob && record?.bitrate === BITRATE) {
            const outputHash = await sha256(output);
            if (outputHash === record.sha256) return { status: 'unchanged', before: 0, after: 0 };
        }
    } catch (_) {}

    let source = localSource;
    let extracted = false;
    try {
        await fs.access(source);
    } catch (_) {
        source = `${output}.atlas-source-${process.pid}.mp3`;
        await extractBlob(ref, entry.source, source);
        extracted = true;
    }

    const before = (await fs.stat(source)).size;
    const temporary = `${output}.atlas-opus-${process.pid}.ogg`;
    try {
        await runFfmpeg([
            '-v', 'error', '-y', '-i', source,
            '-map_metadata', '-1', '-vn', '-ac', String(CHANNELS), '-ar', '48000',
            '-c:a', 'libopus', '-application', 'audio', '-b:a', BITRATE,
            '-vbr', 'on', '-compression_level', '10',
            '-metadata', 'comment=Overwatch Atlas music optimization v2',
            temporary,
        ]);
        await runFfmpeg(['-v', 'error', '-i', temporary, '-map', '0:a:0', '-c', 'copy', '-f', 'null', '-']);
        const after = (await fs.stat(temporary)).size;
        await replaceOutput(extracted ? null : localSource, temporary, output);
        manifest.files[outputRelative] = {
            source: entry.source,
            sourceGitBlob: entry.blob,
            sha256: await sha256(output),
            sourceBytes: before,
            bytes: after,
            bitrate: BITRATE,
            channels: CHANNELS,
        };
        return { status: 'optimized', before, after };
    } finally {
        if (extracted) await fs.rm(source, { force: true });
        await fs.rm(temporary, { force: true });
    }
}

async function main() {
    const ref = await upstreamRef();
    const entries = await listUpstreamMp3s(ref);
    const manifest = await readManifest();
    let cursor = 0;
    let completed = 0;
    let optimized = 0;
    let unchanged = 0;
    let sourceBytes = 0;
    let outputBytes = 0;

    async function worker() {
        while (cursor < entries.length) {
            const index = cursor;
            cursor += 1;
            const result = await optimize(entries[index], ref, manifest);
            completed += 1;
            if (result.status === 'optimized') optimized += 1;
            else unchanged += 1;
            sourceBytes += result.before;
            outputBytes += result.after;
            console.log(`[assets:music] ${completed}/${entries.length} ${path.basename(entries[index].source)}: ${result.status}`);
        }
    }

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, worker));
    manifest.generatedAt = new Date().toISOString();
    manifest.sourceRef = ref;
    manifest.sourceFileCount = entries.length;
    manifest.optimizedThisRun = optimized;
    manifest.unchangedThisRun = unchanged;
    manifest.savedBytesThisRun = sourceBytes - outputBytes;
    await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`[assets:music] complete: ${optimized} optimized, ${unchanged} unchanged, ${((sourceBytes - outputBytes) / 1024 / 1024).toFixed(2)} MiB saved from source material`);
}

await main();
