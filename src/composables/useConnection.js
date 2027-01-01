import { onScopeDispose, ref, watch } from 'vue'
import { getRootUrl } from '@nextcloud/router'

const LOOK_MS = 20_000
/** As soon as something is wrong */
const LOOK_AGAIN_MS = 4000
const ANSWER_MS = 8000
const THERE = 'there'
const GATEWAY = 'gateway'
/** What a proxy says if there is no server behind it. During an update Nextcloud may say 503 as well, but status.php goes on answering in JSON. */
const GATEWAY_STATUS = [502, 503, 504]

/**
 * Whether the server can be reached at all. `navigator.onLine` only knows whether there is a network: in a hotel or a
 * train every address answers, with a page to sign in. A short gap is nothing to tell, so two looks have to fail.
 *
 * @param {() => boolean} isNeeded only then somebody looks, for example during a recording
 * @returns {{isOffline: import('vue').Ref<boolean>, isOnline: import('vue').Ref<boolean>, isGateway: import('vue').Ref<boolean>}} neither of
 *   the first two as long as nobody knows. isGateway: there is a connection, but something else answers that the server is away
 */
export function useConnection(isNeeded) {
    const isOffline = ref(false)
    const isOnline = ref(false)
    const isGateway = ref(false)
    let timer = null
    let misses = 0
    let round = 0

    async function look() {
        clearTimeout(timer)
        const own = ++round
        const answer = await ask()
        const isThere = answer === THERE
        // Asked again meanwhile, or nobody wants to know any more
        if (own !== round) return
        misses = isThere ? 0 : misses + 1
        isOffline.value = misses > 1
        isOnline.value = isThere
        isGateway.value = answer === GATEWAY
        timer = setTimeout(look, misses ? LOOK_AGAIN_MS : LOOK_MS)
    }
    function stop() {
        round++
        clearTimeout(timer)
        misses = 0
        isOffline.value = isOnline.value = isGateway.value = false
    }
    const lookNow = () => { if (isNeeded()) look() }

    watch(isNeeded, is => is ? look() : stop(), { immediate: true })
    window.addEventListener('online', lookNow)
    window.addEventListener('offline', lookNow)
    onScopeDispose(() => {
        stop()
        window.removeEventListener('online', lookNow)
        window.removeEventListener('offline', lookNow)
    })
    return { isOffline, isOnline, isGateway }
}

/** The smallest answer Nextcloud has, without a session. During an update it answers as well: the server is there, and Scribe waits for it elsewhere. */
async function ask() {
    let response
    try {
        response = await fetch(`${getRootUrl()}/status.php`, { cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(ANSWER_MS) })
        if ('installed' in await response.json()) return THERE
    } catch {
        // Nobody answers, or somebody else
    }
    return GATEWAY_STATUS.includes(response?.status) ? GATEWAY : null
}

/** Whether a request failed because nobody answered, and not because the server has refused it */
export const isWithoutAnswer = (err) => Boolean(err?.request || err?.code === 'ERR_NETWORK') && !err.response
