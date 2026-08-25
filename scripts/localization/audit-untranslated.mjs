import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const readJson = async (relative) => JSON.parse(await readFile(path.join(REPO_ROOT, relative), 'utf8'));
const outputArg = process.argv.find((arg) => arg.startsWith('--json='));
const requireComplete = process.argv.includes('--require-complete');

const timeline = (await readJson('src/data/event-system/timeline-events.json')).events || [];
const conversations = (await readJson('src/data/dialogue-theater/conversations.json')).conversations || [];
const archives = {
    hero: (await readJson('src/data/story-archive/heroes.json')).events || [],
    faction: (await readJson('src/data/story-archive/factions.json')).events || [],
    npc: (await readJson('src/data/story-archive/npcs.json')).events || [],
};
const heroTerms = await readJson('src/locales/zh-CN/terms/heroes.json');
const coreTerms = await readJson('src/locales/zh-CN/terms/core.json');
const factionTerms = await readJson('src/locales/zh-CN/terms/factions.json');
const npcTerms = await readJson('src/locales/zh-CN/terms/npcs.json');
const placeTerms = await readJson('src/locales/zh-CN/terms/places.json');
const archiveTerms = await readJson('src/locales/zh-CN/terms/archive.json');
const sourceTerms = await readJson('src/locales/zh-CN/terms/sources.json');
const platformManifest = await readJson('src/data/platform/manifest.json');
const timelineLocale = await readJson('src/locales/zh-CN/content/timeline.json');
const dialogueLocale = await readJson('src/locales/zh-CN/content/dialogue.json');
const dialogueTitlesLocale = await readJson('src/locales/zh-CN/content/dialogue-titles.json');
const dialogueMetadataLocale = await readJson('src/locales/zh-CN/content/dialogue-metadata.json');
const profilesLocale = await readJson('src/locales/zh-CN/content/profiles.json');
const timelinePhrasesLocale = await readJson('src/locales/zh-CN/content/timeline-phrases.json');
const uiModuleSource = await readFile(path.join(REPO_ROOT, 'src/locales/zh-CN/ui.js'), 'utf8');
const uiTextEntries = [...uiModuleSource.matchAll(/^\s*'([^']+)':\s*'([^']*)',?\s*$/gm)]
    .map((match) => [match[1], match[2]]);
if (!uiTextEntries.length) throw new Error('Could not parse any zh-CN UI terms from ui.js');

const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
const jsonEqual = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const termMap = (catalog) => new Map((catalog.terms || []).map((entry) => [entry.key, entry.translation]));
const heroNameMap = termMap(heroTerms);
const factionNameMap = termMap(factionTerms);
const npcNameMap = termMap(npcTerms);

function registerParallelStrings(source, translation, output) {
    if (typeof source === 'string') {
        if (nonempty(source) && nonempty(translation)) output.set(source.trim(), translation.trim());
        return;
    }
    if (Array.isArray(source)) {
        const translatedRows = Array.isArray(translation) ? translation : [];
        const usesIds = source.some((row) => row && typeof row === 'object' && nonempty(String(row.id || '')));
        const translatedById = usesIds
            ? new Map(translatedRows.map((row) => [String(row?.id || ''), row]))
            : null;
        source.forEach((row, index) => {
            const translatedRow = translatedById
                ? translatedById.get(String(row?.id || ''))
                : translatedRows[index];
            registerParallelStrings(row, translatedRow, output);
        });
        return;
    }
    if (!source || typeof source !== 'object') return;
    for (const [key, value] of Object.entries(source)) {
        registerParallelStrings(value, translation?.[key], output);
    }
}

