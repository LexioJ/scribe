import { endsSentence } from './sections.js'
import { spreadBefore } from './whisperWords.js'

/** Without news for this long, the last words will not change any more … */
const SETTLED_MS = 3000
/** … if the server is slow, this much longer than it needs. Otherwise it would tear words apart. */
const SPARE_MS = 2000
/** So many characters are enough to find the place again where the written text ends … */
const TAIL_LENGTH = 40
/** … and to see that the server still sends everything from the beginning */
const HEAD_LENGTH = 10
/** Nobody should wait longer for the text, even if a full stop or the speaker is missing */
const MAX_WAITING_WORDS = 60
/** The server notices somebody else so many words too early or too late */
const MAX_MISTAKEN_WORDS = 2
/** … but not after a pause of so many seconds. The server tells only about long ones. */
const PAUSE_S = 2.5
/** … and this is what people really throw in */
const SHORT_ANSWER = /^(?:ja|nein|doch|genau|gut|okay|ok|klar|stimmt|richtig|gerne?|danke|bitte|moment|halt|stopp?|yes|no|right|exactly|sure|thanks|wait|well)\P{L}*$/iu

/**
 * WhisperLiveKit sends everything said so far, many times a second. Only the end
 * still changes: words arrive in pieces, and who said a sentence is known later
 * than its text. This hands over every sentence once, when it is certain.
 *
 * @param {object} options
 * @param {() => number} options.now seconds in the recording up to which the server has listened
 * @param {() => number} options.delay seconds the server is behind
 * @param {(at: number) => string|null} options.chosenPerson whom the user had chosen as speaker at that time, if anybody
 * @param {(piece: {speaker: string, text: string, start: number, end: number, words: Array<{text: string, start: number, end: number, isRest: boolean}>}) => void} options.onText
 *   isRest: the first part of this word was handed over before, often only its full stop is missing
 * @param {(live: {speaker: string|null, text: string}) => void} options.onLive what is not handed over yet
 */
