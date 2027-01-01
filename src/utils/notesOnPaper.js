import { translate as t } from '@nextcloud/l10n'
import { KINDS, kindTitle } from './noteKinds.js'
import { renameIn } from './notes.js'
import { addNote, changeNote, listPassages, readNotes, removeNote, renamePerson } from './notesDocument.js'
import { escapeMarkdown } from './transcriptText.js'
import { formatTimestamp } from './transcriptDocument.js'

const isEqual = (a, b) => ['kind', 'text', 'person', 'at'].every(key => a[key] === b[key])

/** As it would be read from the document again: only a task has a person, and the time has no fractions */
const asWritten = ({ kind, text, person, at, userId }) => ({
    kind,
    text: `${person && kind !== 'task' ? `${person}: ` : ''}${text}`.trim(),
    person: kind === 'task' ? (person ?? '').replace(/^@/, '') : '',
    at: at === null || at === undefined ? null : Math.floor(at),
    ...(kind === 'task' && person && userId ? { userId } : {}),
})

/**
 * The overview without a document, if that does not open: the same functions as in notesDocument.js, for useLiveNotes().
 *
 * @param {object} options
 * @param {() => Array<{name: string|null, startTime: number, endTime: number, text: string}>} options.listSections what was said
 * @param {() => boolean} options.isEditable
 */
export function createPaper({ listSections, isEditable }) {
    let notes = []
    const find = note => notes.findIndex(other => isEqual(other, note))

    function add(note) {
        const written = asWritten(note)
        const rank = ({ kind }) => KINDS.indexOf(kind)
        const next = notes.findIndex(other => rank(other) > rank(written) || (other.kind === written.kind && other.at > written.at))
        notes = notes.toSpliced(next < 0 ? notes.length : next, 0, written)
    }
    function remove(note) {
        const i = find(note)
        if (i >= 0) notes = notes.toSpliced(i, 1)
        return i >= 0
    }
    const works = new Map([
        [readNotes, () => notes],
        [addNote, add],
        [removeNote, remove],
        [changeNote, (note, changed) => {
            const i = find(note)
            if (i < 0) return false
            if (note.kind === changed.kind) notes = notes.with(i, asWritten(changed))
            else {
                remove(note)
                add(changed)
            }
            return true
        }],
        [renamePerson, (from, to, { before = null, userId = null } = {}) => {
            const isTheirs = note => note.kind === 'task' && note.person === to && (note.userId === undefined || note.userId === before)
            notes = notes.map(note => renameIn(note, from, to)).map(note => userId !== null && isTheirs(note) ? { ...note, userId } : note)
        }],
        [listPassages, () => listSections().filter(({ name }) => name !== null)
            .map(({ name, startTime, endTime, text }) => ({ name, start: Math.floor(startTime), end: Math.floor(endTime), text }))],
    ])

    return {
        /** As inDocument() in useTextEditor. What it does not know gets something that looks like an editor. */
        work: (change, ...args) => works.has(change)
            ? works.get(change)(...args)
            : change({ isEditable: isEditable(), state: { doc: { content: { size: listSections().reduce((sum, { text }) => sum + text.length, 0) } } } }),
        /** @param {Array} known what stood in the document before */
        begin: (known = []) => { notes = known },
        isEmpty: () => notes.length === 0,
        getMarkdown: () => writeOverview(notes, {
            title: text => `## ${escapeMarkdown(text)}`,
            kind: text => `#### ${escapeMarkdown(text)}`,
            // As Text writes a mention, see nameNode() in transcriptDocument.js
            list: (items, kind) => items.map(({ person, userId, text, line, time }) => `- ${kind === 'task' ? '[ ] ' : ''}${userId && !/[[\]\\]/.test(person) ? `@[${escapeMarkdown(person)}](mention://user/${encodeURIComponent(userId)}): ${escapeMarkdown(text)}` : escapeMarkdown(line)}${time && ` *${time}*`}`).join('\n'),
        }),
        getText: () => writeOverview(notes, {
            title: text => text,
            kind: text => text,
            list: items => items.map(({ line, time }) => `${line}${time && ` ${time}`}`).join('\n\n'),
        }),
    }
}

function writeOverview(notes, write) {
    if (!notes.length) return ''
    const groups = KINDS.map(kind => [kind, notes.filter(note => note.kind === kind)]).filter(([, own]) => own.length)
    return [write.title(t('scribe', 'Overview')), ...groups.flatMap(([kind, own]) => [
        write.kind(kindTitle(kind)),
        write.list(own.map(({ person, userId, text, at }) => ({
            person,
            userId,
            text,
            line: `${person && `${person}: `}${text}`,
            time: at === null ? '' : `(${formatTimestamp(at)})`,
        })), kind),
    ]), write.title(t('scribe', 'Transcript'))].join('\n\n')
}
