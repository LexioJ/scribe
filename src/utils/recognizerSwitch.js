import { createJoint } from './whisperJoint.js'

const RATE = 16000
const WINDOW = 12 * RATE
const OVERLAP = 5 * RATE
const MIN_FINAL = 0.3 * RATE // Less at the end holds no word
/** A new window comes every 7 s. Twice in a row longer than that is no coincidence any more. */
export const SLOW_MS = 6500
const SLOW_WINDOWS = 2
/** … and nobody waits longer for one that may never come. After the computer has slept, this time is over at once. */
const GIVE_UP_MS = 15_000
/** Of sound nobody has heard yet. The second recognizer needs time to load, and has to catch up then. */
const MAX_WAITING = 120 * RATE
const MAX_FAILURES = 6 // in a row, of the last recognizer: three windows, twice each
const LOUD = 0.01 // Mean level of speech, far above the noise of a room

const levelOf = (samples) => Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)

function countLoudSeconds(samples) {
    const frame = RATE / 10
    let loud = 0
    for (let i = 0; i + frame <= samples.length; i += frame) if (levelOf(samples.subarray(i, i + frame)) > LOUD) loud++
    return loud / 10
}

/**
 * Two recognizers for one recording: the better one as long as this computer is fast enough for it, then the other one for the
 * rest. Never both at once, because each needs a lot of memory, and never back again.
 *
 * Nothing gets lost in between: the sound stays here until its window has an answer, and a window without one goes to the other
 * recognizer. Both write through the same joint, so it does not matter which of them has heard the window before.
 *
 * @param {object} options
 * @param {Array<{load: () => Promise, hear: (audio: Float32Array) => Promise<{chunks: Array<{text: string, timestamp: number[]}>, padding?: number}>, dispose: () => void}>} options.recognizers
 *   best first. Times are relative to the window, and every word begins with a space.
 * @param {(ready: {words: Array, start: number, end: number}) => void} options.onWords
 * @param {(why: 'slow'|'stuck'|'failed') => void} options.onSwitch
 * @param {(seconds: number) => void} options.onLost sound no recognizer will hear any more
 * @param {() => void} options.onEnd nothing can recognize speech any more
 */
