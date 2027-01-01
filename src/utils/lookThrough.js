/**
 * The AI looks through a finished transcript: what it is asked, and what its answers become. How it is asked, see useLookThrough().
 *
 * Measured on 2026-12-30 with seven models. The transcript is read in parts, and one more request merges
 * what was found. Without that, an hour gives 78 to 167 suggestions, and of what was changed later both versions.
 */
import { listChangeable, partSince, readChanged, renameChange } from './changedLater.js'
import { nameDays } from './days.js'
import { buildChangedPrompt, buildMergePrompt, buildPrompt, noteSections, parseAnswer } from './minutes.js'
import { kindTitle } from './noteKinds.js'
import { nameInLine, readSuggestions, updateSuggestions } from './notes.js'
import { timeRange } from './transcriptDocument.js'

/** About 15 minutes of speech */
const MAX_PART = 12_000
/** Each part begins with what was said right before it, so that no answer is without its question */
const OVERLAP = 1500
/** They are to have about the same length: in a short rest at the end, models invent */
const SPARE = 1.05
const MAX_NOTES = 10
/**
 * Merging leaves out what was said twice or changed later. In 78 of 80 answers at least 32 % of the decisions and tasks were left,
 * in the two that had been cut off 0 and 15 %. Of only a few, all may go for a good reason: in a mere discussion nothing is decided.
 */
const MIN_LEFT = 1 / 4
const MANY = 12

const write = (passages) => passages.map(({ name, start, end, text }) => `${name} ${timeRange({ startTime: start, endTime: end })}\n${text}`).join('\n')

/** @returns {Array<Array>} the passages of each part */
export function cutParts(passages) {
    const total = write(passages).length
    const room = MAX_PART - OVERLAP
    const count = Math.max(1, Math.ceil((total - OVERLAP) / room))
    const longest = Math.min(room, Math.ceil(total / count * SPARE))
    const parts = [[]]
    let length = 0
    for (const passage of passages) {
        const added = write([passage]).length + 1
        if (length && length + added > longest) {
            parts.push([])
            length = 0
        }
        parts.at(-1).push(passage)
        length += added
    }
    return parts.map((part, i) => [...endOf(parts[i - 1] ?? []), ...part])
}

function endOf(part) {
    const end = []
    for (const passage of part.toReversed()) {
        if (write([passage, ...end]).length > OVERLAP) break
        end.unshift(passage)
    }
    return end
}

/** Only here: while people still speak nobody knows what stays open, and small models invent questions then */
const QUESTIONS = 'List the questions that matter to the people in the conversation and were still open at its end. Not what somebody has answered, not what was decided afterwards, and nothing you would ask yourself. At most five. If there are none, leave the section empty. One question per line. End each line with the start time of the passage it comes from, in square brackets, like [00:01:23].'
const FEW = 'Only the most important ones for somebody who was not there, at most ten in all.'

/** @param {boolean} isLast the answer is what people see */
function sectionsFor(language, isLast) {
    const sections = noteSections(language).map(section => isLast && section.kind === 'point' ? { ...section, instruction: section.instruction.replace('One fact per line', `${FEW} One fact per line`) } : section)
    return [...sections, { kind: 'question', name: kindTitle('question'), instruction: QUESTIONS }]
}

/**
 * @param {Array} passages as cutPassages() gives them
 * @param {'German'|'English'|null} language of the conversation, see certainLanguage()
 * @returns {string[]} one request for each part
 */
export function buildPartPrompts(passages, language) {
    const parts = cutParts(passages)
    return parts.map(part => buildPrompt(sectionsFor(language, parts.length === 1), write(part), {}, language))
}
/** @param {string[]} answers for the parts */
export const buildLastPrompt = (answers, language) => buildMergePrompt(sectionsFor(language, true), answers, {}, language)

/**
 * Whether what people have written down still holds, see changedLater.js. Requests of their own: those for the parts stay as they were measured.
 *
 * @param {Array} entries
 * @returns {string[]} none without entries
 */
