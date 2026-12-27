import { loadState } from '@nextcloud/initial-state'
import { callEngines, Provider } from '../utils/engineChoice.js'
import { checkWebSpeechAvailability, mapToBcp47 } from '../utils/webSpeech.js'

/** Chrome can recognize any sound; other browsers only listen to the microphone */
async function canBrowserListen(language, preferredProvider) {
    if (!('userAgentData' in navigator)) return false
    const status = await checkWebSpeechAvailability(mapToBcp47(language))
    if (status === 'available') return true
    // As in the app: only load a language pack if the admin wants this engine
    return ['downloadable', 'downloading'].includes(status) && preferredProvider === Provider.WEBSPEECH
}

const callConfig = () => loadState('core', 'capabilities', {}).spreed?.config?.call ?? {}

/** The admin of Talk decides this, for all calls */
export const isEncrypted = () => callConfig()['end-to-end-encryption'] === true

/**
 * Where the text of a call can come from in this language, best first.
 *
 * No server may hear an encrypted call. That includes one's own WhisperLiveKit,
 * although the browser could send it the decrypted sound.
 *
 * @param {string} language
 * @param {{transcriptionMode: string, wsUrl: string, provider: string}} config
 * @returns {Promise<string[]>}
 */
export async function findSources(language, { transcriptionMode, wsUrl, provider }) {
    return callEngines({
        transcriptionMode,
        hasCaptions: !isEncrypted() && callConfig()['live-transcription'] === true,
        hasServer: !isEncrypted() && Boolean(wsUrl),
        hasBrowserSpeech: await canBrowserListen(language, provider),
    })
}
