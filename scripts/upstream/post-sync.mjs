import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const node = process.execPath;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const configPath = resolve(repoRoot, 'config', 'upstream-sync.json');
const gitDirResult = spawnSync('git', ['rev-parse', '--git-dir'], { cwd: repoRoot, encoding: 'utf8' });
if (gitDirResult.status !== 0) {
    console.error(gitDirResult.stderr?.trim() || '[post-sync] could not resolve git directory');
    process.exit(gitDirResult.status || 1);
}
const pendingPath = resolve(repoRoot, gitDirResult.stdout.trim(), 'codex-upstream-pending.json');
if (!existsSync(pendingPath)) {
    console.error('[post-sync] no pending detached upstream integration; run pnpm upstream:check and pnpm upstream:apply first');
    process.exit(1);
}
const pending = JSON.parse(readFileSync(pendingPath, 'utf8'));
const upstreamConfigBefore = JSON.parse(readFileSync(configPath, 'utf8'));
if (pending.baseCommit !== upstreamConfigBefore.lastIntegratedCommit) {
    console.error('[post-sync] pending integration base does not match the recorded integration point');
    process.exit(1);
}
const unmergedResult = spawnSync('git', ['diff', '--name-only', '--diff-filter=U'], { cwd: repoRoot, encoding: 'utf8' });
if (unmergedResult.status !== 0 || unmergedResult.stdout.trim()) {
    console.error('[post-sync] unresolved upstream conflicts remain; resolve and stage them before replaying derivations');
    process.exit(1);
}
const tasks = [
    ['scripts/localization/sync-official-heroes.mjs'],
    ['scripts/localization/generate-term-modules.mjs'],
    ['scripts/localization/sync-huiji-dialogue.mjs'],
    ['scripts/assets/optimize-core-raster-assets.mjs', '--apply'],
    ['scripts/assets/optimize-archive-images.mjs', '--apply'],
    ['scripts/assets/dedupe-exact-images.mjs', '--apply'],
    ['scripts/assets/optimize-voice-audio.mjs'],
    ['scripts/assets/optimize-music-audio.mjs'],
    ['scripts/assets/optimize-interface-audio.mjs'],
    ['scripts/generate-manifest.js'],
    ['scripts/localization/audit-untranslated.mjs'],
    ['scripts/assets/audit-assets.mjs', '--check'],
    ['scripts/prepare-github-pages.mjs'],
];

for (const args of tasks) {
    console.log(`[post-sync] ${args.join(' ')}`);
    const result = spawnSync(node, args, { cwd: repoRoot, stdio: 'inherit', env: process.env });
    if (result.status !== 0) process.exit(result.status || 1);
}

const upstreamRef = JSON.parse(readFileSync(configPath, 'utf8'));
const ref = `${upstreamRef.remote}/${upstreamRef.branch}`;
const headResult = spawnSync('git', ['rev-parse', ref], { cwd: repoRoot, encoding: 'utf8' });
if (headResult.status !== 0) {
    console.error(headResult.stderr?.trim() || `[post-sync] could not resolve ${ref}`);
    process.exit(headResult.status || 1);
}
const upstreamHead = headResult.stdout.trim();
if (pending.upstreamHead !== upstreamHead) {
    console.error(`[post-sync] ${ref} moved after the delta was prepared; rerun the upstream inspection`);
    process.exit(1);
}

upstreamRef.lastIntegratedCommit = upstreamHead;
upstreamRef.lastIntegratedAt = new Date().toISOString();
writeFileSync(configPath, `${JSON.stringify(upstreamRef, null, 2)}\n`, 'utf8');
rmSync(pendingPath, { force: true });

console.log(`[post-sync] localization, manifests, derived assets, budgets, and Pages build are consistent`);
console.log(`[post-sync] recorded integration point advanced to ${upstreamHead}`);
