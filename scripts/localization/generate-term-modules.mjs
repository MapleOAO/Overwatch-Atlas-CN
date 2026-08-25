import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const checkOnly = process.argv.includes('--check');
const catalogs = [
    ['core', 'ZH_CN_CORE_TERMS'],
    ['heroes', 'ZH_CN_HERO_NAMES'],
    ['factions', 'ZH_CN_FACTION_NAMES'],
    ['npcs', 'ZH_CN_NPC_NAMES'],
    ['places', 'ZH_CN_PLACE_NAMES'],
    ['archive', 'ZH_CN_ARCHIVE_TERMS'],
    ['sources', 'ZH_CN_SOURCE_LABELS'],
];

function renderModule(constantName, terms) {
    const values = Object.fromEntries(terms.map((term) => [term.key, term.translation]));
    return [
        '// Generated from the adjacent JSON catalog. Run `pnpm l10n:terms:generate` after editing JSON.',
        `export const ${constantName} = Object.freeze(${JSON.stringify(values, null, 4)});`,
        '',
        `export default ${constantName};`,
        '',
    ].join('\n');
}

let drifted = false;
for (const [name, constantName] of catalogs) {
    const base = path.join(REPO_ROOT, 'src/locales/zh-CN/terms', name);
    const data = JSON.parse(await readFile(`${base}.json`, 'utf8'));
    const keys = new Set();
    for (const term of data.terms || []) {
        if (!String(term?.key || '').trim() || !String(term?.translation || '').trim()) {
            throw new Error(`${name}.json contains an empty key or translation`);
        }
        if (keys.has(term.key)) throw new Error(`${name}.json contains duplicate key: ${term.key}`);
        keys.add(term.key);
    }
    const expected = renderModule(constantName, data.terms || []);
    const target = `${base}.js`;
    const current = await readFile(target, 'utf8').catch(() => '');
    if (current === expected) continue;
    drifted = true;
    if (checkOnly) {
        console.error(`[l10n:terms] generated module is stale: ${path.relative(REPO_ROOT, target)}`);
    } else {
        await writeFile(target, expected, 'utf8');
        console.log(`[l10n:terms] wrote ${path.relative(REPO_ROOT, target)} (${keys.size} terms)`);
    }
}

if (checkOnly && drifted) process.exitCode = 1;
if (checkOnly && !drifted) console.log('[l10n:terms] generated modules match JSON catalogs');
