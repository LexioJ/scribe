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

export function isEngineAllowed(provider, { transcriptionMode, source }) {
    // The browser's recognizer only ever listens to the microphone
    if (provider === Provider.WEBSPEECH && source !== 'microphone') return false
    return isAllowedPlace(provider, transcriptionMode)
}

/**
 * All engines that may be used, best first.
 *
 * @param {string|null} chosen by the administrators, null if nobody has chosen
 * @param {{transcriptionMode?: string, source?: string}} options
 */
export function engineOrder(chosen, { transcriptionMode = 'auto', source = 'microphone' } = {}) {
    return [...new Set([chosen, ...FALLBACK_ORDER])]
        .filter(provider => FALLBACK_ORDER.includes(provider) && isEngineAllowed(provider, { transcriptionMode, source }))
}

/**
 * Where the text of a call can come from, best first. A server goes before the
 * browser, which is busy with the video already.
 *
 * @returns {string[]} empty if there is nothing, for example because the user only wants a server
 */
export function callEngines({ transcriptionMode, hasCaptions = false, hasServer = false, hasBrowserSpeech = false, hasModel = true }) {
    return [
        hasCaptions && TALK_CAPTIONS,
        hasServer && Provider.WHISPERLIVEKIT,
        hasBrowserSpeech && Provider.WEBSPEECH,
        hasModel && Provider.TRANSFORMERS,
    ].filter(provider => provider && isAllowedPlace(provider, transcriptionMode))
}

/**
 * Which engine a microphone recording will use, for display in the settings.
 *
 * @param {string|null} chosen by the administrators, null if nobody has chosen
 * @param {string} transcriptionMode auto | offline | server
 * @param {string[]} available engines that work in this browser and setup
 * @returns {string|null}
 */
export function expectedEngine(chosen, transcriptionMode, available) {
    return engineOrder(chosen, { transcriptionMode }).find(provider => available.includes(provider)) ?? null
}
