/**
 * Fingerprint for the shipped story-timeline JSON bundle.
 * Injected into index.html at GitHub Pages build time; compared against localStorage
 * so deploys replace stale cached rows without waiting for module load.
 *
 * The stamp is `"<count>:<contentHash>"`. The hash covers the full events array, so
 * ANY content change (new rows, edits, reorders, source fixes) produces a new stamp —
 * not just a change in row count or the last event's name. This is what lets a deploy
 * override a stale browser cache reliably.
 */

import { buildContentBundleStamp } from '../../../../../shared/bundleStamp.mjs';

export const TIMELINE_BUNDLE_STAMP_KEY = 'timelineEventsBundleStamp';

/**
 * @param {unknown[]|null|undefined} events
 * @returns {string}
 */
export function buildTimelineBundleStamp(events) {
    return buildContentBundleStamp(events);
}

/**
 * @returns {string}
 */
export function readTimelineBundleStampFromMeta() {
    try {
        const meta = document.querySelector('meta[name="timeline-bundle-stamp"]');
        return meta ? String(meta.getAttribute('content') || '').trim() : '';
    } catch (_) {
        return '';
    }
}

/**
 * The stamp of the bundle the current localStorage cache was derived from.
 * @returns {string}
 */
export function readStoredTimelineBundleStamp() {
    try {
        return String(localStorage.getItem(TIMELINE_BUNDLE_STAMP_KEY) || '').trim();
    } catch (_) {
        return '';
    }
}

/**
 * @param {string} stamp
 */
export function writeTimelineBundleStamp(stamp) {
    if (!stamp) return;
    try {
        localStorage.setItem(TIMELINE_BUNDLE_STAMP_KEY, stamp);
    } catch (_) {}
}

export function clearTimelineBundleStamp() {
    try {
        localStorage.removeItem(TIMELINE_BUNDLE_STAMP_KEY);
    } catch (_) {}
}
