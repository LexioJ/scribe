import { loadState } from '@nextcloud/initial-state'
import { isBetterReady } from '../utils/betterChoice.js'
import { callEngines, Provider } from '../utils/engineChoice.js'
import { needsPack, wasInVain } from '../utils/languagePack.js'
import { findModel } from '../utils/modelCache.js'
import { checkWebSpeechAvailability, hearsTracks, mapToBcp47 } from '../utils/webSpeech.js'

/** Never one that would open the microphone instead */
async function canBrowserListen(language, chosen, isModelReady) {
    if (!('userAgentData' in navigator) || !hearsTracks()) return false
    const status = await checkWebSpeechAvailability(mapToBcp47(language))
    if (status === 'available') return true
    if (!needsPack(status)) return false
    // As in the app: the language pack is loaded when it is needed. Not if Whisper is there, and the administrators have
    // chosen it, or the pack did not come the last time, or somebody has said no.
    return !isModelReady || (chosen !== Provider.TRANSFORMERS && !wasInVain(mapToBcp47(language)))
}

const callConfig = () => loadState('core', 'capabilities', {}).spreed?.config?.call ?? {}

/** The admin of Talk decides this, for all calls */
export const isEncrypted = () => callConfig()['end-to-end-encryption'] === true

const hasCaptions = () => !isEncrypted() && callConfig()['live-transcription'] === true
/** For the settings: Scribe is only in calls from Talk 25 on, see TalkPageListener */
export const hasCalls = () => parseInt(loadState('core', 'capabilities', {}).spreed?.version, 10) >= 25
/** … and whether the voices of a call can go to a server */
export const mayCallsUseServer = (hasServer) => hasCalls() && !isEncrypted() && (hasCaptions() || Boolean(hasServer))

/**
 * Where the text of a call can come from in this language, best first.
 *
 * No server may hear an encrypted call. That includes one's own WhisperLiveKit,
 * although the browser could send it the decrypted sound.
 *
 * @param {string} language
 * @param {{transcriptionMode: string, wsUrl: string, provider: string|null}} config
 * @returns {Promise<string[]>}
 */
export async function findSources(language, { transcriptionMode, wsUrl, provider }) {
    const model = await findModel()
    return callEngines({
        hasModel: model !== 'missing',
        hasBetter: await isBetterReady(language),
        transcriptionMode,
        hasCaptions: hasCaptions(),
        hasServer: !isEncrypted() && Boolean(wsUrl),
        hasBrowserSpeech: await canBrowserListen(language, provider, model === 'ready'),
    })
}
