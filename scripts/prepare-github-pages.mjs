/**
 * Copies the static site into _site/ for GitHub Pages, excluding dev-only paths.
 * Run after scripts/generate-manifest.js: npm run build:pages
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build } from 'esbuild';
import { buildContentBundleStamp } from '../src/shared/bundleStamp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '_site');

const EXCLUDE_NAMES = new Set([
    '.git',
    '.github',
    'node_modules',
    '_site',
    '.cursor',
    'terminals',
    'scripts',
    'docs',
]);

const MIN_CODEX_SAVE_VERSION = 5;
let bundleSummary = null;

function shouldCopyName(name) {
    if (EXCLUDE_NAMES.has(name)) return false;
    // Never publish local credentials or research/build scratch, regardless of
    // which directory created them.
    if (/^\.env(?:\.|$)/i.test(name) || /^\.tmp(?:[-.]|$)/i.test(name)) return false;
    // Paint.NET project files are editable design sources, not browser assets.
    if (/\.pdn$/i.test(name)) return false;
    return true;
}

function copyRecursive(srcDir, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true });
    for (const ent of entries) {
        if (!shouldCopyName(ent.name)) continue;
        const from = path.join(srcDir, ent.name);
        const to = path.join(destDir, ent.name);
        if (ent.isDirectory()) {
            copyRecursive(from, to);
        } else if (ent.isSymbolicLink()) {
            continue;
        } else {
            fs.copyFileSync(from, to);
        }
    }
}

function escapeHtmlAttr(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;');
}

function injectStaticDeployMeta(siteIndex) {
    if (!fs.existsSync(siteIndex)) {
        throw new Error('Missing _site/index.html');
    }
    let html = fs.readFileSync(siteIndex, 'utf8');
    if (!/name=["']timeline-deploy["']/i.test(html)) {
        const marker = '<meta name="timeline-deploy" content="static">';
        if (/<meta\s+charset=/i.test(html)) {
            html = html.replace(/(<meta\s+charset=["']UTF-8["']\s*\/?>)/i, `$1\n    ${marker}`);
        } else {
            html = html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n    ${marker}`);
        }
    }
    fs.writeFileSync(siteIndex, html, 'utf8');
}

function injectTimelineBundleMeta(siteIndex) {
    const timelinePath = path.join(OUT, 'src', 'data', 'event-system', 'timeline-events.json');
    if (!fs.existsSync(timelinePath)) {
        throw new Error('Missing _site/src/data/event-system/timeline-events.json');
    }
    const data = JSON.parse(fs.readFileSync(timelinePath, 'utf8'));
    const events = Array.isArray(data.events) ? data.events : [];
    const count = events.length;
    // Content hash over the full bundle, so any committed change ships a new stamp and
    // reliably overrides stale browser caches (see timelineBundleStamp.js).
    const stamp = buildContentBundleStamp(events);
    const countMeta = `<meta name="timeline-bundle-events" content="${count}">`;
    const stampMeta = `<meta name="timeline-bundle-stamp" content="${escapeHtmlAttr(stamp)}">`;

    let html = fs.readFileSync(siteIndex, 'utf8');
    html = html.replace(/\s*<meta name=["']timeline-bundle-events["'][^>]*>\s*/gi, '\n');
    html = html.replace(/\s*<meta name=["']timeline-bundle-stamp["'][^>]*>\s*/gi, '\n');

    const anchor = /<meta name=["']timeline-deploy["'][^>]*>/i;
    if (anchor.test(html)) {
        html = html.replace(anchor, (m) => `${m}\n    ${countMeta}\n    ${stampMeta}`);
    } else if (/<meta\s+charset=/i.test(html)) {
        html = html.replace(
            /(<meta\s+charset=["']UTF-8["']\s*\/?>)/i,
            `$1\n    ${countMeta}\n    ${stampMeta}`,
        );
    } else {
        html = html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n    ${countMeta}\n    ${stampMeta}`);
    }

    fs.writeFileSync(siteIndex, html, 'utf8');
}

function injectDialogueTheaterBundleMeta(siteIndex) {
    const conversationsPath = path.join(
        OUT,
        'src',
        'data',
        'dialogue-theater',
        'conversations.json',
    );
    if (!fs.existsSync(conversationsPath)) {
        throw new Error('Missing _site/src/data/dialogue-theater/conversations.json');
    }
    const data = JSON.parse(fs.readFileSync(conversationsPath, 'utf8'));
    const conversations = Array.isArray(data.conversations) ? data.conversations : [];
    const count = conversations.length;
    const stamp = buildContentBundleStamp(conversations);
    const countMeta = `<meta name="dialogue-theater-bundle-conversations" content="${count}">`;
    const stampMeta = `<meta name="dialogue-theater-bundle-stamp" content="${escapeHtmlAttr(stamp)}">`;

    let html = fs.readFileSync(siteIndex, 'utf8');
    html = html.replace(/\s*<meta name=["']dialogue-theater-bundle-conversations["'][^>]*>\s*/gi, '\n');
    html = html.replace(/\s*<meta name=["']dialogue-theater-bundle-stamp["'][^>]*>\s*/gi, '\n');

    const anchor = /<meta name=["']timeline-bundle-stamp["'][^>]*>/i;
    if (anchor.test(html)) {
        html = html.replace(anchor, (m) => `${m}\n    ${countMeta}\n    ${stampMeta}`);
    } else if (/<meta name=["']timeline-deploy["'][^>]*>/i.test(html)) {
        html = html.replace(
            /<meta name=["']timeline-deploy["'][^>]*>/i,
            (m) => `${m}\n    ${countMeta}\n    ${stampMeta}`,
        );
    } else if (/<meta\s+charset=/i.test(html)) {
        html = html.replace(
            /(<meta\s+charset=["']UTF-8["']\s*\/?>)/i,
            `$1\n    ${countMeta}\n    ${stampMeta}`,
        );
    } else {
        html = html.replace(/<head(\s[^>]*)?>/i, (m) => `${m}\n    ${countMeta}\n    ${stampMeta}`);
    }

    fs.writeFileSync(siteIndex, html, 'utf8');
}

function removeDevOnlyArtifacts() {
    const paths = [
        path.join(OUT, 'src', 'server.js'),
        path.join(OUT, 'src', 'locales', 'zh-CN', 'sources'),
    ];
    for (const p of paths) {
        if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
    }
}

function minifyLocalizationJson() {
    const contentDir = path.join(OUT, 'src', 'locales', 'zh-CN', 'content');
    if (!fs.existsSync(contentDir)) return;
    for (const name of fs.readdirSync(contentDir)) {
        if (!name.endsWith('.json')) continue;
        const filename = path.join(contentDir, name);
        const data = JSON.parse(fs.readFileSync(filename, 'utf8'));
        fs.writeFileSync(filename, JSON.stringify(data), 'utf8');
    }
}

async function bundleModuleScripts(siteIndex) {
    let html = fs.readFileSync(siteIndex, 'utf8');
    const tags = [...html.matchAll(/<script\b[^>]*><\/script>/gi)]
        .map((match) => match[0])
        .filter((tag) => /\btype=["']module["']/i.test(tag));

    const entryRows = tags.map((tag) => {
        const sourceMatch = tag.match(/\bsrc=(["'])([^"']+)\1/i);
        if (!sourceMatch || /^(?:https?:)?\/\//i.test(sourceMatch[2])) return null;
        const source = sourceMatch[2];
        const sourceWithoutQuery = source.split(/[?#]/, 1)[0];
        return {
            tag,
            source,
            absolute: path.resolve(OUT, sourceWithoutQuery),
        };
    }).filter(Boolean);

    const entryPoints = [...new Set(entryRows.map((row) => row.absolute))];
    const result = await build({
        absWorkingDir: ROOT,
        entryPoints,
        outdir: path.join(OUT, 'build'),
        outbase: OUT,
        entryNames: '[dir]/[name]-[hash]',
        chunkNames: 'chunks/[name]-[hash]',
        assetNames: 'assets/[name]-[hash]',
        bundle: true,
        splitting: true,
        format: 'esm',
        platform: 'browser',
        target: ['es2020'],
        minify: true,
        sourcemap: false,
        metafile: true,
        logLevel: 'warning',
    });

    const outputByEntry = new Map();
    for (const [outputName, metadata] of Object.entries(result.metafile.outputs)) {
        if (!metadata.entryPoint) continue;
        const entryAbsolute = path.resolve(ROOT, metadata.entryPoint);
        const outputAbsolute = path.resolve(ROOT, outputName);
        outputByEntry.set(entryAbsolute, outputAbsolute);
    }

    for (const row of entryRows) {
        const output = outputByEntry.get(row.absolute);
        if (!output) throw new Error(`No bundled output for ${path.relative(OUT, row.absolute)}`);
        const publicPath = path.relative(OUT, output).replaceAll(path.sep, '/');
        const replacement = row.tag.replace(
            /\bsrc=(["'])([^"']+)\1/i,
            (_match, quote) => `src=${quote}${publicPath}${quote}`,
        );
        html = html.replace(row.tag, replacement);
    }

    fs.writeFileSync(siteIndex, html, 'utf8');
    bundleSummary = {
        entries: entryPoints.length,
        outputs: Object.keys(result.metafile.outputs).length,
        bytes: Object.values(result.metafile.outputs).reduce((sum, item) => sum + (item.bytes || 0), 0),
    };
}

function validateStaticSite() {
    const errors = [];

    if (!fs.existsSync(path.join(OUT, '.nojekyll'))) {
        errors.push('Missing _site/.nojekyll');
    }

    const siteIndex = path.join(OUT, 'index.html');
    if (!fs.existsSync(siteIndex)) {
        errors.push('Missing _site/index.html');
    } else {
        const html = fs.readFileSync(siteIndex, 'utf8');
        if (!/name=["']timeline-deploy["']/i.test(html)) {
            errors.push('index.html missing <meta name="timeline-deploy" content="static">');
        }
        if (!/name=["']timeline-bundle-stamp["']/i.test(html)) {
            errors.push('index.html missing <meta name="timeline-bundle-stamp" …> (run build:pages)');
        }
        if (!/name=["']timeline-bundle-events["']/i.test(html)) {
            errors.push('index.html missing <meta name="timeline-bundle-events" …> (run build:pages)');
        }
        if (!/name=["']dialogue-theater-bundle-stamp["']/i.test(html)) {
            errors.push(
                'index.html missing <meta name="dialogue-theater-bundle-stamp" …> (run build:pages)',
            );
        }
        if (!/name=["']dialogue-theater-bundle-conversations["']/i.test(html)) {
            errors.push(
                'index.html missing <meta name="dialogue-theater-bundle-conversations" …> (run build:pages)',
            );
        }
    }

    const timelinePath = path.join(OUT, 'src', 'data', 'event-system', 'timeline-events.json');
    if (!fs.existsSync(timelinePath)) {
        errors.push('Missing _site/src/data/event-system/timeline-events.json');
    } else {
        try {
            const timeline = JSON.parse(fs.readFileSync(timelinePath, 'utf8'));
            const n = Array.isArray(timeline.events) ? timeline.events.length : 0;
            if (n === 0) errors.push('timeline-events.json has zero events');
        } catch (e) {
            errors.push(`timeline-events.json is not valid JSON: ${e?.message || e}`);
        }
    }

    const conversationsPath = path.join(
        OUT,
        'src',
        'data',
        'dialogue-theater',
        'conversations.json',
    );
    if (!fs.existsSync(conversationsPath)) {
        errors.push('Missing _site/src/data/dialogue-theater/conversations.json');
    } else {
        try {
            const theater = JSON.parse(fs.readFileSync(conversationsPath, 'utf8'));
            const n = Array.isArray(theater.conversations) ? theater.conversations.length : 0;
            if (n === 0) errors.push('conversations.json has zero conversations');
        } catch (e) {
            errors.push(`conversations.json is not valid JSON: ${e?.message || e}`);
        }
    }

    const codexPath = path.join(OUT, 'src', 'data', 'codex', 'codex-labels.json');
    if (!fs.existsSync(codexPath)) {
        errors.push('Missing _site/src/data/codex/codex-labels.json');
    } else {
        try {
            const codex = JSON.parse(fs.readFileSync(codexPath, 'utf8'));
            const v = typeof codex.v === 'number' ? codex.v : 0;
            if (v < MIN_CODEX_SAVE_VERSION) {
                errors.push(
                    `codex-labels.json v${v} is below v${MIN_CODEX_SAVE_VERSION} (connection metadata requires v5+)`,
                );
            }
            if (!Array.isArray(codex.connections)) {
                errors.push('codex-labels.json missing connections[] array (commit Codex v5 export before deploy)');
            }
            const nodeCount = Array.isArray(codex.nodes) ? codex.nodes.length : 0;
            if (nodeCount === 0) {
                errors.push('codex-labels.json has zero nodes');
            }
        } catch (e) {
            errors.push(`codex-labels.json is not valid JSON: ${e?.message || e}`);
        }
    }

    const manifestPath = path.join(OUT, 'src', 'data', 'platform', 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
        errors.push('Missing _site/src/data/platform/manifest.json (run generate-manifest first)');
    }

    if (fs.existsSync(path.join(OUT, 'src', 'server.js'))) {
        errors.push('Dev server file should not be published: _site/src/server.js');
    }

    const forbiddenScratch = [];
    const invalidJson = [];
    const visit = (directory) => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const absolute = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                visit(absolute);
            } else if (/^\.env(?:\.|$)/i.test(entry.name) || /^\.tmp(?:[-.]|$)/i.test(entry.name)) {
                forbiddenScratch.push(path.relative(OUT, absolute));
            } else if (entry.name.toLowerCase().endsWith('.json')) {
                try {
                    JSON.parse(fs.readFileSync(absolute, 'utf8'));
                } catch (error) {
                    invalidJson.push(`${path.relative(OUT, absolute)}: ${error?.message || error}`);
                }
            }
        }
    };
    visit(OUT);
    if (forbiddenScratch.length) {
        errors.push(`Private environment/scratch files were published: ${forbiddenScratch.join(', ')}`);
    }
    if (invalidJson.length) {
        errors.push(`Invalid JSON in Pages output: ${invalidJson.join('; ')}`);
    }

    if (errors.length) {
        console.error('GitHub Pages build validation failed:');
        for (const msg of errors) {
            console.error(`  - ${msg}`);
        }
        process.exit(1);
    }
}

function printSummary() {
    const codexPath = path.join(OUT, 'src', 'data', 'codex', 'codex-labels.json');
    const codex = JSON.parse(fs.readFileSync(codexPath, 'utf8'));
    const manifest = JSON.parse(
        fs.readFileSync(path.join(OUT, 'src', 'data', 'platform', 'manifest.json'), 'utf8'),
    );
    const timeline = JSON.parse(
        fs.readFileSync(path.join(OUT, 'src', 'data', 'event-system', 'timeline-events.json'), 'utf8'),
    );
    console.log('GitHub Pages output:', OUT);
    console.log(`  timeline-events.json: ${timeline.events?.length ?? 0} events`);
    console.log(
        `  codex-labels.json: v${codex.v}, ${codex.nodes?.length ?? 0} nodes, `
            + `${codex.edges?.length ?? 0} edges, ${codex.connections?.length ?? 0} connection row(s)`,
    );
    console.log(
        `  manifest: ${manifest.heroes?.length ?? 0} heroes, `
            + `${manifest.factions?.length ?? 0} factions, ${manifest.npcs?.length ?? 0} npcs`,
    );
    const theater = JSON.parse(
        fs.readFileSync(path.join(OUT, 'src', 'data', 'dialogue-theater', 'conversations.json'), 'utf8'),
    );
    console.log(`  conversations.json: ${theater.conversations?.length ?? 0} conversations`);
    if (bundleSummary) {
        console.log(
            `  module bundle: ${bundleSummary.entries} entries → ${bundleSummary.outputs} files, `
            + `${(bundleSummary.bytes / 1024 / 1024).toFixed(2)} MiB`,
        );
    }
    console.log('  static deploy meta injected; dev-only paths excluded');
}

fs.rmSync(OUT, { recursive: true, force: true });
copyRecursive(ROOT, OUT);

fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

injectStaticDeployMeta(path.join(OUT, 'index.html'));
injectTimelineBundleMeta(path.join(OUT, 'index.html'));
injectDialogueTheaterBundleMeta(path.join(OUT, 'index.html'));
removeDevOnlyArtifacts();
minifyLocalizationJson();
await bundleModuleScripts(path.join(OUT, 'index.html'));
validateStaticSite();
printSummary();
