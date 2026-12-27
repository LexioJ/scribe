import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { addNote, changeNote, listPassages, readNotes, removeNote } from '../../src/utils/notesDocument.js'
import { appendSection, continueSection } from '../../src/utils/transcriptDocument.js'

let editor
const decision = { kind: 'decision', text: 'Die Einführung startet am 1. März.', person: '', at: 751 }
const task = { kind: 'task', text: 'zwei Angebote einholen, bis Mittwoch', person: 'Miriam Kaya', at: 740 }
const later = { kind: 'decision', text: 'Homeoffice bleibt.', person: '', at: 1200 }
const spoken = { speaker: 'A', text: 'Guten Morgen zusammen.', startTime: 1, endTime: 5 }

beforeEach(() => {
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Budgetrunde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>')
    appendSection(editor, spoken, '@Anna Berger')
})

/** The document as Markdown, one line for each block or list item */
function lines() {
    const inline = (block) => block.children.map(({ text, marks }) => marks.includes('strong') ? `**${text}**` : marks.includes('em') ? `_${text}_` : text).join('')
    return editor.state.doc.children.flatMap((block) => {
        const { name } = block.type
        if (name === 'heading') return `${'#'.repeat(block.attrs.level)} ${inline(block)}`
        if (name === 'horizontalRule') return '---'
        if (name === 'paragraph') return inline(block)
        return block.children.map(item => `- ${name === 'taskList' ? '[ ] ' : ''}${item.children.map(inline).join(' / ')}`)
    })
}