const translations = new Map(uiTextEntries);
for (const catalog of [coreTerms, heroTerms, factionTerms, npcTerms, placeTerms, archiveTerms, sourceTerms]) {
    for (const term of catalog.terms || []) {
        if (nonempty(term.key) && nonempty(term.translation)) translations.set(term.key.trim(), term.translation.trim());
    }
}
for (const locale of [timelineLocale, dialogueLocale, profilesLocale, timelinePhrasesLocale]) {
    for (const entry of locale.entries || []) registerParallelStrings(entry.source, entry.translation, translations);
}
const isTranslated = (value) => {
    if (!nonempty(value)) return false;
    const trimmed = value.trim();
    if (translations.has(trimmed)) return true;
    const chunks = trimmed.split(',');
    const parts = chunks.map((part) => part.trim()).filter(Boolean);
    return chunks.length > 1 && parts.length > 0 && parts.every((part) => translations.has(part));
};
const coverageForValues = (values) => {
    const source = values.filter(nonempty);
    return { translated: source.filter(isTranslated).length, total: source.length };
};
const englishNegationCount = (value) => {
    const normalized = String(value || '').toLocaleLowerCase('en-US').replace(/[‘’]/g, "'");
    return (normalized.match(/\b(?:no|not|never|nothing|nobody|nowhere|neither|nor|cannot|can't|won't|wouldn't|shouldn't|couldn't|isn't|aren't|wasn't|weren't|don't(?:cha)?|doesn't|didn't|haven't|hasn't|hadn't)\b/g) || []).length;
};

const timelineByKey = new Map(timeline.map((event) => [`${event.yearStart}|${event.name}`, event]));
const localeKeys = new Set();
const staleEntries = [];
const mismatchedEntries = [];
const timelineScalarFields = [
    'name',
    'description',
    'cityDisplayName',
    'eraName',
    'previewBadgeFaction',
    'previewBadgeMainCharacter',
    'previewBadgeSecondaryCharacters',
];
const timelineCollectionFields = [
    'headlines',
    'sources',
    'secondaryCountryPlaces',
    'heroFilterPlaces',
    'factionFilterPlaces',
    'npcFilterPlaces',
];
for (const entry of timelineLocale.entries || []) {
    if (localeKeys.has(entry.key)) mismatchedEntries.push({ key: entry.key, issue: 'duplicate locale key' });
    localeKeys.add(entry.key);
    const current = timelineByKey.get(entry.key);
    if (!current) {
        staleEntries.push(entry.key);
        continue;
    }
    for (const field of timelineScalarFields) {
        if (!own(entry.source, field)) continue;
        if (entry.source[field] !== current[field]) {
            mismatchedEntries.push({ key: entry.key, field, issue: 'source drift' });
        }
        if (nonempty(entry.source[field]) && !nonempty(entry.translation?.[field])) {
            mismatchedEntries.push({ key: entry.key, field, issue: 'missing translation' });
        }
    }
    for (const field of timelineCollectionFields) {
        if (!own(entry.source, field)) continue;
        if (!jsonEqual(entry.source[field], current[field])) {
            mismatchedEntries.push({ key: entry.key, field, issue: 'source collection drift' });
        }
    }
}

const provisionalCoreTerms = (coreTerms.terms || []).filter((value) => value?.status === 'provisional').map((value) => value.key);
const manifestHeroNames = new Set(archives.hero.map((entry) => entry.name));
const localeHeroNames = new Set((heroTerms.terms || []).map((entry) => entry.key));
const missingHeroTerms = [...manifestHeroNames].filter((name) => !localeHeroNames.has(name));
const staleHeroTerms = [...localeHeroNames].filter((name) => !manifestHeroNames.has(name));
const manifestFactionNames = new Set((platformManifest.factions || []).map((entry) => entry.displayName || entry.filename));
const localeFactionNames = new Set((factionTerms.terms || []).map((entry) => entry.key));
const missingFactionTerms = [...manifestFactionNames].filter((name) => !localeFactionNames.has(name));
const staleFactionTerms = [...localeFactionNames].filter((name) => !manifestFactionNames.has(name));
const provisionalFactionTerms = (factionTerms.terms || []).filter((value) => value?.status === 'provisional').map((value) => value.key);
const manifestNpcNames = new Set(archives.npc.map((entry) => entry.name));
const localeNpcNames = new Set((npcTerms.terms || []).map((entry) => entry.key));
const missingNpcTerms = [...manifestNpcNames].filter((name) => !localeNpcNames.has(name));
const staleNpcTerms = [...localeNpcNames].filter((name) => !manifestNpcNames.has(name));
const provisionalNpcTerms = (npcTerms.terms || []).filter((value) => value?.status === 'provisional').map((value) => value.key);
const manifestArchivePlaceTerms = new Set(Object.values(archives).flatMap((rows) => rows.flatMap((row) =>
    (row.relevantLocations || []).flatMap((location) => [location.locationName, location.country]))).filter(nonempty));
const localeArchivePlaceTerms = new Set((placeTerms.terms || []).map((entry) => entry.key));
const missingArchivePlaceTerms = [...manifestArchivePlaceTerms].filter((name) => !localeArchivePlaceTerms.has(name));
const staleArchivePlaceTerms = [...localeArchivePlaceTerms].filter((name) => !manifestArchivePlaceTerms.has(name));

const conversationsById = new Map(conversations.map((conversation) => [conversation.id, conversation]));
const dialogueTitleSource = new Set(conversations.map((conversation) => conversation.name).filter(nonempty));
const invariantDialogueTitles = new Set([...dialogueTitleSource].filter((key) => /^\d+$/.test(key)));
const dialogueTitleKeys = new Set();
const staleDialogueTitles = [];
const mismatchedDialogueTitles = [];
for (const entry of dialogueTitlesLocale.entries || []) {
    const key = String(entry?.key || '').trim();
    if (!key || dialogueTitleKeys.has(key)) {
        mismatchedDialogueTitles.push({ key, issue: key ? 'duplicate title key' : 'missing title key' });
        continue;
    }
    dialogueTitleKeys.add(key);
    if (!dialogueTitleSource.has(key)) staleDialogueTitles.push(key);
    if (!nonempty(entry.translation)) mismatchedDialogueTitles.push({ key, issue: 'missing title translation' });
}
const missingDialogueTitles = [...dialogueTitleSource]
    .filter((key) => !dialogueTitleKeys.has(key) && !invariantDialogueTitles.has(key));
const dialogueMetadataSource = new Set();
for (const conversation of conversations) {
    if (nonempty(conversation.eraName)) dialogueMetadataSource.add(conversation.eraName);
    for (const field of ['tags', 'mapChoices', 'eventChoices']) {
        for (const value of conversation[field] || []) {
            if (nonempty(value)) dialogueMetadataSource.add(value);
        }
    }
    for (const route of conversation.paths || []) {
        if (!nonempty(route.label)) continue;
        dialogueMetadataSource.add(route.label);
        for (const part of route.label.split(' — ')) {
            if (nonempty(part)) dialogueMetadataSource.add(part);
        }
    }
}
const dialogueMetadataKeys = new Set();
const staleDialogueMetadata = [];
const mismatchedDialogueMetadata = [];
const allowedDialogueMetadataStatuses = new Set(['official', 'verified-community', 'editorial', 'provisional']);
for (const entry of dialogueMetadataLocale.entries || []) {
    const key = String(entry?.key || '').trim();
    if (!key || dialogueMetadataKeys.has(key)) {
        mismatchedDialogueMetadata.push({ key, issue: key ? 'duplicate metadata key' : 'missing metadata key' });
        continue;
    }
    dialogueMetadataKeys.add(key);
    if (!dialogueMetadataSource.has(key)) staleDialogueMetadata.push(key);
    if (!nonempty(entry.translation)) mismatchedDialogueMetadata.push({ key, issue: 'missing metadata translation' });
    if (!allowedDialogueMetadataStatuses.has(entry.status)) {
        mismatchedDialogueMetadata.push({ key, issue: 'missing or invalid metadata status' });
    }
}
const dialogueLocaleIds = new Set();
const staleDialogueEntries = [];
const mismatchedDialogueEntries = [];
const mismatchedDialogueEvidence = [];
for (const entry of dialogueLocale.entries || []) {
    const key = String(entry?.key || '').trim();
    if (!key) {
        mismatchedDialogueEntries.push({ key, issue: 'missing locale key' });
        continue;
    }
    if (dialogueLocaleIds.has(key)) mismatchedDialogueEntries.push({ key, issue: 'duplicate locale key' });
    dialogueLocaleIds.add(key);
    const current = conversationsById.get(key);
    if (!current) {
        staleDialogueEntries.push(key);
        continue;
    }
    for (const field of ['name', 'eraName', 'tags', 'mapChoices', 'eventChoices']) {
        if (!own(entry.source, field)) continue;
        if (!jsonEqual(entry.source[field], current[field])) {
            mismatchedDialogueEntries.push({ key, field, issue: 'source drift' });
        }
    }
    if (own(entry.source, 'name') && !nonempty(entry.translation?.name)) {
        mismatchedDialogueEntries.push({ key, field: 'name', issue: 'missing translation' });
    }

    const currentLines = new Map((current.lines || []).map((line) => [line.id, line]));
    const sourceLines = Array.isArray(entry.source?.lines) ? entry.source.lines : [];
    const translatedLines = new Map((Array.isArray(entry.translation?.lines) ? entry.translation.lines : []).map((line) => [line.id, line]));
    for (const line of sourceLines) {
        const currentLine = currentLines.get(line.id);
        const projected = currentLine && Object.fromEntries(Object.keys(line).map((field) => [field, currentLine[field]]));
        if (!currentLine || !jsonEqual(line, projected)) {
            mismatchedDialogueEntries.push({ key, lineId: line.id, issue: 'source line drift' });
        }
        if (nonempty(line.subtitles) && !nonempty(translatedLines.get(line.id)?.subtitles)) {
            mismatchedDialogueEntries.push({ key, lineId: line.id, issue: 'missing line translation' });
        }
    }
    for (const translatedLine of translatedLines.values()) {
        if (!['unique-conversation-sequence', 'unique-high-similarity-english-and-hero'].includes(translatedLine.match)) continue;
        const sourceLine = sourceLines.find((line) => line.id === translatedLine.id);
        if (!sourceLine || !nonempty(translatedLine.wikiEnglish)) {
            mismatchedDialogueEvidence.push({ key, lineId: translatedLine.id, issue: 'missing approximate-match evidence' });
            continue;
        }
        if (englishNegationCount(sourceLine.subtitles) !== englishNegationCount(translatedLine.wikiEnglish)) {
            mismatchedDialogueEvidence.push({ key, lineId: translatedLine.id, issue: 'negation mismatch in approximate-match evidence' });
        }
        if (translatedLine.match === 'unique-high-similarity-english-and-hero'
            && (!Number.isFinite(translatedLine.similarity) || translatedLine.similarity < 0.88)) {
            mismatchedDialogueEvidence.push({ key, lineId: translatedLine.id, issue: 'missing or insufficient fuzzy-match score' });
        }
    }
    // Dialogue locale entries may intentionally contain only the lines that have
    // verified CN evidence. Every included source line is still drift-checked by
    // stable line id and English subtitle above.

    const currentPaths = new Map((current.paths || []).map((row) => [row.id, row]));
    const translatedPaths = new Map((Array.isArray(entry.translation?.paths) ? entry.translation.paths : []).map((row) => [row.id, row]));
    for (const row of Array.isArray(entry.source?.paths) ? entry.source.paths : []) {
        const currentPath = currentPaths.get(row.id);
        const projected = currentPath && Object.fromEntries(Object.keys(row).map((field) => [field, currentPath[field]]));
        if (!currentPath || !jsonEqual(row, projected)) {
            mismatchedDialogueEntries.push({ key, pathId: row.id, issue: 'source path drift' });
        }
        if (nonempty(row.label) && !nonempty(translatedPaths.get(row.id)?.label)) {
            mismatchedDialogueEntries.push({ key, pathId: row.id, issue: 'missing path translation' });
        }
    }
}

const archiveByKey = new Map();
for (const [kind, rows] of Object.entries(archives)) {
    for (const row of rows) archiveByKey.set(`${kind}|${row.name}`, row);
}
const profileLocaleKeys = new Set();
const staleProfileEntries = [];
const mismatchedProfileEntries = [];
for (const entry of profilesLocale.entries || []) {
    const key = String(entry?.key || '').trim();
    if (!key || profileLocaleKeys.has(key)) {
        mismatchedProfileEntries.push({ key, issue: key ? 'duplicate locale key' : 'missing locale key' });
        continue;
    }
    profileLocaleKeys.add(key);
    const current = archiveByKey.get(key);
    if (!current) {
        staleProfileEntries.push(key);
        continue;
    }
    for (const field of ['description', 'relevantLocations']) {
        if (own(entry.source, field) && !jsonEqual(entry.source[field], current[field])) {
            mismatchedProfileEntries.push({ key, field, issue: 'source drift' });
        }
    }
}

const isTimelineDescriptionPlaceholder = (value) => {
    const text = String(value || '').replace(/<br\s*\/?\s*>/gi, '').trim();
    return !text || /^No description available\.?$/i.test(text);
};

function timelineTextValues(event) {
    const values = timelineScalarFields
        .filter((field) => field !== 'description' || !isTimelineDescriptionPlaceholder(event.description))
        .map((field) => event[field]);
    values.push(...(event.headlines || []));
    values.push(...(event.sources || []).map((row) => row.text));
    for (const field of ['secondaryCountryPlaces', 'heroFilterPlaces', 'factionFilterPlaces', 'npcFilterPlaces']) {
        for (const row of event[field] || []) values.push(row.locationName, row.country, row.reasoning);
    }
    return values;
}

function dialogueTextValues(conversation) {
    const values = [conversation.name, conversation.eraName];
    values.push(...(conversation.tags || []), ...(conversation.mapChoices || []), ...(conversation.eventChoices || []));
    for (const line of conversation.lines || []) values.push(line.subtitles, line.disclaimer);
    for (const row of conversation.paths || []) values.push(row.label);
    return values;
}

const profileRows = Object.values(archives).flat();
const profileDescriptionValues = profileRows.map((row) => row.description);
const profileRelevantLocationValues = profileRows.flatMap((row) =>
    (row.relevantLocations || []).flatMap((location) => [location.locationName, location.country, location.reasoning]));
const profileClassificationValues = [
    ...archives.hero.flatMap((row) => [row.heroRole, row.heroSubRole]),
    ...archives.faction.map((row) => row.factionType),
    ...archives.npc.map((row) => row.npcCategory),
];
const profileSourceDataDefects = [];
const dialogueSourceDataDefects = [];
const timelineSourceDataDefects = [];
const isRepeatedCharacterPlaceholder = (value) => nonempty(value) && /^(.)\1{99,}$/.test(value.trim());
for (const [kind, rows] of Object.entries(archives)) {
    for (const row of rows) {
        if (isRepeatedCharacterPlaceholder(row.description)) {
            profileSourceDataDefects.push({ key: `${kind}|${row.name}`, field: 'description', issue: 'repeated-character placeholder' });
        }
    }
}
for (const event of timeline) {
    if (isTimelineDescriptionPlaceholder(event.description)) {
        timelineSourceDataDefects.push({
            key: `${event.yearStart}|${event.name}`,
            field: 'description',
            value: event.description,
            issue: 'missing or placeholder upstream description',
        });
    }
}
for (const conversation of conversations) {
    for (const route of conversation.paths || []) {
        if (nonempty(route.label) && route.label.includes('\uFFFD')) {
            dialogueSourceDataDefects.push({
                conversationId: conversation.id,
                pathId: route.id,
                field: 'label',
                value: route.label,
                issue: 'replacement characters indicate upstream encoding corruption',
            });
        }
    }
}

const timelineTextSource = timeline.flatMap(timelineTextValues);
const dialogueTextSource = conversations.flatMap(dialogueTextValues);
const fullyTranslatedTimelineKeys = new Set(timeline
    .filter((event) => localeKeys.has(`${event.yearStart}|${event.name}`)
        && timelineTextValues(event).filter(nonempty).every(isTranslated))
    .map((event) => `${event.yearStart}|${event.name}`));
const partialTimelineEventKeys = [...localeKeys]
    .filter((key) => timelineByKey.has(key) && !fullyTranslatedTimelineKeys.has(key));
const fullyTranslatedDialogueIds = new Set(conversations
    .filter((conversation) => dialogueLocaleIds.has(conversation.id)
        && dialogueTextValues(conversation).filter(nonempty).every(isTranslated))
    .map((conversation) => conversation.id));
const timelineTextSet = new Set(timelineTextSource.filter(nonempty));
const timelinePhraseKeys = new Set();
const staleTimelinePhrases = [];
const mismatchedTimelinePhrases = [];
for (const entry of timelinePhrasesLocale.entries || []) {
    if (!nonempty(entry.key) || timelinePhraseKeys.has(entry.key)) {
        mismatchedTimelinePhrases.push({ key: entry.key, issue: nonempty(entry.key) ? 'duplicate key' : 'missing key' });
        continue;
    }
    timelinePhraseKeys.add(entry.key);
    if (entry.key !== entry.source?.text) mismatchedTimelinePhrases.push({ key: entry.key, issue: 'key/source mismatch' });
    if (!timelineTextSet.has(entry.source?.text)) staleTimelinePhrases.push(entry.key);
    if (!nonempty(entry.translation?.text)) mismatchedTimelinePhrases.push({ key: entry.key, issue: 'missing translation' });
}
const report = {
    generatedAt: new Date().toISOString(),
    locale: timelineLocale.locale,
    coverage: {
        officialHeroNames: { translated: localeHeroNames.size - staleHeroTerms.length, total: manifestHeroNames.size },
        factionNames: { translated: localeFactionNames.size - staleFactionTerms.length, total: manifestFactionNames.size },
        npcNames: { translated: localeNpcNames.size - staleNpcTerms.length, total: manifestNpcNames.size },
        codexEntityNames: {
            translated: heroNameMap.size + factionNameMap.size + npcNameMap.size,
            total: manifestHeroNames.size + manifestFactionNames.size + manifestNpcNames.size,
        },
        profileDescriptions: coverageForValues(profileDescriptionValues.filter((value) => !isRepeatedCharacterPlaceholder(value))),
        profileRelevantLocationFields: coverageForValues(profileRelevantLocationValues),
        profileClassificationFields: coverageForValues(profileClassificationValues),
        timelineEvents: { translated: fullyTranslatedTimelineKeys.size, total: timeline.length },
        timelineTextUnits: coverageForValues(timelineTextSource),
        dialogueConversations: { translated: fullyTranslatedDialogueIds.size, total: conversations.length },
        dialogueTitles: {
            translated: new Set([...dialogueTitleKeys, ...invariantDialogueTitles]).size - staleDialogueTitles.length,
            total: dialogueTitleSource.size,
        },
        dialogueTextUnits: coverageForValues(dialogueTextSource),
    },
    inventory: {
        profiles: {
            heroes: archives.hero.length,
            factions: archives.faction.length,
            npcs: archives.npc.length,
            nonemptyDescriptions: profileDescriptionValues.filter(nonempty).length,
            relevantLocations: profileRows.reduce((sum, row) => sum + (row.relevantLocations || []).length, 0),
        },
        timeline: {
            events: timeline.length,
            textUnits: timelineTextSource.filter(nonempty).length,
            placeholderDescriptions: timelineSourceDataDefects.length,
            headlines: timeline.reduce((sum, row) => sum + (row.headlines || []).length, 0),
            sourceLabels: timeline.reduce((sum, row) => sum + (row.sources || []).filter((source) => nonempty(source.text)).length, 0),
        },
        dialogue: {
            conversations: conversations.length,
            lines: conversations.reduce((sum, row) => sum + (row.lines || []).length, 0),
            pathLabels: conversations.reduce((sum, row) => sum + (row.paths || []).filter((pathRow) => nonempty(pathRow.label)).length, 0),
            textUnits: dialogueTextSource.filter(nonempty).length,
        },
    },
    quality: {
        staleTimelineEntries: staleEntries,
        mismatchedTimelineEntries: mismatchedEntries,
        partialTimelineEventKeys,
        provisionalCoreTerms,
        missingHeroTerms,
        staleHeroTerms,
        missingFactionTerms,
        staleFactionTerms,
        provisionalFactionTerms,
        missingNpcTerms,
        staleNpcTerms,
        provisionalNpcTerms,
        missingArchivePlaceTerms,
        staleArchivePlaceTerms,
        staleDialogueEntries,
        mismatchedDialogueEntries,
        mismatchedDialogueEvidence,
        missingDialogueTitles,
        staleDialogueTitles,
        mismatchedDialogueTitles,
        staleDialogueMetadata,
        mismatchedDialogueMetadata,
        staleProfileEntries,
        mismatchedProfileEntries,
        profileSourceDataDefects,
        timelineSourceDataDefects,
        dialogueSourceDataDefects,
        staleTimelinePhrases,
        mismatchedTimelinePhrases,
    },
};

for (const [name, value] of Object.entries(report.coverage)) {
    console.log(`[l10n:audit] ${name} ${value.translated}/${value.total}`);
}
console.log(`[l10n:audit] provisional core terms ${provisionalCoreTerms.length}`);
console.log(`[l10n:audit] provisional faction terms ${provisionalFactionTerms.length}`);
console.log(`[l10n:audit] provisional NPC terms ${provisionalNpcTerms.length}`);
console.log(`[l10n:audit] upstream profile data defects ${profileSourceDataDefects.length}`);
console.log(`[l10n:audit] upstream timeline data defects ${timelineSourceDataDefects.length}`);
console.log(`[l10n:audit] upstream dialogue data defects ${dialogueSourceDataDefects.length}`);

if (outputArg) {
    const output = path.resolve(REPO_ROOT, outputArg.slice('--json='.length));
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    console.log(`[l10n:audit] wrote ${path.relative(REPO_ROOT, output)}`);
}

const structurallyInvalid = staleEntries.length > 0
    || mismatchedEntries.length > 0
    || missingHeroTerms.length > 0
    || staleHeroTerms.length > 0
    || missingFactionTerms.length > 0
    || staleFactionTerms.length > 0
    || missingNpcTerms.length > 0
    || staleNpcTerms.length > 0
    || missingArchivePlaceTerms.length > 0
    || staleDialogueEntries.length > 0
    || mismatchedDialogueEntries.length > 0
    || mismatchedDialogueEvidence.length > 0
    || staleDialogueTitles.length > 0
    || mismatchedDialogueTitles.length > 0
    || staleDialogueMetadata.length > 0
    || mismatchedDialogueMetadata.length > 0
    || staleProfileEntries.length > 0
    || mismatchedProfileEntries.length > 0
    || staleTimelinePhrases.length > 0
    || mismatchedTimelinePhrases.length > 0;
const incomplete = Object.values(report.coverage).some((row) => row.translated !== row.total);
if (structurallyInvalid || (requireComplete && incomplete)) process.exitCode = 1;
