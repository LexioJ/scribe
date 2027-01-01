import { onScopeDispose, watch } from 'vue'
import { debug } from '../utils/logger.js'

/**
 * Keep the screen on as long as it is wanted. A dark screen is soon followed by a sleeping computer, and that hears nothing.
 * The browser takes this back whenever the page is out of sight, so it is asked again when somebody comes back.
 *
 * @param {() => boolean} isWanted
 */
export function useWakeLock(isWanted) {
    let lock = null
    let asking = null

    const isNeeded = () => isWanted() && document.visibilityState === 'visible'

    function update() {
        if (!isNeeded()) return release()
        if (lock || asking || !navigator.wakeLock) return
        asking = navigator.wakeLock.request('screen').then((own) => {
            lock = own
            own.addEventListener('release', () => { if (lock === own) lock = null })
        }, err => debug('The screen may go dark', err?.message)).finally(() => {
            asking = null
            // Paused or finished while the browser was asked
            if (!isNeeded()) release()
        })
    }
    function release() {
        const own = lock
        lock = null
        own?.release().catch(() => {})
    }

    const stop = watch(isWanted, update, { immediate: true, flush: 'sync' })
    document.addEventListener('visibilitychange', update)
    onScopeDispose(() => {
        stop()
        document.removeEventListener('visibilitychange', update)
        release()
    })
}
