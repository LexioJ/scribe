import { computed, shallowReactive } from 'vue'

/** A short gap is no news */
const PATIENCE_MS = 10_000
/** Whoever waits for an answer for longer than that */
const waiting = shallowReactive(new Set())

/** The server has not answered for a while, and Scribe goes on asking. One for the page: all tasks of the AI need the same server. */
export const isUnreachable = computed(() => waiting.size > 0)

/**
 * @param {AbortSignal} signal nobody waits any more
 * @returns {() => void} call it once there is an answer, or if nobody asks any more
 */
export function waitForAnswer(signal) {
    const own = Symbol('waiting')
    const timer = setTimeout(() => waiting.add(own), PATIENCE_MS)
    const end = () => {
        clearTimeout(timer)
        waiting.delete(own)
        signal.removeEventListener('abort', end)
    }
    signal.addEventListener('abort', end)
    return end
}
