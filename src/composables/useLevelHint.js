import { ref, watch, onScopeDispose } from 'vue'

// Speech at a normal distance peaks well above this; the levels are 0..1
export const QUIET_LEVEL = 0.04
const QUIET_AFTER_MS = 10_000
/** Once somebody was heard, the microphone works, and silence is only a pause. Later it may still be unplugged. */
const PAUSE_MS = 60_000

/**
 * Tells whether the recording has been almost silent for a while, which
 * usually means a wrong or distant microphone.
 *
 * @param {import('vue').Ref<number>} level - Current input level, 0..1
 * @param {import('vue').Ref<boolean>} isActive - Only judge while recording
 */
export function useLevelHint(level, isActive) {
    const isTooQuiet = ref(false)
    let timer = null
    let wasHeard = false

    function stop() {
        clearTimeout(timer)
        timer = null
    }

    function wait() {
        stop()
        timer = setTimeout(() => { isTooQuiet.value = true }, wasHeard ? PAUSE_MS : QUIET_AFTER_MS)
    }

    watch(isActive, (active) => {
        isTooQuiet.value = false
        wasHeard = false
        active ? wait() : stop()
    }, { immediate: true })

    watch(level, (value) => {
        if (isActive.value && value >= QUIET_LEVEL) {
            isTooQuiet.value = false
            wasHeard = true
            wait()
        }
    })

    onScopeDispose(stop)
    return { isTooQuiet }
}
