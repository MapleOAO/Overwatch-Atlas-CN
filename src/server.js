/**
 * Node.js HTTP Server for Overwatch Atlas
 * Handles custom routes and serves static files
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { diffStoryArchivesVsCodex } = require('../scripts/server-bio-codex-sync.js');
const {
    absFromPublic,
    FILES,
    STORY_ARCHIVE_WRITE_FILES,
} = require('./data/registry.cjs');

const PORT = 8000;
const REPO_ROOT = path.resolve(__dirname, '..');
const LOG_REQUESTS = process.env.ATLAS_LOG_REQUESTS !== '0';
const requestMetrics = {
    startedAt: new Date().toISOString(),
    total: 0,
    byExtension: Object.create(null),
    byPath: Object.create(null),
};

function recordRequest(decodedPath) {
    const extension = path.extname(decodedPath).toLowerCase() || '(route)';
    requestMetrics.total += 1;
    requestMetrics.byExtension[extension] = (requestMetrics.byExtension[extension] || 0) + 1;
    requestMetrics.byPath[decodedPath] = (requestMetrics.byPath[decodedPath] || 0) + 1;
}

function getRequestMetrics() {
    const assetDirectories = Object.entries(requestMetrics.byPath).reduce((groups, [requestPath, count]) => {
        const segments = requestPath.split('/').filter(Boolean);
        const key = segments.slice(0, 5).join('/');
        groups[key] = (groups[key] || 0) + count;
        return groups;
    }, Object.create(null));

    return {
        startedAt: requestMetrics.startedAt,
        total: requestMetrics.total,
        byExtension: requestMetrics.byExtension,
        topDirectories: Object.entries(assetDirectories)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, 30)
            .map(([directory, count]) => ({ directory, count })),
        topPaths: Object.entries(requestMetrics.byPath)
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, 30)
            .map(([requestPath, count]) => ({ path: requestPath, count })),
    };
}

/**
 * True when candidate is repoRoot or a file/folder inside it (allows "..." in names).
 * @param {string} repoRoot
 * @param {string} candidate
 */
function isPathUnderRoot(repoRoot, candidate) {
    const rel = path.relative(repoRoot, candidate);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// MIME types
const mimeTypes = {
    '.html': 'text/html',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.glb': 'model/gltf-binary',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.eot': 'application/vnd.ms-fontobject'
};

function sendJson(res, code, data) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data, null, 2) + '\n');
}

function readJsonBody(req, res, cb) {
    let body = '';
    req.on('data', (chunk) => {
        body += chunk;
        // Basic size guard (10MB)
        if (body.length > 10 * 1024 * 1024) {
            sendJson(res, 413, { error: 'Payload too large' });
            req.destroy();
        }
    });
    req.on('end', () => {
        try {
            const parsed = body ? JSON.parse(body) : null;
            cb(parsed);
        } catch (e) {
            sendJson(res, 400, { error: 'Invalid JSON' });
        }
    });
}

function writeEventsJson(events, res) {
    if (!Array.isArray(events)) {
        sendJson(res, 400, { error: 'Expected { events: [...] } or an array' });
        return;
    }

    const outPath = absFromPublic(FILES.eventSystem.timelineEvents);
    const payload = { events };
    const json = JSON.stringify(payload, null, 2) + '\n';

    // Atomic write: temp then rename
    const tmpPath = outPath + '.tmp';
    try {
        fs.writeFileSync(tmpPath, json, 'utf8');
        fs.renameSync(tmpPath, outPath);
        sendJson(res, 200, { ok: true, eventsCount: events.length });
    } catch (e) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
        sendJson(res, 500, { ok: false, error: 'Write failed' });
    }
}

function writeStoryArchiveJson(body, res) {
    const archive = body && typeof body.archive === 'string' ? body.archive.trim() : '';
    const events = Array.isArray(body?.events) ? body.events : null;
    const fileName = STORY_ARCHIVE_WRITE_FILES[archive];
    if (!fileName || !events) {
        sendJson(res, 400, {
            error: 'Expected { archive: "heroes"|"factions"|"npcs"|"locations", events: [...] }',
        });
        return;
    }

    const outPath = path.join(__dirname, 'data', 'story-archive', fileName);
    const payload = { events };
    const json = JSON.stringify(payload, null, 2) + '\n';
    const tmpPath = outPath + '.tmp';
    try {
        fs.writeFileSync(tmpPath, json, 'utf8');
        fs.renameSync(tmpPath, outPath);
        sendJson(res, 200, { ok: true, archive, eventsCount: events.length });
    } catch (e) {
        try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch (_) {}
        sendJson(res, 500, { ok: false, error: 'Write failed' });
    }
}

