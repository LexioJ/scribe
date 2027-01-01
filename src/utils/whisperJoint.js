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
const digitsOf = ({ text }) => text.match(/\d+/)?.[0] ?? ''
const count = (text, sign) => text.match(sign)?.length ?? 0

/** Nobody needs longer for it. "740" is a long word. */
const longest = (text) => 0.25 + 0.1 * count(text, /\p{L}/gu) + 0.45 * count(text, /\p{N}/gu)
/** Whisper gives the silence in front of a word to that word. It was said at the end of this time. */
export const spokenFrom = ({ text, start, end }) => Math.max(start, end - longest(text))
const middle = (word) => (spokenFrom(word) + word.end) / 2
const spokenSeconds = (words) => words.reduce((sum, word) => sum + word.end - spokenFrom(word), 0)

/** The first times of a long number are often too late: "2.000." from 206.1 s on, and then "2234,60" from 206.8 s on */
const LATE_S = 1
/** A number so close to the end of a window may be the piece of a longer one, also if it seems to be over */
const PIECE_S = 2

/**
 * A number that the end of the window has cut may get an end the recognizer has made up: "2000 Euro." and then "2234,60 Euro",
 * "13.000 sieben" and then "13.714". The next window has the longer one in the place of the piece: at the same time, or right behind
 * the same word. Two numbers somebody has really said come one after the other, and the next window hears both.
 *
 * @param {Array} held what is held back
 * @param {object} [last] the word written before
 * @param {Array} words of the next window
 * @param {number} first where the words begin that are not written yet
 * @returns {{at: number, by: number}|null} where the piece stands in what is held back, and the longer one in the next window
 */
function findPiece(held, last, words, first) {
    const at = held.findLastIndex(hasDigit)
    if (at < 0) return null
    const piece = digitsOf(held[at])
    const isLonger = (word) => {
        if (!hasDigit(word) || word.end <= held.at(-1).end || held.some(other => isSame(other, word))) return false
        const whole = digitsOf(word)
        // In German the 5 of 45 comes first, and the rest is guessed: "25.000 Euro." and then "45.000"
        return piece[0] === whole[0] || (whole.length === 2 && piece.length <= 2 && piece.at(-1) === whole[1])
    }
    if (first < words.length && isLonger(words[first]) && spokenFrom(words[first]) < middle(held[at])) return { at, by: first }
    const before = held[at - 1] ?? last
    if (!before || before.start === null) return null
    // Behind the same word as the piece, the one at nearly the same time: people say "um 5, um 50"
    const apart = (word) => isSame(word, before) ? Math.abs(middle(word) - middle(before)) : Infinity
    const by = 1 + words.reduce((best, word, i) => apart(word) < (best < 0 ? LATE_S : apart(words[best])) ? i : best, -1)
    if (by === 0 || by === words.length || !isLonger(words[by]) || spokenFrom(words[by]) - words[by - 1].end >= LATE_S) return null
    // If the next window has heard the short one as well, both were said. A lost number is worse than one that stands there twice.
    const isHeard = words.slice(0, by).some(word => isSame(word, held[at]) && Math.abs(middle(word) - middle(held[at])) < LATE_S)
    return isHeard ? null : { at, by }
}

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
    let waitingFor = 0 // so many of the first of them only wait for a longer number, see findPiece()
    let heldUntil = 0 // the end of their window

    function write(words, end) {
        if (!words.length) return words
        tail = [...tail, ...words].slice(-TAIL_WORDS)
        until = Math.max(until, Math.min(end, words.at(-1).end))
        return words
    }

    function letGo() {
        const words = write(held, heldUntil)
        if (held.length > waitingFor) until = heldUntil
        held = []
        waitingFor = 0
        return words
    }

    /** There is no longer number, and nothing else may take their place */
    function letNumberGo() {
        const words = held.slice(0, waitingFor)
        held = held.slice(waitingFor)
        waitingFor = 0
        return words.length ? write(words, words.at(-1).end) : []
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
        const began = held.length ? told : Math.max(start, stitchFrom)
        const words = newWords(chunks, { windowStart: start, stitchFrom: start - 1, windowLength: end - start, padding })
        const written = []
        if (held.length > waitingFor && start > held[waitingFor].start) written.push(...letNumberGo(), ...letGo())

        if (words[0]?.start === null) {
            written.push(...letNumberGo(), ...letGo())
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
        const piece = findPiece(held, tail.at(-1), words, first)
        if (!piece && waitingFor) {
            written.push(...letNumberGo())
            from = Math.max(start, until)
            first = findStart(words, from, looksBack, stitchFrom)
        }
        if (piece) {
            // What stands in front of it was heard to its end, unless the next window has it as well
            if (first >= piece.by) written.push(...write(held.slice(0, piece.at), heldUntil))
            if (piece.at === 0 || first > piece.by) first = piece.by
            held = []
            waitingFor = 0
        } else if (held.length && isPassedOver(words.slice(first))) {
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
        // A number and one word behind it wait as well: both may be a guess, see findPiece()
        const number = fresh.findLastIndex(hasDigit)
        waitingFor = goesOn && number >= 0 && number >= fresh.length - 2 && fresh.at(-1).end > end - PIECE_S ? Math.max(0, certain - number) : 0
        certain -= waitingFor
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
