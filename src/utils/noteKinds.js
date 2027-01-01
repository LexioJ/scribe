import { translate as t } from '@nextcloud/l10n'

/** In the order in which they are shown. The last one is for whatever fits none of the others. */
export const KINDS = ['decision', 'task', 'question', 'point']

/** Heading above the notes of a kind, in the document, the tab and the chat */
export const kindTitle = (kind) => ({
    decision: t('scribe', 'Decisions'),
    task: t('scribe', 'Tasks'),
    question: t('scribe', 'Open questions'),
    point: t('scribe', 'Notes'),
}[kind])

/**
 * The same headings as they stand in documents. Whoever reads one may have another language than whoever wrote it, and t()
 * only knows the first one. The first of each is written today, the others by earlier versions, so none may be removed.
 */
export const WRITTEN = {
    en: { overview: ['Overview'], decision: ['Decisions'], task: ['Tasks'], question: ['Open questions'], point: ['Notes', 'Key points'], transcript: ['Transcript'] },
    de: { overview: ['Überblick'], decision: ['Beschlüsse'], task: ['Aufgaben'], question: ['Offene Fragen'], point: ['Notizen', 'Kernpunkte'], transcript: ['Mitschrift'] },
}

/** @param {'overview'|'decision'|'task'|'question'|'point'|'transcript'} id @returns {boolean} whether this is its heading, in any language */
export const isHeadingOf = (id, text) => Object.values(WRITTEN).some(titles => titles[id].includes(text.trim()))
/** The agenda of a call stands above the overview, see agendaDocument.js. It is none of its kinds. */
export const isAgendaHeading = (text) => Object.values(AGENDA).includes(text.trim())
/** The word of each Agenda Bot, by the language in its address: people choose one when they switch it on, and its messages say the same. */
const AGENDA = { en: 'Agenda', de: 'Agenda', de_DE: 'Tagesordnung' }
/** @param {string} [language] of the bot. One we do not know gets the word of this page. */
export const agendaTitle = (language) => Object.hasOwn(AGENDA, language ?? '') ? AGENDA[language] : t('scribe', 'Agenda')
/** @returns {string|undefined} the kind of notes below this heading */
export const kindOfHeading = (text) => KINDS.find(kind => isHeadingOf(kind, text))

/**
 * A heading for a document, in the language of those that stand there already. Without any, in that of the user.
 *
 * @param {string[]} others headings of the overview, and the one above the transcript
 */
export function headingFor(id, others = []) {
    const titles = Object.values(WRITTEN).find(all => others.some(text => Object.values(all).flat().includes(text.trim())))
    return titles?.[id][0] ?? { overview: t('scribe', 'Overview'), transcript: t('scribe', 'Transcript') }[id] ?? kindTitle(id)
}

/** Name of a single note, for its input field and the buttons */
export const kindName = (kind) => ({
    decision: t('scribe', 'Decision'),
    task: t('scribe', 'Task'),
    question: t('scribe', 'Open question'),
    point: t('scribe', 'Note'),
}[kind])

const plain = { escape: false, sanitize: false } // Vue escapes text itself

/** An entry that gets another kind waits until nobody else is writing in its line: { note, kind, hasStayed } */
export const waitingText = ({ note: { text }, kind, hasStayed }) => {
    const note = text.length > 60 ? `${text.slice(0, 60).trimEnd()} …` : text
    return hasStayed
        ? t('scribe', '“{note}” stays where it is, because somebody else goes on writing in it.', { note }, undefined, plain)
        : t('scribe', '“{note}” moves to “{heading}” as soon as nobody else is writing in it.', { note, heading: kindTitle(kind) }, undefined, plain)
}

/** What somebody else is doing right now: { by, kind, person } */
export const writingText = ({ by: name, kind, person }) => ({
    decision: () => t('scribe', '{name} is writing down a decision', { name }, undefined, plain),
    task: () => person
        ? t('scribe', '{name} is writing down a task for {person}', { name, person }, undefined, plain)
        : t('scribe', '{name} is writing down a task', { name }, undefined, plain),
    question: () => t('scribe', '{name} is writing down an open question', { name }, undefined, plain),
    point: () => t('scribe', '{name} is writing down a note', { name }, undefined, plain),
}[kind]())
