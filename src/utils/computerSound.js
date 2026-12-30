/**
 * Whether the browser can share the sound of the whole computer together with the screen, for meetings in an app.
 *
 * Chrome, Edge, Brave and others with the same engine on Windows, and on macOS from 14.2 on. Not on Linux.
 */
const MIN_CHROMIUM = 142
const MIN_MACOS = [14, 2]

/**
 * Whether the browser can share any sound, at least that of a tab. Firefox and Safari know getDisplayMedia(), but only
 * for the picture. This option is about nothing else than shared sound, so whoever knows it has some (Chrome from 109 on).
 */
export const canShareSound = (devices = navigator.mediaDevices) => typeof devices?.getDisplayMedia === 'function'
    && devices.getSupportedConstraints?.().suppressLocalAudioPlayback === true

/** Its dialog has other words in every browser. We only know those of Google Chrome. */
export const isGoogleChrome = (agent = navigator.userAgentData) => Boolean(agent?.brands?.some(({ brand }) => brand === 'Google Chrome'))

/** @returns {Promise<'macOS'|'Windows'|null>} */
export async function computerSoundOn(agent = navigator.userAgentData) {
    const engine = agent?.brands?.find(({ brand }) => brand === 'Chromium')
    if (!engine || Number(engine.version) < MIN_CHROMIUM || agent.mobile) return null
    if (agent.platform === 'Windows') return 'Windows'
    if (agent.platform !== 'macOS') return null
    try {
        const { platformVersion } = await agent.getHighEntropyValues(['platformVersion'])
        const [major, minor = 0] = platformVersion.split('.').map(Number)
        return major > MIN_MACOS[0] || (major === MIN_MACOS[0] && minor >= MIN_MACOS[1]) ? 'macOS' : null
    } catch {
        return null
    }
}
