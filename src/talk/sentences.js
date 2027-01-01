/**
 * The sound of a whole call has no names. Recognized words are cut into
 * sentences here, and each sentence goes to the person who spoke longest in it.
 */
import { endsSentence, joinPieces } from '../utils/sections.js'

// Shorter interruptions are coughs or a "mhm", not a change of speaker
const MIN_WORDS = 3
// A new topic begins with the next sentence. Without full stops that is the first pause after this moment …
const PAUSE_S = 0.6
// … which must not be too late: then nobody has paused, and it stays as it is
const MAX_SENTENCE_S = 10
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

/** @returns {Array<Array>} the same words, divided where people have begun to talk about something else */
function splitAtTopics(words, topics) {
    const cuts = topics.map(at => words.findIndex(({ start }, i) => i > 0 && start >= at && start <= at + MAX_SENTENCE_S && start - words[i - 1].end >= PAUSE_S)).filter(i => i > 0)
    const borders = [0, ...new Set(cuts.sort((a, b) => a - b)), words.length]
    return borders.slice(1).map((to, i) => words.slice(borders[i], to))
}

/**
 * @param {Array<{text: string, start: number, end: number}>} words
 * @param {(from: number, to: number) => string|null} mainSpeaker
 * @param {number[]} [topics] seconds at which a topic has begun: nothing is joined over them
 * @returns {Array<{session: string|null, text: string, start: number, end: number}>}
 */
export function assignWords(words, mainSpeaker, topics = []) {
    const units = words.some(({ text }) => endsSentence(text)) ? splitSentences(words) : splitAtTopics(words, topics).flatMap(part => splitAtSpeakers(part, mainSpeaker))
    const isBetween = (from, to) => topics.some(at => from < at && to >= at)
    const pieces = []
    for (const unit of units) {
        const [start, end] = [unit[0].start, unit.at(-1).end]
        const session = mainSpeaker(start, end)
        const text = joinPieces(unit.map(word => word.text))
        const last = pieces.at(-1)
        if (last?.session === session && !isBetween(last.start, start)) Object.assign(last, { text: joinPieces([last.text, text]), end })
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
 * @param {() => number[]} options.listTopics see assignWords()
 * @param {number} options.waitMs After this time without new words the rest counts as complete
 */
export function createSentences({ mainSpeaker, onSentence, onWaiting = () => {}, listTopics = () => [], waitMs }) {
    let waiting = []
    let timer = null

    function handOver(count) {
        if (count > 0) assignWords(waiting.splice(0, count), mainSpeaker, listTopics()).forEach(onSentence)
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