export function createServerText({ now, delay = () => 0, chosenPerson = () => null, onText, onLive }) {
    // Characters handed over, without spaces: the server may cut the same text differently later
    let written = 0
    let tail = '' // the last of these
    let head = '' // how the text of the server began
    let writtenBy = null
    let writtenUntil = 0 // when the last of it was said
    let isWithinSentence = false // what is handed over ends there
    let end = 0 // of the latest word
    let waiting = [] // words after that: { text, speaker, chosen, isAfterSilence, isRest, start, end }
    let unconfirmed = ''
    let timer = null

    /** null while the server does not know it yet */
    const personOf = ({ chosen, speaker }) => chosen ?? speaker

    /** Some servers drop the oldest text (0.2.20 to 0.2.22), or correct something in it */
    function findEnd(segments) {
        const text = segments.map(({ text = '' }) => text.replace(/\s+/g, '')).join('')
        const isComplete = text.startsWith(head)
        head = text.slice(0, HEAD_LENGTH)
        if (text.slice(written - tail.length, written) === tail) return written
        const start = text.lastIndexOf(tail, written)
        if (start >= 0) return start + tail.length
        if (isComplete) return written
        // Only the end of what is written is left, or nothing at all
        const isLeft = (_, i) => i > 2 && text.startsWith(tail.slice(-i))
        return Math.max(0, Array.from({ length: tail.length }).findLastIndex(isLeft))
    }

    /** The words after the written ones */
    function unread(segments) {
        written = findEnd(segments)
        tail = tail.slice(Math.max(0, tail.length - written))
        const words = []
        let position = 0
        let isAfterSilence = false
        for (const { type, text, speaker } of segments) {
            if (type === 'silence') {
                isAfterSilence = true
                continue
            }
            for (const word of text.split(/\s+|(?<=[。！？])/).filter(Boolean)) {
                position += word.length
                const missing = position - written
                if (missing >= word.length) words.push({ text: word, speaker, isAfterSilence, isRest: false })
                else if (missing > 0) words.push({ text: word.slice(-missing), speaker: writtenBy, isAfterSilence: false, isRest: true })
                isAfterSilence = false
            }
        }
        return words
    }

    function read(segments) {
        const words = unread(segments)
        if (words.length === waiting.length && words.every(({ text, speaker }, i) => text === waiting[i].text && speaker === waiting[i].speaker)) return
        const times = spreadBefore(words.slice(waiting.length).map(({ text }) => text), now(), end)
        const stamp = (time) => ({ ...time, chosen: chosenPerson(time.start) })
        waiting = words.map((word, i) => ({ ...(waiting[i] ?? stamp(times[i - waiting.length])), ...word }))
        end = waiting.at(-1)?.end ?? end

        clearTimeout(timer)
        timer = setTimeout(settle, Math.max(SETTLED_MS, delay() * 1000 + SPARE_MS))
        const count = lastBegin(countKnown())
            || (waiting.length > MAX_WAITING_WORDS && (lastBegin(waiting.length) || waiting.length - 1))
        handOver(count || 0)
    }

    /** Words whose speaker is known; those without one are always at the end */
    function countKnown() {
        const unknown = waiting.findIndex(word => personOf(word) === null)
        return unknown < 0 ? waiting.length : unknown
    }

    const isBegin = (i) => waiting[i].isAfterSilence || endsSentence(waiting[i - 1].text) || personOf(waiting[i]) !== personOf(waiting[i - 1])

    /** Where the latest sentence begins: once its speaker is known, everything before it is certain */
    function lastBegin(count) {
        let i = count - 1
        while (i > 0 && !isBegin(i)) i--
        return Math.max(i, 0)
    }

    /** Hardly anybody says only the first or the last word of somebody else's sentence, and then goes on or has just spoken */
    function speakerOf(words, next) {
        const [first] = words
        const speaker = personOf(first) ?? writtenBy ?? 'A'
        const following = next && !next.isAfterSilence ? personOf(next) : null
        const isAfterPause = first.isAfterSilence || first.start - writtenUntil > PAUSE_S
        if (writtenBy === null || following === null || isAfterPause || words.length > MAX_MISTAKEN_WORDS) return speaker
        const isEnd = endsSentence(words.at(-1).text)
        // Whom the user has chosen is no mistake of the server
        if (isWithinSentence && isEnd && following === speaker && first.chosen == null && !SHORT_ANSWER.test(first.text)) return writtenBy
        if (!isWithinSentence && !isEnd && writtenBy === speaker) return following
        return speaker
    }

    function handOver(count) {
        const begins = waiting.slice(0, count).flatMap((word, i) => i === 0 || isBegin(i) ? [i] : [])
        const pieces = begins.map((begin, i) => waiting.slice(begin, begins[i + 1] ?? count))
        waiting = waiting.slice(count)
        for (const [i, words] of pieces.entries()) {
            const added = words.map(({ text }) => text).join('')
            written += added.length
            tail = (tail + added).slice(-TAIL_LENGTH)
            writtenBy = speakerOf(words, pieces[i + 1]?.[0] ?? waiting[0])
            isWithinSentence = !endsSentence(words.at(-1).text)
            writtenUntil = words.at(-1).end
            onText({ speaker: writtenBy, text: words.map(({ text }) => text).join(' '), start: words[0].start, end: words.at(-1).end, words })
        }
        showLive()
    }

    function showLive() {
        onLive({ speaker: waiting.length ? personOf(waiting[0]) : null, text: [...waiting.map(({ text }) => text), unconfirmed].filter(Boolean).join(' ') })
    }

    /** Somebody paused. Words without a speaker wait: the server finds out when it hears more */
    const settle = () => handOver(countKnown())

    /** Nothing more will come */
    function finish() {
        clearTimeout(timer)
        handOver(waiting.length)
    }

    function clear() {
        clearTimeout(timer)
        written = 0
        tail = head = ''
        writtenBy = null
        isWithinSentence = false
        end = 0
        waiting = []
        unconfirmed = ''
        showLive()
    }

    return {
        read,
        finish,
        clear,
        /** The server lost the connection and knows nothing of the text before */
        restart() {
            finish()
            written = 0
            tail = head = ''
        },
        /** Words the server is not sure of yet */
        preview(text) {
            unconfirmed = text
            showLive()
        },
    }
}