export function buildCheckPrompts(passages, language, entries) {
    const all = listChangeable(entries, passages)
    const prompts = []
    // Nothing changes before it is settled
    for (let part, until = (all[0]?.at ?? Infinity) - 1; (part = partSince(passages, until)); until = part.until) prompts.push(buildChangedPrompt(part.text, language, all))
    return prompts
}
/**
 * @param {object} read
 * @param {string[]} read.checks answers to these
 * @param {Array} read.entries as they were when the AI was asked
 * @param {Array} read.renames see readFound()
 * @returns {Array} see readChanged(). Of several about the same entry the last word counts.
 */
export function readFoundChanges({ checks = [], entries = [], renames = [] }, passages, names) {
    const all = listChangeable(entries, passages)
    const found = checks.flatMap(answer => readChanged(answer, passages, all, { people: names }))
    const last = found.filter(({ note, at }, i) => !found.some((other, j) => other.note === note && (other.at > at || (other.at === at && j > i))))
    return renames.reduce((changes, { from, to }) => changes.map(change => renameChange(change, from, to)), last)
}

/** A voice has got its name since the AI was asked */
const rename = (answer, renames) => renames.reduce((text, { from, to }) => text.split('\n').map(line => line.replace(/^\s*[-*•]\s+/, '').replace(nameInLine(from), () => to)).join('\n'), answer)

/** A day is often settled some sentences before or after the promise */
const AROUND_S = 60
const saidAround = (at, passages) => passages.filter(({ start, end }) => end >= at - AROUND_S && start <= at + AROUND_S).map(({ text }) => text)

/**
 * readSuggestions() knows the three kinds that are asked for during a meeting. The fourth section is read as if it was the third.
 */
function readAnswer(answer, passages, names, day) {
    const found = readSuggestions(answer, passages, names, day)
    const questions = parseAnswer(answer, Array.from({ length: 4 }, (_, i) => ({ name: `${i}`, instruction: '' })), names)[3]
    return [
        ...found.map(note => note.kind === 'task' ? { ...note, text: nameDays(note.text, day, saidAround(note.at, passages)) } : note),
        ...readSuggestions(`### 3 x\n${questions}`, passages, names, day).map(note => ({ ...note, kind: 'question' })),
    ]
}

/** The same thing found in two parts counts once */
const once = (found, passages, day) => updateSuggestions({ suggestions: [], found: found.map((note, i) => ({ ...note, id: `${i}` })), handled: [], range: { from: 0, to: Infinity }, passages, today: day }).map(({ id, ...note }) => note)
const isMain = ({ kind }) => ['decision', 'task'].includes(kind)
const inOrder = (notes) => notes.toSorted((a, b) => a.at - b.at)

/**
 * What people get to see. The passages are those of now: somebody may have corrected the text or named a voice while the AI was reading,
 * and what stands nowhere any more is no suggestion.
 *
 * @param {object} read
 * @param {string[]} read.answers for the parts
 * @param {string|null} read.last the merged one; null if there was none, or if one part was all
 * @param {Array<{from: string, to: string}>} read.renames voices that have got a name meanwhile
 * @param {Array} passages of the transcript
 * @param {string[]} names of everybody in it
 * @param {Date|null} day of the recording
 * @returns {Array} notes without an ID
 */
export function readFound({ answers, last = null, renames = [] }, passages, names, day) {
    const read = answer => readAnswer(rename(answer, renames), passages, names, day)
    const parts = once(answers.flatMap(read), passages, day)
    const merged = last === null ? [] : once(read(last), passages, day)
    // Its end is missing, or the times. Rather too many than none.
    const [left, all] = [merged, parts].map(notes => notes.filter(isMain).length)
    const isWhole = merged.length > 0 && (all < MANY || left >= all * MIN_LEFT)
    return inOrder(isWhole ? merged : parts.filter((note, i) => note.kind !== 'point' || parts.slice(0, i).filter(({ kind }) => kind === 'point').length < MAX_NOTES))
}
