/**
 * createBackgroundMusicElement — mounts the persistent `<audio id="backgroundMusic">`
 * element that drives all music playback. Mounted once at boot by `MusicLoaders.loadMusic`.
 */

/**
 * @returns {HTMLAudioElement}
 */
export function createBackgroundMusicElement() {
    const audio = document.createElement('audio');
    audio.id = 'backgroundMusic';
    // Only the selected track should consume bandwidth. `auto` may fetch a
    // complete song before the user has chosen to play it.
    audio.preload = 'metadata';
    audio.loop = true;
    document.body.appendChild(audio);
    return audio;
}
