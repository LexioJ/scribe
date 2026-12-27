/** Speech recognition delivers the end of a sentence together with the next one: ", den geben wir zurück" */
export const withoutFirstMarks = (text) => text.replace(/^[\s.,;:!?…]+/, '')

/**
 * Group finalized segments into the sections shown in a transcript.
 *
 * Recognizers deliver speech in small pieces. A new section starts only when
 * the speaker changes or after a real pause. A section too short to stand on
 * its own ("ja", "würde") absorbs the next piece by the same speaker, however
 * long the pause. `startsSection` on a segment forces a new section.
 *
 * @param {Array<{speaker: string, text: string, startTime: number, endTime: number}>} segments
 * @param {{gapSeconds?: number, minWords?: number}} options
 * @returns {Array} New section objects; the input is not modified
 */
export function groupSections(segments, { gapSeconds = 5, minWords = 3 } = {}) {
    const sections = []
    for (const segment of segments) {
        const last = sections[sections.length - 1]
        const continuesLast = last && !segment.startsSection
            && last.speaker === segment.speaker
            && (segment.startTime - last.endTime < gapSeconds || countWords(last.text) < minWords)
        if (continuesLast) {
            last.text = joinText(last.text, segment.text)
            last.endTime = Math.max(last.endTime, segment.endTime)
        } else {
            const text = withoutFirstMarks(segment.text)
            if (text) sections.push({ ...segment, text })
        }
    }
    return sections
}

/**
 * Captions in Talk deliver the full stop only together with the next sentence.
 * It belongs to the text before: no space, and not twice.
 */
export function joinText(before, after) {
    const rest = /[.!?…]$/.test(before) ? after.replace(/^[\s.!?…]+/, '') : after
    return before && rest && !/^[.,;:!?…]/.test(rest) ? `${before} ${rest}` : before + rest
}

/** "1." in "am 1. März" does not end a sentence */
export const endsSentence = (text) => /[.!?…。！？]["“”»«)]*$/.test(text) && !/^\d+\.$/.test(text)

export function splitSentences(text) {
    const sentences = [[]]
    for (const word of splitWords(text)) {
        sentences.at(-1).push(word)
        if (endsSentence(word)) sentences.push([])
    }
    return sentences.filter(words => words.length).map(words => words.join(' '))
}

function countWords(text) {
    return text.trim().split(/\s+/).filter(Boolean).length
}

const bareWord = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const splitWords = (text) => text.trim().split(/\s+/).filter(Boolean)

/**
 * Consecutive audio windows overlap, and words on the boundary are sometimes
 * recognized in both. Drop them from the start of `next`. The overlap is 5
 * seconds long, so there can be a whole sentence of them.
 */
export function dropRepeatedStart(previous, next, maxWords = 15) {
    const before = splitWords(previous).map(bareWord)
    const words = splitWords(next)
    for (let n = Math.min(maxWords, before.length, words.length); n > 0; n--) {
        const start = words.slice(0, n).map(bareWord)
        if (start.join(' ').trim() && start.join(' ') === before.slice(-n).join(' ')) {
            return words.slice(n).join(' ')
        }
    }
    return next
}

/**
 * While someone keeps talking, the recognizer repeats the whole utterance and
 * corrects single words in it ("ein" becomes "im"). Remove the part that is
 * already written although it may differ slightly by now.
 *
 * @param {string} written start of the utterance as written before
 * @param {string} utterance the utterance as recognized now
 * @returns {string|null} the new words, or null if this is another utterance
 */
export function dropWrittenStart(written, utterance) {
    const before = splitWords(written).map(bareWord)
    const words = splitWords(utterance)
    const now = words.map(bareWord)

    // Edit distance between all of `before` and every possible start of `now`
    let row = now.reduce((costs, word, k) => [...costs, k + 1], [0])
    let isShorterVersion = false
    before.forEach((word, i) => {
        const next = [i + 1]
        now.forEach((other, k) => {
            next.push(Math.min(row[k] + (word === other ? 0 : 1), row[k + 1] + 1, next[k] + 1))
        })
        row = next
        // The recognizer took words back: all of `now` matches a start of `before`
        if (row[now.length] <= allowedChanges(now.length)) isShorterVersion = true
    })
    const changes = Math.min(...row)
    // On a tie take the earlier end: better a word twice than a word lost
    if (changes <= allowedChanges(before.length)) return words.slice(row.indexOf(changes)).join(' ')
    return isShorterVersion ? '' : null
}

/** A third of the words may differ; very short texts have to match exactly */
function allowedChanges(wordCount) {
    return Math.floor(wordCount / 3)
}
