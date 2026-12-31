import { translate as t } from '@nextcloud/l10n'
import { isToldBy, pairUp, similarity } from './notes.js'

/**
 * After 70 minutes up to 121 suggestions were open, 52 to 103 of them mere notes, and nobody goes through that. Decisions, tasks and
 * questions always stand there. Of the notes one in five minutes does, and the others wait behind a line that says how many there are.
 */
const EVERY_SECONDS = 300
/** The first ones always stand there: a short talk has no flood */
const FIRST = 3

/** A fact with an amount or a day is worth more than "the washing machine works again" */
const weigh = ({ text }) => Math.min(2, text.match(/\d[\d.,:]*/g)?.length ?? 0)

/**
 * Which of the new notes are held back (`isHeld`). That is decided once, when they arrive: what somebody has seen does not vanish,
 * and nothing takes the place of what they have dismissed.
 *
 * It may run several times for one answer, see createSharedNotes().
 *
 * @param {Array} before the suggestions until now
 * @param {Array} now … and with the new answer, see updateSuggestions()
 * @param {Array<Array>} settled what was accepted, dismissed or written down, as groups of versions
 */
export function holdNotes(before, now, settled = []) {
    const known = new Map(before.map(note => [note.id, note]))
    const isNew = note => note.kind === 'point' && known.get(note.id)?.kind !== 'point'
    const others = [...now, ...settled.flat()].filter(({ kind }) => kind !== 'point')
    const held = new Set(now.filter(note => known.get(note.id)?.isHeld && !isNew(note)))
    // The AI often calls a decision a note in its next answer. People have seen it, so it stays in front.
    const gone = before.filter(({ id, isHeld }) => !isHeld && !now.some(note => note.id === id))
    const seen = new Set(pairUp(gone, now.filter(isNew), (older, note) => similarity({ ...older, kind: note.kind }, note)).map(([, note]) => note))
    // Whatever somebody has done with a note, there was one at this place
    const places = [...now.filter(note => note.kind === 'point' && !isNew(note) && !held.has(note)), ...settled.map(([first]) => first).filter(({ kind }) => kind === 'point')].map(({ at }) => at)
    const isFree = (at) => places.length < FIRST || !places.some(other => other !== null && Math.abs(other - at) < EVERY_SECONDS)
    for (const note of now.filter(isNew).sort((a, b) => weigh(b) - weigh(a) || a.at - b.at)) {
        if (seen.has(note) || (isFree(note.at) && !others.some(other => isToldBy(other, note)))) places.push(note.at)
        else held.add(note)
    }
    return now.map(note => held.has(note) ? { ...note, isHeld: true } : note)
}

/** Notes that were held back stand behind the others of their kind, so that nothing above them moves when somebody opens them */
export const inOrder = (suggestions) => suggestions.toSorted((a, b) => Boolean(a.isHeld) - Boolean(b.isHeld) || a.at - b.at)

/** The line they wait behind. It says nothing about why: nothing is wrong with them. */
export const heldText = (count) => count > 1 ? t('scribe', '{count} more notes from the AI', { count }) : t('scribe', 'One more note from the AI')
