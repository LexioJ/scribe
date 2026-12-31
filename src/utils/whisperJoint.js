import { countHeardAgain } from './heardAgain.js'
import { dropRepeatedStart } from './sections.js'
import { newWords } from './whisperWords.js'

/** What ends so close to the end of a window may be cut off, and then Whisper guesses: "900 Euro" was "970 Euro" */
const EDGE_S = 1
/** … and this close, it has surely been. Whisper's times are off by a tenth or two. */
const CUT_S = 0.2
const PAUSE_S = 1 // At the end of a window. Whisper is not more precise than that.
const MIN_SKIPPED_S = 0.5 // of speech between two windows
/** The same word has nearly the same time in two windows */
const SAME_S = 0.6
/** So much of what was held back has to be there in the next window. Now and then Whisper leaves something out. */
const HEARD_AGAIN = 0.65
const TAIL_WORDS = 25 // Nobody says more in what two windows have in common

const bare = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** "%" alone, or at the end of "15%". Whisper cuts it off, and the next window may begin with it. */
const signOf = ({ text }) => text.match(/([%°€$])[^\p{L}\p{N}]*$/u)?.[1] ?? ''
const isSign = (word) => bare(word.text) === '' && signOf(word) !== ''
const isSame = (one, other) => isSign(one) || isSign(other) ? signOf(one) !== '' && signOf(one) === signOf(other) : bare(one.text) === bare(other.text) && bare(one.text) !== ''
const textOf = (words) => words.map(({ text }) => text).join(' ')
const split = (text) => text.split(/\s+/).filter(Boolean)
const hasDigit = ({ text }) => /\d/.test(text)
const count = (text, sign) => text.match(sign)?.length ?? 0

/** Nobody needs longer for it. "740" is a long word. */
const longest = (text) => 0.25 + 0.1 * count(text, /\p{L}/gu) + 0.45 * count(text, /\p{N}/gu)
/** Whisper gives the silence in front of a word to that word. It was said at the end of this time. */
export const spokenFrom = ({ text, start, end }) => Math.max(start, end - longest(text))
const middle = (word) => (spokenFrom(word) + word.end) / 2
const spokenSeconds = (words) => words.reduce((sum, word) => sum + word.end - spokenFrom(word), 0)

/** People do not speak evenly, so more of the words may lie in the part that was heard before */
const UNEVEN = 1.7

/** Without times: what is new behind the words that were written */
function withoutRepeated(tail, words, most) {
    const texts = words.map(({ text }) => text)
    const count = countHeardAgain(tail.map(({ text }) => text), texts, most)
    return count ? texts.slice(count) : split(dropRepeatedStart(textOf(tail), textOf(words)))
}

/**
 * Joins the windows of Whisper to one text. They overlap by five seconds, so the next one hears the end of this one once more,
 * with all that follows. That is why the last words are held back as long as another window is to come. They are only
 * replaced if it has really heard something there, and written as they are if it cannot hear them any more.
 */
