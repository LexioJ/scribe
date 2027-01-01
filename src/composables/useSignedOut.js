import { computed, onScopeDispose, watch } from 'vue'
import { generateUrl } from '@nextcloud/router'
import { debug } from '../utils/logger.js'
import { hold, isHeld, isOther, letPass, renewToken, SignedIn } from '../utils/session.js'

const LOOK_MS = 5000

/**
 * When a session has ended, a script of Nextcloud on every page empties the storage of the browser and goes to the login, also
 * in the middle of a recording. The browser lets a page refuse that (Navigation API). So the recording goes on, somebody signs
 * in in another tab, and everything can be stored again. Where the browser cannot do it, the copy on this device remains.
 *
 * Until the same person is back, session.js sends nothing at all.
 *
 * @param {() => boolean} isNeeded something would be lost
 * @param {() => void} onSignedOut
 * @param {() => void} onBack the same person is signed in again
 * @param {() => void} onLeft somebody else is signed in, and nothing here would be lost
 * @returns {{isSignedOut: import('vue').Ref<boolean>, isSomebodyElse: import('vue').Ref<boolean>}}
 */
export function useSignedOut(isNeeded, { onSignedOut = () => {}, onBack = () => {}, onLeft = () => {} } = {}) {
    let timer = null
    let isLooking = false
    let isOver = false

    function stay(event) {
        // Whoever goes there themselves, with a link or the back button, means it
        if (!event.cancelable || event.userInitiated || !isLogin(event.destination.url) || !isNeeded()) return
        event.preventDefault()
        if (!isHeld.value) hold()
    }
    async function look() {
        if (!isHeld.value || isLooking) return
        isLooking = true
        try {
            const who = await renewToken()
            isOther.value = who === SignedIn.OTHER
        } catch (err) {
            debug('Nobody has signed in yet', err?.message)
        } finally {
            isLooking = false
        }
    }
    watch([isHeld, isNeeded], ([is, needed], [was]) => {
        clearInterval(timer)
        // Whoever has found out that they are back: this look, or the next request
        if (!is && was && !isOver) onBack()
        if (!is) return
        if (!was) onSignedOut()
        if (!needed) return onLeft()
        timer = setInterval(look, LOOK_MS)
    }, { flush: 'sync' })

    const { navigation } = window
    navigation?.addEventListener?.('navigate', stay)
    // They come back from the other tab
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
    onScopeDispose(() => {
        isOver = true
        clearInterval(timer)
        letPass()
        navigation?.removeEventListener?.('navigate', stay)
        document.removeEventListener('visibilitychange', look)
        window.removeEventListener('focus', look)
    })
    return { isSignedOut: computed(() => isHeld.value), isSomebodyElse: computed(() => isOther.value) }
}

function isLogin(address) {
    const { origin, pathname } = new URL(address, window.location.href)
    // Both addresses work where a server leaves out index.php, whichever of them generateUrl() gives
    const plain = (path) => path.replace(/\/index\.php(?=\/)/, '')
    return origin === window.location.origin && plain(pathname) === plain(generateUrl('/login'))
}
