import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const configPath = resolve(repoRoot, 'config', 'upstream-sync.json');
const reportPath = resolve(repoRoot, 'reports', 'upstream', 'latest.generated.json');
const args = new Set(process.argv.slice(2));
const shouldIntegrate = args.has('--merge') || args.has('--apply');
const auditOnly = args.has('--audit');
const remoteOnly = args.has('--remote-only');
const requireCurrent = args.has('--require-current');
const noFetch = args.has('--no-fetch');
const selfTest = args.has('--self-test');
const setupRemote = args.has('--setup');

function runGit(gitArgs, options = {}) {
    const result = spawnSync('git', gitArgs, {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: options.stdio || 'pipe',
    });
    if (result.status !== 0 && !options.allowFailure) {
        throw new Error(result.stderr?.trim() || `git ${gitArgs.join(' ')} failed`);
    }
    return {
        status: result.status ?? 1,
        stdout: result.stdout?.trim() || '',
        stderr: result.stderr?.trim() || '',
    };
}

function loadConfig() {
    const parsed = JSON.parse(readFileSync(configPath, 'utf8'));
    const requiredStrings = ['repository', 'branch', 'remote', 'lastIntegratedCommit', 'postSyncCommand', 'integrationMode'];
    if (parsed.schemaVersion !== 1) throw new Error('config/upstream-sync.json schemaVersion must be 1');
    for (const key of requiredStrings) {
        if (typeof parsed[key] !== 'string' || !parsed[key].trim()) {
            throw new Error(`config/upstream-sync.json ${key} must be a non-empty string`);
        }
    }
    if (!/^https:\/\/github\.com\/DiegoSolanoC\/Overwatch-Atlas(?:\.git)?$/i.test(parsed.repository)) {
        throw new Error(`unexpected configured upstream repository: ${parsed.repository}`);
    }
    if (!/^[0-9a-f]{40}$/i.test(parsed.lastIntegratedCommit)) {
        throw new Error('lastIntegratedCommit must be a full 40-character Git SHA');
    }
    if (parsed.integrationMode !== 'overlay-patch') {
        throw new Error('integrationMode must be overlay-patch so publication history stays detached from oversized upstream history');
    }
    if (!Number.isInteger(parsed.fetchDepth) || parsed.fetchDepth < 1 || parsed.fetchDepth > 4096) {
        throw new Error('fetchDepth must be an integer from 1 to 4096');
    }
    for (const key of ['protectedPaths', 'derivedAssetRoots']) {
        if (!Array.isArray(parsed[key]) || parsed[key].some((item) => typeof item !== 'string')) {
            throw new Error(`${key} must be an array of repository-relative paths`);
        }
    }
    return parsed;
}

function normalizeRemoteUrl(url) {
    return url.trim().replace(/\.git$/i, '').replace(/\/$/, '').toLowerCase();
}

function classifyPath(path) {
    if (path.startsWith('src/assets/')) return 'assets';
    if (path.startsWith('src/data/') || /(?:^|\/)manifest\.json$/.test(path)) return 'data';
    if (path.startsWith('src/locales/') || path.startsWith('docs/localization/') || path.startsWith('scripts/localization/')) {
        return 'localization-layer';
    }
    if (path.startsWith('.github/') || /^(?:package\.json|pnpm-lock\.yaml|package-lock\.json)$/.test(path)) {
        return 'engineering';
    }
    if (/\.(?:js|mjs|cjs|css|html)$/i.test(path) || path.startsWith('src/features/')) return 'application';
    if (path.startsWith('docs/')) return 'documentation';
    return 'other';
}

function parseNameStatus(output) {
    if (!output) return [];
    return output.split(/\r?\n/).filter(Boolean).map((line) => {
        const fields = line.split('\t');
        const status = fields[0];
        const paths = status.startsWith('R') || status.startsWith('C')
            ? fields.slice(1, 3)
            : fields.slice(1, 2);
        const path = paths.at(-1) || '';
        return { status, path, previousPath: paths.length > 1 ? paths[0] : null };
    });
}

function changedLocalPathsSince(base) {
    const paths = new Set();
    const commands = [
        ['diff', '--name-only', `${base}..HEAD`],
        ['diff', '--name-only'],
        ['diff', '--cached', '--name-only'],
        ['ls-files', '--others', '--exclude-standard'],
    ];
    for (const command of commands) {
        const result = runGit(command, { allowFailure: command[0] === 'diff' && command[2]?.includes('..HEAD') });
        if (result.status !== 0) continue;
        result.stdout.split(/\r?\n/).filter(Boolean).forEach((path) => paths.add(path));
    }
    return paths;
}

function summarizeChanges(changes, localPaths, config) {
    const categories = {};
    const collisions = [];
    const protectedChanges = [];
    for (const change of changes) {
        const category = classifyPath(change.path);
        categories[category] = (categories[category] || 0) + 1;
        const touchedPaths = [change.path, change.previousPath].filter(Boolean);
        if (touchedPaths.some((path) => localPaths.has(path))) collisions.push(change);
        if (touchedPaths.some((path) => config.protectedPaths.some((prefix) => path.startsWith(prefix)))) {
            protectedChanges.push(change);
        }
    }
    return { categories, collisions, protectedChanges };
}

