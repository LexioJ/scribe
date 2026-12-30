/** What may belong to the word before it: ".000", ":30", "-Mail", "%". No quotation marks and brackets that open. The same as in TranscriptWriter. */
const PIECE = /^[^\p{L}\p{N}\s"“„«»‚‘([{¿¡]/u

const FIRST_WORD_S = 0.5
const AT_ONCE_S = 0.1

/** Where Whisper has lost track of the times, all words lie at the end of the window or behind it: nobody can say three words at once */
function hasLostTimes(chunks, end) {
    const times = chunks.map(({ timestamp }) => timestamp?.[0]).filter(time => typeof time === 'number')
    return times.every(time => time > end + 0.5) || (times.length > 2 && times.at(-1) - times[0] < AT_ONCE_S)
}

/**
 * The words of a recognized window that the window before did not contain yet.
 *
 * Windows overlap on purpose. A word belongs to the later one if its middle lies
 * behind the part already written: Whisper's times jitter by a few hundred
 * milliseconds, and judging by the end let words through twice (E2E run
 * 2026-08-11: "beigetragen" duplicated).
 *
 * Whisper cuts "48.000" into " 48" and ".000". Only the space tells that a new word begins. Each piece is judged by its own time,
 * and only those that are kept are put together again.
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
    const isLost = hasLostTimes(chunks, windowLength + padding)
    let isKept = false // the piece before
    const add = (text, isAttached, start, end) => {
        const last = words.at(-1)
        if (isAttached && last && isKept) Object.assign(last, { text: last.text + text, end: Math.max(last.end, end) })
        else words.push({ text, start, end })
        isKept = true
    }
    const round = (seconds) => Math.round((seconds + windowStart - padding) * 100) / 100
    for (const chunk of chunks) {
        const text = chunk.text.trim()
        const start = chunk.timestamp?.[0]
        const end = chunk.timestamp?.[1] ?? start
        if (!text) continue
        const isAttached = !/^\s/.test(chunk.text) && PIECE.test(text)
        if (isLost || typeof start !== 'number' || start > windowLength + padding + 0.5) {
            // Better a word at a rough time than a lost one
            const last = words.at(-1)?.end ?? stitchFrom
            add(text, isAttached, last, last)
        } else {
            // The first word seems to begin with the window, however late it was said. With that time, its sentence would go to whoever spoke before.
            const from = chunk === chunks[0] ? Math.max(start, end - FIRST_WORD_S) : start
            if ((from + end) / 2 > stitchFrom - windowStart + padding) add(text, isAttached, round(start < stitchFrom - windowStart + padding ? from : start), round(end))
            else isKept = false
        }
    }
    return isLost ? words.map(({ text }) => ({ text, start: null, end: null })) : words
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
