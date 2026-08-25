import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const BUDGET_PATH = path.join(ROOT, 'config', 'asset-budgets.json');
const args = new Set(process.argv.slice(2));

async function walk(directory) {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    const files = [];
    for (const entry of entries) {
        const absolute = path.join(directory, entry.name);
        if (entry.isDirectory()) files.push(...await walk(absolute));
        else if (entry.isFile()) files.push(absolute);
    }
    return files;
}

async function sha256(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = createReadStream(file);
        stream.on('error', reject);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

function toPosix(relativePath) {
    return relativePath.split(path.sep).join('/');
}

function formatMiB(bytes) {
    return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
}

async function main() {
    const budgets = JSON.parse(await fs.readFile(BUDGET_PATH, 'utf8'));
    const scopeRoot = path.join(ROOT, budgets.scope);
    const paths = await walk(scopeRoot);
    const rows = await Promise.all(paths.map(async (absolute) => {
        const stat = await fs.stat(absolute);
        return {
            path: toPosix(path.relative(ROOT, absolute)),
            absolute,
            extension: path.extname(absolute).toLowerCase() || '(none)',
            bytes: stat.size,
        };
    }));

    const byExtension = {};
    for (const row of rows) {
        const bucket = byExtension[row.extension] ??= { files: 0, bytes: 0 };
        bucket.files += 1;
        bucket.bytes += row.bytes;
    }

    const bySize = new Map();
    for (const row of rows) {
        const group = bySize.get(row.bytes) ?? [];
        group.push(row);
        bySize.set(row.bytes, group);
    }
    const duplicateCandidates = [...bySize.values()].filter((group) => group.length > 1);
    const byHash = new Map();
    for (const group of duplicateCandidates) {
        for (const row of group) {
            const hash = await sha256(row.absolute);
            const matches = byHash.get(hash) ?? [];
            matches.push(row);
            byHash.set(hash, matches);
        }
    }
    const duplicates = [...byHash.entries()]
        .filter(([, group]) => group.length > 1)
        .map(([hash, group]) => ({
            hash,
            bytesEach: group[0].bytes,
            reclaimableBytes: group[0].bytes * (group.length - 1),
            paths: group.map((row) => row.path).sort(),
        }))
        .sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);

    const totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0);
    const largest = rows
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 50)
        .map(({ absolute: _absolute, ...row }) => row);
    const duplicateReclaimableBytes = duplicates.reduce(
        (sum, duplicate) => sum + duplicate.reclaimableBytes,
        0,
    );
    const violations = [];
    if (totalBytes > budgets.baseline.maxTotalBytes) {
        violations.push(`total ${totalBytes} > ${budgets.baseline.maxTotalBytes}`);
    }
    for (const row of rows) {
        if (row.bytes > budgets.baseline.maxSingleFileBytes) {
            violations.push(`${row.path} ${row.bytes} > ${budgets.baseline.maxSingleFileBytes}`);
        }
    }

    const report = {
        scope: budgets.scope,
        files: rows.length,
        totalBytes,
        byExtension: Object.fromEntries(
            Object.entries(byExtension).sort((a, b) => b[1].bytes - a[1].bytes),
        ),
        largest,
        duplicates,
        duplicateReclaimableBytes,
        budgets,
        targetGapBytes: Math.max(0, totalBytes - budgets.target.maxTotalBytes),
        violations,
    };

    console.log(`[assets:audit] ${rows.length} files, ${formatMiB(totalBytes)}`);
    console.log(`[assets:audit] exact duplicates could reclaim ${formatMiB(duplicateReclaimableBytes)}`);
    for (const [extension, bucket] of Object.entries(report.byExtension).slice(0, 12)) {
        console.log(`  ${extension.padEnd(8)} ${String(bucket.files).padStart(6)}  ${formatMiB(bucket.bytes)}`);
    }
    console.log('[assets:audit] largest files');
    for (const row of largest.slice(0, 15)) {
        console.log(`  ${formatMiB(row.bytes).padStart(11)}  ${row.path}`);
    }

    const jsonArg = process.argv.find((arg) => arg.startsWith('--json='));
    if (jsonArg) {
        const outputPath = path.resolve(ROOT, jsonArg.slice('--json='.length));
        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        console.log(`[assets:audit] wrote ${path.relative(ROOT, outputPath)}`);
    }

    if (args.has('--check') && violations.length) {
        console.error(`[assets:audit] ${violations.length} baseline budget violation(s)`);
        process.exitCode = 1;
    }
}

await main();
