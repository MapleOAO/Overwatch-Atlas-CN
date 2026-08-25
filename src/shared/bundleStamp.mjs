/**
 * Builds a deterministic fingerprint for a JSON array shared by the browser
 * runtime and the static-site build.
 *
 * @param {unknown[]|null|undefined} items
 * @returns {string}
 */
export function buildContentBundleStamp(items) {
    if (!Array.isArray(items) || items.length === 0) return '';

    let serialized = '';
    try {
        serialized = JSON.stringify(items);
    } catch (_) {
        serialized = '';
    }
    if (!serialized) return '';

    let hash = 0x811c9dc5;
    for (let i = 0; i < serialized.length; i += 1) {
        hash ^= serialized.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }

    return `${items.length}:${hash.toString(16).padStart(8, '0')}`;
}