function conversationRichness(row) {
    const pathCount = Array.isArray(row?.paths) ? row.paths.length : 0;
    const lineCount = Array.isArray(row?.lines) ? row.lines.length : 0;
    return pathCount * 1000 + lineCount;
}

function pickRicherConversation(a, b) {
    const scoreA = conversationRichness(a);
    const scoreB = conversationRichness(b);
    if (scoreB > scoreA) return b;
    if (scoreA > scoreB) return a;
    return b;
}

function mergeDialogueTheaterConversations(incoming, existing) {
    const existingById = new Map(existing.map((row) => [row.id, row]));
    const incomingIds = new Set();
    /** @type {typeof incoming} */
    const merged = incoming.map((row) => {
        incomingIds.add(row.id);
        const prev = existingById.get(row.id);
        return prev ? pickRicherConversation(prev, row) : row;
    });
    return merged;
}

function writeDialogueTheaterJson(body, res) {
    const conversations = Array.isArray(body?.conversations)
        ? body.conversations
        : Array.isArray(body)
            ? body
            : null;
    if (!conversations) {
        sendJson(res, 400, { error: 'Expected { conversations: [...] }' });
        return;
    }

    const outPath = absFromPublic(FILES.dialogueTheater.conversations);
    /** @type {typeof conversations} */
    let mergedConversations = conversations;
    /** @type {Record<string, unknown>} */
    let existingMeta = {};
    try {
        if (fs.existsSync(outPath)) {
            const onDisk = JSON.parse(fs.readFileSync(outPath, 'utf8'));
            const existing = Array.isArray(onDisk?.conversations) ? onDisk.conversations : [];
            if (existing.length > 0) {
                mergedConversations = mergeDialogueTheaterConversations(conversations, existing);
            }
            if (onDisk?._meta && typeof onDisk._meta === 'object') {
                existingMeta = onDisk._meta;
            }
        }
    } catch (e) {
        console.warn('[server] dialogue-theater merge read failed:', e?.message || e);
    }

    const bodyMeta = body?._meta && typeof body._meta === 'object' ? body._meta : {};
    const payload = {
        conversations: mergedConversations,
        _meta: { ...existingMeta, ...bodyMeta },
    };
    if (!Object.keys(payload._meta).length) {
        delete payload._meta;
    }
    const json = JSON.stringify(payload, null, 2) + '\n';
    const tmpPath = outPath + '.tmp';
    try {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(tmpPath, json, 'utf8');
        fs.renameSync(tmpPath, outPath);
        sendJson(res, 200, { ok: true, conversationsCount: mergedConversations.length });
    } catch (e) {
        try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch (_) {}
        sendJson(res, 500, { ok: false, error: 'Write failed' });
    }
}

const THEATER_ASSET_ROOT = path.join(__dirname, 'assets');
const THEATER_SCENE_DIR = path.join(THEATER_ASSET_ROOT, 'images', 'Theater', 'Scene');
const THEATER_RENDERS_DIR = path.join(THEATER_ASSET_ROOT, 'images', 'Theater', 'Renders');
const THEATER_VOICELINES_DIR = path.join(THEATER_ASSET_ROOT, 'audio', 'Theater', 'Voicelines');

const THEATER_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const THEATER_AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.webm']);

function listFilesInDir(dirPath, allowedExt) {
    try {
        return fs.readdirSync(dirPath, { withFileTypes: true })
            .filter((d) => d.isFile())
            .map((d) => d.name)
            .filter((name) => allowedExt.has(path.extname(name).toLowerCase()))
            .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    } catch (_) {
        return [];
    }
}

