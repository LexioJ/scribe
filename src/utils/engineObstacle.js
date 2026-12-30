import { loadState } from '@nextcloud/initial-state'
import { engineOrder, Provider } from './engineChoice.js'
import { whyNoEngine } from './engineProblem.js'
import { needsPack } from './languagePack.js'
import { findModel } from './modelCache.js'
import { checkWebSpeechAvailability, mapToBcp47 } from './webSpeech.js'

/**
 * Whether it is certain that nothing can recognize this sound, without loading anything. So people get to know it before they
 * share a tab in front of everybody else in the meeting.
 *
 * @param {{source: 'microphone'|'tab'|'both', language: string}} choice
 * @returns {Promise<string|null>} why not, see engineProblemText(). null: it works, or nobody knows
 */
export async function findObstacle({ source, language }) {
    const { provider = null, transcriptionMode = 'auto', wsUrl = '' } = loadState('scribe', 'config', {})
    const order = engineOrder(provider, { transcriptionMode, source })
    if (order.includes(Provider.WHISPERLIVEKIT) && wsUrl.trim()) return null
    const reasons = { [Provider.WHISPERLIVEKIT]: 'no-server' }
    if (order.includes(Provider.WEBSPEECH)) {
        const status = await checkWebSpeechAvailability(mapToBcp47(language))
        if (status === 'available' || needsPack(status)) return null
        reasons[Provider.WEBSPEECH] = 'no-recognizer'
    }
    if (order.includes(Provider.TRANSFORMERS)) {
        if (await findModel() !== 'missing') return null
        reasons[Provider.TRANSFORMERS] = 'no-model'
    }
    return whyNoEngine(reasons, { transcriptionMode, source })
}

/** The user allows nothing but this device, although a server could recognize the sound */
export const refusesServer = () => {
    const { transcriptionMode, wsUrl = '' } = loadState('scribe', 'config', {})
    return transcriptionMode === 'offline' && wsUrl.trim() !== ''
}
