import { watch } from 'vue'

/** As long as something is not stored, look again after this time, and then always after twice as long: many may wait for the same server */
const LOOK_AGAIN_MS = 15_000
const LOOK_SELDOM_MS = 5 * 60_000
/** For what may wait for weeks */
export const LOOK_RARELY_MS = 60 * 60_000

/**
 * The connection may come back, and then Text stores everything by itself. Not while nobody sees the page.
 *
 * @param {() => boolean} isWaiting whether something is not stored
 * @param {() => Promise} look never rejects
 * @param {number} options.seldomMs the longest pause. With a longer one than usual, whoever comes back to the page does not start
 *   from the beginning, but the next look comes soon if the last one was more than five minutes ago.
 */
export function useLookAgain(isWaiting, look, { seldomMs = LOOK_SELDOM_MS } = {}) {
    watch(isWaiting, (is, before, onCleanup) => {
        if (!is) return
        let timer = null
        let pause = LOOK_AGAIN_MS
        let isOver = false
        let lookedAt = Date.now()
        const goOn = (wait = pause) => {
            clearTimeout(timer)
            if (isOver || document.hidden) return
            timer = setTimeout(async () => {
                pause = Math.min(pause * 2, seldomMs)
                await look()
                lookedAt = Date.now()
                goOn()
            }, wait)
        }
        const comeBack = () => {
            if (seldomMs > LOOK_SELDOM_MS) return goOn(Math.min(pause, Math.max(LOOK_AGAIN_MS, LOOK_SELDOM_MS - Math.abs(Date.now() - lookedAt))))
            pause = LOOK_AGAIN_MS
            goOn()
        }
        document.addEventListener('visibilitychange', comeBack)
        onCleanup(() => {
            isOver = true
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', comeBack)
        })
        goOn()
    })
}