export function createJoint() {
    let until = 0 // up to here everything is written
    let told = 0 // … and the last segment ended there
    let tail = [] // the last words that were written
    let held = []
    let heldUntil = 0 // the end of their window

    function write(words, end) {
        if (!words.length) return words
        tail = [...tail, ...words].slice(-TAIL_WORDS)
        until = Math.max(until, Math.min(end, words.at(-1).end))
        return words
    }

    function letGo() {
        const words = write(held, heldUntil)
        if (held.length) until = heldUntil
        held = []
        return words
    }

    /** Where the words begin that are not written yet */
    function findStart(words, from, looksBack, stitchFrom) {
        const last = tail.at(-1)
        if (last && last.start === null) {
            // Nobody knows which part that was
            const first = words.findIndex(word => middle(word) > from)
            if (first < 0) return words.length
            return words.length - withoutRepeated(tail, words.slice(first), words.slice(first).filter(word => word.start < stitchFrom).length).length
        }
        let same = null
        if (last && looksBack) {
            words.forEach((word, i) => {
                // A sign has its place at the end of its number
                const apart = isSign(word) || isSign(last) ? Math.abs(word.end - last.end) : Math.abs(middle(word) - middle(last))
                if (isSame(word, last) && apart < (same?.apart ?? SAME_S)) same = { i, apart }
            })
        }
        if (same) return same.i + 1
        const first = words.findIndex(word => middle(word) > from)
        return first < 0 ? words.length : first
    }

    /**
     * The next window only begins behind it: "Um 12%" and then "Dann". Not if the end of the window may have cut it off, because
     * the whole word is longer, and not if the letters are the same: "vorbei bringen" and "vorbeibringen".
     */
    function isPassedOver(words) {
        const { end } = held.at(-1)
        if (end > heldUntil - CUT_S || !words.length || middle(words[0]) <= end) return false
        const letters = (list) => bare(textOf(list))
        const isSameAgain = words.some((_, i) => i <= held.length && letters(words.slice(0, i + 1)) === letters(held))
        return !isSameAgain
    }

    function isHeardAgain(words) {
        const there = words.filter(word => spokenFrom(word) < heldUntil)
        // Only the "%" of "15%" is no other hearing of it
        if (there.length && there.every(isSign)) return false
        // One long word is no other hearing of several, unless it is a number: "740" for "7 Folgo"
        const areEnough = there.length * 2 >= held.length || there.some(hasDigit)
        return there.length >= held.length || (areEnough && spokenSeconds(there) >= HEARD_AGAIN * spokenSeconds(held))
    }

    /**
     * @param {Array<{text: string, timestamp: number[]}>} chunks one per word, times relative to the window
     * @param {object} window
     * @param {number} window.start seconds in the recording
     * @param {number} window.end
     * @param {number} window.stitchFrom the end of the window before
     * @param {number} window.padding silence put in front of it
     * @param {boolean} window.goesOn the next window will hear its end once more
     * @param {(from: number, to: number) => number} window.loudSeconds Whisper makes up text for silence
     * @returns {{words: Array<{text: string, start: number|null, end: number|null}>, start: number, end: number}} what can be
     *   written now. Without times if Whisper lost track of them.
     */
    function add(chunks, { start, end, stitchFrom, padding = 0, goesOn = false, loudSeconds = () => Infinity }) {
        const isTooLate = held.length > 0 && start > held[0].start
        const began = held.length ? told : Math.max(start, stitchFrom)
        const written = isTooLate ? [...letGo()] : []
        const words = newWords(chunks, { windowStart: start, stitchFrom: start - 1, windowLength: end - start, padding })

        if (words[0]?.start === null) {
            written.push(...letGo())
            // Better twice than lost, but not in the very same words
            const most = Math.ceil(words.length * Math.max(0, stitchFrom - start) / (end - start) * UNEVEN)
            const rest = withoutRepeated(tail, words, most).map(text => ({ text, start: null, end: null }))
            tail = [...tail, ...rest].slice(-TAIL_WORDS)
            told = end
            return { words: [...written, ...rest], start: began, end }
        }

        const looksBack = stitchFrom > start
        let from = Math.max(start, until)
        let first = findStart(words, from, looksBack, stitchFrom)
        if (held.length && isPassedOver(words.slice(first))) {
            from = held.at(-1).end
            written.push(...letGo())
        } else if (held.length && !isHeardAgain(words.slice(first))) {
            written.push(...letGo())
            from = until
            first = findStart(words, from, looksBack, stitchFrom)
        } else if (!held.length && stitchFrom - from > PAUSE_S && loudSeconds(from, stitchFrom) < MIN_SKIPPED_S) {
            from = stitchFrom
            first = findStart(words, from, looksBack, stitchFrom)
        }
        const fresh = words.slice(first).map(word => word === words[0] || word.start < from ? { ...word, start: Math.min(word.end, Math.max(from, spokenFrom(word))) } : word)
        let certain = fresh.length
        while (goesOn && certain > 0 && fresh[certain - 1].end > end - EDGE_S) certain--
        until = Math.max(until, from)
        written.push(...write(fresh.slice(0, certain), end))
        held = fresh.slice(certain)
        heldUntil = end
        told = held.length ? Math.max(began, held[0].start) : end
        return { words: written, start: began, end: told }
    }

    /** What is held back, for the case that nothing hears it any more. It stays held back until release(). */
    const waiting = () => held.length ? { words: held, start: told, end: heldUntil } : null

    function release() {
        const rest = waiting()
        letGo()
        if (rest) told = heldUntil
        return rest
    }

    return { add, waiting, release }
}