export function createRecognizerSwitch({ recognizers, onWords, onSwitch = () => {}, onLost = () => {}, onEnd = () => {} }) {
    const joint = createJoint()
    /** What has not been heard yet, and what the next window needs of the one before: [{ at, samples, isLoud }] */
    let pieces = []
    let total = 0 // samples since the beginning
    /**
     * Stretches of sound that belong together, the last one is still open. Windows only overlap within one of them: callers who know
     * when people speak end them at pauses. `done`: up to here somebody has heard it.
     */
    let stretches = [{ from: 0, done: 0, to: null }]
    /** The end of what a recognizer is hearing at the moment */
    let taken = 0
    let current = 0
    let slow = 0
    let failures = 0 // in a row
    let isEnding = false
    let isGone = false
    let isOver = false // nothing recognizes speech any more
    let work = null
    let hasNews = false
    let ready = null

    const hasMore = () => current < recognizers.length
    const isLast = () => current >= recognizers.length - 1

    function cut(from, to) {
        const audio = new Float32Array(to - from)
        for (const { at, samples } of pieces) {
            if (at + samples.length <= from || at >= to) continue
            const part = samples.subarray(Math.max(0, from - at), Math.min(samples.length, to - at))
            audio.set(part, Math.max(0, at - from))
        }
        return audio
    }

    function forget() {
        const { from, done } = stretches[0]
        const needed = Math.max(from, done - OVERLAP)
        pieces = pieces.filter(({ at, samples }) => at + samples.length > needed)
    }

    const write = (ready) => { if (ready?.words.length) onWords(ready) }

    /** What nobody can hear any more is said, not passed over */
    function dropTooOld() {
        let tooMuch = stretches.reduce((sum, { done, to }) => sum + (to ?? total) - done, 0) - MAX_WAITING
        if (tooMuch <= 0) return
        onLost(tooMuch / RATE)
        write(joint.release())
        while (tooMuch > 0) {
            const [first] = stretches
            const part = Math.min(tooMuch, (first.to ?? total) - first.done)
            tooMuch -= part
            if (first.to !== null && first.done + part >= first.to) stretches = stretches.slice(1)
            // No overlap with what is gone
            else stretches[0] = { ...first, from: first.done + part, done: first.done + part }
        }
        taken = Math.max(taken, stretches[0].done)
        forget()
    }

    function load() {
        ready = Promise.resolve().then(() => recognizers[current].load())
        ready.catch(() => {})
        return ready
    }

    function giveWay(why) {
        const old = recognizers[current++]
        slow = 0
        old.dispose() // first, so that there is room for the next one
        if (!hasMore()) return
        onSwitch(why)
        load()
    }

    /** @returns {Promise<object|null>} null: another recognizer has to hear this window */
    async function hear(audio) {
        const own = current
        let isLoaded = false
        let timer
        try {
            await ready
            isLoaded = true
            const begun = performance.now()
            const stuck = new Promise((resolve) => { if (!isLast()) timer = setTimeout(resolve, GIVE_UP_MS, 'stuck') })
            const heard = await Promise.race([recognizers[current].hear(audio), stuck])
            if (isGone || own !== current) return null
            if (heard === 'stuck') {
                giveWay('stuck')
                return null
            }
            slow = performance.now() - begun > SLOW_MS ? slow + 1 : 0
            failures = 0
            return heard
        } catch {
            if (isGone || own !== current) return null
            // Nothing comes behind it. A single window is no reason to end the recording: once more, and then without it.
            if (isLast() && isLoaded && ++failures < MAX_FAILURES) return failures % 2 ? null : { chunks: [] }
            giveWay('failed')
            return null
        } finally {
            clearTimeout(timer)
        }
    }

    /** @returns {{start: number, end: number, isFinal: boolean}|null} what can be heard next */
    function nextWindow() {
        while (true) {
            const [{ from, done, to }] = stretches
            const start = Math.max(from, done - OVERLAP)
            const until = to ?? total
            const isClosed = to !== null || isEnding
            if (until - start >= WINDOW) return { start, end: start + WINDOW, isFinal: isClosed && start + WINDOW === until }
            if (!isClosed) return null
            if (until - done >= MIN_FINAL) return { start, end: until, isFinal: true }
            // Nothing will hear the words held back at its end once more
            write(joint.release())
            if (to === null) return null
            stretches = stretches.slice(1)
            forget()
        }
    }

    async function run() {
        for (let next = nextWindow(); next && hasMore() && !isGone; next = nextWindow()) {
            const { start, end, isFinal } = next
            const [stretch] = stretches
            const stitchFrom = stretch.done
            const audio = cut(start, end)
            taken = end
            const heard = await hear(audio)
            if (isGone) return
            // For the next recognizer, or too old meanwhile
            if (!heard || stretches[0].done !== stitchFrom || stretches[0].from !== stretch.from) continue
            stretches[0].done = end
            const from = start / RATE
            write(joint.add(heard.chunks, {
                start: from,
                end: end / RATE,
                stitchFrom: stitchFrom / RATE,
                padding: heard.padding ?? 0,
                goesOn: !isFinal,
                loudSeconds: (one, other) => countLoudSeconds(audio.subarray(Math.round((one - from) * RATE), Math.round((other - from) * RATE))),
            }))
            forget()
            if (slow >= SLOW_WINDOWS && !isLast()) giveWay('slow')
        }
        if (!hasMore() && !isGone && !isOver) {
            isOver = true
            write(joint.release())
            onEnd()
        }
    }

    /** What comes at the very moment at which a round ends must not wait for the next piece of sound */
    async function runAll() {
        do {
            hasNews = false
            await run()
        } while (hasNews)
        work = null
    }

    function goOn() {
        hasNews = true
        work ??= runAll()
        return work
    }

    return {
        /** Before the first sound. @throws if the first recognizer cannot be loaded */
        load,
        /** @param {Float32Array} samples 16 kHz */
        push(samples) {
            if (!hasMore() || isGone) return
            pieces.push({ at: total, samples, isLoud: levelOf(samples) > LOUD })
            total += samples.length
            dropTooOld()
            goOn()
        },
        /** People have stopped speaking: what there is can be recognized, and the next window starts afresh */
        endStretch() {
            const last = stretches.at(-1)
            if (total === last.from) return
            last.to = total
            stretches.push({ from: total, done: total, to: null })
            goOn()
        },
        /** Forget sound in which nobody spoke. Loud sound is kept: then the caller must have missed somebody. */
        skipSilence(leadSeconds) {
            const last = stretches.at(-1)
            const unheard = Math.max(last.done, last.from, Math.min(taken, total))
            const from = total - Math.round(leadSeconds * RATE)
            if (from <= unheard || pieces.some(({ at, samples, isLoud }) => isLoud && at + samples.length > unheard)) return
            if (unheard > last.from) {
                last.to = unheard
                stretches.push({ from, done: from, to: null })
            } else {
                Object.assign(last, { from, done: from })
            }
            if (!work) forget()
            goOn()
        },
        /** The graphics card is gone, or the like. Whoever is hearing something may never answer. */
        fail() {
            if (isLast() || isGone) return
            giveWay('failed')
        },
        /** Nobody waits any longer: what is held back is better than nothing. A window that comes later knows what is written. */
        writeHeld: () => write(joint.release()),
        /** @returns {Promise<boolean>} false if nothing could recognize the end */
        async finish() {
            isEnding = true
            await work
            await goOn()
            write(joint.release())
            return hasMore()
        },
        dispose() {
            isGone = true
            if (hasMore()) recognizers[current].dispose()
        },
        current: () => current,
    }
}
