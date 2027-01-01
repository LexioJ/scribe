import { loadState } from '@nextcloud/initial-state'
import { isBetterReady } from './betterChoice.js'
import { asksFirst } from './browserPack.js'
import { engineOrder, Provider } from './engineChoice.js'
import { whyNoEngine } from './engineProblem.js'
import { needsPack } from './languagePack.js'
import { canCacheModels, findModel, isModelCached } from './modelCache.js'
import { checkWebSpeechAvailability, hearsTracks, mapToBcp47 } from './webSpeech.js'

/**
 * Whether it is certain that nothing can recognize this sound, without loading anything. So people get to know it before they
 * share a tab in front of everybody else in the meeting.
 *
 * @param {{source: 'microphone'|'tab'|'both', language: string}} choice
 * @returns {Promise<string|null>} why not, see engineProblemText(). null: it works, or nobody knows
 */
export async function findObstacle({ source, language }) {
    const { provider = null, transcriptionMode = 'auto', wsUrl = '' } = loadState('scribe', 'config', {})
    const order = engineOrder(provider, { transcriptionMode })
    if (order.includes(Provider.WHISPERLIVEKIT) && wsUrl.trim()) return null
    const reasons = { [Provider.WHISPERLIVEKIT]: 'no-server' }
    if (order.includes(Provider.WEBSPEECH)) {
        const canHear = source === 'microphone' || hearsTracks()
        const status = canHear && await checkWebSpeechAvailability(mapToBcp47(language))
        if (status === 'available' || needsPack(status)) return null
        reasons[Provider.WEBSPEECH] = canHear ? 'no-recognizer' : 'no-tracks'
    }
    if (order.includes(Provider.TRANSFORMERS)) {
        if (await findModel() !== 'missing') return null
        reasons[Provider.TRANSFORMERS] = 'no-model'
    }
    return whyNoEngine(reasons, { transcriptionMode })
}

/**
 * Whether something has to be loaded before the sound of a tab can be recognized. Then it is shared afterwards: the browser leads
 * people to the other tab, and there nobody sees that something is still missing here.
 *
 * @param {{language: string, readsAlong: boolean}} choice
 */
export async function loadsFirst({ language, readsAlong }) {
    const { provider = null, transcriptionMode = 'auto', wsUrl = '' } = loadState('scribe', 'config', {})
    const order = engineOrder(provider, { transcriptionMode, readsAlong, hasBetter: await isBetterReady(language) })
    for (const own of order) {
        if (own === Provider.WHISPERLIVEKIT && !wsUrl.trim()) continue
        if (own !== Provider.WEBSPEECH) break
        if (!hearsTracks()) continue
        const status = await checkWebSpeechAvailability(mapToBcp47(language))
        if (status === 'available') return false
        // Nobody waits for the question of a browser, if there is something else
        if (needsPack(status) && !asksFirst()) return true
    }
    return canCacheModels() && !await isModelCached().catch(() => true)
}

/** The user allows nothing but this device, although a server could recognize the sound */
export const refusesServer = () => {
    const { transcriptionMode, wsUrl = '' } = loadState('scribe', 'config', {})
    return transcriptionMode === 'offline' && wsUrl.trim() !== ''
}
