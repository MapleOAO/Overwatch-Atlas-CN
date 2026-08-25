import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MANIFEST_PATH = path.join(ROOT, 'config', 'generated-voice-audio.json');
const UPSTREAM_CONFIG_PATH = path.join(ROOT, 'config', 'upstream-sync.json');
const TARGET_RELS = [
    'src/assets/audio/Phrases',
    'src/assets/audio/Theater/Voicelines',
];
const VERSION = 2;
const BITRATE = '32k';
const CHANNELS = 1;
const MIN_SAVINGS_RATIO = 0.12;
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.ATLAS_AUDIO_WORKERS) || 6));
const limitArg = process.argv.find((arg) => arg.startsWith('--limit='));
const LIMIT = limitArg ? Math.max(1, Number(limitArg.slice('--limit='.length)) || 1) : Infinity;

if (!ffmpegPath) throw new Error('ffmpeg-static did not provide an executable path');

function sha256(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = createReadStream(file);
        stream.on('error', reject);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

function spawnCapture(command, args) {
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

function spawnChecked(command, args, options = {}, input = null) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd: ROOT, ...options });
        let stderr = '';
        child.stderr?.on('data', (chunk) => {
            if (stderr.length < 16000) stderr += String(chunk);
        });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`${command} exited ${code}: ${stderr.trim()}`));
        });
        if (input) child.stdin.end(input);
    });
}

async function runFfmpeg(args, input = null) {
    await spawnChecked(
        ffmpegPath,
        args,
        { stdio: [input ? 'pipe' : 'ignore', 'ignore', 'pipe'] },
        input,
    );
}

async function upstreamRef() {
    const config = JSON.parse(await fs.readFile(UPSTREAM_CONFIG_PATH, 'utf8'));
    return `${config.remote}/${config.branch}`;
}

async function listUpstreamVoice(ref) {
    const raw = await spawnCapture('git', [
        '-c', 'core.quotepath=false', 'ls-tree', '-rz', '-r', ref, '--', ...TARGET_RELS,
    ]);
    return raw.toString('utf8').split('\0').filter(Boolean).map((record) => {
        const tab = record.indexOf('\t');
        const meta = record.slice(0, tab).split(/\s+/);
        return { blob: meta[2], source: record.slice(tab + 1) };
    }).filter((entry) => entry.source.toLowerCase().endsWith('.ogg'));
}

