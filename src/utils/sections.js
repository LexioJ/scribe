/** Speech recognition delivers the end of a sentence together with the next one: ", den geben wir zurück" */
export const withoutFirstMarks = (text) => text.replace(/^[\s.,;:!?…]+/, '')

/** Two words behind a border are the end of a talk ("Vielen Dank."), and do not wait for the next speaker */
const continuesSection = (last, segment, { gapSeconds = 5, minWords = 3 } = {}) => !segment.startsSection
    && last.speaker === segment.speaker
    && (segment.startTime - last.endTime < gapSeconds || (countWords(last.text) < minWords && !last.goesOn))

/** Nobody can read a talk without pauses in one piece. In conversations hardly anything is as long. */
const LONG_CHARS = 1000
const LONG_SECONDS = 90
/** A dictation has no headings, and its paragraphs go by their length alone, as in TranscriptWriter */
export const PARAGRAPHS = { longest: 600, longestSeconds: Infinity }

/** A full stop behind these may belong to the word: "z. B.", "Dr. Kern", "St. Pölten". In case of doubt the section goes on. */
const NO_END = /^["“„(]?(?:\p{L}|mrs?|ms|dr|prof|hrn?|mag|dipl|ing|e\.g|i\.e|z\.b|d\.h|u\.a|vs|approx|ca|bzw|inkl|incl|usw|etc|st|fr|nr|nos?)\.$/iu

/** Where in `text` a new sentence begins, 0 if the one before has ended already. -1: nowhere */
function findNextSentence(before, text) {
    let word = before.match(/\S+$/)?.[0] ?? ''
    for (const { 0: next, index } of text.matchAll(/\S+/g)) {
        if (endsSentence(word) && !NO_END.test(word) && !/^\p{Ll}/u.test(next)) return index
        word = next
    }
    return -1
}

/** Whether two sections of one person would be too long as one. Half a sentence does not stand alone, except at twice the length. */
export const areTooLong = (before, after) => before.length + after.length >= 2 * LONG_CHARS
    || (before.length + after.length >= LONG_CHARS && findNextSentence(before, after) === 0)

/**
 * A section that has become long ends with its sentence, and at twice the length in any case: not everything has full stops.
 * Decided once, when the text is written, and kept in `startsSection`: whatever is corrected later moves no border.
 * The same rule stands in TranscriptWriter.php, both have to pass tests/sections.json.
 *
 * @param {object|undefined} last the section written last, see groupSections()
 * @param {{speaker: string, text: string, startTime: number, endTime: number}} segment
 * @param {{longest?: number, longestSeconds?: number}} options longest: in characters
 * @returns {Array} the segment, or its two parts. The second one has `goesOn`: it is still the same speech.
 */
export function cutLong(last, segment, { longest = LONG_CHARS, longestSeconds = LONG_SECONDS } = {}) {
    if (!last || !continuesSection(last, segment)) return [segment]
    const seconds = last.endTime - (last.speaksSince ?? last.startTime)
    const isThatLong = (times) => last.text.length >= longest * times || seconds >= longestSeconds * times
    if (!isThatLong(1)) return [segment]
    const { text, startTime, endTime } = segment
    const next = findNextSentence(last.text, text)
    if (next < 0 && !isThatLong(2)) return [segment]
    const at = Math.max(0, next)
    // Nobody knows the exact moment. It must not lie in the section before.
    const border = Math.max(last.endTime, startTime + (endTime - startTime) * at / text.length)
    const rest = { ...segment, text: text.slice(at), startTime: border, endTime: Math.max(border, endTime), startsSection: true, goesOn: true }
    return at ? [{ ...segment, text: text.slice(0, at).trimEnd(), endTime: border }, rest] : [rest]
}

/**
 * Group finalized segments into the sections shown in a transcript.
 *
 * Recognizers deliver speech in small pieces. A new section starts only when
 * the speaker changes or after a real pause. A section too short to stand on
 * its own ("ja", "würde") absorbs the next piece by the same speaker, however
 * long the pause. Then `speaksSince` says when the speech really began.
 * `startsSection` on a segment forces a new section.
 *
 * @param {Array<{speaker: string, text: string, startTime: number, endTime: number}>} segments
 * @param {{gapSeconds?: number, minWords?: number}} options
 * @returns {Array} New section objects; the input is not modified
 */
export function groupSections(segments, { gapSeconds = 5, minWords = 3 } = {}) {
    const sections = []
    for (const segment of segments) {
        const last = sections[sections.length - 1]
        if (last && continuesSection(last, segment, { gapSeconds, minWords })) {
            if (segment.startTime - last.endTime >= gapSeconds) last.speaksSince = segment.startTime
            last.text = joinText(last.text, segment.text)
            last.endTime = Math.max(last.endTime, segment.endTime)
        } else {
            const text = withoutFirstMarks(segment.text)
            if (text) sections.push({ ...segment, text })
        }
    }
    return sections
}

/** The same sections, each with the index of its first segment */
export function listGroups(segments) {
    let index = -1
    return groupSections(segments).map((section) => {
        index = segments.findIndex(({ speaker, startTime, endTime }, i) => i > index && speaker === section.speaker && startTime === section.startTime && endTime <= section.endTime)
        return { ...section, index }
    })
}

/**
 * Captions in Talk deliver the full stop only together with the next sentence.
 * It belongs to the text before: no space, and not twice.
 */
export function joinText(before, after) {
    const rest = /[.!?…]$/.test(before) ? after.replace(/^[\s.!?…]+/, '') : after
    return before && rest && !/^[.,;:!?…]/.test(rest) && !isCutOff(before, rest) ? `${before} ${rest}` : before + rest
}

/** "48" and ".000 Euro", "15" and "% mehr", "per E" and "-Mail": a window of Whisper has ended in the middle of a word */
const isCutOff = (before, after) => (/\d$/.test(before) && /^(?:[.,:]\d|%)/.test(after)) || (/\p{L}$/u.test(before) && /^-\p{L}/u.test(after))
/** Words and pieces of a text, with a space between them except where a word was cut. Nothing is left out, see joinText() for that. */
export const joinPieces = (pieces) => pieces.reduce((text, piece) => text && !isCutOff(text, piece) ? `${text} ${piece}` : text + piece, '')

/** "1." in "am 1. März" does not end a sentence */
export const endsSentence = (text) => /[.!?…。！？]["“”»«)]*$/.test(text) && !/^\d+\.$/.test(text)

/** Something always follows these: "Ms. Selim", "z. B.", "ca. 20" */
const SHORT_WORD = /^["“„(]?(?:mrs?|ms|dr|prof|hrn?|mag|dipl|ing|e\.g|i\.e|z\.b|d\.h|u\.a|vs|approx|ca|bzw|inkl|incl)\.$/iu
/** "z. B." in two words: neither the first nor the second one ends a sentence */
const PAIRS = [['z.', 'b.'], ['d.', 'h.'], ['u.', 'a.'], ['e.', 'g.'], ['i.', 'e.']]
const isPair = (one, other) => PAIRS.some(([a, b]) => one?.toLowerCase() === a && other?.toLowerCase() === b)
/** "Bis Fr. Danach …" is Friday, and so is "Fr. Das passt" */
const BEFORE_FRIDAY = /^(?:bis|am|ab|vor|nach|seit|zum|auf|jeden|jeder|diesen|dieser|nächsten|nächster|kommenden|spätestens|und|oder|mo|di|mi|do|sa|so)[.,]?$/iu
const NO_NAME = /^(?:danach|dann|da|das|der|die|den|dem|es|ich|wir|ihr|sie|er|du|und|aber|oder|ja|nein|gut|okay|ok|passt|also|so|bis|am|im|in|an|auf|für|mit|von|vor|nach|zu|wer|was|wann|wie|wo|warum|bitte|danke|heute|morgen|wenn|weil|noch|nur|kein\p{L}*|kann\p{L}*|soll\p{L}*|hat|haben|ist|sind|jetzt|genau|alles|dort|hier|vielleicht|ein\p{L}*)$/iu
/** Whether a full stop belongs to a short form. In case of doubt it ends the sentence: "Nr." only stands before a number, "St." only before a name. */
function isShortForm(before, word, next) {
    if (!next) return false
    if (SHORT_WORD.test(word) || isPair(word, next) || isPair(before, word)) return true
    if (/^["“„(]?(?:nr|no|nos)\.$/iu.test(word)) return /^\d/.test(next)
    const isName = /^\p{Lu}\p{Ll}/u.test(next) && !NO_NAME.test(next.replace(/[^\p{L}]+$/u, ''))
    // "Main St." is a street
    if (/^["“„(]?st\.$/iu.test(word)) return isName && !/^(?!(?:From|Near|Nach|Over|Then|Dann|Beim)$)\p{Lu}\p{Ll}{3,}$/u.test(before ?? '')
    if (/^["“„(]?Fr\.$/u.test(word)) return isName && !BEFORE_FRIDAY.test(before ?? '')
    // "At 3 p.m. on Friday"
    return /(?<!\p{L})[ap]\.m\.$/iu.test(word) && /^\p{Ll}/u.test(next)
}

/** Only for reading. What is written into the document goes by endsSentence(), as the server does. */
export function splitSentences(text) {
    const sentences = [[]]
    splitWords(text).forEach((word, i, words) => {
        sentences.at(-1).push(word)
        if (endsSentence(word) && !isShortForm(words[i - 1], word, words[i + 1])) sentences.push([])
    })
    return sentences.filter(words => words.length).map(words => words.join(' '))
}

function countWords(text) {
    return text.trim().split(/\s+/).filter(Boolean).length
}

const bareWord = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** "%" alone, as Whisper cuts it off */
const signOf = (text) => text.match(/^\s*([%°€$])/)?.[1] ?? ''
const splitWords = (text) => text.trim().split(/\s+/).filter(Boolean)

/** Between two words, and before what Whisper cuts off: "48" and ".000", "E" and "-Mail", "15" and "%". A window may end or begin there. */
const BETWEEN_PIECES = /(\s+|(?<=[\p{L}\p{N}])(?=[.,:/&-][\p{L}\p{N}]|[%°€$]))/u

/**
 * Consecutive audio windows overlap, and words on the boundary are sometimes
 * recognized in both. Drop them from the start of `next`. The overlap is 5
 * seconds long, so there can be a whole sentence of them.
 */
export function dropRepeatedStart(previous, next, maxWords = 15) {
    // Every second one is what stands between them
    const cut = (text) => text.trim().split(BETWEEN_PIECES)
    const isPiece = (_, i) => i % 2 === 0
    const written = cut(previous).filter(isPiece)
    // A sign alone may be heard twice as well
    const bare = (piece) => bareWord(piece) || signOf(piece)
    const before = written.map(bare)
    const isEnd = (piece) => /^[.,:/&-]/.test(piece)
    const pieces = cut(next)
    const words = pieces.filter(isPiece).map(bare)
    for (let n = Math.min(maxWords, before.length, words.length); n > 0; n--) {
        const start = words.slice(0, n)
        // "30 Leute" does not repeat the end of "um 9.30". With more words behind it, it does: the window began within the number.
        const isSame = isEnd(written.at(-n)) === isEnd(pieces[0]) || pieces.slice(1, 2 * n).some((piece, i) => isPiece(piece, i + 1) && !isEnd(piece))
        if (isSame && start.join(' ').trim() && start.join(' ') === before.slice(-n).join(' ')) {
            return pieces.slice(2 * n).map((piece, i) => isPiece(piece, i) ? piece : piece && ' ').join('')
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
