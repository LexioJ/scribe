const RETRY_MS = 3000
/** A context that stops again right away is not started again without a break */
const AT_ONCE_MS = 1000

/**
 * Browsers stop an audio context by themselves, Chrome after an error of the loudspeaker, and do not start it again. Whatever
 * is recorded through it is silent then. Scribe never stops one itself, only closes it.
 *
 * @param {AudioContext} context
 * @param {(isStopped: boolean) => void} tell it did not run again within some seconds, or does so now
 * @returns {() => void} ends it
 */
export function keepRunning(context, tell = () => {}) {
    let timer = null
    let isStopped = false
    let triedAt = -Infinity

    function start() {
        triedAt = Date.now()
        // Refused, or it never answers: then the next try follows
        Promise.resolve(context.resume()).catch(() => {})
    }
    function end() {
        clearInterval(timer)
        timer = null
    }
    function look() {
        if (context.state === 'closed') return end()
        if (context.state === 'running') {
            end()
            if (isStopped) tell(isStopped = false)
            return
        }
        timer ??= setInterval(() => {
            if (!isStopped) tell(isStopped = true)
            start()
        }, RETRY_MS)
        if (Date.now() - triedAt > AT_ONCE_MS) start()
    }
    context.addEventListener?.('statechange', look)
    return () => {
        end()
        context.removeEventListener?.('statechange', look)
    }
}
