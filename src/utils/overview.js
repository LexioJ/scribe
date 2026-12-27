import { translate as t } from '@nextcloud/l10n'
import { personKey } from './transcriptDocument.js'

/**
 * How long people spoke, from the headings of a transcript.
 *
 * Only an estimate: a section includes short pauses.
 */

/**
 * @param {Array<{key: string, name: string, userId: string|null, start: number, end: number}>} sections
 * @returns {{seconds: number, people: Array<{key: string, name: string, userId: string|null, seconds: number, percent: number, sections: Array}>}|null}
 *   people in order of appearance; null without any
 */
export function summarize(all) {
    const people = new Map()
    let end = 0
    for (const section of all) {
        if (section.end < section.start) continue
        const person = people.get(section.key) ?? { key: section.key, name: section.name, userId: section.userId, seconds: 0, sections: [] }
        person.sections.push(section)
        // Times are cut to whole seconds, so a short "yes" has a length of 0
        person.seconds += Math.max(1, section.end - section.start)
        people.set(section.key, person)
        end = Math.max(end, section.end)
    }
    if (people.size === 0) return null
    const total = [...people.values()].reduce((sum, { seconds }) => sum + seconds, 0)
    return {
        seconds: Math.max(1, end),
        people: [...people.values()].map(person => ({ ...person, percent: Math.round(person.seconds / total * 100) })),
    }
}

/** The section at this time, or the one closest to it */
export function sectionAt(sections, time) {
    const distance = ({ start, end }) => Math.max(start - time, time - end, 0)
    return sections.reduce((best, section) => distance(section) < distance(best) ? section : best)
}

/** During a recording, somebody with an account is only a name in the text */
export const isSamePerson = (inText, other) => inText.key === other.key || (inText.userId === null && inText.name === other.name)

/**
 * Who can be chosen for a voice: first those who were entered for this recording, because maybe no voice was taken for theirs.
 *
 * @param {Array<{key: string, name: string, userId: string|null}>} inText everybody in the transcript, also several times
 * @param {Array<{name: string, userId: string|null}>} known
 * @returns {Array<{key: string, name: string, userId: string|null}>}
 */
export function listChoices(inText, known = []) {
    const entered = known.map(({ name, userId }) => ({ key: personKey({ name, userId }), name, userId }))
    const others = inText.filter(person => !entered.some(other => isSamePerson(person, other)))
    return [...new Map([...entered, ...others].map(({ key, name, userId }) => [key, { key, name, userId }])).values()]
}

/** Names given by Scribe itself, e.g. "Person 3" */
export function isUnnamed(name) {
    const pattern = t('scribe', 'Person {number}', { number: '#' }).replace('#', '\\d+')
    return new RegExp(`^(?:${pattern}|Person \\d+)$`).test(name)
}