describe('notes in the document', () => {
    it('stand above what was said, sorted by kind and time', () => {
        addNote(editor, { kind: 'point', text: 'Das Budget beträgt 40.000 Euro.', person: '', at: 700 })
        addNote(editor, task)
        addNote(editor, later)
        addNote(editor, { kind: 'question', text: 'Wer schult?', person: '', at: 800 })
        addNote(editor, decision)
        expect(lines()).toEqual([
            '# Budgetrunde', '_Scribe - 25.12.2026, 10:02:00_', '---',
            '## Overview',
            '**Decisions**', '- Die Einführung startet am 1. März. _(00:12:31)_', '- Homeoffice bleibt. _(00:20:00)_',
            '**Tasks**', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_',
            '**Open questions**', '- Wer schult? _(00:13:20)_',
            '**Notes**', '- Das Budget beträgt 40.000 Euro. _(00:11:40)_',
            '**@Anna Berger** _(00:00:01 - 00:00:05)_', 'Guten Morgen zusammen.', '',
        ])
    })

    it('are read again as they were written', () => {
        for (const note of [task, later, decision]) addNote(editor, note)
        expect(readNotes(editor)).toEqual([decision, later, task])
    })

    it('do not disturb the transcript', () => {
        addNote(editor, decision)
        continueSection(editor, spoken, { ...spoken, endTime: 9 }, 'Fangen wir an.', true)
        appendSection(editor, { speaker: 'B', text: 'Gern.', startTime: 20, endTime: 21 }, 'Ben')
        expect(lines().slice(-5)).toEqual([
            '**@Anna Berger** _(00:00:01 - 00:00:09)_', 'Guten Morgen zusammen. Fangen wir an.', '**Ben** _(00:00:20 - 00:00:21)_', 'Gern.', '',
        ])
        expect(listPassages(editor)).toEqual([
            { name: 'Anna Berger', start: 1, end: 9, text: 'Guten Morgen zusammen. Fangen wir an.' },
            { name: 'Ben', start: 20, end: 21, text: 'Gern.' },
        ])
    })

    it('can be changed one by one', () => {
        for (const note of [decision, later, task]) addNote(editor, note)
        expect(changeNote(editor, task, { ...task, text: 'drei Angebote einholen', person: 'Jonas Wolf' })).toBe(true)
        expect(readNotes(editor)).toEqual([decision, later, { ...task, text: 'drei Angebote einholen', person: 'Jonas Wolf' }])
    })

    describe('can become something else', () => {
        const point = { kind: 'point', text: 'Das Budget beträgt 40.000 Euro.', person: '', at: 700 }
        const overview = () => { const all = lines(); return all.slice(all.indexOf('## Overview'), all.indexOf('**@Anna Berger** _(00:00:01 - 00:00:05)_')) }
        const change = (note, changed) => {
            editor.transactions.length = 0
            expect(changeNote(editor, note, changed)).toBe(true)
            // In one step: nobody ever sees it twice, or not at all
            expect(editor.transactions).toHaveLength(1)
        }

        it('and then stand under the other heading, sorted by time', () => {
            for (const note of [decision, later, task, point]) addNote(editor, note)
            change(decision, { ...decision, kind: 'point', text: 'Vielleicht startet es am 1. März.' })
            expect(overview()).toEqual([
                '## Overview',
                '**Decisions**', '- Homeoffice bleibt. _(00:20:00)_',
                '**Tasks**', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_',
                '**Notes**', '- Das Budget beträgt 40.000 Euro. _(00:11:40)_', '- Vielleicht startet es am 1. März. _(00:12:31)_',
            ])
        })

        it('with a heading that comes and goes, whichever is first', () => {
            for (const note of [decision, task]) addNote(editor, note)
            change(task, { ...task, kind: 'question', text: 'Wer holt Angebote ein?', person: '' })
            expect(overview()).toEqual(['## Overview', '**Decisions**', '- Die Einführung startet am 1. März. _(00:12:31)_', '**Open questions**', '- Wer holt Angebote ein? _(00:12:20)_'])
            change({ ...task, kind: 'question', text: 'Wer holt Angebote ein?', person: '' }, task)
            expect(overview()).toEqual(['## Overview', '**Decisions**', '- Die Einführung startet am 1. März. _(00:12:31)_', '**Tasks**', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_'])
            change(decision, { ...decision, kind: 'point' })
            expect(overview()).toEqual(['## Overview', '**Tasks**', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_', '**Notes**', '- Die Einführung startet am 1. März. _(00:12:31)_'])
            change({ ...decision, kind: 'point' }, decision)
            expect(readNotes(editor)).toEqual([decision, task])
        })

        it('also if there is nothing else', () => {
            addNote(editor, decision)
            for (const [from, to] of [['decision', 'point'], ['point', 'task'], ['task', 'question'], ['question', 'decision']]) change({ ...decision, kind: from }, { ...decision, kind: to })
            expect(overview()).toEqual(['## Overview', '**Decisions**', '- Die Einführung startet am 1. März. _(00:12:31)_'])
        })

        it('and what others have added below goes along', () => {
            addNote(editor, decision)
            addNote(editor, later)
            const { state } = editor
            let end = 0
            state.doc.descendants((node, pos) => { if (node.type.name === 'paragraph' && node.textContent.startsWith('Die Einführung')) end = pos + node.nodeSize })
            editor.view.dispatch(state.tr.insert(end, state.schema.nodes.paragraph.create(null, state.schema.text('Mit dem Personalrat geklärt'))))
            change(decision, { ...decision, kind: 'task', person: 'Jonas Wolf' })
            expect(overview()).toEqual([
                '## Overview', '**Decisions**', '- Homeoffice bleibt. _(00:20:00)_',
                '**Tasks**', '- [ ] Jonas Wolf: Die Einführung startet am 1. März. _(00:12:31)_ / Mit dem Personalrat geklärt',
            ])
        })
    })

    it('leave nothing behind when they are removed', () => {
        const before = lines()
        addNote(editor, decision)
        addNote(editor, later)
        addNote(editor, task)
        removeNote(editor, later)
        expect(readNotes(editor)).toEqual([decision, task])
        removeNote(editor, task)
        expect(lines()).not.toContain('**Tasks**')
        removeNote(editor, decision)
        expect(lines()).toEqual(before)
    })
})

describe('other people edit the document', () => {
    it('and their version counts', () => {
        addNote(editor, decision)
        addNote(editor, task)
        editor.type('am 1. März', 'am 1. April')
        editor.type('Miriam Kaya: zwei', 'Jonas Wolf: drei')
        expect(readNotes(editor)).toEqual([
            { ...decision, text: 'Die Einführung startet am 1. April.' },
            { ...task, text: 'drei Angebote einholen, bis Mittwoch', person: 'Jonas Wolf' },
        ])
        expect(changeNote(editor, decision, later)).toBe(false) // This version does not exist any more
    })

    it('a note without a time still counts', () => {
        addNote(editor, decision)
        editor.type(' (00:12:31)', '')
        expect(readNotes(editor)).toEqual([{ ...decision, at: null }])
    })

    it('an empty line is no note', () => {
        addNote(editor, decision)
        editor.type('Die Einführung startet am 1. März. (00:12:31)', '')
        expect(readNotes(editor)).toEqual([])
    })

    it('their own text in the section stays', () => {
        addNote(editor, decision)
        const { state } = editor
        let end = 0
        state.doc.forEach((block, pos) => { if (block.textContent === 'Overview') end = pos + block.nodeSize })
        editor.view.dispatch(state.tr.insert(end, state.schema.nodes.paragraph.create(null, state.schema.text('Nicht vergessen: Kuchen'))))
        addNote(editor, task)
        removeNote(editor, decision)
        removeNote(editor, task)
        expect(lines().slice(3, 6)).toEqual(['## Overview', 'Nicht vergessen: Kuchen', '**@Anna Berger** _(00:00:01 - 00:00:05)_'])
    })

    it('a deleted section is written anew', () => {
        addNote(editor, decision)
        editor.commands.setContent('<h1>Budgetrunde</h1><p><strong>Anna</strong> <em>(00:00:01 - 00:00:05)</em></p><p>Guten Morgen.</p>')
        addNote(editor, task)
        expect(lines()).toEqual(['# Budgetrunde', '## Overview', '**Tasks**', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_', '**Anna** _(00:00:01 - 00:00:05)_', 'Guten Morgen.', ''])
    })
})