function writeReport(report) {
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`[upstream] machine-readable report: ${reportPath}`);
}

function printCategorySummary(categories) {
    const entries = Object.entries(categories).sort(([a], [b]) => a.localeCompare(b));
    if (entries.length === 0) {
        console.log('[upstream] no upstream file changes since the recorded integration point');
        return;
    }
    console.log('[upstream] changed files by area:');
    for (const [category, count] of entries) console.log(`  ${category}: ${count}`);
}

if (selfTest) {
    const parsed = parseNameStatus([
        'M\tsrc/features/example.js',
        'A\tsrc/assets/images/New Hero.png',
        'R087\tsrc/data/old.json\tsrc/data/new.json',
    ].join('\n'));
    assert.deepEqual(parsed[2], {
        status: 'R087',
        path: 'src/data/new.json',
        previousPath: 'src/data/old.json',
    });
    assert.equal(classifyPath(parsed[0].path), 'application');
    assert.equal(classifyPath(parsed[1].path), 'assets');
    assert.equal(classifyPath(parsed[2].path), 'data');
    const summary = summarizeChanges(parsed, new Set(['src/features/example.js']), {
        protectedPaths: ['src/data/new.json'],
    });
    assert.equal(summary.collisions.length, 1);
    assert.equal(summary.protectedChanges.length, 1);
    console.log('[upstream] classification and collision self-test passed');
    process.exit(0);
}

const config = loadConfig();
console.log(`[upstream] config OK: ${config.repository}#${config.branch}`);

if (setupRemote) {
    const existing = runGit(['remote', 'get-url', config.remote], { allowFailure: true });
    if (existing.status === 0 && normalizeRemoteUrl(existing.stdout) !== normalizeRemoteUrl(config.repository)) {
        throw new Error(`${config.remote} already points to ${existing.stdout}; refusing to overwrite it automatically`);
    }
    if (existing.status !== 0) runGit(['remote', 'add', config.remote, config.repository]);
    runGit(['remote', 'set-url', config.remote, config.repository]);
    runGit(['remote', 'set-url', '--push', config.remote, 'DISABLED']);
    console.log(`[upstream] ${config.remote} fetch URL: ${config.repository}`);
    console.log(`[upstream] ${config.remote} push URL: DISABLED`);
    process.exit(0);
}

if (auditOnly) {
    console.log(`[upstream] recorded integration point: ${config.lastIntegratedCommit}`);
    console.log('[upstream] configuration audit complete (network and merge disabled)');
    process.exit(0);
}

if (remoteOnly) {
    const result = runGit(['ls-remote', config.repository, `refs/heads/${config.branch}`]);
    const remoteHead = result.stdout.split(/\s+/)[0] || '';
    if (!/^[0-9a-f]{40}$/i.test(remoteHead)) throw new Error('could not resolve configured upstream branch');
    const current = remoteHead === config.lastIntegratedCommit;
    console.log(`[upstream] recorded: ${config.lastIntegratedCommit}`);
    console.log(`[upstream] remote:   ${remoteHead}`);
    console.log(current ? '[upstream] integration point is current' : '[upstream] new upstream commits are available');
    if (requireCurrent && !current) process.exit(2);
    process.exit(0);
}

const remoteUrl = runGit(['remote', 'get-url', config.remote]).stdout;
if (normalizeRemoteUrl(remoteUrl) !== normalizeRemoteUrl(config.repository)) {
    throw new Error(`unexpected ${config.remote} fetch URL: ${remoteUrl}`);
}
const pushUrlResult = runGit(['remote', 'get-url', '--push', config.remote], { allowFailure: true });
if (pushUrlResult.status === 0 && pushUrlResult.stdout !== 'DISABLED') {
    throw new Error(`${config.remote} push URL must be DISABLED (found ${pushUrlResult.stdout})`);
}

if (!noFetch) {
    console.log(`[upstream] partial shallow-fetching ${remoteUrl} (depth ${config.fetchDepth}, blob:none)`);
    runGit(['fetch', '--prune', '--filter=blob:none', `--depth=${config.fetchDepth}`, config.remote, config.branch], { stdio: 'inherit' });
}

const upstreamRef = `${config.remote}/${config.branch}`;
const upstreamHead = runGit(['rev-parse', upstreamRef]).stdout;
let baseExists = runGit(['cat-file', '-e', `${config.lastIntegratedCommit}^{commit}`], { allowFailure: true }).status === 0;
let baseIsAncestor = baseExists
    && runGit(['merge-base', '--is-ancestor', config.lastIntegratedCommit, upstreamRef], { allowFailure: true }).status === 0;
