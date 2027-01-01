/** Speech recognition engines (must match PHP ProviderService) */
export const Provider = {
    TRANSFORMERS: 'transformers',
    WHISPERLIVEKIT: 'whisperlivekit',
    WEBSPEECH: 'webspeech',
}

/** Captions of a call in Talk. Only there, so no admin can choose them. */
export const TALK_CAPTIONS = 'talk-captions'

/**
 * The order as long as no administrator has chosen anything, and after whatever they have chosen. On a new server only the first one
 * works without any preparation. PHP does not know this order: it only tells what was chosen, or null.
 */
export const FALLBACK_ORDER = [Provider.WEBSPEECH, Provider.TRANSFORMERS, Provider.WHISPERLIVEKIT]

/** Honour the user's choice of where speech is processed */
function isAllowedPlace(provider, transcriptionMode) {
    const isServer = [Provider.WHISPERLIVEKIT, TALK_CAPTIONS].includes(provider)
    if (transcriptionMode === 'offline') return !isServer
    if (transcriptionMode === 'server') return isServer
    return true
}

/** Whoever wants speech recognized only on this device gets no more accurate text either, because its sound would go to a server */
export function improvesLive({ improvesTranscripts = false, transcriptionMode }) {
    return Boolean(improvesTranscripts) && transcriptionMode !== 'offline'
}

/**
 * All engines that may be used, best first.
 *
 * @param {string|null} chosen by the administrators, null if nobody has chosen
 * @param {{transcriptionMode?: string, hasBetter?: boolean, readsAlong?: boolean}} options hasBetter: the user
 *   has chosen the better recognition in this browser. It goes before the one of the browser, but not before a server the
 *   administrators prefer, which can tell the voices apart. Whoever reads along needs every word at once, not a better one later.
 */
export function engineOrder(chosen, { transcriptionMode = 'auto', hasBetter = false, readsAlong = false } = {}) {
    const first = hasBetter && !readsAlong ? [chosen === Provider.WHISPERLIVEKIT && chosen, Provider.TRANSFORMERS] : []
    return [...new Set([...first, chosen, ...FALLBACK_ORDER])]
        .filter(provider => FALLBACK_ORDER.includes(provider) && isAllowedPlace(provider, transcriptionMode))
}

/**
 * Where the text of a call can come from, best first. A server goes before the
 * browser, which is busy with the video already.
 *
 * @returns {string[]} empty if there is nothing, for example because the user only wants a server
 */
export function callEngines({ transcriptionMode, hasCaptions = false, hasServer = false, hasBrowserSpeech = false, hasModel = true, hasBetter = false }) {
    const all = [
        hasCaptions && TALK_CAPTIONS,
        hasServer && Provider.WHISPERLIVEKIT,
        hasBetter && Provider.TRANSFORMERS,
        hasBrowserSpeech && Provider.WEBSPEECH,
        hasModel && Provider.TRANSFORMERS,
    ].filter(provider => provider && isAllowedPlace(provider, transcriptionMode))
    return [...new Set(all)]
}

/**
 * Which engine a microphone recording will use, for display in the settings.
 *
 * @param {string|null} chosen by the administrators, null if nobody has chosen
 * @param {string} transcriptionMode auto | offline | server
 * @param {string[]} available engines that work in this browser and setup
 * @param {boolean} hasBetter
 * @returns {string|null}
 */
export function expectedEngine(chosen, transcriptionMode, available, hasBetter = false) {
    return engineOrder(chosen, { transcriptionMode, hasBetter }).find(provider => available.includes(provider)) ?? null
}
