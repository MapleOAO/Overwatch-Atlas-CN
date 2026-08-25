/**
 * Load the heavy 3D runtime only when the user enters Worldview.
 *
 * The upstream page loaded two remote CDN scripts on every visit. Bundling the exact
 * r128 dependency gives domestic deployments a self-contained, cacheable chunk and
 * keeps Three.js out of the initial app-shell request graph.
 */

let runtimePromise = null;

export function ensureWorldviewVendorRuntime() {
    if (typeof window !== 'undefined' && window.THREE?.GLTFLoader) {
        return Promise.resolve(window.THREE);
    }
    if (runtimePromise) return runtimePromise;

    runtimePromise = Promise.all([
        import('three'),
        import('three/examples/jsm/loaders/GLTFLoader.js'),
    ]).then(([threeModule, loaderModule]) => {
        const runtime = {
            ...threeModule,
            GLTFLoader: loaderModule.GLTFLoader,
        };
        window.THREE = runtime;
        return runtime;
    }).catch((error) => {
        runtimePromise = null;
        throw error;
    });

    return runtimePromise;
}
