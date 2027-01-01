/**
 * Helpers for the on-device Web Speech API (W3C draft, Chrome stable).
 *
 * Availability is intentionally NOT cached: Chrome has disabled the
 * on-device path via server-side field trial without a browser update
 * (crbug 444393111), so every session must re-check.
 */

const LANG_MAP = {
    en: 'en-US',
    de: 'de-DE',
    fr: 'fr-FR',
    es: 'es-ES',
    it: 'it-IT',
    pt: 'pt-PT',
    nl: 'nl-NL',
    pl: 'pl-PL',
    ja: 'ja-JP',
    ko: 'ko-KR',
    zh: 'zh-CN',
    ru: 'ru-RU',
    ar: 'ar-SA',
    hi: 'hi-IN',
}

export function getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

/**
 * Map Scribe's short language codes ('de', 'en') to BCP-47 tags. Talk writes
 * regions with an underscore ('pt_BR').
 */
export function mapToBcp47(lang) {
    if (typeof lang === 'string' && /[-_]/.test(lang)) {
        return lang.replace('_', '-')
    }
    return LANG_MAP[lang] || 'en-US'
}

let knowsTracks = null
/**
 * Whether the recognizer listens to a sound it is given. One that does not would open the microphone instead, without a word, and a
 * recording of a tab would write down the room. Chrome can do it since 135, but Google can switch it off from afar, and then
 * nothing else tells it. So this is a try that opens nothing: a track that has ended is refused at once by whoever knows
 * tracks. All others fail because of the language, before they listen.
 */
export function hearsTracks() {
    const Ctor = getSpeechRecognitionCtor()
    if (typeof Ctor?.available !== 'function') return false
    return knowsTracks ??= tryTrack(Ctor)
}
function tryTrack(Ctor) {
    let context
    try {
        context = new AudioContext()
        const [track] = context.createMediaStreamDestination().stream.getAudioTracks()
        track.stop()
        const recognition = new Ctor()
        recognition.processLocally = true
        recognition.lang = 'zxx' // “no language”
        try {
            recognition.start(track)
        } catch (err) {
            return err?.name === 'InvalidStateError'
        }
        recognition.abort()
        return false
    } catch {
        return false
    } finally {
        context?.close?.()?.catch?.(() => {})
    }
}

/** It could load a language, if somebody allows it. Asks nobody, unlike the look below. */
export const canLoadLanguages = () => typeof getSpeechRecognitionCtor()?.install === 'function'

/** It only looks. A browser that does not answer this cannot be used. */
const STATUS_TIMEOUT_MS = 5000

/**
 * Check on-device availability for a language.
 * Returns 'available' | 'downloadable' | 'downloading' | 'unavailable'.
 */
export async function checkWebSpeechAvailability(bcp47Lang) {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor || typeof Ctor.available !== 'function') {
        return 'unavailable'
    }
    let timer
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('unavailable'), STATUS_TIMEOUT_MS) })
    try {
        return await Promise.race([Ctor.available({ langs: [bcp47Lang], processLocally: true }), timeout])
    } catch (e) {
        return 'unavailable'
    } finally {
        clearTimeout(timer)
    }
}

// Then another engine takes over instead of letting the user wait
const INSTALL_TIMEOUT_MS = 45_000

/**
 * Trigger the browser-managed language pack download (Chrome 100 to 150 MB, Firefox up to 785).
 * Resolves true on success. Browsers may take very long to answer: Firefox asks the
 * user first, and says nothing until all of it is there. The download goes on in the background, so the next recording can use it.
 *
 * @returns {Promise<boolean|null>} null: an error, so nobody was asked. Firefox refuses without a fresh click, for example.
 */
export async function installWebSpeechLanguage(bcp47Lang, timeoutMs = INSTALL_TIMEOUT_MS) {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor || typeof Ctor.install !== 'function') {
        return false
    }
    let timer
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs) })
    try {
        return await Promise.race([Ctor.install({ langs: [bcp47Lang], processLocally: true }), timeout])
    } catch (e) {
        return null
    } finally {
        clearTimeout(timer)
    }
}
