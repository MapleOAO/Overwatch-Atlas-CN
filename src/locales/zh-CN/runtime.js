import { ZH_CN_HERO_NAMES } from './terms/heroes.js';
import { ZH_CN_CORE_TERMS } from './terms/core.js';
import { ZH_CN_FACTION_NAMES } from './terms/factions.js';
import { ZH_CN_NPC_NAMES } from './terms/npcs.js';
import { ZH_CN_PLACE_NAMES } from './terms/places.js';
import { ZH_CN_ARCHIVE_TERMS } from './terms/archive.js';
import { ZH_CN_SOURCE_LABELS } from './terms/sources.js';
import { ZH_CN_UI_TEXT } from './ui.js';

const EXACT_TEXT = {
    ...ZH_CN_CORE_TERMS,
    ...ZH_CN_FACTION_NAMES,
    ...ZH_CN_NPC_NAMES,
    ...ZH_CN_PLACE_NAMES,
    ...ZH_CN_ARCHIVE_TERMS,
    ...ZH_CN_SOURCE_LABELS,
    ...ZH_CN_HERO_NAMES,
    ...ZH_CN_UI_TEXT,
};

const TRANSLATABLE_ATTRIBUTES = ['aria-label', 'title', 'placeholder'];
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

function translateExact(value) {
    const original = String(value ?? '');
    const trimmed = original.trim();
    if (!trimmed) return original;
    const translated = EXACT_TEXT[trimmed];
    if (!translated || translated === trimmed) return original;
    const start = original.indexOf(trimmed);
    return `${original.slice(0, start)}${translated}${original.slice(start + trimmed.length)}`;
}

function translatePattern(value) {
    const exact = translateExact(value);
    if (exact !== value) return exact;

    const trimmed = String(value ?? '').trim();
    const prefixedText = trimmed.match(/^([—–-]\s*)(.+)$/s);
    if (prefixedText) {
        const translatedBody = translateExact(prefixedText[2]);
        if (translatedBody !== prefixedText[2]) {
            const original = String(value ?? '');
            const start = original.indexOf(trimmed);
            const translated = `${prefixedText[1]}${translatedBody}`;
            return `${original.slice(0, start)}${translated}${original.slice(start + trimmed.length)}`;
        }
    }
    const commaChunks = trimmed.split(',');
    const commaParts = commaChunks.map((part) => part.trim()).filter(Boolean);
    if (commaChunks.length > 1 && commaParts.length && commaParts.every((part) => EXACT_TEXT[part])) {
        const translated = commaParts.map((part) => EXACT_TEXT[part]).join('，');
        const start = String(value).indexOf(trimmed);
        return `${String(value).slice(0, start)}${translated}${String(value).slice(start + trimmed.length)}`;
    }

    const patterns = [
        [/^Role:\s*(.+)$/i, (match) => `职责：${translateExact(match[1])}`],
        [/^Faction type:\s*(.+)$/i, (match) => `组织类型：${translateExact(match[1])}`],
        [/^NPC category:\s*(.+)$/i, (match) => `非玩家角色分类：${translateExact(match[1])}`],
        [/^Open (.+) archive$/i, (match) => `打开${translateExact(match[1])}档案`],
        [/^Switch to (.+)$/i, (match) => `切换至${translateExact(match[1])}`],
    ];
    for (const [pattern, render] of patterns) {
        const match = String(value).match(pattern);
        if (match) return render(match);
    }
    return value;
}

function translateTextNode(node) {
    const parent = node.parentElement;
    if (!parent || parent.closest('script, style, textarea, [data-l10n-skip]')) return;
    const next = translatePattern(node.nodeValue);
    if (next !== node.nodeValue) node.nodeValue = next;
}

function translateElement(element) {
    if (element.closest('[data-l10n-skip]')) return;
    for (const attribute of TRANSLATABLE_ATTRIBUTES) {
        if (!element.hasAttribute(attribute)) continue;
        const current = element.getAttribute(attribute);
        const next = translatePattern(current);
        if (next !== current) element.setAttribute(attribute, next);
    }
}

function applyTranslations(root = document) {
    if (root.nodeType === TEXT_NODE) {
        translateTextNode(root);
        return;
    }
    if (root.nodeType === ELEMENT_NODE) translateElement(root);

    const walker = document.createTreeWalker(
        root,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    );
    let node = walker.nextNode();
    while (node) {
        if (node.nodeType === TEXT_NODE) translateTextNode(node);
        else translateElement(node);
        node = walker.nextNode();
    }
}

function registerParallelMarkup(source, translation) {
    const from = String(source ?? '').trim();
    const to = String(translation ?? '').trim();
    if (!from || !to) return;
    EXACT_TEXT[from] = to;

    const splitMarkup = (value) => value
        .split(/\s*(?:(?:<br\s*\/?\s*>){2,}|\n{2,})\s*/i)
        .map((part) => part.trim())
        .filter(Boolean);
    const fromParts = splitMarkup(from);
    const toParts = splitMarkup(to);
    if (fromParts.length > 1 && fromParts.length === toParts.length) {
        fromParts.forEach((part, index) => {
            EXACT_TEXT[part] = toParts[index];
        });
    }
}