if (!noFetch && upstreamHead !== config.lastIntegratedCommit && !baseIsAncestor) {
    for (const deepenBy of [config.fetchDepth * 4, config.fetchDepth * 16]) {
        console.log(`[upstream] integration base is outside the shallow boundary; deepening by ${deepenBy}`);
        runGit(['fetch', '--filter=blob:none', `--deepen=${deepenBy}`, config.remote, config.branch], { stdio: 'inherit' });
        baseExists = runGit(['cat-file', '-e', `${config.lastIntegratedCommit}^{commit}`], { allowFailure: true }).status === 0;
        baseIsAncestor = baseExists
            && runGit(['merge-base', '--is-ancestor', config.lastIntegratedCommit, upstreamRef], { allowFailure: true }).status === 0;
        if (baseIsAncestor) break;
    }
}
if (!baseExists) throw new Error(`recorded integration commit is unavailable after bounded shallow fetch: ${config.lastIntegratedCommit}`);
if (upstreamHead !== config.lastIntegratedCommit && !baseIsAncestor) {
    throw new Error('recorded integration commit is not an ancestor of upstream after bounded deepening; review possible upstream history rewrite');
}

const upstreamCommitCount = upstreamHead === config.lastIntegratedCommit
    ? 0
    : Number(runGit(['rev-list', '--count', `${config.lastIntegratedCommit}..${upstreamRef}`]).stdout || 0);
const releaseCommitCount = Number(runGit(['rev-list', '--count', 'HEAD']).stdout || 0);
const changes = parseNameStatus(runGit([
    'diff', '--name-status', '--find-renames=50%', `${config.lastIntegratedCommit}..${upstreamRef}`,
]).stdout);
const localPaths = changedLocalPathsSince(config.lastIntegratedCommit);
const summary = summarizeChanges(changes, localPaths, config);
const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    repository: config.repository,
    branch: config.branch,
    recordedIntegrationCommit: config.lastIntegratedCommit,
    upstreamHead,
    currentHead: runGit(['rev-parse', 'HEAD']).stdout,
    integrationMode: config.integrationMode,
    upstreamCommitCount,
    releaseCommitCount,
    changeCount: changes.length,
    categories: summary.categories,
    collisionCount: summary.collisions.length,
    protectedChangeCount: summary.protectedChanges.length,
    collisions: summary.collisions,
    protectedChanges: summary.protectedChanges,
    changes,
};

console.log(`[upstream] detached release history: ${releaseCommitCount} commit(s); upstream delta: ${upstreamCommitCount} commit(s)`);
console.log(`[upstream] ${changes.length} upstream path change(s) since recorded integration ${config.lastIntegratedCommit.slice(0, 12)}`);
printCategorySummary(summary.categories);
if (summary.collisions.length > 0) {
    console.log(`[upstream] ${summary.collisions.length} path(s) also changed in the local overlay; review before resolving the merge`);
}
if (summary.protectedChanges.length > 0) {
    console.log(`[upstream] WARNING: ${summary.protectedChanges.length} upstream change(s) touch protected localization paths`);
}
writeReport(report);

if (!shouldIntegrate) {
    console.log('[upstream] inspection only; pass --apply (or legacy --merge) from a clean branch to apply the reviewed upstream delta');
    process.exit(0);
}

if (upstreamHead === config.lastIntegratedCommit) {
    console.log('[upstream] recorded integration point already matches upstream; nothing to apply');
    process.exit(0);
}
if (runGit(['status', '--porcelain']).stdout) throw new Error('working tree must be clean before applying an upstream delta');
if (summary.protectedChanges.length > 0) {
    throw new Error('upstream touches protected localization paths; inspect the generated report and integrate manually');
}

const gitDir = resolve(repoRoot, runGit(['rev-parse', '--git-dir']).stdout);
const pendingPath = resolve(gitDir, 'codex-upstream-pending.json');
if (existsSync(pendingPath)) throw new Error(`pending upstream integration already exists: ${pendingPath}`);
const tempDir = mkdtempSync(resolve(gitDir, 'codex-upstream-patch-'));
const patchPath = resolve(tempDir, 'upstream.patch');
const patchFd = openSync(patchPath, 'w');
try {
    const diffResult = spawnSync('git', [
        'diff', '--binary', '--full-index', config.lastIntegratedCommit, upstreamRef, '--',
    ], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', patchFd, 'pipe'],
    });
    if (diffResult.status !== 0) throw new Error(diffResult.stderr?.trim() || 'could not create upstream delta patch');
} finally {
    closeSync(patchFd);
}

writeFileSync(pendingPath, `${JSON.stringify({
    schemaVersion: 1,
    baseCommit: config.lastIntegratedCommit,
    upstreamHead,
    createdAt: new Date().toISOString(),
}, null, 2)}\n`, 'utf8');

const applyResult = spawnSync('git', ['apply', '--index', '--3way', patchPath], {
    cwd: repoRoot,
    stdio: 'inherit',
});
rmSync(tempDir, { recursive: true, force: true });
if (applyResult.status !== 0) {
    console.error('[upstream] delta produced conflicts; resolve all unmerged paths, keep the pending marker, then run the post-sync command');
    process.exit(applyResult.status || 1);
}
console.log(`[upstream] detached delta applied through ${upstreamHead}; raw upstream history was not merged`);
console.log(`[upstream] run ${config.postSyncCommand}; it replays derivations and records the integration point only after every gate passes`);