class GitBlobReader {
    constructor() {
        this.buffer = Buffer.alloc(0);
        this.pending = [];
        this.stderr = '';
        this.closed = false;
        this.child = spawn('git', ['cat-file', '--batch'], {
            cwd: ROOT,
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        this.child.stdout.on('data', (chunk) => {
            this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
            this.pump();
        });
        this.child.stderr.on('data', (chunk) => {
            if (this.stderr.length < 16000) this.stderr += String(chunk);
        });
        this.child.on('error', (error) => this.rejectAll(error));
        this.completed = new Promise((resolve, reject) => {
            this.child.on('close', (code) => {
                this.closed = true;
                if (code === 0 && this.pending.length === 0) resolve();
                else {
                    const error = new Error(`git cat-file exited ${code}: ${this.stderr.trim()}`);
                    this.rejectAll(error);
                    reject(error);
                }
            });
        });
    }

    rejectAll(error) {
        while (this.pending.length) this.pending.shift().reject(error);
    }

    pump() {
        while (this.pending.length) {
            const request = this.pending[0];
            if (request.size === null) {
                const newline = this.buffer.indexOf(0x0a);
                if (newline === -1) return;
                const header = this.buffer.subarray(0, newline).toString('utf8');
                this.buffer = this.buffer.subarray(newline + 1);
                const parts = header.split(' ');
                if (parts.at(-1) === 'missing') {
                    this.pending.shift();
                    request.reject(new Error(`missing upstream Git blob: ${request.blob}`));
                    continue;
                }
                request.size = Number(parts.at(-1));
                if (!Number.isSafeInteger(request.size) || request.size < 0) {
                    this.pending.shift();
                    request.reject(new Error(`invalid git cat-file header: ${header}`));
                    continue;
                }
            }
            if (this.buffer.length < request.size + 1) return;
            const content = Buffer.from(this.buffer.subarray(0, request.size));
            this.buffer = this.buffer.subarray(request.size + 1);
            this.pending.shift();
            request.resolve(content);
        }
    }

    read(blob) {
        if (this.closed) return Promise.reject(new Error('git cat-file reader is closed'));
        return new Promise((resolve, reject) => {
            this.pending.push({ blob, size: null, resolve, reject });
            this.child.stdin.write(`${blob}\n`);
        });
    }

    async close() {
        this.child.stdin.end();
        await this.completed;
    }
}

async function readManifest() {
    try {
        const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
        if (manifest.version === VERSION && manifest.files && typeof manifest.files === 'object') return manifest;
    } catch (_) {}
    return {
        version: VERSION,
        codec: 'libopus',
        bitrate: BITRATE,
        channels: CHANNELS,
        sourceRef: null,
        files: {},
    };
}

async function writeManifest(manifest) {
    const temporary = `${MANIFEST_PATH}.tmp-${process.pid}`;
    await fs.writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    await fs.copyFile(temporary, MANIFEST_PATH);
    await fs.rm(temporary, { force: true });
}

async function replaceSafely(output, encoded) {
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
        await fs.mkdir(path.dirname(output), { recursive: true });
        await fs.rename(encoded, output);
        if (hadOutput) await fs.rm(backup, { force: true });
    } catch (error) {
        await fs.rm(output, { force: true });
        if (hadOutput) {
            try { await fs.rename(backup, output); } catch (_) {}
        }
        throw error;
    }
}

async function optimize(entry, blobReader, manifest) {
    const output = path.join(ROOT, ...entry.source.split('/'));
    const record = manifest.files[entry.source];
    try {
        await fs.access(output);
        if (
            record?.sourceGitBlob === entry.blob
            && record?.encoderVersion === VERSION
            && record?.bitrate === BITRATE
        ) {
            const outputHash = await sha256(output);
            if (outputHash === record.sha256) return { status: 'unchanged', before: 0, after: 0 };
        }
    } catch (_) {}

    const source = await blobReader.read(entry.blob);
    const before = source.length;
    const temporary = `${output}.atlas-opus-${process.pid}.ogg`;
    try {
        await runFfmpeg([
            '-v', 'error', '-y', '-i', 'pipe:0',
            '-map_metadata', '-1', '-vn', '-ac', String(CHANNELS), '-ar', '48000',
            '-c:a', 'libopus', '-application', 'voip', '-b:a', BITRATE,
            '-vbr', 'on', '-compression_level', '10',
            '-metadata', 'comment=Overwatch Atlas voice optimization v2',
            temporary,
        ], source);
        await runFfmpeg(['-v', 'error', '-i', temporary, '-map', '0:a:0', '-c', 'copy', '-f', 'null', '-']);
        const encodedBytes = (await fs.stat(temporary)).size;
        const status = 1 - encodedBytes / before >= MIN_SAVINGS_RATIO ? 'optimized' : 'retained';
        if (status === 'retained') {
            await fs.rm(temporary, { force: true });
            await fs.writeFile(temporary, source);
        }
        await replaceSafely(output, temporary);
        const after = (await fs.stat(output)).size;
        manifest.files[entry.source] = {
            sourceGitBlob: entry.blob,
            sha256: await sha256(output),
            sourceBytes: before,
            bytes: after,
            status,
            encoderVersion: VERSION,
            bitrate: BITRATE,
            channels: CHANNELS,
        };
        return { status, before, after };
    } finally {
        await fs.rm(temporary, { force: true });
    }
}

async function main() {
    const ref = await upstreamRef();
    const allEntries = await listUpstreamVoice(ref);
    const entries = allEntries.slice(0, LIMIT);
    const manifest = await readManifest();
    const blobReader = new GitBlobReader();

    let cursor = 0;
    let completed = 0;
    let optimized = 0;
    let retained = 0;
    let unchanged = 0;
    let sourceBytes = 0;
    let outputBytes = 0;
    let checkpoint = Promise.resolve();

    try {
        console.log(`[assets:voice] streaming ${allEntries.length} upstream source blobs from ${ref}`);

        async function worker() {
            while (cursor < entries.length) {
                const index = cursor;
                cursor += 1;
                const result = await optimize(entries[index], blobReader, manifest);
                completed += 1;
                if (result.status === 'optimized') optimized += 1;
                else if (result.status === 'retained') retained += 1;
                else unchanged += 1;
                sourceBytes += result.before;
                outputBytes += result.after;

                if (completed % 500 === 0 || completed === entries.length) {
                    checkpoint = checkpoint.then(() => writeManifest(manifest));
                    await checkpoint;
                    const savedMiB = (sourceBytes - outputBytes) / 1024 / 1024;
                    console.log(
                        `[assets:voice] ${completed}/${entries.length}, optimized ${optimized}, `
                        + `retained ${retained}, unchanged ${unchanged}, saved ${savedMiB.toFixed(2)} MiB`,
                    );
                }
            }
        }

        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, worker));
        await checkpoint;
        manifest.generatedAt = new Date().toISOString();
        manifest.sourceRef = ref;
        manifest.sourceFileCount = allEntries.length;
        manifest.processedThisRun = entries.length;
        manifest.optimizedThisRun = optimized;
        manifest.retainedThisRun = retained;
        manifest.unchangedThisRun = unchanged;
        manifest.savedBytesThisRun = sourceBytes - outputBytes;
        await writeManifest(manifest);
        console.log(
            `[assets:voice] complete: ${optimized} optimized, ${retained} retained, `
            + `${unchanged} unchanged, ${((sourceBytes - outputBytes) / 1024 / 1024).toFixed(2)} MiB saved from source material`,
        );
    } finally {
        await blobReader.close();
    }
}

await main();
