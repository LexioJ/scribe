import { contradictionText, findContradiction } from './contradiction.js'
import { dropDays } from './days.js'
import { splitDue, withoutDue } from './due.js'
import { createEvidence } from './evidence.js'
import { findOtherMeaning, lineOf } from './notes.js'
import { certainLanguage, isDraftInOther } from './textLanguage.js'
import { timeRange } from './transcriptDocument.js'
import { dropWeeks } from './weeks.js'

/**
 * The hints of the minutes, for suggestions: "it sounds as if others had decided this before". In a mere discussion that was half of the
 * wrong decisions, and of 2,130 right ones only 19 had such a hint. Not for days: nobody has said the date Scribe has put in, and
 * without the words around it ten right ones were marked, but no wrong one.
 *
 * @param {Array} passages what was said
 * @returns {(note: object, all: Array) => {reason: string, passages: Array}|null} all: the suggestions beside it
 */
export function createHints(passages) {
    let evidence = null // a long transcript takes a moment to read
    const body = () => passages.map(({ name, start, end, text }) => `${name} ${timeRange({ startTime: start, endTime: end })}\n${text}`).join('\n')
    const people = [...new Set(passages.map(({ name }) => name).filter(Boolean))]
    let spoken

    function read(note) {
        evidence ??= createEvidence(body())
        if (!evidence.isReliable) return null
        const line = dropWeeks(dropDays(withoutDue(lineOf(note))))
        const said = evidence.find(line, note.kind)
        const contradiction = findContradiction(line, note.kind, said, people)
        return contradiction && contradiction.type !== 'date' ? { reason: contradictionText(contradiction), passages: said } : null
    }

    return (note, all) => {
        if (!passages.length || !['decision', 'task'].includes(note.kind)) return null
        // In another language than the conversation, no line fits what was said
        spoken ??= certainLanguage(passages.map(({ text }) => text).join('\n'))
        if (isDraftInOther([all.map(({ text }) => text).join('\n')], spoken)) return null
        return read(note)
    }
}

/**
 * The same for a text that changes: reading two hours takes 0.1 s on a fast computer, and somebody may be typing. A hint stays as it
 * was as long as its line is the same, and as long as nobody in the text gets another name.
 *
 * @param {() => Array} listPassages
 * @returns {(note: object, all: Array) => object|null} see createHints()
 */
export function keepHints(listPassages) {
    const known = new Map()
    let [names, readFor, hint] = ['', null, null]
    return (note, all) => {
        const passages = listPassages()
        if (!passages.length) return null
        const now = [...new Set(passages.map(({ name }) => name))].join('\n')
        if (now !== names) known.clear()
        names = now
        const key = `${note.kind} ${lineOf(note)}`
        if (!known.has(key)) {
            if (readFor !== passages) [readFor, hint] = [passages, createHints(passages)]
            known.set(key, hint(note, all))
        }
        return known.get(key)
    }
}

/**
 * Which other day a task may mean, see findOtherMeaning(). Once found it stays: a list is drawn often, and reading a date takes time.
 *
 * @param {() => Array} listPassages after a reload they come a moment later
 * @returns {(note: object, day: Date|null) => {said: string, due: string, other: string}|null}
 */
export function keepMeanings(listPassages) {
    const known = new Map()
    return ({ kind, text, at }, day) => {
        if (kind !== 'task' || !day) return null
        const key = `${at} ${text}`
        if (!known.has(key)) {
            const { due } = splitDue(text)
            const passages = due ? listPassages() : []
            const meaning = findOtherMeaning(due, at, passages, day)
            if (due && !meaning && !passages.length) return null
            known.set(key, meaning)
        }
        return known.get(key)
    }
}
