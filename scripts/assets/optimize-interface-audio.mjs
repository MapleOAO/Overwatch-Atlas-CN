import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const AUDIO_ROOT = path.join(ROOT, 'src', 'assets', 'audio');
const MANIFEST_PATH = path.join(ROOT, 'config', 'generated-interface-audio.json');
const VERSION = 1;
const TARGETS = [
    { root: path.join(AUDIO_ROOT, 'Themes'), kind: 'theme', bitrate: '64k', channels: 2, application: 'audio' },
    { root: path.join(AUDIO_ROOT, 'sfx'), kind: 'sfx', bitrate: '48k', channels: 2, application: 'lowdelay' },
];
const MIN_SAVINGS_RATIO = 0.08;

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

function runFfmpeg(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.on('data', (chunk) => {
            if (stderr.length < 16000) stderr += String(chunk);
        });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`ffmpeg exited ${code}: ${stderr.trim()}`));
        });
    });
}

async function readManifest() {
    try {
        const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
        if (manifest.version === VERSION && manifest.files && typeof manifest.files === 'object') return manifest;
    } catch (_) {}
    return { version: VERSION, codec: 'libopus', files: {} };
}

async function replaceDerived(source, temporary, output) {
    const outputBackup = `${output}.atlas-backup-${process.pid}`;
    let hadOutput = false;
    try {
        await fs.access(output);
        hadOutput = true;
        await fs.rename(output, outputBackup);
    } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
    }
    try {
        await fs.rename(temporary, output);
        await fs.unlink(source);
        if (hadOutput) await fs.unlink(outputBackup);
    } catch (error) {
        try { await fs.rm(output, { force: true }); } catch (_) {}
        if (hadOutput) {
            try { await fs.rename(outputBackup, output); } catch (_) {}
        }
        throw error;
    }
}

async function optimize(source, settings, manifest) {
    const output = source.replace(/\.mp3$/i, '.ogg');
    const temporary = `${output}.atlas-opus-${process.pid}.ogg`;
    const before = (await fs.stat(source)).size;
    try {
        await runFfmpeg([
            '-v', 'error', '-y', '-i', source,
            '-map_metadata', '-1', '-vn', '-ac', String(settings.channels), '-ar', '48000',
            '-c:a', 'libopus', '-application', settings.application, '-b:a', settings.bitrate,
            '-vbr', 'on', '-compression_level', '10',
            '-metadata', 'comment=Overwatch Atlas interface audio optimization v1',
            temporary,
        ]);
        await runFfmpeg(['-v', 'error', '-i', temporary, '-map', '0:a:0', '-c', 'copy', '-f', 'null', '-']);
        const after = (await fs.stat(temporary)).size;
        if (1 - after / before < MIN_SAVINGS_RATIO) {
            await fs.unlink(temporary);
            return { status: 'retained', before, after: before };
        }
        const sourceHash = await sha256(source);
        await replaceDerived(source, temporary, output);
        const relativeOutput = toPosix(path.relative(ROOT, output));
        manifest.files[relativeOutput] = {
            kind: settings.kind,
            source: toPosix(path.relative(ROOT, source)),
            sourceSha256: sourceHash,
            sha256: await sha256(output),
            bytes: after,
            bitrate: settings.bitrate,
            channels: settings.channels,
        };
        return { status: 'optimized', before, after };
    } catch (error) {
        try { await fs.unlink(temporary); } catch (_) {}
        throw new Error(`${toPosix(path.relative(ROOT, source))}: ${error.message || error}`);
    }
}

async function main() {
    const manifest = await readManifest();
    let optimized = 0;
    let retained = 0;
    let beforeBytes = 0;
    let afterBytes = 0;

    for (const settings of TARGETS) {
        const entries = (await fs.readdir(settings.root, { withFileTypes: true }))
            .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.mp3'))
            .sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            const result = await optimize(path.join(settings.root, entry.name), settings, manifest);
            if (result.status === 'optimized') optimized += 1;
            else retained += 1;
            beforeBytes += result.before;
            afterBytes += result.after;
            console.log(`[assets:interface-audio] ${settings.kind} ${entry.name}: ${result.status}`);
        }
    }

    manifest.generatedAt = new Date().toISOString();
    manifest.optimizedThisRun = optimized;
    manifest.retainedThisRun = retained;
    manifest.savedBytesThisRun = beforeBytes - afterBytes;
    await fs.writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`[assets:interface-audio] complete: ${optimized} optimized, ${retained} retained, ${((beforeBytes - afterBytes) / 1024 / 1024).toFixed(2)} MiB saved`);
}

await main();
