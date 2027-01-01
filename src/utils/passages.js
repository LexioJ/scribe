import { endsSentence, splitSentences } from './sections.js'

/** Nothing new for so long is a pause. Words come about half a second after the voice, so somebody has been silent for a second. */
const PAUSE_MS = 1500
/** Without any pause a passage would become a wall of text: a long one ends with its sentence */
const LONG_WORDS = 60
/** … and if nobody knows where a sentence ends, with the next new word after so many */
const TOO_LONG_WORDS = 2 * LONG_WORDS
/** Japanese, Chinese and Thai have no spaces: there a whole sentence would be one word */
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const LETTERS_IN_WORD = 2
/** Between a finished sentence and the rest of the text, Chrome says for some milliseconds that there is none */
const SAME_MOMENT_MS = 300
/** So far back it is looked whether whoever recognizes the speech sets full stops at all */
const LOOK_BACK = 80

export const splitWords = (text) => text.split(/\s+/).filter(Boolean)
const countWords = (words) => words.reduce((sum, word) => sum + (WITHOUT_SPACES.test(word) ? Math.ceil(word.length / LETTERS_IN_WORD) : 1), 0)
const bare = (word) => word?.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * Where a passage begins for whoever reads along.
 *
 * With full stops, Chrome finishes a sentence while the next one is standing there already, and as a passage of its own that one
 * jumped to a new line under the eyes of whoever was reading it. So a passage only begins with words that were not standing there
 * yet, and what has begun once stays: whatever becomes of the full stop afterwards.
 */
export function createPassages() {
    /** Of all words, finished and running */
    let begins = []
    let before = []
    let grewAt = 0
    let emptySince = null
    /** What was left when the running text went away */
    let left = null

    /**
     * @param {{text: string, speaker?: string}[]} finished
     * @param {string} running the text as it came, because its marks are shown a moment later
     * @param {{speaker?: string|null, isNewSentence?: boolean, now?: number}} [options] about the running text; isNewSentence: the
     *   finished text ends with a sentence, although it has no full stop
     * @returns {number[]} which words begin a passage; the first word of all is not among them
     */
    return function update(finished, running, { speaker = null, isNewSentence = false, now = Date.now() } = {}) {
        const parts = finished.map((part) => ({ words: splitWords(part.text), speaker: part.speaker ?? null }))
        const isEmptied = !splitWords(running).length
        if (!isEmptied) parts.push({ words: splitWords(running), speaker })
        const words = parts.flatMap((part) => part.words)
        if (isEmptied) emptySince ??= now
        const isBriefly = isEmptied && now - emptySince < SAME_MOMENT_MS && words.length < before.length
        // The rest will be there again in a moment, at its old place
        if (isBriefly) {
            // The finished text may have other words already
            left = { words, begins: follow(words) }
            return left.begins
        }
        const wasEmptyFor = emptySince === null ? 0 : now - emptySince
        // It did not come back
        if (left && wasEmptyFor > SAME_MOMENT_MS) ({ words: before, begins } = left)
        left = null
        if (!isEmptied) emptySince = null

        begins = follow(words)
        // Another person begins one, but only with new words. A server often knows only after some words who it is, and changes its
        // mind in the middle of a sentence: what is standing there by then stays in its line, and their next sentence begins one.
        const speakers = []
        for (const part of parts) {
            const last = speakers.at(-1) ?? null
            if (last !== null && part.speaker !== null && part.speaker !== last && speakers.length >= before.length) add(speakers.length)
            speakers.push(...part.words.map(() => part.speaker ?? last))
        }
        if (words.length > before.length) {
            const setsMarks = words.slice(-LOOK_BACK, -1).some(endsSentence)
            const isPause = before.length > 0 && now - grewAt >= PAUSE_MS
            const finishedWords = words.length - splitWords(running).length
            for (let i = Math.max(1, before.length); i < words.length; i++) {
                const from = begins.at(-1) ?? 0
                const length = countWords(words.slice(from, i))
                const isOther = speakers[from] !== null && speakers[i] !== speakers[from]
                const isLong = length >= LONG_WORDS
                const ends = isEnd(words, i) || (isNewSentence && i === finishedWords)
                if (ends && (isLong || isOther || (isPause && i === before.length))) add(i)
                // Nobody knows where a sentence ends, so only after everything has been finished
                else if (!setsMarks && i === before.length && (wasEmptyFor > SAME_MOMENT_MS || length >= TOO_LONG_WORDS)) add(i)
            }
            grewAt = now
        }
        before = words
        return [...begins]
    }

    function add(i) {
        if (i > 0 && !begins.includes(i)) begins = [...begins, i].sort((a, b) => a - b)
    }

    /** The finished text may have one word more or less than the running one ("half past seven" → "7:30") */
    function follow(words) {
        return begins.map((i) => {
            const has = (k, j) => before[j] !== undefined && bare(words[k]) === bare(before[j])
            const isSame = (k) => has(k, i) && (has(k - 1, i - 1) || has(k + 1, i + 1))
            // Its first word may still be growing
            if (bare(words[i - 1]) === bare(before[i - 1])) return i
            for (let far = 1; far <= 12; far++) for (const k of [i - far, i + far]) if (k > 0 && k < words.length && isSame(k)) return k
            return i
        }).filter((i, k, all) => i < words.length && all.indexOf(i) === k)
    }
}

/** Whether a sentence ends in front of this word */
function isEnd(words, i) {
    if (!endsSentence(words[i - 1])) return false
    return splitSentences([words[i - 2], words[i - 1], words[i]].filter(Boolean).join(' ')).at(-1) === words[i]
}
