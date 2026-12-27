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

/**
 * Check on-device availability for a language.
 * Returns 'available' | 'downloadable' | 'downloading' | 'unavailable'.
 */
export async function checkWebSpeechAvailability(bcp47Lang) {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor || typeof Ctor.available !== 'function') {
        return 'unavailable'
    }
    try {
        return await Ctor.available({ langs: [bcp47Lang], processLocally: true })
    } catch (e) {
        return 'unavailable'
    }
}

// Then another engine takes over instead of letting the user wait
const INSTALL_TIMEOUT_MS = 45_000

/**
 * Trigger the browser-managed language pack download (~60 MB SODA).
 * Resolves true on success. Browsers may never answer (Firefox 160); the
 * download goes on in the background, so the next recording can use it.
 */
export async function installWebSpeechLanguage(bcp47Lang) {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor || typeof Ctor.install !== 'function') {
        return false
    }
    let timer
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), INSTALL_TIMEOUT_MS) })
    try {
        return await Promise.race([Ctor.install({ langs: [bcp47Lang], processLocally: true }), timeout])
    } catch (e) {
        return false
    } finally {
        clearTimeout(timer)
    }
}
