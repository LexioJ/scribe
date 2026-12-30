import { watch } from 'vue'

/** As long as something is not stored, look again after this time, and then always after twice as long: many may wait for the same server */
const LOOK_AGAIN_MS = 15_000
const LOOK_SELDOM_MS = 5 * 60_000

/**
 * The connection may come back, and then Text stores everything by itself. Not while nobody sees the page.
 *
 * @param {() => boolean} isWaiting whether something is not stored
 * @param {() => Promise} look never rejects
 */
export function useLookAgain(isWaiting, look) {
    watch(isWaiting, (is, before, onCleanup) => {
        if (!is) return
        let timer = null
        let pause = LOOK_AGAIN_MS
        let isOver = false
        const goOn = () => {
            clearTimeout(timer)
            if (isOver || document.hidden) return
            timer = setTimeout(async () => {
                pause = Math.min(pause * 2, LOOK_SELDOM_MS)
                await look()
                goOn()
            }, pause)
        }
        const comeBack = () => {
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
