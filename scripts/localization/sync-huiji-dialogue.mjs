#!/usr/bin/env node

import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const API_ENDPOINT = 'https://overwatch.huijiwiki.com/w/api.php';
const CATEGORY = '分类:英雄语音';
const SOURCE_ID = 'overwatch-huijiwiki-cn-dialogue';
const GENERATOR_ID = 'zh-cn-dialogue-locale-generator';
const SOURCE_URL = 'https://overwatch.huijiwiki.com/wiki/%E5%88%86%E7%B1%BB:%E8%8B%B1%E9%9B%84%E8%AF%AD%E9%9F%B3';
const SNAPSHOT_PATH = path.join(REPO_ROOT, 'src/locales/zh-CN/sources/huiji-dialogue.json');
const LOCALE_PATH = path.join(REPO_ROOT, 'src/locales/zh-CN/content/dialogue.json');
const TITLE_CATALOG_PATH = path.join(REPO_ROOT, 'src/locales/zh-CN/content/dialogue-titles.json');
const METADATA_CATALOG_PATH = path.join(REPO_ROOT, 'src/locales/zh-CN/content/dialogue-metadata.json');
const CONVERSATIONS_PATH = path.join(REPO_ROOT, 'src/data/dialogue-theater/conversations.json');
const USER_AGENT = 'OverwatchAtlasCN/0.1 (localization sync; public MediaWiki API)';
const CONCURRENCY = 3;
const CURL_BIN = process.platform === 'win32' ? 'curl.exe' : 'curl';
const execFileAsync = promisify(execFile);

const flags = new Set(process.argv.slice(2));
const refresh = flags.has('--refresh');
const check = flags.has('--check');

async function writeFileAtomic(targetPath, contents) {
    const temporaryPath = `${targetPath}.${process.pid}.tmp`;
    const previousPath = `${targetPath}.previous`;
    await writeFile(temporaryPath, contents, 'utf8');
    await rm(previousPath, { force: true });

    let movedPrevious = false;
    try {
        await rename(targetPath, previousPath);
        movedPrevious = true;
    } catch (error) {
        if (error?.code !== 'ENOENT') {
            await rm(temporaryPath, { force: true });
            throw error;
        }
    }

    try {
        await rename(temporaryPath, targetPath);
    } catch (error) {
        if (movedPrevious) await rename(previousPath, targetPath);
        throw error;
    }

    if (movedPrevious) await rm(previousPath, { force: true });
}

async function readCurrentLocale() {
    try {
        const raw = await readFile(LOCALE_PATH, 'utf8');
        if (!raw.trim()) throw new Error('file is empty');
        return JSON.parse(raw);
    } catch (error) {
        console.warn(`[huiji-dialogue] generated locale could not be read (${error.message}); rebuilding it from the snapshot and catalogs`);
        return { entries: [] };
    }
}

function decodeHtml(value) {
    const named = {
        amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"',
        hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘',
        rdquo: '”', ldquo: '“', times: '×', middot: '·',
    };
    return String(value || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, '')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, decimal) => String.fromCodePoint(Number.parseInt(decimal, 10)))
        .replace(/&([a-z]+);/gi, (entity, name) => named[name.toLowerCase()] ?? entity)
        .replace(/\r/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
}

