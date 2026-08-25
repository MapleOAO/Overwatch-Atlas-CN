/**
 * Build the `<img>` for a filter chip with a two-stage retry policy:
 *   1. Initial load fails  -> re-fetch with a fresh cache buster after 300ms
 *      (asset may have been mid-deploy; the browser cached the 404 response).
 *   2. Retry still fails   -> rebuild the URL using `%20` instead of `+` for
 *      spaces (some hosts encode spaces inconsistently between filter chips
 *      and the originals on disk).
 *   3. Both retries fail   -> hide the `<img>` and tint the chip background
 *      red so a missing asset is visible at a glance during dev.
 */

import { FILTER_IMAGE_PATHS, generateCacheBuster } from './filterImagePaths.js';
import { buildFactionFilterImagePath } from './factionImagePaths.js';

const RETRY_DELAY_SHORT_MS = 300;

function buildRetryUrl(type, filterKey, folder, cacheBuster) {
    if (type === 'music') {
        const iconName = filterKey.replace(/\.(mp3|wav|ogg)$/i, '');
        return `${FILTER_IMAGE_PATHS.MUSIC}/${encodeURIComponent(iconName)}.webp?v=${cacheBuster}`;
    }
    if (type === 'countries') {
        const raw = String(filterKey || '').startsWith('country:')
            ? String(filterKey).slice('country:'.length).trim()
            : String(filterKey || '').trim();
        const segs = raw.replace(/\.png$/i, '.webp').split('/').map(s => encodeURIComponent(s));
        return `${folder}/${segs.join('/')}?v=${cacheBuster}`;
    }
    if (type === 'factions') {
        const pathItem = { filename: filterKey };
        return `${buildFactionFilterImagePath(pathItem, folder)}?v=${cacheBuster}`;
    }
    /* heroes / npcs */
    return `${folder}/${encodeURIComponent(filterKey)}.webp?v=${cacheBuster}`;
}

function buildAltEncodedUrl(type, filterKey, folder, cacheBuster) {
    if (type === 'music') {
        const iconName = filterKey.replace(/\.(mp3|wav|ogg)$/i, '');
        return `${FILTER_IMAGE_PATHS.MUSIC}/${iconName.replace(/\s+/g, '%20')}.webp?v=${cacheBuster}`;
    }
    if (type === 'countries') {
        const raw = String(filterKey || '').startsWith('country:')
            ? String(filterKey).slice('country:'.length).trim()
            : String(filterKey || '').trim();
        const segs = raw.replace(/\.png$/i, '.webp').split('/').map(s => encodeURIComponent(s.replace(/\s+/g, '%20')));
        return `${folder}/${segs.join('/')}?v=${cacheBuster}`;
    }
    if (type === 'factions') {
        const pathItem = { filename: filterKey };
        const base = buildFactionFilterImagePath(pathItem, folder);
        return `${base.replace(/%20/g, '%20')}?v=${cacheBuster}`;
    }
    return `${folder}/${filterKey.replace(/\s+/g, '%20')}.webp?v=${cacheBuster}`;
}

function onFinalImageLoadFailure(img, type, filterKey, folder) {
    const altUrl = buildAltEncodedUrl(type, filterKey, folder, generateCacheBuster());
    if (img.src !== altUrl) {
        img.src = altUrl;
        return;
    }
    /* Final fallback: hide the image but flag the chip with a red tint so a
       missing asset is visible at a glance during dev. */
    img.style.display = 'none';
    if (img.parentElement) {
        img.parentElement.style.background = 'rgba(255, 0, 0, 0.3)';
    }
}

function attachErrorRetry(img, type, filterKey, folder) {
    img.onerror = () => {
        setTimeout(() => {
            img.src = buildRetryUrl(type, filterKey, folder, generateCacheBuster());
        }, RETRY_DELAY_SHORT_MS);

        img.addEventListener('error', () => {
            onFinalImageLoadFailure(img, type, filterKey, folder);
        }, { once: true });
    };
}

export function createFilterImageElement(imagePath, type, filterKey, folder) {
    const img = new Image();
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = filterKey;
    attachErrorRetry(img, type, filterKey, folder);
    // Keep the stable URL on the normal path so browsers can reuse cached
    // thumbnails. A cache buster is added only after a real load failure.
    img.src = imagePath;
    return img;
}
