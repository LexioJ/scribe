import { onScopeDispose, ref, watch } from 'vue'
import { isKeptPage, keepForOffline, wantOffline } from '../utils/offlineStart.js'
import { debug } from '../utils/logger.js'
import { renewToken, SignedIn } from '../utils/session.js'
import { useConnection } from './useConnection.js'

/** The page is there and everybody can work. Then the rest is loaded, without being in anybody's way. */
const AFTER_MS = 6000
const AGAIN_MS = 15_000
/** Less than PATIENCE_MS in offlineWorker.js */
const PAGE_MS = 8000

/**
 * Opening without a connection. A page with a connection keeps itself for that. One that was opened without looks until there
 * is a connection again. Then its request token gets a new one, and a new page takes its place where nobody loses anything.
 *
 * @param {object} options
 * @param {() => boolean} options.isBusy somebody records, and nothing else shall be loaded now
 * @param {(isSame: boolean) => boolean} options.isFree nobody is doing anything here. isSame: whoever is signed in recorded what still waits
 * @param {() => Promise} options.onBack what waits can be stored now
 * @returns {{isKept: boolean, isAway: import('vue').Ref<boolean>, isGateway: import('vue').Ref<boolean>}} isAway: opened without a
 *   connection, and there is none yet. isGateway: there is one, but the server is away
 */
export function useKeptPage({ isBusy, isFree, onBack }) {
    const isKept = isKeptPage()
    const isAway = ref(isKept)
    if (!isKept) {
        let timer = null
        const keep = () => {
            clearTimeout(timer)
            timer = setTimeout(() => {
                if (isBusy()) return // comes after the recording
                // A quiet moment. Not every browser can tell.
                const work = () => keepForOffline()
                window.requestIdleCallback ? window.requestIdleCallback(work, { timeout: AGAIN_MS }) : work()
            }, AFTER_MS)
        }
        keep()
        // Whoever records here may want to do it without a connection one day
        watch(isBusy, (is) => {
            if (is) return wantOffline()
            keep()
        })
        window.addEventListener('appinstalled', keep)
        onScopeDispose(() => {
            clearTimeout(timer)
            window.removeEventListener('appinstalled', keep)
        })
        return { isKept, isAway, isGateway: ref(false) }
    }

    const { isOnline, isGateway: isGatewayNow } = useConnection(() => isAway.value)
    // From the worker, until somebody has looked again
    const isGateway = ref(document.head.dataset.scribeGateway === 'true')
    watch(isGatewayNow, (is) => { isGateway.value = is })
    let timer = null
    let isTrying = false
    /** The connection may break off again at any moment, and during an update only some addresses answer: so it is tried until it has worked */
    async function comeBack() {
        clearTimeout(timer)
        if (isTrying) return
        isTrying = true
        let isSame
        try {
            const who = await renewToken()
            // A server that needs longer than the worker waits would only bring this old page again, and so on for ever
            const page = await fetch(window.location.pathname, { cache: 'no-store', signal: AbortSignal.timeout(PAGE_MS) })
            if (!page.ok) throw new Error(`${page.status} for the page`)
            // What cannot be stored yet is tried again elsewhere, see useLookAgain()
            isSame = who === SignedIn.SAME
            if (isSame) await onBack().catch(err => debug('Not everything is stored yet', err?.message))
        } catch (err) {
            debug('Not back yet', err?.message)
            timer = setTimeout(comeBack, AGAIN_MS)
            return
        } finally {
            isTrying = false
        }
        isAway.value = false
        // Not signed in any more, or somebody else is: a new page leads to the login. What waits here is safe.
        if (isFree(isSame)) reload()
        else watch(() => isFree(isSame), free => { if (free) reload() })
    }
    watch(isOnline, is => { if (is) comeBack(); else clearTimeout(timer) })
    onScopeDispose(() => clearTimeout(timer))
    return { isKept, isAway, isGateway }
}
const reload = () => window.location.reload()