function matchKey(value) {
    return decodeHtml(value)
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLocaleLowerCase('en-US')
        .replace(/[‘’]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/\.{3}|…/g, ' ')
        .replace(/\*+/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

async function fetchJson(params, attempt = 1) {
    const url = new URL(API_ENDPOINT);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    try {
        const { stdout } = await execFileAsync(CURL_BIN, [
            '--location',
            '--fail-with-body',
            '--silent',
            '--show-error',
            '--user-agent', USER_AGENT,
            '--header', 'Accept: application/json',
            url.toString(),
        ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        const data = JSON.parse(stdout);
        if (data.error) throw new Error(`Huiji MediaWiki API: ${data.error.info || data.error.code}`);
        return data;
    } catch (error) {
        if (attempt < 3) {
            await new Promise((resolve) => setTimeout(resolve, attempt * 750));
            return fetchJson(params, attempt + 1);
        }
        throw error;
    }
}

async function listHeroVoicePages() {
    const data = await fetchJson({
        action: 'query',
        list: 'categorymembers',
        cmtitle: CATEGORY,
        cmtype: 'page',
        cmlimit: '500',
        format: 'json',
        formatversion: '2',
    });
    return (data.query?.categorymembers || [])
        .map((row) => row.title)
        .filter((title) => title.endsWith('/台词和语音'))
        .sort((left, right) => left.localeCompare(right, 'zh-CN'));
}

function extractConversationPairs(html, pageTitle) {
    const rows = [];
    const itemPattern = /<div id="([^"]+)" class="quote-group-item quote-group-item--conversation"[^>]*><div class="quote-group-item-content">([\s\S]*?)<\/div><dl class="quote-group-item-info">/g;
    let item;
    while ((item = itemPattern.exec(html))) {
        const conversationId = decodeHtml(item[1]);
        const content = item[2];
        const linePattern = /<dt(?![^>]*quote-di--multiple-heroes)[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>\s*<div class="quote-subtitles"><div>([\s\S]*?)<\/div><div>([\s\S]*?)<\/div><\/div>/g;
        let line;
        let lineIndex = 0;
        while ((line = linePattern.exec(content))) {
            const hero = decodeHtml(line[1]);
            const chinese = decodeHtml(line[2]);
            const english = decodeHtml(line[3]);
            const key = matchKey(english);
            if (!key || !chinese || !english) continue;
            rows.push({
                key,
                english,
                chinese,
                hero,
                conversationId,
                lineIndex,
                pageTitle,
            });
            lineIndex += 1;
        }
    }
    const pageHero = pageTitle.split('/')[0] || pageTitle;
    const singlePattern = /<div id="([^"]+)" class="quote-group-item quote-group-item--single"[^>]*><div class="quote-group-item-content"><div class="quote-subtitles"><div>([\s\S]*?)<\/div><div>([\s\S]*?)<\/div><\/div><\/div><dl class="quote-group-item-info">/g;
    while ((item = singlePattern.exec(html))) {
        const fileId = decodeHtml(item[1]);
        const chinese = decodeHtml(item[2]);
        const english = decodeHtml(item[3]);
        const key = matchKey(english);
        if (!key || !chinese || !english) continue;
        rows.push({
            key,
            english,
            chinese,
            hero: pageHero,
            conversationId: `file:${fileId}`,
            lineIndex: 0,
            pageTitle,
        });
    }
    return rows;
}

async function fetchVoicePage(title) {
    const data = await fetchJson({
        action: 'parse',
        page: title,
        prop: 'text|revid',
        redirects: '1',
        format: 'json',
        formatversion: '2',
    });
    const html = data.parse?.text;
    if (!html) throw new Error(`Huiji returned no rendered HTML for ${title}`);
    return {
        title: data.parse.title || title,
        pageId: data.parse.pageid,
        revisionId: data.parse.revid,
        pairs: extractConversationPairs(html, title),
    };
}

async function mapWithConcurrency(values, limit, worker) {
    const results = new Array(values.length);
    let nextIndex = 0;
    async function run() {
        while (nextIndex < values.length) {
            const index = nextIndex++;
            results[index] = await worker(values[index], index);
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, values.length) }, run));
    return results;
}

function buildSnapshot(pages) {
    const grouped = new Map();
    for (const row of pages.flatMap((page) => page.pairs)) {
        if (!grouped.has(row.key)) {
            grouped.set(row.key, {
                key: row.key,
                english: new Set(),
                chinese: new Set(),
                heroes: new Set(),
                chineseByHero: new Map(),
                conversationIds: new Set(),
                pages: new Set(),
            });
        }
        const group = grouped.get(row.key);
        group.english.add(row.english);
        group.chinese.add(row.chinese);
        if (row.hero) group.heroes.add(row.hero);
        if (!group.chineseByHero.has(row.hero)) group.chineseByHero.set(row.hero, new Set());
        group.chineseByHero.get(row.hero).add(row.chinese);
        group.conversationIds.add(row.conversationId);
        group.pages.add(row.pageTitle);
    }

    const pairs = [...grouped.values()].map((group) => ({
        key: group.key,
        english: [...group.english].sort(),
        chinese: [...group.chinese].sort(),
        heroes: [...group.heroes].sort(),
        chineseByHero: [...group.chineseByHero].map(([hero, chinese]) => ({
            hero,
            chinese: [...chinese].sort(),
        })).sort((left, right) => left.hero.localeCompare(right.hero)),
        conversationIds: [...group.conversationIds].sort(),
        pages: [...group.pages].sort(),
    })).sort((left, right) => left.key.localeCompare(right.key, 'en'));

    const conversationGroups = new Map();
    for (const page of pages) {
        const pageConversations = new Map();
        for (const row of page.pairs) {
            if (!pageConversations.has(row.conversationId)) pageConversations.set(row.conversationId, []);
            pageConversations.get(row.conversationId).push(row);
        }
        for (const [id, rows] of pageConversations) {
            const lines = rows.sort((left, right) => left.lineIndex - right.lineIndex).map((row) => ({
                hero: row.hero,
                english: row.english,
                chinese: row.chinese,
            }));
            const variantKey = JSON.stringify(lines);
            if (!conversationGroups.has(id)) conversationGroups.set(id, new Map());
            const variants = conversationGroups.get(id);
            if (!variants.has(variantKey)) variants.set(variantKey, { pages: new Set(), lines });
            variants.get(variantKey).pages.add(page.title);
        }
    }
    const wikiConversations = [...conversationGroups].filter(([id]) => !id.startsWith('file:')).map(([id, variants]) => ({
        id,
        variants: [...variants.values()].map((variant) => ({
            pages: [...variant.pages].sort(),
            lines: variant.lines,
        })),
    })).sort((left, right) => left.id.localeCompare(right.id, 'en'));

    return {
        schemaVersion: 1,
        sourceId: SOURCE_ID,
        sourceUrl: SOURCE_URL,
        apiEndpoint: API_ENDPOINT,
        category: CATEGORY,
        status: 'verified-community',
        fetchedAt: new Date().toISOString(),
        pages: pages.map(({ title, pageId, revisionId, pairs: pagePairs }) => ({
            title,
            pageId,
            revisionId,
            conversationLinePairs: pagePairs.length,
        })),
        stats: {
            pages: pages.length,
            extractedOccurrences: pages.reduce((sum, page) => sum + page.pairs.length, 0),
            normalizedEnglishKeys: pairs.length,
            unambiguousKeys: pairs.filter((row) => row.chinese.length === 1).length,
            ambiguousKeys: pairs.filter((row) => row.chinese.length !== 1).length,
            wikiConversations: wikiConversations.length,
            multiVariantConversations: wikiConversations.filter((row) => row.variants.length > 1).length,
        },
        pairs,
        conversations: wikiConversations,
    };
}