function registerParallelCollection(sourceRows, translatedRows, fields, idField) {
    const source = Array.isArray(sourceRows) ? sourceRows : [];
    const translated = Array.isArray(translatedRows) ? translatedRows : [];
    if (fields === null) {
        source.forEach((value, index) => registerParallelMarkup(value, translated[index]));
        return;
    }

    const translatedById = idField
        ? new Map(translated.map((row) => [String(row?.[idField] || ''), row]))
        : null;
    source.forEach((row, index) => {
        const translatedRow = translatedById
            ? translatedById.get(String(row?.[idField] || ''))
            : translated[index];
        for (const field of fields) {
            registerParallelMarkup(row?.[field], translatedRow?.[field]);
        }
    });
}

async function loadContentTranslations(relativeUrl, fields, collections = []) {
    try {
        const response = await fetch(new URL(relativeUrl, document.baseURI));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        for (const entry of data.entries || []) {
            const source = entry?.source || {};
            const translation = entry?.translation || {};
            for (const field of fields) {
                registerParallelMarkup(source[field], translation[field]);
            }
            for (const collection of collections) {
                registerParallelCollection(
                    source[collection.name],
                    translation[collection.name],
                    collection.fields,
                    collection.idField,
                );
            }
        }
        return true;
    } catch (error) {
        console.warn(`Atlas zh-CN content translations could not be loaded (${relativeUrl}):`, error);
        return false;
    }
}

let dialogueTranslationsPromise = null;

function loadDialogueTranslations() {
    if (dialogueTranslationsPromise) return dialogueTranslationsPromise;
    document.documentElement.dataset.l10nDialogueReady = 'loading';
    dialogueTranslationsPromise = loadContentTranslations(
        'src/locales/zh-CN/content/dialogue.json',
        ['name', 'eraName'],
        [
            { name: 'tags', fields: null },
            { name: 'mapChoices', fields: null },
            { name: 'eventChoices', fields: null },
            { name: 'lines', fields: ['subtitles', 'disclaimer'], idField: 'id' },
            { name: 'paths', fields: ['label'], idField: 'id' },
        ],
    ).then((loaded) => {
        document.documentElement.dataset.l10nDialogueReady = loaded ? 'loaded' : 'failed';
        if (loaded) {
            document.documentElement.dataset.l10nContentReady = 'timeline-dialogue-profiles-phrases';
            applyTranslations(document.body);
        }
        return loaded;
    });
    return dialogueTranslationsPromise;
}

function maybeLoadDialogueTranslations(root) {
    if (dialogueTranslationsPromise || !root) return;
    const selector = [
        '.dialogue-theater-list-host',
        '.dialogue-theater-panel-embedded',
        '.event-slide--dialogue-theater',
        '[data-dialogue-theater-conversation-id]',
    ].join(',');
    const element = root.nodeType === ELEMENT_NODE ? root : null;
    const containsDialogue = element?.matches?.(selector) || root.querySelector?.(selector);
    if (containsDialogue) void loadDialogueTranslations();
}

async function loadInitialContentTranslations() {
    const results = await Promise.all([
        loadContentTranslations(
            'src/locales/zh-CN/content/timeline.json',
            [
                'name',
                'description',
                'cityDisplayName',
                'eraName',
                'previewBadgeFaction',
                'previewBadgeMainCharacter',
                'previewBadgeSecondaryCharacters',
            ],
            [
                { name: 'headlines', fields: null },
                { name: 'sources', fields: ['text'] },
                { name: 'secondaryCountryPlaces', fields: ['locationName', 'country', 'reasoning'] },
                { name: 'heroFilterPlaces', fields: ['locationName', 'country', 'reasoning'] },
                { name: 'factionFilterPlaces', fields: ['locationName', 'country', 'reasoning'] },
                { name: 'npcFilterPlaces', fields: ['locationName', 'country', 'reasoning'] },
            ],
        ),
        loadContentTranslations(
            'src/locales/zh-CN/content/profiles.json',
            ['description'],
            [
                { name: 'relevantLocations', fields: ['locationName', 'country', 'reasoning'] },
            ],
        ),
        loadContentTranslations(
            'src/locales/zh-CN/content/timeline-phrases.json',
            ['text'],
        ),
    ]);
    applyTranslations(document.body);
    document.documentElement.dataset.l10nContentReady = results.every(Boolean)
        ? 'timeline-profiles-phrases'
        : 'partial';
    maybeLoadDialogueTranslations(document.body);
}

function start() {
    document.documentElement.lang = 'zh-CN';
    applyTranslations(document.body);

    const observer = new MutationObserver((records) => {
        for (const record of records) {
            if (record.type === 'characterData') applyTranslations(record.target);
            if (record.type === 'attributes') applyTranslations(record.target);
            for (const node of record.addedNodes) {
                applyTranslations(node);
                maybeLoadDialogueTranslations(node);
            }
        }
    });
    observer.observe(document.body, {
        attributes: true,
        attributeFilter: TRANSLATABLE_ATTRIBUTES,
        characterData: true,
        childList: true,
        subtree: true,
    });
    document.documentElement.dataset.l10nReady = 'zh-CN';

    window.AtlasI18n = Object.freeze({
        locale: 'zh-CN',
        t: translatePattern,
        term: translateExact,
        apply: applyTranslations,
    });
    void loadInitialContentTranslations();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
    start();
}
