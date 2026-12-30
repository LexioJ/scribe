import { ref, watch } from 'vue'

/** The empty bar, in decibels below the loudest possible sound */
const SILENCE_DB = -60
/** The louder parts of speech at a normal distance lie clearly above this */
export const QUIET_DB = -38
/** From here on the tops of the sound are cut off, and words get lost */
const CLIPPED = 0.985
/** A single bang, like a cup on the table, says nothing about the voice */
const CLIPPED_FRAMES = 3

/** Speech stands out that much from the noise of the room */
const ABOVE_NOISE_DB = 9
/** Whoever speaks fills at least this part of the time. A keyboard or a chair does not. */
const SPEECH_SHARE = 0.3
const LOOK_BACK_MS = 3000
const NOISE_MS = 12_000
const MIN_FRAMES = 20
/** The word beside the meter must not flicker */
const HOLD_MS = 1500

export const toDecibels = (amplitude) => 20 * Math.log10(Math.max(amplitude, 1e-5))
/** 0..1, for the length of the bar */
export const toShare = (db) => Math.min(1, Math.max(0, 1 - db / SILENCE_DB))

/**
 * Tells how well the microphone hears somebody: 'quiet', 'good' or 'loud'.
 *
 * It only judges speech. In a pause the last answer stays, because silence is not "too quiet".
 */
export function createJudge() {
    let frames = [] // { at, db, isClipped }
    let verdict = null
    let candidate = null
    let since = 0

    function judge(now) {
        const latest = frames.filter(({ at }) => at > now - LOOK_BACK_MS)
        if (latest.length < MIN_FRAMES) return null
        if (latest.filter(({ isClipped }) => isClipped).length >= CLIPPED_FRAMES) return 'loud'
        const levels = frames.map(({ db }) => db).sort((a, b) => a - b)
        const noise = levels[Math.floor(levels.length * 0.1)]
        const spoken = latest.map(({ db }) => db).filter(db => db > Math.max(noise + ABOVE_NOISE_DB, SILENCE_DB)).sort((a, b) => a - b)
        if (spoken.length < latest.length * SPEECH_SHARE) return null
        return spoken[Math.floor(spoken.length * 0.75)] < QUIET_DB ? 'quiet' : 'good'
    }

    /**
     * @param {number} rms average loudness of the last moment, 0..1
     * @param {number} peak its highest point, 0..1
     * @param {number} now in milliseconds
     */
    return function add(rms, peak, now) {
        frames = frames.filter(({ at }) => at > now - NOISE_MS)
        frames.push({ at: now, db: toDecibels(rms), isClipped: peak >= CLIPPED })
        const found = judge(now)
        if (found === null || found === verdict) {
            candidate = null
        } else if (found !== candidate) {
            candidate = found
            since = now
        }
        // The first answer comes at once: people look there to see whether it works
        if (candidate && (verdict === null || now - since >= HOLD_MS)) {
            verdict = candidate
            candidate = null
        }
        return verdict
    }
}

const FRAME_MS = 50

/** @param {import('vue').Ref<boolean>} isActive a new recording begins anew */
export function useMicMeter(isActive) {
    const loudness = ref(0)
    const verdict = ref(null)
    let judge = createJudge()
    let last = -Infinity
    let highest = 0

    function forget() {
        loudness.value = 0
        verdict.value = null
        judge = createJudge()
        highest = 0
    }
    watch(isActive, forget, { flush: 'sync' })

    /** For every picture of the screen, ten times a second if nobody sees the page; 20 times is enough to look at. null: there is no sound to judge, not even silence */
    function hear(rms, peak, now = performance.now()) {
        if (rms === null) return verdict.value !== null || loudness.value ? forget() : undefined
        highest = Math.max(highest, peak)
        if (now - last < FRAME_MS) return
        last = now
        // Up at once, down slowly, otherwise it trembles
        loudness.value = Math.max(toShare(toDecibels(rms)), loudness.value * 0.8)
        verdict.value = judge(rms, highest, now)
        highest = 0
    }

    return { loudness, verdict, hear }
}