function scanDialogueTheaterAssets() {
    const scenes = listFilesInDir(THEATER_SCENE_DIR, THEATER_IMAGE_EXT);
    /** @type {Record<string, string[]>} */
    const renders = {};
    try {
        const heroDirs = fs.readdirSync(THEATER_RENDERS_DIR, { withFileTypes: true })
            .filter((d) => d.isDirectory());
        for (let i = 0; i < heroDirs.length; i += 1) {
            const hero = heroDirs[i].name;
            const files = listFilesInDir(path.join(THEATER_RENDERS_DIR, hero), THEATER_IMAGE_EXT);
            if (files.length > 0) renders[hero] = files;
        }
    } catch (_) {
        /* no renders root */
    }

    /** @type {string[]} */
    const voicelines = [];
    function walkVoicelines(dir, prefix) {
        let entries = [];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (_) {
            return;
        }
        for (let i = 0; i < entries.length; i += 1) {
            const entry = entries[i];
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walkVoicelines(full, rel);
            } else if (entry.isFile() && THEATER_AUDIO_EXT.has(path.extname(entry.name).toLowerCase())) {
                voicelines.push(rel.replace(/\\/g, '/'));
            }
        }
    }
    walkVoicelines(THEATER_VOICELINES_DIR, '');

    return { scenes, voicelines: voicelines.sort(), renders };
}

function writeCodexStateJson(body, res) {
    let nodes = null;
    let edges = [];
    if (Array.isArray(body)) {
        nodes = body;
    } else if (body && typeof body === 'object') {
        if (Array.isArray(body.nodes)) nodes = body.nodes;
        else if (Array.isArray(body.labels)) nodes = body.labels;
        if (Array.isArray(body.edges)) edges = body.edges;
    }
    if (!Array.isArray(nodes)) {
        sendJson(res, 400, { error: 'Expected { nodes: [...], edges?: [...] } or { labels: [...] }' });
        return;
    }

    const outPath = absFromPublic(FILES.connectionCodex.codexLabels);
    const connections = Array.isArray(body.connections) ? body.connections : [];
    const vOut = typeof body.v === 'number' && body.v >= 4 ? body.v : 5;
    const payload = { v: vOut, nodes, edges, connections };
    const json = JSON.stringify(payload, null, 2) + '\n';
    const tmpPath = outPath + '.tmp';
    try {
        fs.writeFileSync(tmpPath, json, 'utf8');
        fs.renameSync(tmpPath, outPath);
        sendJson(res, 200, {
            ok: true,
            nodesCount: nodes.length,
            edgesCount: edges.length,
            connectionsCount: connections.length,
        });
    } catch (e) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) {}
        sendJson(res, 500, { ok: false, error: 'Write failed' });
    }
}

