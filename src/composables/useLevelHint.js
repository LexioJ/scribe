import { ref, watch, onScopeDispose } from 'vue'

// Speech at a normal distance peaks well above this; the levels are 0..1
export const QUIET_LEVEL = 0.04
const QUIET_AFTER_MS = 10_000
/** Once somebody was heard, the microphone works, and silence is only a pause. Later it may still be unplugged. */
const PAUSE_MS = 60_000
/** A knock or a chair is over sooner. Whoever speaks is this long above the level within a moment, all syllables together. */
const VOICE_MS = 600
const MOMENT_MS = 3000
/** While sound arrives, the level changes more often than this. A last value that stays is no sound. */
const LONGEST_STEP_MS = 200

/**
 * Tells whether the recording has been almost silent for a while, which
 * usually means a wrong or distant microphone.
 *
 * @param {import('vue').Ref<number>} level - Current input level, 0..1
 * @param {import('vue').Ref<boolean>} isActive - Only judge while recording
 */
export function useLevelHint(level, isActive) {
    const isTooQuiet = ref(false)
    /** Somebody was heard at any time, also before a pause. Whoever begins a new recording sets it back. */
    const hasHeardVoice = ref(false)
    /** … and when for the last time, in milliseconds */
    const voiceAt = ref(0)
    let timer = null
    let wasHeard = false
    let loudSince = null
    let sounds = [] // { at, ms }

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
        loudSince = null
        sounds = []
        active ? wait() : stop()
    }, { immediate: true })

    watch(level, (value) => {
        if (!isActive.value) return
        const now = Date.now()
        const isLoud = value >= QUIET_LEVEL
        if (loudSince !== null) sounds.push({ at: now, ms: Math.min(now - loudSince, LONGEST_STEP_MS) })
        loudSince = isLoud ? now : null
        sounds = sounds.filter(({ at }) => at > now - MOMENT_MS)
        const isVoice = isLoud && sounds.reduce((sum, { ms }) => sum + ms, 0) >= VOICE_MS
        // Whoever has been heard may answer with a short word
        if (!isVoice && !(isLoud && wasHeard && !isTooQuiet.value)) return
        isTooQuiet.value = false
        wasHeard = hasHeardVoice.value = true
        voiceAt.value = now
        wait()
    })

    onScopeDispose(stop)
    return { isTooQuiet, hasHeardVoice, voiceAt }
}
