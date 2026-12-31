import { describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))

import { createFakeTiptap } from './fakeTiptap.js'
import { addNote, changeNote, readNotes, removeNote, renamePerson } from '../../src/utils/notesDocument.js'
import { createPaper } from '../../src/utils/notesOnPaper.js'

const note = (kind, text, at = 1, person = '') => ({ kind, text, person, at })

describe('the overview without a document', () => {
    it('does the same as in the document, whatever is done', () => {
        const editor = createFakeTiptap()
        const paper = createPaper({ listSections: () => [], isEditable: () => true })
        const both = (work, ...args) => {
            const [there, here] = [work(editor, ...args), paper.work(work, ...args)]
            if (work !== renamePerson) expect(here).toEqual(there)
        }
        const steps = [
            [addNote, note('point', 'Die Miete kostet 850 Euro', 7.9)],
            [addNote, note('task', 'Anrufen', 9, 'Person 1')],
            [addNote, note('decision', 'Der Park', 12)],
            [addNote, note('decision', 'Kein Feuerwerk', 3)],
            [addNote, note('decision', 'Ohne Zeit', null)],
            [changeNote, note('decision', 'Der Park', 12), note('question', 'Der Park?', 12)],
            [changeNote, note('task', 'Anrufen', 9, 'Person 1'), note('point', 'Anrufen', 9, 'Person 1')],
            [changeNote, note('point', 'gibt es nicht', 9), note('point', 'x', 9)],
            [addNote, note('task', 'Einladen', 2, 'Person 1')],
            [renamePerson, 'Person 1', 'Eva'],
            [removeNote, note('decision', 'Kein Feuerwerk', 3)],
            [removeNote, note('decision', 'gibt es nicht', 3)],
        ]
        for (const step of steps) {
            both(...step)
            both(readNotes)
        }
        expect(paper.work(readNotes)).toHaveLength(5)
        const letters = text => text.replace(/\s+/g, '')
        expect(letters(paper.getText())).toBe(letters(editor.getText()))
    })

    it('looks in the file as Text writes it', () => {
        const paper = createPaper({ listSections: () => [], isEditable: () => true })
        expect(paper.getMarkdown()).toBe('')
        paper.work(addNote, note('point', 'Die *Miete*', 1))
        paper.work(addNote, note('task', 'Anrufen (bis Mi., 30. Dez. 2026)', 2, 'Eva'))
        expect(paper.getMarkdown()).toBe('## Overview\n\n#### Tasks\n\n- [ ] Eva: Anrufen (bis Mi., 30. Dez. 2026) *(00:00:02)*\n\n#### Notes\n\n- Die \\*Miete\\* *(00:00:01)*\n\n## Transcript')
    })
})
