/**
 * Fetch `src/data/platform/manifest.json`, reorder its `heroes` / `factions` / `npcs`
 * lists by the Codex story archive. Chip DOM and images are deferred until
 * the filters panel is opened.
 *
 * `cache: no-cache` revalidates the manifest while still allowing a 304 and
 * browser reuse. The old random query plus `no-store` defeated caching.
 *
 * On failure (offline or 404) the panel still mounts — empty hero/faction
 * lists are passed through, and the user sees an empty filters tab rather
 * than a broken panel.
 */

import { applyStoryArchiveOrderFromNetwork } from './storyArchiveFilterOrder.js';

export async function loadFilterManifest(_createFilterButtons, updateFilterCounts, _preloadImages) {
    try {
        const response = await fetch('src/data/platform/manifest.json', { cache: 'no-cache' });
        const manifest = await response.json();

        let heroes = manifest.heroes ? [...manifest.heroes] : [];
        let npcs = manifest.npcs ? [...manifest.npcs] : [];
        let processedFactions = manifest.factions
            ? [...manifest.factions].map(f => ({ filename: f.filename, displayName: f.displayName }))
            : [];

        const ordered = await applyStoryArchiveOrderFromNetwork(heroes, processedFactions, npcs);
        heroes = ordered.heroes;
        processedFactions = ordered.factions;
        npcs = ordered.npcs;

        updateFilterCounts();

        return { heroes, factions: processedFactions, npcs };
    } catch (error) {
        console.error('Error loading manifest.json:', error);
        const heroes = [];
        const factions = [];
        return { heroes, factions, npcs: [] };
    }
}
