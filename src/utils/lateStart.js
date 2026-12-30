/** Whoever has pressed the button is still there, and so are those who have agreed */
const SOON_MS = 20_000

/**
 * The people present have agreed to a recording that begins now, not to one in ten minutes. So after a long wait nothing
 * begins by itself: somebody has to press a button once more. The same if the page was out of sight while the language
 * pack was loading.
 */
export function watchWait() {
    let from = Date.now()
    let hasWaitedForPack = false
    let wasHidden = document.hidden
    const look = () => { wasHidden ||= document.hidden }
    document.addEventListener('visibilitychange', look)
    return {
        /** Only then it counts whether the page is in sight: whoever shares a tab is taken there by the browser */
        waitForPack() { hasWaitedForPack = true },
        isTooLong: () => Date.now() - from > SOON_MS || (hasWaitedForPack && wasHidden),
        /** Somebody has pressed a button */
        startOver() {
            from = Date.now()
            wasHidden = document.hidden
        },
        end: () => document.removeEventListener('visibilitychange', look),
    }
}
