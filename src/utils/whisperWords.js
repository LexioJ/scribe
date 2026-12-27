/**
 * The words of a recognized window that the window before did not contain yet.
 *
 * Windows overlap on purpose. A word belongs to the later one if its middle lies
 * behind the part already written: Whisper's times jitter by a few hundred
 * milliseconds, and judging by the end let words through twice (E2E run
 * 2026-08-11: "beigetragen" duplicated).
 *
 * @param {Array<{text: string, timestamp: number[]}>} chunks one per word, times relative to the window
 * @param {object} options
 * @param {number} options.windowStart seconds in the recording
 * @param {number} options.stitchFrom up to here everything is written already
 * @param {number} options.windowLength
 * @param {number} options.padding silence put in front of the window
 * @returns {Array<{text: string, start: number|null, end: number|null}>} without times if Whisper
 *   lost track of them; then words of the window before may be among them
 */
export function newWords(chunks, { windowStart, stitchFrom, windowLength = Infinity, padding = 0 }) {
    const words = []
    let hasTimes = false
    const round = (seconds) => Math.round((seconds + windowStart - padding) * 100) / 100
    for (const chunk of chunks) {
        const text = chunk.text.trim()
        const start = chunk.timestamp?.[0]
        const end = chunk.timestamp?.[1] ?? start
        if (!text) continue
        if (typeof start !== 'number' || start > windowLength + padding + 0.5) {
            // Better a word at a rough time than a lost one
            const last = words.at(-1)?.end ?? stitchFrom
            words.push({ text, start: last, end: last })
        } else {
            hasTimes = true
            if ((start + end) / 2 > stitchFrom - windowStart + padding) words.push({ text, start: round(start), end: round(end) })
        }
    }
    return hasTimes ? words : words.map(({ text }) => ({ text, start: null, end: null }))
}

const WORD_LENGTH_S = 0.4

/** Words that appeared together were spoken right before, one after the other */
export function spreadBefore(texts, at, earliest = 0) {
    const from = Math.max(earliest, at - texts.length * WORD_LENGTH_S)
    return spread(texts, from, Math.max(from, at))
}

/** Words without times of their own: spread them evenly */
export function spread(texts, from, to) {
    const each = Math.max(0, to - from) / texts.length
    return texts.map((text, i) => ({ text, start: from + i * each, end: from + (i + 1) * each }))
}

/** Whisper describes sounds, especially during silence: [BLANK_AUDIO], [Musik], * Musik *, ♪ */
export function dropSounds(text) {
    const spoken = text.replace(/\[[^\]]*\]|\*[^*\d]{1,40}\*|♪/g, ' ').replace(/\s+/g, ' ').trim()
    return /^\([^)]*\)$/.test(spoken) ? '' : spoken
}
