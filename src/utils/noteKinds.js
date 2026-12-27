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

/** Name of a single note, for its input field and the buttons */
export const kindName = (kind) => ({
    decision: t('scribe', 'Decision'),
    task: t('scribe', 'Task'),
    question: t('scribe', 'Open question'),
    point: t('scribe', 'Note'),
}[kind])

const plain = { escape: false, sanitize: false } // Vue escapes text itself

/** What somebody else is doing right now: { by, kind, person } */
export const writingText = ({ by: name, kind, person }) => ({
    decision: () => t('scribe', '{name} is writing down a decision', { name }, undefined, plain),
    task: () => person
        ? t('scribe', '{name} is writing down a task for {person}', { name, person }, undefined, plain)
        : t('scribe', '{name} is writing down a task', { name }, undefined, plain),
    question: () => t('scribe', '{name} is writing down an open question', { name }, undefined, plain),
    point: () => t('scribe', '{name} is writing down a note', { name }, undefined, plain),
}[kind]())
