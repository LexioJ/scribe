/** Speech recognition engines (must match PHP ProviderService) */
export const Provider = {
    TRANSFORMERS: 'transformers',
    WHISPERLIVEKIT: 'whisperlivekit',
    WEBSPEECH: 'webspeech',
}

/** Captions of a call in Talk. Only there, so no admin can choose them. */
export const TALK_CAPTIONS = 'talk-captions'

/** Tried in this order after the engine the admin prefers */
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
 * Where the text of a call can come from, best first. A server goes before the
 * browser, which is busy with the video already.
 *
 * @returns {string[]} empty if the user only wants a server and there is none
 */
export function callEngines({ transcriptionMode, hasCaptions = false, hasServer = false, hasBrowserSpeech = false }) {
    return [
        hasCaptions && TALK_CAPTIONS,
        hasServer && Provider.WHISPERLIVEKIT,
        hasBrowserSpeech && Provider.WEBSPEECH,
        Provider.TRANSFORMERS,
    ].filter(provider => provider && isAllowedPlace(provider, transcriptionMode))
}

/**
 * Which engine a microphone recording will use, for display in the settings.
 *
 * @param {string} preferred engine chosen by the admin
 * @param {string} transcriptionMode auto | offline | server
 * @param {string[]} available engines that work in this browser and setup
 * @returns {string|null}
 */
export function expectedEngine(preferred, transcriptionMode, available) {
    return [preferred, ...FALLBACK_ORDER].find(provider => available.includes(provider)
        && isEngineAllowed(provider, { transcriptionMode, source: 'microphone' })) ?? null
}