const server = http.createServer((req, res) => {
    // Parse URL and decode it to handle spaces and special characters
    const requestUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let decodedPath = decodeURIComponent(requestUrl.pathname);

    if (decodedPath === '/api/dev-metrics' && req.method === 'GET') {
        sendJson(res, 200, getRequestMetrics());
        return;
    }

    recordRequest(decodedPath);
    if (LOG_REQUESTS) {
        console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${decodedPath}`);
    }
    
    // Handle custom routes
    // Local API: persist events to data/events.json (works only when running this server)
    if (decodedPath === '/api/events') {
        if (req.method === 'GET') {
            const p = absFromPublic(FILES.eventSystem.timelineEvents);
            try {
                const data = JSON.parse(fs.readFileSync(p, 'utf8'));
                const events = Array.isArray(data) ? data : (Array.isArray(data?.events) ? data.events : []);
                sendJson(res, 200, { events });
            } catch (e) {
                sendJson(res, 500, { error: 'Failed to read events.json' });
            }
            return;
        }

        if (req.method === 'POST' || req.method === 'PUT') {
            readJsonBody(req, res, (body) => {
                const events = Array.isArray(body) ? body : body?.events;
                writeEventsJson(events, res);
            });
            return;
        }

        sendJson(res, 405, { error: 'Method not allowed' });
        return;
    }

    if (decodedPath === '/api/story-archive') {
        if (req.method === 'POST' || req.method === 'PUT') {
            readJsonBody(req, res, (body) => {
                writeStoryArchiveJson(body, res);
            });
            return;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
    }

    if (decodedPath === '/api/dialogue-theater/assets') {
        if (req.method === 'GET') {
            sendJson(res, 200, scanDialogueTheaterAssets());
            return;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
    }

    if (decodedPath === '/api/dialogue-theater') {
        if (req.method === 'POST' || req.method === 'PUT') {
            readJsonBody(req, res, (body) => {
                writeDialogueTheaterJson(body, res);
            });
            return;
        }
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
    }

    if (decodedPath === '/api/codex/bio-sync-preview') {
        if (req.method === 'POST' || req.method === 'PUT') {
            readJsonBody(req, res, (body) => {
                try {
                    let nodes = null;
                    let edges = [];
                    if (Array.isArray(body)) {
                        nodes = body;
                    } else if (body && typeof body === 'object') {
                        if (Array.isArray(body.nodes)) nodes = body.nodes;
                        else if (Array.isArray(body.labels)) nodes = body.labels;
                        if (Array.isArray(body.edges)) edges = body.edges;
                    }
                    if (!Array.isArray(nodes)) {
                        sendJson(res, 400, { ok: false, error: 'Expected { nodes: [...], edges?: [...] }' });
                        return;
                    }
                    const dataDir = path.join(__dirname, 'data');
                    const out = diffStoryArchivesVsCodex(dataDir, nodes, edges);
                    sendJson(res, 200, out);
                } catch (e) {
                    sendJson(res, 500, {
                        ok: false,
                        error: e && e.message ? e.message : String(e),
                    });
                }
            });
            return;
        }

        sendJson(res, 405, { error: 'Method not allowed' });
        return;
    }

    if (decodedPath === '/api/codex') {
        if (req.method === 'GET') {
            const p = absFromPublic(FILES.connectionCodex.codexLabels);
            const legacyPath = path.join(__dirname, 'data', 'codex-labels.json');
            let readPath = p;
            try {
                if (!fs.existsSync(p) && fs.existsSync(legacyPath)) {
                    console.warn('[server] GET /api/codex: using legacy path', legacyPath);
                    readPath = legacyPath;
                }
                const data = JSON.parse(fs.readFileSync(readPath, 'utf8'));
                if (Array.isArray(data)) {
                    sendJson(res, 200, { v: 1, labels: data, nodes: data, edges: [] });
                    return;
                }
                const nodes = Array.isArray(data.nodes) ? data.nodes : (Array.isArray(data.labels) ? data.labels : []);
                const edges = Array.isArray(data.edges) ? data.edges : [];
                sendJson(res, 200, { v: data.v || 2, nodes, edges, labels: nodes });
            } catch (e) {
                console.error('[server] GET /api/codex: failed to read', readPath, e.message);
                sendJson(res, 500, { ok: false, error: 'Failed to read codex labels', path: readPath });
            }
            return;
        }

        if (req.method === 'POST' || req.method === 'PUT') {
            readJsonBody(req, res, (body) => {
                writeCodexStateJson(body, res);
            });
            return;
        }

        sendJson(res, 405, { error: 'Method not allowed' });
        return;
    }

    if (decodedPath === '/test' || decodedPath === '/test/') {
        serveFile(req, res, './test.html', 'text/html');
        return;
    }
    
    // Timeline app: single HTML entry (`index.html`). Legacy `/main*` URLs kept for bookmarks.
    if (
        decodedPath === '/' ||
        decodedPath === '/index' ||
        decodedPath === '/index.html' ||
        decodedPath === '/main' ||
        decodedPath === '/main/' ||
        decodedPath === '/main.html'
    ) {
        serveFile(req, res, './index.html', 'text/html');
        return;
    }

    // Legacy path compatibility: map old Event Images URLs to archive assets location
    // Requests like /Event%20Images/Foo.png → /src/assets/images/Archive/Events/Foo.png
    if (decodedPath.startsWith('/Event Images/')) {
        const rest = decodedPath.substring('/Event Images/'.length);
        decodedPath = '/src/assets/images/Archive/Events/' + rest;
    }

    // Old direct event image URLs (pre–Archive data layout)
    if (decodedPath.startsWith('/assets/images/events/')) {
        const rest = decodedPath.substring('/assets/images/events/'.length);
        decodedPath = '/src/assets/images/Archive/Events/' + rest;
    }

    // Legacy: root /assets/* now lives under /src/assets/*
    if (decodedPath.startsWith('/assets/')) {
        decodedPath = '/src' + decodedPath;
    }

    // Legacy URLs (older HTML / bookmarks)
    if (decodedPath === '/manifest.json') {
        decodedPath = '/src/data/platform/manifest.json';
    }
    if (decodedPath === '/script.js') {
        decodedPath = '/src/script.js';
    }

    // Legacy image paths (folder renames: Archive, Filters, Categories, patterns, favicon)
    if (decodedPath.startsWith('/src/assets/images/Archive data/')) {
        decodedPath = '/src/assets/images/Archive/' + decodedPath.slice('/src/assets/images/Archive data/'.length);
    }
    if (decodedPath.startsWith('/src/assets/images/data/')) {
        decodedPath = '/src/assets/images/Archive/Categories/' + decodedPath.slice('/src/assets/images/data/'.length);
    }
    if (decodedPath.startsWith('/src/assets/images/heroes/')) {
        decodedPath = '/src/assets/images/Filters/Heroes/' + decodedPath.slice('/src/assets/images/heroes/'.length);
    }
    if (decodedPath.startsWith('/src/assets/images/factions/')) {
        decodedPath = '/src/assets/images/Filters/Factions/' + decodedPath.slice('/src/assets/images/factions/'.length);
    }
    if (decodedPath.startsWith('/src/assets/images/npcs/')) {
        decodedPath = '/src/assets/images/Filters/NPCs/' + decodedPath.slice('/src/assets/images/npcs/'.length);
    }
    if (decodedPath.startsWith('/src/assets/images/flags/')) {
        decodedPath = '/src/assets/images/Filters/Flags/' + decodedPath.slice('/src/assets/images/flags/'.length);
    }
    if (decodedPath.startsWith('/src/assets/images/pattern/')) {
        decodedPath = '/src/assets/images/Background Pattern/' + decodedPath.slice('/src/assets/images/pattern/'.length);
    }
    if (decodedPath.startsWith('/src/assets/images/world/')) {
        decodedPath = '/src/assets/images/World View/' + decodedPath.slice('/src/assets/images/world/'.length);
    }
    // Legacy lowercase / mixed-case image folder names → Title Case on disk
    const imageFolderLegacyRewrites = [
        ['/src/assets/images/icons/', '/src/assets/images/Icons/'],
        ['/src/assets/images/maps/', '/src/assets/images/Maps/'],
        ['/src/assets/images/misc/', '/src/assets/images/Misc/'],
        ['/src/assets/images/music/', '/src/assets/images/Music/'],
        ['/src/assets/images/menu/', '/src/assets/images/Menu/'],
        ['/src/assets/images/menu hover/', '/src/assets/images/Menu Hover/'],
        ['/src/assets/images/Background pattern/', '/src/assets/images/Background Pattern/'],
        ['/src/assets/images/Archive/events/', '/src/assets/images/Archive/Events/'],
        ['/src/assets/images/Archive/NPCS/', '/src/assets/images/Archive/NPCs/'],
        ['/src/assets/images/Filters/heroes/', '/src/assets/images/Filters/Heroes/'],
        ['/src/assets/images/Filters/factions/', '/src/assets/images/Filters/Factions/'],
        ['/src/assets/images/Filters/npcs/', '/src/assets/images/Filters/NPCs/'],
        ['/src/assets/images/Filters/flags/', '/src/assets/images/Filters/Flags/'],
    ];
    for (const [from, to] of imageFolderLegacyRewrites) {
        if (decodedPath.startsWith(from)) {
            decodedPath = to + decodedPath.slice(from.length);
        }
    }
    if (decodedPath.startsWith('/src/assets/images/Archive/') && /\.png$/i.test(decodedPath)) {
        decodedPath = decodedPath.replace(/\.png$/i, '.webp');
    }
    if (decodedPath === '/src/assets/images/Icons/Icon.png') {
        decodedPath = '/src/assets/images/Website Logo.png';
    }

    // Legacy flat `maps/` layout → subfolders (Earth Textures for palette MAPs; Utility for normal map)
    if (
        decodedPath === '/src/assets/images/Maps/MAP Normal.png' ||
        decodedPath === '/src/assets/images/Maps/Earth Textures/MAP Normal.png' ||
        decodedPath === '/src/assets/images/Maps/Utility/MAP Normal.png' ||
        decodedPath === '/src/assets/images/Maps/Utility/MAP Normal.webp'
    ) {
        decodedPath = '/src/assets/images/Maps/Utility/MAP Normal.avif';
    } else if (decodedPath.startsWith('/src/assets/images/Maps/MAP ')) {
        decodedPath = '/src/assets/images/Maps/Earth Textures/MAP ' + decodedPath.slice('/src/assets/images/Maps/MAP '.length);
    }
    if (decodedPath === '/src/assets/images/Maps/Alpha.png') {
        decodedPath = '/src/assets/images/Maps/Utility/Alpha.webp';
    }
    if (decodedPath.startsWith('/src/assets/images/Maps/Cloud Map')) {
        decodedPath = '/src/assets/images/Maps/Cloud Textures/' + decodedPath.slice('/src/assets/images/Maps/'.length);
    }
    // Legacy flat `misc/` layout → Celestial Panels / UI / Website Icons
    const miscToCelestial = ['Moon.png', 'Mars.png', 'Orbit.png', 'Star.png'];
    for (const leaf of miscToCelestial) {
        if (decodedPath === `/src/assets/images/Misc/${leaf}`) {
            decodedPath = `/src/assets/images/Misc/Celestial Panels/${leaf}`;
            break;
        }
    }
    if (decodedPath === '/src/assets/images/Misc/Website.png' || decodedPath === '/src/assets/images/Misc/Website Crimson.png' || decodedPath === '/src/assets/images/Misc/Website Nulled.png') {
        const leaf = decodedPath.slice('/src/assets/images/Misc/'.length);
        decodedPath = '/src/assets/images/Misc/Website Icons/' + leaf;
    }
    const miscUiLeaves = [
        'Badge Underline.png',
        'Border.png',
        'Controller Border.png',
        'Cut Panel Border.png',
        'Dock Border.png',
        'Drag Border.png',
        'Mirrored Cut Panel Border.png',
        'Mirrored Middle Panel Border.png',
        'Mirrored Panel Border.png',
        'Panel Border.png',
    ];
    for (const leaf of miscUiLeaves) {
        if (decodedPath === `/src/assets/images/Misc/${leaf}`) {
            decodedPath = `/src/assets/images/Misc/UI/${leaf}`;
            break;
        }
    }
    if (decodedPath === '/src/assets/images/Misc/loading.gif') {
        decodedPath = '/src/assets/images/Misc/GIFs/loading.gif';
    }
    if (decodedPath === '/src/assets/images/Misc/loading asset.gif') {
        decodedPath = '/src/assets/images/Misc/GIFs/loading asset.gif';
    }

    const iconsRoot = '/src/assets/images/Icons/';
    if (decodedPath.startsWith(iconsRoot)) {
        if (decodedPath.startsWith(iconsRoot + 'Mode icons/')) {
            decodedPath = iconsRoot + 'Mode Icons/' + decodedPath.slice((iconsRoot + 'Mode icons/').length);
        }
        if (decodedPath === iconsRoot + 'Filter Icons/Image Display Icon.png') {
            decodedPath = iconsRoot + 'Utility Icons/Image Display Icon.png';
        }
        if (decodedPath === iconsRoot + 'Mode Icons/Music Icon.png') {
            decodedPath = iconsRoot + 'Music Icons/Music Icon.png';
        }
    }

    // Legacy flat `icons/` layout → category subfolders
    const iconLegacyToSubfolder = [
        ['Arrow Icon.png', 'Utility Icons'],
        ['Back Arrow.png', 'Utility Icons'],
        ['Double Arrow.png', 'Utility Icons'],
        ['Page Icon.png', 'Utility Icons'],
        ['Image Display Icon.png', 'Utility Icons'],
        ['Blue Palette Icon.png', 'Palette Icons'],
        ['Dark Palette Icon.png', 'Palette Icons'],
        ['Red Palette Icon.png', 'Palette Icons'],
        ['Purple Palette Icon.png', 'Palette Icons'],
        ['Playing Icon.png', 'Music Icons'],
        ['Pause Icon.png', 'Music Icons'],
        ['Play Icon.png', 'Music Icons'],
        ['Skip Icon.png', 'Music Icons'],
        ['Unmuted Icon.png', 'Music Icons'],
        ['Muted Icon.png', 'Music Icons'],
        ['Loop Icon.png', 'Music Icons'],
        ['Shuffle Icon.png', 'Music Icons'],
        ['Music Icon.png', 'Music Icons'],
        ['Filter Icon.png', 'Filter Icons'],
        ['Heroes Icon.png', 'Filter Icons'],
        ['Factions Icon.png', 'Filter Icons'],
        ['NPC Icon.png', 'Filter Icons'],
        ['Location Icon.png', 'Filter Icons'],
        ['Clear Filter Icon.png', 'Filter Icons'],
        ['Confirm Filter Icon.png', 'Filter Icons'],
        ['Empty Filter Icon.png', 'Filter Icons'],
        ['Rotation Icon.png', 'Worldview Icons'],
        ['Train Icon.png', 'Worldview Icons'],
        ['Weather Icon.png', 'Worldview Icons'],
        ['Lighting Icon.png', 'Worldview Icons'],
        ['Switch to Flat Icon.png', 'Worldview Icons'],
        ['Switch to Globe Icon.png', 'Worldview Icons'],
        ['Palette Icon.png', 'Mode Icons'],
        ['Timeline Icon.png', 'Mode Icons'],
        ['Codex Icon.png', 'Mode Icons'],
        ['Story Icon.png', 'Mode Icons'],
        ['Event Manager Icon.png', 'Mode Icons'],
        ['Home Button.png', 'Mode Icons'],
    ];
    const iconsLegacyPrefix = iconsRoot;
    if (decodedPath.startsWith(iconsLegacyPrefix)) {
        const iconsRest = decodedPath.slice(iconsLegacyPrefix.length);
        if (iconsRest.indexOf('/') === -1) {
            for (const [fileLeaf, sub] of iconLegacyToSubfolder) {
                if (iconsRest === fileLeaf) {
                    decodedPath = `${iconsLegacyPrefix}${sub}/${fileLeaf}`;
                    break;
                }
            }
        }
    }

    // Optimized runtime raster aliases keep old upstream/localStorage URLs
    // working while the checked-in browser assets use WebP.
    if (
        (decodedPath.startsWith('/src/assets/images/Filters/Flags/')
            || decodedPath.startsWith('/src/assets/images/Theater/Renders/'))
        && /\.png$/i.test(decodedPath)
    ) {
        decodedPath = decodedPath.replace(/\.png$/i, '.webp');
    }
    const optimizedRasterLegacyPaths = new Set([
        '/src/assets/images/Website Logo.png',
        '/src/assets/images/Maps/Utility/Alpha.png',
        '/src/assets/images/Maps/Cloud Textures/Cloud Map 5.jpg',
        '/src/assets/images/Misc/Celestial Panels/Moon.png',
        '/src/assets/images/Misc/Celestial Panels/Mars.png',
        '/src/assets/images/Misc/Celestial Panels/Orbit.png',
        '/src/assets/images/Misc/UI/Border.png',
        '/src/assets/images/Misc/Hacked.png',
        '/src/assets/images/Misc/Atlas News.png',
        '/src/assets/images/Misc/Website Icons/Website.png',
        '/src/assets/images/Misc/Website Icons/Website Crimson.png',
        '/src/assets/images/Misc/Website Icons/Website Nulled.png',
        '/src/assets/images/Icons/Mode Icons/Interactive Worldview.png',
        '/src/assets/images/Icons/Worldview Icons/Switch to Globe Icon.png',
        '/src/assets/images/Icons/Worldview Icons/Rotation Icon.png',
        '/src/assets/images/Icons/Worldview Icons/Train Icon.png',
        '/src/assets/images/Icons/Music Icons/Playing Icon.png',
        '/src/assets/images/Icons/Music Icons/Music Icon.png',
        '/src/assets/images/Icons/Eras Icons/The Fall of Overwatch.png',
        '/src/assets/images/Icons/Eras Icons/The World of Conflict.png',
        '/src/assets/images/Icons/Eras Icons/The Null Sector Invasion.png',
        '/src/assets/images/Icons/Eras Icons/The Reign of Talon.png',
    ]);
    if (optimizedRasterLegacyPaths.has(decodedPath)) {
        decodedPath = decodedPath.replace(/\.(?:png|jpg)$/i, '.webp');
    }
    if (decodedPath === '/src/assets/images/Misc/GIFs/loading.gif') {
        decodedPath = '/src/assets/images/Misc/GIFs/loading.webp';
    } else if (decodedPath === '/src/assets/images/Misc/GIFs/loading asset.gif') {
        decodedPath = '/src/assets/images/Misc/GIFs/loading asset.webp';
    }
    if (
        /^\/src\/assets\/audio\/(?:music|Themes|SFX)\//.test(decodedPath)
        && decodedPath.toLowerCase().endsWith('.mp3')
    ) {
        decodedPath = decodedPath.replace(/\.mp3$/i, '.ogg');
    }

    // Serve static files — resolve under repo root; allow "..." in filenames (not path traversal).
    const filePath = path.resolve(REPO_ROOT, decodedPath.replace(/^\//, ''));
    if (!isPathUnderRoot(REPO_ROOT, filePath)) {
        res.writeHead(403, { 'Content-Type': 'text/html' });
        res.end('<h1>403 - Forbidden</h1>', 'utf-8');
        return;
    }
    
    // Get file extension for MIME type
    const ext = path.extname(filePath).toLowerCase();
    const contentType = mimeTypes[ext] || 'application/octet-stream';
    
    serveFile(req, res, filePath, contentType);
});

function serveFile(req, res, filePath, contentType) {
    fs.stat(filePath, (err, stats) => {
        if (err) {
            if (err.code === 'ENOENT') {
                res.writeHead(404, { 'Content-Type': 'text/html' });
                res.end('<h1>404 - File Not Found</h1>', 'utf-8');
            } else {
                res.writeHead(500, { 'Content-Type': 'text/html' });
                res.end('<h1>500 - Internal Server Error</h1>', 'utf-8');
            }
            return;
        }
        if (!stats.isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/html' });
            res.end('<h1>404 - File Not Found</h1>', 'utf-8');
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        const etag = `W/"${stats.size.toString(16)}-${Math.trunc(stats.mtimeMs).toString(16)}"`;
        const headers = {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            'Last-Modified': stats.mtime.toUTCString(),
            'ETag': etag,
            'X-Content-Type-Options': 'nosniff',
        };
        const normalizedPath = filePath.split(path.sep).join('/');
        if (normalizedPath.includes('/_site/build/')) {
            headers['Cache-Control'] = 'public, max-age=31536000, immutable';
        } else if (ext === '.html' || ext === '.json' || ext === '.js' || ext === '.css') {
            headers['Cache-Control'] = 'no-cache';
        } else {
            headers['Cache-Control'] = 'public, max-age=3600, must-revalidate';
        }

        if (req.headers['if-none-match'] === etag) {
            res.writeHead(304, headers);
            res.end();
            return;
        }

        let start = 0;
        let end = stats.size - 1;
        let status = 200;
        const range = req.headers.range;
        if (range) {
            const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
            if (match) {
                if (match[1] === '' && match[2] !== '') {
                    const suffixLength = Number(match[2]);
                    start = Math.max(0, stats.size - suffixLength);
                } else {
                    start = Number(match[1]);
                    if (match[2] !== '') end = Number(match[2]);
                }
                end = Math.min(end, stats.size - 1);
            }
            if (!match || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end) {
                res.writeHead(416, { ...headers, 'Content-Range': `bytes */${stats.size}` });
                res.end();
                return;
            }
            status = 206;
            headers['Content-Range'] = `bytes ${start}-${end}/${stats.size}`;
        }

        headers['Content-Length'] = end - start + 1;
        res.writeHead(status, headers);
        if (req.method === 'HEAD') {
            res.end();
            return;
        }

        const stream = fs.createReadStream(filePath, { start, end });
        stream.on('error', (streamError) => {
            console.error('[server] static stream failed', filePath, streamError.message);
            res.destroy(streamError);
        });
        stream.pipe(res);
    });
}

server.listen(PORT, () => {
    console.log(`\n=== Overwatch Atlas Server ===`);
    console.log(`Server running at http://localhost:${PORT}/`);
    console.log(`\nAvailable routes:`);
    console.log(`  - http://localhost:${PORT}/            → index.html (default; /main* aliases same)`);
    console.log(`  - http://localhost:${PORT}/index.html → index.html`);
    console.log(`  - http://localhost:${PORT}/main.html → index.html (legacy)`);
    console.log(`  - http://localhost:${PORT}/test      → test.html`);
    console.log(`  - http://localhost:${PORT}/test.html → test.html`);
    console.log(`  - http://localhost:${PORT}/api/events → GET/POST events.json`);
    console.log(`  - http://localhost:${PORT}/api/story-archive → POST story-archive-*.json (Heroes/Factions/NPCs/Locations)`);
    console.log(`  - http://localhost:${PORT}/api/dialogue-theater → POST conversations.json`);
    console.log(`  - http://localhost:${PORT}/api/dialogue-theater/assets → GET theater asset catalog`);
    console.log(`  - http://localhost:${PORT}/api/codex → GET/POST codex-labels.json`);
    console.log(`  - http://localhost:${PORT}/api/dev-metrics → GET request counts for local performance checks`);
    console.log(`\nPress Ctrl+C to stop the server\n`);
});

