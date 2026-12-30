/**
 * The sound of a whole call has no names. Recognized words are cut into
 * sentences here, and each sentence goes to the person who spoke longest in it.
 */
import { endsSentence, joinPieces } from '../utils/sections.js'

// Shorter interruptions are coughs or a "mhm", not a change of speaker
const MIN_WORDS = 3
// Written down even if nobody recognized the end of a sentence
const MAX_WAITING_WORDS = 60

function splitSentences(words) {
    const sentences = [[]]
    for (const word of words) {
        sentences.at(-1).push(word)
        if (endsSentence(word.text)) sentences.push([])
    }
    return sentences.filter(sentence => sentence.length)
}

/** For recognizers without punctuation: cut where another person starts to speak */
function splitAtSpeakers(words, mainSpeaker) {
    const runs = []
    for (const word of words) {
        const who = mainSpeaker(word.start, word.end)
        if (runs.at(-1)?.who === who) runs.at(-1).words.push(word)
        else runs.push({ who, words: [word] })
    }
    return runs.reduce((kept, { words: run }) => {
        if (kept.length && (run.length < MIN_WORDS || kept.at(-1).length < MIN_WORDS)) kept.at(-1).push(...run)
        else kept.push([...run])
        return kept
    }, [])
}

/**
 * @param {Array<{text: string, start: number, end: number}>} words
 * @param {(from: number, to: number) => string|null} mainSpeaker
 * @returns {Array<{session: string|null, text: string, start: number, end: number}>}
 */
export function assignWords(words, mainSpeaker) {
    const units = words.some(({ text }) => endsSentence(text)) ? splitSentences(words) : splitAtSpeakers(words, mainSpeaker)
    const pieces = []
    for (const unit of units) {
        const [start, end] = [unit[0].start, unit.at(-1).end]
        const session = mainSpeaker(start, end)
        const text = joinPieces(unit.map(word => word.text))
        const last = pieces.at(-1)
        if (last?.session === session) Object.assign(last, { text: joinPieces([last.text, text]), end })
        else pieces.push({ session, text, start, end })
    }
    return pieces
}

/**
 * Collects words as they are recognized and hands over complete sentences.
 *
 * @param {object} options
 * @param {(from: number, to: number) => string|null} options.mainSpeaker
 * @param {(piece: object) => void} options.onSentence
 * @param {(text: string) => void} options.onWaiting what is recognized but not handed over yet
 * @param {number} options.waitMs After this time without new words the rest counts as complete
 */
export function createSentences({ mainSpeaker, onSentence, onWaiting = () => {}, waitMs }) {
    let waiting = []
    let timer = null

    function handOver(count) {
        if (count > 0) assignWords(waiting.splice(0, count), mainSpeaker).forEach(onSentence)
        onWaiting(joinPieces(waiting.map(({ text }) => text)))
    }

    function flush() {
        clearTimeout(timer)
        handOver(waiting.length)
    }

    function add(words) {
        waiting.push(...words)
        handOver(waiting.findLastIndex(({ text }) => endsSentence(text)) + 1)
        if (waiting.length > MAX_WAITING_WORDS) handOver(waiting.length)
        if (!words.length) return // Only new words show that somebody goes on speaking
        clearTimeout(timer)
        if (waiting.length) timer = setTimeout(flush, waitMs)
    }

    /** Forget what is left */
    function clear() {
        clearTimeout(timer)
        waiting = []
    }

    return { add, flush, clear }
}
