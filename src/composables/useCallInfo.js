import { ref, shallowRef } from 'vue'
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from '../utils/logger.js'

const TIMEOUT_MS = 5000

/** What the browser cannot find out about a call by itself */
export function useCallInfo(token) {
    const hasAi = ref(false)
    const summaryBot = ref(null) // name of the Call Summary Bot if it listens here
    const transcript = shallowRef(null) // of somebody else: { id, by, canJoin }
    const isKnown = ref(false) // the server has answered, or will not

    async function ask() {
        try {
            const { data } = await axios.get(generateUrl('/apps/scribe/api/talk/{token}', { token }), { timeout: TIMEOUT_MS })
            hasAi.value = data.hasAi
            summaryBot.value = data.summaryBot
            transcript.value = data.transcript ?? null
        } catch (err) {
            warn('Could not find out about AI, bots and other transcripts', err)
        }
        isKnown.value = true
    }

    return { hasAi, summaryBot, transcript, isKnown, ask }
}
