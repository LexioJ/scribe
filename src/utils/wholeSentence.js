import { splitSentences } from './sections.js'

const listWords = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
/** Of so many words speech recognition may have corrected one meanwhile */
const WORDS_PER_CORRECTION = 5
/** Without a full stop, the running text may begin with the sentence before. So many words tell where this one begins. */
const MIN_WORDS = 3

/** Whether this is the sentence of which only the first words were there. The last one of these may have been cut off itself: "Stadtp". */
function goesOn(sentence, beginning) {
    const words = listWords(sentence)
    const begun = listWords(beginning)
    return begun.some((_, from) => {
        const part = begun.slice(from)
        if ((from > 0 && part.length < MIN_WORDS) || words.length < part.length) return false
        const isLike = (word, i) => word === words[i] || (i === part.length - 1 && words[i].startsWith(word))
        return part.filter((word, i) => !isLike(word, i)).length <= Math.floor(part.length / WORDS_PER_CORRECTION)
    })
}

/** Whether these words were said there, however they are written */
export function isHeardIn(words, passages) {
    const wanted = listWords(words).join(' ')
    return wanted !== '' && passages.some(({ text }) => ` ${listWords(text).join(' ')} `.includes(` ${wanted} `))
}

export const listSentences = (passages) => passages.flatMap(({ text }) => splitSentences(text))

/**
 * Find the whole sentence of which somebody has only seen the beginning. People often begin the next sentence with the same
 * words, so it is the first one that fits, and none that stood there before.
 *
 * @param {string} beginning
 * @param {Array<{text: string}>} passages in their order
 * @param {string[]} known the sentences that were finished before, see listSentences()
 * @returns {{text: string, passage: object, isLast: boolean}|null} isLast: nothing comes after it in this passage
 */
export function findWhole(beginning, passages, known) {
    const before = [...known]
    for (const passage of passages) {
        const sentences = splitSentences(passage.text)
        for (const [i, text] of sentences.entries()) {
            const place = before.indexOf(text)
            if (place >= 0) before.splice(place, 1)
            else if (goesOn(text, beginning)) return { text, passage, isLast: i === sentences.length - 1 }
        }
    }
    return null
}