async function refreshSnapshot() {
    const titles = await listHeroVoicePages();
    console.log(`[huiji-dialogue] discovered ${titles.length} hero voice pages`);
    const pages = await mapWithConcurrency(titles, CONCURRENCY, async (title, index) => {
        const page = await fetchVoicePage(title);
        console.log(`[huiji-dialogue] ${index + 1}/${titles.length} ${title}: ${page.pairs.length} conversation line pairs`);
        return page;
    });
    const snapshot = buildSnapshot(pages);
    await writeFileAtomic(SNAPSHOT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
    console.log(`[huiji-dialogue] snapshot written: ${path.relative(REPO_ROOT, SNAPSHOT_PATH)}`);
    return snapshot;
}

function mergeGeneratedEntry(manual, generated) {
    if (!manual) return generated;
    const sourceLines = new Map((generated.source?.lines || []).map((line) => [line.id, line]));
    const translatedLines = new Map((generated.translation?.lines || []).map((line) => [line.id, line]));
    for (const line of manual.source?.lines || []) sourceLines.set(line.id, line);
    for (const line of manual.translation?.lines || []) translatedLines.set(line.id, line);
    return {
        ...generated,
        ...manual,
        source: { ...generated.source, ...manual.source, lines: [...sourceLines.values()] },
        translation: { ...generated.translation, ...manual.translation, lines: [...translatedLines.values()] },
        provenance: manual.provenance || generated.provenance,
    };
}

async function buildLocale(snapshot, currentLocale) {
    const source = JSON.parse(await readFile(CONVERSATIONS_PATH, 'utf8'));
    const titleCatalog = JSON.parse(await readFile(TITLE_CATALOG_PATH, 'utf8'));
    const titleMap = new Map((titleCatalog.entries || []).map((entry) => [entry.key, entry.translation]));
    const metadataCatalog = JSON.parse(await readFile(METADATA_CATALOG_PATH, 'utf8'));
    const metadataMap = new Map((metadataCatalog.entries || []).map((entry) => [entry.key, entry.translation]));
    const heroTerms = JSON.parse(await readFile(path.join(REPO_ROOT, 'src/locales/zh-CN/terms/heroes.json'), 'utf8'));
    const npcTerms = JSON.parse(await readFile(path.join(REPO_ROOT, 'src/locales/zh-CN/terms/npcs.json'), 'utf8'));
    const factionTerms = JSON.parse(await readFile(path.join(REPO_ROOT, 'src/locales/zh-CN/terms/factions.json'), 'utf8'));
    const coreTerms = JSON.parse(await readFile(path.join(REPO_ROOT, 'src/locales/zh-CN/terms/core.json'), 'utf8'));
    const pairsByKey = new Map(snapshot.pairs.map((row) => [row.key, row]));
    const speakerReverse = new Map();
    for (const term of [...(heroTerms.terms || []), ...(npcTerms.terms || [])]) {
        speakerReverse.set(String(term.translation || '').trim(), term.key);
    }
    const speakerKey = (value) => matchKey(speakerReverse.get(String(value || '').trim()) || value);
    const displayNameMap = new Map([
        ...(heroTerms.terms || []),
        ...(npcTerms.terms || []),
        ...(factionTerms.terms || []),
        ...(coreTerms.terms || []),
    ].map((term) => [term.key, term.translation]));
    displayNameMap.set('D.Va', heroTerms.terms?.find((term) => term.key === 'D.va')?.translation || 'D.VA');
    displayNameMap.set('Soldier: 76', heroTerms.terms?.find((term) => term.key === 'Soldier 76')?.translation || '士兵：76');
    const translateMetadataValue = (value) => metadataMap.get(value) || displayNameMap.get(value) || '';
    const translatePathLabel = (value) => {
        const exact = translateMetadataValue(value);
        if (exact) return exact;
        if (!String(value || '').includes(' — ')) return '';
        const parts = value.split(' — ');
        const translated = parts.map(translateMetadataValue);
        return translated.every(Boolean) ? translated.join('—') : '';
    };
    const disclaimerReplacements = [...displayNameMap, ...[
        ['Overwatch (group)', '守望先锋组织'],
        ['Soldier: 76', '士兵：76'],
        ['Talon', '黑爪'],
        ['Omnic', '智械'],
        ['omnic', '智械'],
        ['Suravasa', '苏拉瓦萨'],
        ['Role Queue', '职责队列'],
        ['Winter Wonderland', '雪国仙境'],
    ]].sort((left, right) => right[0].length - left[0].length);
    const translateNameList = (value) => {
        let output = String(value || '').trim().replace(/^\[/, '');
        for (const [english, chinese] of disclaimerReplacements) output = output.replaceAll(english, chinese);
        return output
            .replace(/\s+or\s+/gi, '或')
            .replace(/\s+and\s+/gi, '和')
            .replace(/\beither\s+/gi, '')
            .replace(/,\s*/g, '、')
            .trim();
    };
    const translateGroupDescriptor = (value) => translateNameList(value)
        .replace(/former /gi, '前')
        .replace(/veteran\/old heroes/gi, '资深英雄')
        .replace(/old heroes/gi, '资深英雄')
        .replace(/young heroes/gi, '年轻英雄')
        .replace(/airborne heroes/gi, '空中英雄')
        .replace(/ground-based Support heroes/gi, '地面支援英雄')
        .replace(/female heroes/gi, '女性英雄')
        .replace(/heroes/gi, '英雄')
        .replace(/agents/gi, '特工')
        .replace(/members/gi, '成员')
        .trim();
    const translateDisclaimerNote = (value) => {
        let output = String(value || '').trim();
        if (/^removed\.?$/i.test(output)) return '已移除';
        output = output
            .replace(/ are mistakenly not included and await a fix\.?/i, '被错误遗漏，等待修复。')
            .replace(/ is mistakenly not included and awaits a fix\.?/i, '被错误遗漏，等待修复。')
            .replace(/ are mistakenly excluded and await a fix\.?/i, '被错误排除，等待修复。')
            .replace(/ are mistakenly excluded\.?/i, '被错误排除。')
            .replace(/ is mistakenly excluded\.?/i, '被错误排除。')
            .replace(/ can substitute for one\.?/i, '可替代其中一人。')
            .replace(/This line's logic is currently broken, requiring 3 tanks in a 1-tank Role Queue format, and awaits a fix to include strong non-tanks\.?/i, '该台词逻辑已损坏：单重装职责队列中却要求 3 名重装，等待修复为也包含强力的非重装英雄。');
        return translateNameList(output);
    };
    const translateDisclaimer = (value) => {
        const sourceValue = String(value || '').trim();
        if (!sourceValue) return '';
        if (sourceValue === 'rare') return '罕见';
        if (sourceValue === 'This generic set-up chatter line is mistakenly restricted to Suravasa and awaits a fix.') {
            return '这句通用开场闲聊被错误限定在苏拉瓦萨，等待修复。';
        }
        const [main, ...noteParts] = sourceValue.split(/\s+[—;]\s+|;\s*/);
        const note = noteParts.length ? `；${translateDisclaimerNote(noteParts.join('；'))}` : '';
        let match = main.match(/^while in (.+) event$/i);
        if (match) return `在${translateNameList(match[1])}活动期间${note}`;
        match = main.match(/^with at least (two|three|four|\d+) of the following (.+?) on the team:\s*(.+)$/i);
        if (match) {
            const count = { two: 2, three: 3, four: 4 }[match[1].toLowerCase()] || match[1];
            return `队伍中至少有 ${count} 名以下${translateGroupDescriptor(match[2])}：${translateNameList(match[3])}${note}`;
        }
        match = main.match(/^with at least (two|three|four|\d+) of (.+?) on (?:the )?team$/i);
        if (match) {
            const count = { two: 2, three: 3, four: 4 }[match[1].toLowerCase()] || match[1];
            return `队伍中至少有 ${count} 名：${translateNameList(match[2])}${note}`;
        }
        match = main.match(/^with at least (\d+) (.+?) on (?:the )?team$/i);
        if (match) return `队伍中至少有 ${match[1]} 名${translateGroupDescriptor(match[2])}${note}`;
        match = main.match(/^with (three or more|four) (.+?) as teammates(?::\s*(.+))?$/i);
        if (match) {
            const count = /^four$/i.test(match[1]) ? '4 名' : '至少 3 名';
            const list = match[3] ? `：${translateNameList(match[3])}` : '';
            return `队伍中有${count}${translateGroupDescriptor(match[2])}${list}${note}`;
        }
        match = main.match(/^with only (.+?) on (?:the )?team$/i);
        if (match) return `队伍中只有${translateGroupDescriptor(match[1])}${note}`;
        match = main.match(/^with multiple (.+?) on (?:the )?team$/i);
        if (match) return `队伍中有多名${translateGroupDescriptor(match[1])}${note}`;
        match = main.match(/^with both (.+?) as teammates$/i);
        if (match) return `同时与${translateNameList(match[1])}同队${note}`;
        match = main.match(/^with (.+?) as (?:a )?(?:teammate|teammates|ally)$/i);
        if (match) return `与${translateNameList(match[1])}同队${note}`;
        match = main.match(/^with (.+?) not on (?:the )?team$/i);
        if (match) return `队伍中没有${translateNameList(match[1])}${note}`;
        match = main.match(/^with (.+?) on (?:the )?team$/i);
        if (match) return `队伍中有${translateNameList(match[1])}${note}`;
        return `条件：${translateNameList(main)}${note}`;
    };
    const protectedTerms = [...new Set([
        ...(heroTerms.terms || []),
        ...(npcTerms.terms || []),
        ...(factionTerms.terms || []),
        ...(coreTerms.terms || []),
    ].map((term) => matchKey(term.key)).filter(Boolean))].sort((left, right) => right.length - left.length);
    const entitiesIn = (value) => {
        const padded = ` ${matchKey(value)} `;
        return new Set(protectedTerms.filter((term) => padded.includes(` ${term} `)));
    };
    const setsEqual = (left, right) => left.size === right.size && [...left].every((value) => right.has(value));
    const negationCount = (value) => {
        const normalized = decodeHtml(value).toLocaleLowerCase('en-US').replace(/[‘’]/g, "'");
        return (normalized.match(/\b(?:no|not|never|nothing|nobody|nowhere|neither|nor|cannot|can't|won't|wouldn't|shouldn't|couldn't|isn't|aren't|wasn't|weren't|don't(?:cha)?|doesn't|didn't|haven't|hasn't|hadn't)\b/g) || []).length;
    };
    const levenshteinDistance = (left, right) => {
        const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
        for (let i = 1; i <= left.length; i++) {
            let diagonal = previous[0];
            previous[0] = i;
            for (let j = 1; j <= right.length; j++) {
                const above = previous[j];
                previous[j] = Math.min(
                    previous[j] + 1,
                    previous[j - 1] + 1,
                    diagonal + Number(left[i - 1] !== right[j - 1]),
                );
                diagonal = above;
            }
        }
        return previous[right.length];
    };
    const similarityScore = (leftValue, rightValue) => {
        const left = matchKey(leftValue);
        const right = matchKey(rightValue);
        if (!left || !right
            || !setsEqual(entitiesIn(leftValue), entitiesIn(rightValue))
            || negationCount(leftValue) !== negationCount(rightValue)) return 0;
        const leftTokens = new Set(left.split(' '));
        const rightTokens = new Set(right.split(' '));
        const overlap = [...leftTokens].filter((token) => rightTokens.has(token)).length;
        const tokenScore = overlap / Math.max(leftTokens.size, rightTokens.size, 1);
        const characterScore = 1 - levenshteinDistance(left, right) / Math.max(left.length, right.length, 1);
        return Math.max(tokenScore, characterScore);
    };
    const similarEnough = (leftValue, rightValue) => similarityScore(leftValue, rightValue) >= 0.5;
    const fuzzyRowsBySpeaker = new Map();
    for (const pair of snapshot.pairs || []) {
        for (const heroRow of pair.chineseByHero || []) {
            if ((heroRow.chinese || []).length !== 1) continue;
            const key = speakerKey(heroRow.hero);
            if (!fuzzyRowsBySpeaker.has(key)) fuzzyRowsBySpeaker.set(key, []);
            fuzzyRowsBySpeaker.get(key).push({ pair, chinese: heroRow.chinese[0], hero: heroRow.hero });
        }
    }
    const fuzzyStopWords = new Set(['a', 'an', 'and', 'are', 'be', 'did', 'do', 'for', 'has', 'have', 'i', 'if', 'in', 'is', 'it', 'me', 'my', 'not', 'of', 'on', 'or', 'so', 'that', 'the', 'this', 'to', 'was', 'we', 'were', 'with', 'you', 'your']);
    const fuzzyTokenIndexBySpeaker = new Map();
    for (const [speaker, rows] of fuzzyRowsBySpeaker) {
        const tokenIndex = new Map();
        for (const row of rows) {
            const tokens = new Set((row.pair.english || []).flatMap((english) => matchKey(english).split(' '))
                .filter((token) => token.length >= 3 && !fuzzyStopWords.has(token)));
            for (const token of tokens) {
                if (!tokenIndex.has(token)) tokenIndex.set(token, new Set());
                tokenIndex.get(token).add(row);
            }
        }
        fuzzyTokenIndexBySpeaker.set(speaker, tokenIndex);
    }
    const wikiVariants = (snapshot.conversations || []).flatMap((conversation) =>
        (conversation.variants || []).map((variant, variantIndex) => ({
            conversationId: conversation.id,
            variantIndex,
            pages: variant.pages || [],
            lines: variant.lines || [],
        })));
    const variantsByAnchor = new Map();
    for (const variant of wikiVariants) {
        variant.lines.forEach((line, index) => {
            const key = matchKey(line.english);
            if (!variantsByAnchor.has(key)) variantsByAnchor.set(key, []);
            variantsByAnchor.get(key).push({ variant, index });
        });
    }
    const generated = [];
    let matchedLines = 0;
    let exactMatchedLines = 0;
    let sequenceMatchedLines = 0;
    let sequenceMatchedConversations = 0;
    let fuzzyMatchedLines = 0;
    let ambiguousLineMatches = 0;
    let matchedTitles = 0;
    let matchedMetadataFields = 0;
    let matchedPathLabels = 0;
    let matchedDisclaimers = 0;

    for (const conversation of source.conversations || []) {
        const catalogTitleTranslation = titleMap.get(conversation.name);
        const titleIsLocaleInvariant = /^\d+$/.test(String(conversation.name || '').trim());
        const titleTranslation = catalogTitleTranslation || (titleIsLocaleInvariant ? conversation.name : '');
        const sourceLines = new Map();
        const translatedLines = new Map();
        const sourceMetadata = {};
        const translatedMetadata = {};
        for (const field of ['eraName']) {
            if (!conversation[field]) continue;
            const translated = translateMetadataValue(conversation[field]);
            if (!translated) continue;
            sourceMetadata[field] = conversation[field];
            translatedMetadata[field] = translated;
            matchedMetadataFields += 1;
        }
        for (const field of ['tags', 'mapChoices', 'eventChoices']) {
            const values = Array.isArray(conversation[field]) ? conversation[field] : [];
            if (!values.length) continue;
            const translated = values.map(translateMetadataValue);
            if (!translated.every(Boolean)) continue;
            sourceMetadata[field] = values;
            translatedMetadata[field] = translated;
            matchedMetadataFields += values.length;
        }
        const sourcePaths = [];
        const translatedPaths = [];
        for (const route of conversation.paths || []) {
            const translated = translatePathLabel(route.label);
            if (!translated) continue;
            sourcePaths.push({ id: route.id, label: route.label });
            translatedPaths.push({ id: route.id, label: translated });
            matchedPathLabels += 1;
        }
        const evidenceIds = new Set();
        const evidencePages = new Set();
        for (const line of conversation.lines || []) {
            const translatedDisclaimer = translateDisclaimer(line.disclaimer);
            if (translatedDisclaimer) {
                sourceLines.set(line.id, { id: line.id, disclaimer: line.disclaimer });
                translatedLines.set(line.id, { id: line.id, disclaimer: translatedDisclaimer });
                matchedDisclaimers += 1;
            }
            const pair = pairsByKey.get(matchKey(line.subtitles));
            if (!pair) continue;
            let chineseCandidates = pair.chinese;
            let exactMatchKind = 'normalized-exact-english';
            if (chineseCandidates.length !== 1) {
                const heroCandidates = (pair.chineseByHero || [])
                    .filter((row) => speakerKey(row.hero) === speakerKey(line.hero))
                    .flatMap((row) => row.chinese || []);
                chineseCandidates = [...new Set(heroCandidates)];
                exactMatchKind = 'normalized-exact-english-and-hero';
            }
            if (chineseCandidates.length !== 1) {
                ambiguousLineMatches += 1;
                continue;
            }
            sourceLines.set(line.id, { ...sourceLines.get(line.id), id: line.id, subtitles: line.subtitles });
            translatedLines.set(line.id, {
                ...translatedLines.get(line.id),
                id: line.id,
                subtitles: chineseCandidates[0],
                match: exactMatchKind,
            });
            pair.conversationIds.forEach((id) => evidenceIds.add(id));
            pair.pages.forEach((page) => evidencePages.add(page));
            matchedLines += 1;
            exactMatchedLines += 1;
        }

        const linesById = new Map((conversation.lines || []).map((line) => [line.id, line]));
        const sequences = (conversation.paths || []).length
            ? conversation.paths.map((route) => (route.lineIds || []).map((id) => linesById.get(id)).filter(Boolean))
            : [conversation.lines || []];
        let conversationUsedSequence = false;
        for (const sequence of sequences) {
            if (sequence.length < 2) continue;
            const candidateMap = new Map();
            sequence.forEach((line, index) => {
                for (const anchor of variantsByAnchor.get(matchKey(line.subtitles)) || []) {
                    if (anchor.index !== index || anchor.variant.lines.length !== sequence.length) continue;
                    const candidateKey = `${anchor.variant.conversationId}|${anchor.variant.variantIndex}`;
                    candidateMap.set(candidateKey, anchor.variant);
                }
            });
            const ranked = [...candidateMap.values()].map((variant) => {
                const exact = sequence.reduce((count, line, index) =>
                    count + Number(matchKey(line.subtitles) === matchKey(variant.lines[index]?.english)), 0);
                const speakersMatch = sequence.every((line, index) =>
                    speakerKey(line.hero) === speakerKey(variant.lines[index]?.hero));
                return { variant, exact, speakersMatch };
            }).filter((row) => row.speakersMatch && row.exact >= Math.ceil(sequence.length / 2))
                .sort((left, right) => right.exact - left.exact);
            if (!ranked.length || (ranked[1] && ranked[1].exact === ranked[0].exact)) continue;
            const winner = ranked[0].variant;
            let added = 0;
            sequence.forEach((line, index) => {
                if (translatedLines.has(line.id)) return;
                const wikiLine = winner.lines[index];
                if (!wikiLine?.chinese || !similarEnough(line.subtitles, wikiLine.english)) return;
                sourceLines.set(line.id, { ...sourceLines.get(line.id), id: line.id, subtitles: line.subtitles });
                translatedLines.set(line.id, {
                    ...translatedLines.get(line.id),
                    id: line.id,
                    subtitles: wikiLine.chinese,
                    match: 'unique-conversation-sequence',
                    wikiEnglish: wikiLine.english,
                    wikiConversationId: winner.conversationId,
                });
                added += 1;
                matchedLines += 1;
                sequenceMatchedLines += 1;
            });
            if (added) {
                conversationUsedSequence = true;
                evidenceIds.add(winner.conversationId);
                winner.pages.forEach((page) => evidencePages.add(page));
            }
        }
        for (const line of conversation.lines || []) {
            if (translatedLines.has(line.id)) continue;
            const normalized = matchKey(line.subtitles);
            if (normalized.length < 12) continue;
            const tokenIndex = fuzzyTokenIndexBySpeaker.get(speakerKey(line.hero));
            if (!tokenIndex) continue;
            const candidatePool = new Set();
            for (const token of normalized.split(' ')) {
                if (token.length < 3 || fuzzyStopWords.has(token)) continue;
                for (const candidate of tokenIndex.get(token) || []) candidatePool.add(candidate);
            }
            const candidates = [...candidatePool].map((candidate) => {
                let score = 0;
                let wikiEnglish = '';
                for (const english of candidate.pair.english || []) {
                    const nextScore = similarityScore(line.subtitles, english);
                    if (nextScore > score) {
                        score = nextScore;
                        wikiEnglish = english;
                    }
                }
                return { ...candidate, score, wikiEnglish };
            }).filter((candidate) => candidate.score > 0)
                .sort((left, right) => right.score - left.score);
            if (!candidates.length) continue;
            const best = candidates[0];
            const secondScore = candidates[1]?.score || 0;
            const wordCount = normalized.split(' ').length;
            const threshold = wordCount <= 4 || normalized.length < 24 ? 0.92 : 0.88;
            if (best.score < threshold || best.score - secondScore < 0.05) continue;
            sourceLines.set(line.id, { ...sourceLines.get(line.id), id: line.id, subtitles: line.subtitles });
            translatedLines.set(line.id, {
                ...translatedLines.get(line.id),
                id: line.id,
                subtitles: best.chinese,
                match: 'unique-high-similarity-english-and-hero',
                wikiEnglish: best.wikiEnglish,
                similarity: Number(best.score.toFixed(4)),
            });
            best.pair.conversationIds.forEach((id) => evidenceIds.add(id));
            best.pair.pages.forEach((page) => evidencePages.add(page));
            matchedLines += 1;
            fuzzyMatchedLines += 1;
        }
        if (!sourceLines.size && !titleTranslation) continue;
        if (conversationUsedSequence) sequenceMatchedConversations += 1;
        if (titleTranslation) matchedTitles += 1;
        generated.push({
            key: conversation.id,
            source: {
                ...(titleTranslation ? { name: conversation.name } : {}),
                ...sourceMetadata,
                ...(sourceLines.size ? { lines: [...sourceLines.values()] } : {}),
                ...(sourcePaths.length ? { paths: sourcePaths } : {}),
            },
            translation: {
                ...(titleTranslation ? { name: titleTranslation } : {}),
                ...translatedMetadata,
                ...(translatedLines.size ? { lines: [...translatedLines.values()] } : {}),
                ...(translatedPaths.length ? { paths: translatedPaths } : {}),
            },
            provenance: {
                generatorId: GENERATOR_ID,
                sourceIds: [
                    ...(catalogTitleTranslation ? ['atlas-editorial-dialogue-titles'] : []),
                    ...(titleIsLocaleInvariant && !catalogTitleTranslation ? ['locale-invariant'] : []),
                    ...(sourceLines.size ? [SOURCE_ID] : []),
                    ...(Object.keys(sourceMetadata).length || sourcePaths.length ? ['atlas-dialogue-metadata'] : []),
                ],
                status: sourceLines.size ? 'verified-community' : (titleIsLocaleInvariant ? 'locale-invariant' : 'editorial'),
                match: 'normalized-exact-english',
                wikiConversationIds: [...evidenceIds].sort(),
                wikiPages: [...evidencePages].sort(),
            },
        });
    }

    const currentEntries = Array.isArray(currentLocale?.entries) ? currentLocale.entries : [];
    const manualByKey = new Map(currentEntries
        .filter((entry) => entry.provenance?.generatorId !== GENERATOR_ID && entry.provenance?.sourceId !== SOURCE_ID)
        .map((entry) => [entry.key, entry]));
    const generatedKeys = new Set(generated.map((entry) => entry.key));
    const entries = generated.map((entry) => mergeGeneratedEntry(manualByKey.get(entry.key), entry));
    for (const entry of currentEntries) {
        if (entry.provenance?.generatorId === GENERATOR_ID || entry.provenance?.sourceId === SOURCE_ID || generatedKeys.has(entry.key)) continue;
        entries.push(entry);
    }
    entries.sort((left, right) => left.key.localeCompare(right.key, 'en'));

    return {
        locale: 'zh-CN',
        upstream: 'src/data/dialogue-theater/conversations.json',
        schemaVersion: 2,
        generatedFrom: {
            sourceId: SOURCE_ID,
            snapshot: 'src/locales/zh-CN/sources/huiji-dialogue.json',
            titleCatalog: 'src/locales/zh-CN/content/dialogue-titles.json',
            metadataCatalog: 'src/locales/zh-CN/content/dialogue-metadata.json',
            fetchedAt: snapshot.fetchedAt,
            match: 'exact English, guarded same-hero sequence, or unique high-similarity English; ambiguous Chinese variants and semantic negation drift rejected',
        },
        stats: {
            sourceConversations: (source.conversations || []).length,
            sourceLines: (source.conversations || []).reduce((sum, row) => sum + (row.lines || []).length, 0),
            matchedConversations: generated.length,
            matchedTitles,
            matchedMetadataFields,
            matchedPathLabels,
            matchedDisclaimers,
            matchedLines,
            exactMatchedLines,
            sequenceMatchedLines,
            sequenceMatchedConversations,
            fuzzyMatchedLines,
            ambiguousLineMatches,
        },
        entries,
    };
}

async function main() {
    const snapshot = refresh
        ? await refreshSnapshot()
        : JSON.parse(await readFile(SNAPSHOT_PATH, 'utf8'));
    const currentLocale = await readCurrentLocale();
    const nextLocale = await buildLocale(snapshot, currentLocale);
    const serialized = `${JSON.stringify(nextLocale, null, 2)}\n`;

    if (check) {
        const current = await readFile(LOCALE_PATH, 'utf8');
        if (current !== serialized) {
            throw new Error('Dialogue locale is out of date. Run pnpm run l10n:dialogue:generate.');
        }
        console.log(`[huiji-dialogue] locale is current: ${nextLocale.stats.matchedLines}/${nextLocale.stats.sourceLines} lines`);
        return;
    }

    await writeFileAtomic(LOCALE_PATH, serialized);
    console.log(`[huiji-dialogue] locale written: ${nextLocale.stats.matchedConversations} conversations, ${nextLocale.stats.matchedLines}/${nextLocale.stats.sourceLines} lines`);
    if (nextLocale.stats.ambiguousLineMatches) {
        console.warn(`[huiji-dialogue] rejected ${nextLocale.stats.ambiguousLineMatches} ambiguous line matches`);
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
});
