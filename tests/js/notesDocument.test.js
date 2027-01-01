import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { addNote, changeNote, hasOverview, listPassages, listSaid, passTasks, readNotes, removeNote, renameInNotes, renamePerson } from '../../src/utils/notesDocument.js'
import { readTranscript } from '../../src/utils/minutes.js'
import { appendSection, assignPerson, continueSection, countMentions, listSections, splitSection, textWithOverviewAbove } from '../../src/utils/transcriptDocument.js'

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
            '#### Decisions', '- Die Einführung startet am 1. März. _(00:12:31)_', '- Homeoffice bleibt. _(00:20:00)_',
            '#### Tasks', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_',
            '#### Open questions', '- Wer schult? _(00:13:20)_',
            '#### Notes', '- Das Budget beträgt 40.000 Euro. _(00:11:40)_',
            '## Transcript', '**@Anna Berger** _(00:00:01 - 00:00:05)_', 'Guten Morgen zusammen.', '',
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
        const overview = () => { const all = lines(); return all.slice(all.indexOf('## Overview'), all.indexOf('## Transcript')) }
        const change = (note, changed) => {
            editor.transactions.length = 0
            expect(changeNote(editor, note, changed)).toBe(true)
            // One for each place, see changeNote(). First the new line: it is never missing.
            expect(editor.transactions).toHaveLength(2)
        }

        it('and then stand under the other heading, sorted by time', () => {
            for (const note of [decision, later, task, point]) addNote(editor, note)
            change(decision, { ...decision, kind: 'point', text: 'Vielleicht startet es am 1. März.' })
            expect(overview()).toEqual([
                '## Overview',
                '#### Decisions', '- Homeoffice bleibt. _(00:20:00)_',
                '#### Tasks', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_',
                '#### Notes', '- Das Budget beträgt 40.000 Euro. _(00:11:40)_', '- Vielleicht startet es am 1. März. _(00:12:31)_',
            ])
        })

        it('with a heading that comes and goes, whichever is first', () => {
            for (const note of [decision, task]) addNote(editor, note)
            change(task, { ...task, kind: 'question', text: 'Wer holt Angebote ein?', person: '' })
            expect(overview()).toEqual(['## Overview', '#### Decisions', '- Die Einführung startet am 1. März. _(00:12:31)_', '#### Open questions', '- Wer holt Angebote ein? _(00:12:20)_'])
            change({ ...task, kind: 'question', text: 'Wer holt Angebote ein?', person: '' }, task)
            expect(overview()).toEqual(['## Overview', '#### Decisions', '- Die Einführung startet am 1. März. _(00:12:31)_', '#### Tasks', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_'])
            change(decision, { ...decision, kind: 'point' })
            expect(overview()).toEqual(['## Overview', '#### Tasks', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_', '#### Notes', '- Die Einführung startet am 1. März. _(00:12:31)_'])
            change({ ...decision, kind: 'point' }, decision)
            expect(readNotes(editor)).toEqual([decision, task])
        })

        it('also if there is nothing else', () => {
            addNote(editor, decision)
            for (const [from, to] of [['decision', 'point'], ['point', 'task'], ['task', 'question'], ['question', 'decision']]) change({ ...decision, kind: from }, { ...decision, kind: to })
            expect(overview()).toEqual(['## Overview', '#### Decisions', '- Die Einführung startet am 1. März. _(00:12:31)_'])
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
                '## Overview', '#### Decisions', '- Homeoffice bleibt. _(00:20:00)_',
                '#### Tasks', '- [ ] Jonas Wolf: Die Einführung startet am 1. März. _(00:12:31)_ / Mit dem Personalrat geklärt',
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
        expect(lines()).not.toContain('#### Tasks')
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
        expect(lines().slice(3, 6)).toEqual(['## Overview', 'Nicht vergessen: Kuchen', '## Transcript'])
    })

    it('a deleted section is written anew', () => {
        addNote(editor, decision)
        editor.commands.setContent('<h1>Budgetrunde</h1><p><strong>Anna</strong> <em>(00:00:01 - 00:00:05)</em></p><p>Guten Morgen.</p>')
        addNote(editor, task)
        expect(lines()).toEqual(['# Budgetrunde', '## Overview', '#### Tasks', '- [ ] Miriam Kaya: zwei Angebote einholen, bis Mittwoch _(00:12:20)_', '## Transcript', '**Anna** _(00:00:01 - 00:00:05)_', 'Guten Morgen.', ''])
    })
})

describe('the overview of a dictation is one of its own', () => {
    const open = (html) => {
        const own = createFakeTiptap()
        own.commands.setContent(`<h1>Garten</h1><p><em>Scribe - 28.12.2026, 10:02:00</em></p><hr>${html}`)
        return own
    }
    const list = '<ul><li><p>Rosen pflanzen</p></li></ul>'
    const tasks = '<ul data-type="taskList"><li><p>Rosen pflanzen</p></li></ul>'
    it.each([
        ['text below it', '<h2>Overview</h2><p>We planted many roses.</p><h2>Budget</h2><p>It is small.</p>'],
        ['a list and tasks without a name', `<h2>Overview</h2>${list}<p>Still to do:</p>${tasks}`],
        ['headings that are called like our lists', `<h2>Overview</h2><h3>Decisions</h3>${list}<h3>Tasks</h3>${tasks}`],
        ['… on the same level', `<h2>Overview</h2><p>All is well.</p><h2>Tasks</h2>${tasks}`],
        ['only these', `<h2>Decisions</h2>${list}<h2>Tasks</h2>${tasks}`],
        ['a plain line in front of the list', `<h2>Overview</h2><p>Tasks</p>${tasks}`],
    ])('%s', (name, html) => { expect(hasOverview(open(html))).toBe(false) })

    it('that of Scribe is known by a single entry, with and without a time', () => {
        for (const at of [12, null]) for (const kind of ['decision', 'task', 'question', 'point']) {
            const own = open('')
            addNote(own, { kind, text: 'Rosen pflanzen', person: '', at })
            expect(hasOverview(own)).toBe(true)
        }
    })
})

describe('somebody with another language has begun the overview', () => {
    const open = (overview = 'Überblick', decisions = 'Beschlüsse', notes = 'Notizen') => {
        editor.commands.setContent(`<h1>x</h1><p>Scribe - 28.12.2026, 10:00:00</p><hr><h2>${overview}</h2><p><strong>${decisions}</strong></p><ul><li><p>Wir nehmen Gruber (00:01:00)</p></li></ul><p><strong>${notes}</strong></p><ul><li><p>Der Saal ist frei (00:01:05)</p></li></ul>`)
        appendSection(editor, spoken, 'Anna')
    }
    it.each([['of today'], ['of an earlier version', 'Kernpunkte'], ['in English', 'Notes', 'Overview', 'Decisions'], ['in English, of an earlier version', 'Key points', 'Overview', 'Decisions']])('its headings are recognized: %s', (name, notes, overview, decisions) => {
        open(overview, decisions, notes)
        expect(readNotes(editor).map(({ kind, text }) => `${kind}: ${text}`)).toEqual(['decision: Wir nehmen Gruber', 'point: Der Saal ist frei'])
        expect(hasOverview(editor)).toBe(true)
        expect(listSaid(editor.state.doc).map(({ text }) => text).filter(Boolean)).toEqual([spoken.text])
    })
    it('a new line goes into the same list, and a new list gets a heading in the same language', () => {
        open()
        addNote(editor, { kind: 'decision', text: 'Beginn um 14 Uhr', person: '', at: 65 })
        addNote(editor, task)
        expect(lines().filter(line => /^(?:##|\*\*)/.test(line)).slice(0, 4)).toEqual(['## Überblick', '**Beschlüsse**', '**Aufgaben**', '**Notizen**'])
        expect(readNotes(editor)).toHaveLength(4)
    })
    it('the last line takes its heading along', () => {
        open()
        for (const note of readNotes(editor)) removeNote(editor, note)
        expect(editor.getText()).not.toMatch(/Überblick|Beschlüsse|Notizen/)
    })
    it('a heading of their own says nothing about the language', () => {
        editor.commands.setContent('<h1>x</h1><hr><h2>Tagesordnung</h2>')
        addNote(editor, decision)
        expect(lines()).toContain('#### Decisions')
    })
})

describe('people mentioned in a line', () => {
    /** As Text does it when somebody types "@" and chooses a person */
    const mention = (words, label) => {
        let place = -1
        editor.state.doc.descendants((node, pos) => { if (node.isText && place < 0 && node.text.includes(words)) place = pos + node.text.indexOf(words) })
        editor.view.dispatch(editor.state.tr.replaceWith(place, place + words.length, editor.state.schema.nodes.mention.create({ id: label.toLowerCase(), label })))
    }
    const listMentioned = () => { const found = []; editor.state.doc.descendants((node) => { if (node.type.name === 'mention') found.push(node.attrs.label) }); return found }
    beforeEach(() => {
        addNote(editor, { kind: 'task', text: 'Eva nach dem Saal fragen, dann Person 2 und Person 21 Bescheid geben', person: 'Person 2', at: 60 })
        mention('Eva', 'Eva')
    })

    it('are read with their names', () => {
        expect(readNotes(editor)[0]).toMatchObject({ person: 'Person 2', text: '@Eva nach dem Saal fragen, dann Person 2 und Person 21 Bescheid geben' })
    })
    it('stay when a voice gets its name', () => {
        renamePerson(editor, 'Person 2', 'Paul')
        expect(lines()).toContainEqual(expect.stringContaining('[ ] Paul: '))
        expect(editor.getText()).toContain('Paul: @Eva nach dem Saal fragen, dann Paul und Person 21 Bescheid geben (00:01:00)')
        expect(listMentioned()).toEqual(['Eva'])
    })
    it('… and so do bold words', () => {
        editor.commands.setContent('<h1>x</h1><hr><h2>Overview</h2><p><strong>Tasks</strong></p><ul data-type="taskList"><li><p>Person 2: <strong>heute</strong> anrufen</p></li></ul>')
        renamePerson(editor, 'Person 2', 'Paul')
        expect(lines()).toContainEqual(expect.stringContaining('Paul: **heute** anrufen'))
    })
    it('stay when the line is changed or gets another kind, as long as they are named in it', () => {
        const [note] = readNotes(editor)
        const changed = { ...note, text: 'Morgen @Eva fragen' }
        expect(changeNote(editor, note, changed)).toBe(true)
        expect([editor.getText().includes('Person 2: Morgen @Eva fragen (00:01:00)'), listMentioned()]).toEqual([true, ['Eva']])
        expect(changeNote(editor, changed, { ...changed, kind: 'question', person: '' })).toBe(true)
        expect(listMentioned()).toEqual(['Eva'])
        const [question] = readNotes(editor)
        changeNote(editor, question, { ...question, text: 'Wer fragt?' })
        expect(listMentioned()).toEqual([])
    })
    it('can be the one who does it', () => {
        editor.commands.setContent('<h1>x</h1><hr>')
        addNote(editor, { kind: 'task', text: 'Saal buchen', person: 'Eva', at: 60 })
        mention('Eva', 'Eva')
        const [note] = readNotes(editor)
        expect(note).toEqual({ kind: 'task', text: 'Saal buchen', person: 'Eva', userId: 'eva', at: 60 })
        changeNote(editor, note, { ...note, text: 'Saal reservieren' })
        expect([editor.getText().includes('@Eva: Saal reservieren (00:01:00)'), listMentioned()]).toEqual([true, ['Eva']])
    })
})

describe('the account of whoever has a task', () => {
    const own = { kind: 'task', text: 'Liste schicken', person: 'Pablo Moser', userId: 'pablo', at: 60 }
    const listAccounts = () => { const found = []; editor.state.doc.descendants((node) => { if (node.type.name === 'mention') found.push(`${node.attrs.label}=${node.attrs.id}`) }); return found }
    const line = () => editor.getText().split('\n').find(text => /\(00:01:00\)/.test(text))
    const read = () => readNotes(editor)[0]

    it('is a mention in the document, and is read from there', () => {
        addNote(editor, own)
        expect([read(), listAccounts(), line()]).toEqual([own, ['Pablo Moser=pablo'], '@Pablo Moser: Liste schicken (00:01:00)'])
        // Nobody else in the overview has one
        addNote(editor, { ...decision, userId: 'pablo' })
        expect(listAccounts()).toHaveLength(1)
        expect(readTranscript(editor.getText()).notes.task).toEqual(['Pablo Moser: Liste schicken'])
    })
    it.each([['Dr. Eva Berger'], ['Berger, Eva (IT)'], ['Eva: Berger']])('a name may have any letters: %s', (person) => {
        addNote(editor, { ...own, person })
        expect(read()).toEqual({ ...own, person })
    })
    it('a name nobody could read any more stays a name', () => {
        addNote(editor, { ...own, person: 'Eva [IT]' })
        expect([listAccounts(), line()]).toEqual([[], 'Eva [IT]: Liste schicken (00:01:00)'])
    })
    it.each([
        ['from a name', { userId: undefined }, {}, ['Pablo Moser=pablo'], '@Pablo Moser: Liste schicken'],
        ['to a name', {}, { person: 'Frau Huber', userId: undefined }, [], 'Frau Huber: Liste schicken'],
        ['to somebody else', {}, { person: 'Nadja Lang', userId: 'nadja' }, ['Nadja Lang=nadja'], '@Nadja Lang: Liste schicken'],
        ['to somebody with the very same name', {}, { userId: 'pablo2' }, ['Pablo Moser=pablo2'], '@Pablo Moser: Liste schicken'],
        ['to nobody', {}, { person: '', userId: undefined }, [], 'Liste schicken'],
        ['from nobody', { person: '', userId: undefined }, {}, ['Pablo Moser=pablo'], '@Pablo Moser: Liste schicken'],
        ['with other words', {}, { text: 'Plan schicken' }, ['Pablo Moser=pablo'], '@Pablo Moser: Plan schicken'],
        ['to a decision', {}, { kind: 'decision', text: 'Pablo Moser: Liste schicken', person: '', userId: undefined }, [], 'Pablo Moser: Liste schicken'],
    ])('changes %s', (what, before, after, accounts, text) => {
        const note = { ...own, ...before }
        addNote(editor, note)
        expect(changeNote(editor, note, { ...own, ...after })).toBe(true)
        expect([listAccounts(), line()]).toEqual([accounts, `${text} (00:01:00)`])
    })
    it('somebody mentioned in the words stays, with and without a person', () => {
        addNote(editor, own)
        editor.view.dispatch(editor.state.tr.replaceWith(...(() => { let at; editor.state.doc.descendants((node, pos) => { if (node.isText && node.text.includes('Liste')) at = pos + node.text.indexOf('Liste') }); return [at, at + 5] })(), editor.state.schema.nodes.mention.create({ id: 'eva', label: 'Eva' })))
        const note = read()
        expect(note.text).toBe('@Eva schicken')
        changeNote(editor, note, { ...note, person: '', userId: undefined })
        expect([listAccounts(), line()]).toEqual([['Eva=eva'], '@Eva schicken (00:01:00)'])
        changeNote(editor, read(), { ...read(), person: 'Pablo Moser', userId: 'pablo' })
        expect([listAccounts(), line()]).toEqual([['Pablo Moser=pablo', 'Eva=eva'], '@Pablo Moser: @Eva schicken (00:01:00)'])
    })
    it('comes when "Person 2" gets its name, already during the recording', () => {
        addNote(editor, { ...own, person: 'Person 2', userId: undefined })
        renamePerson(editor, 'Person 2', 'Pablo Moser', { userId: 'pablo' })
        expect([read(), listAccounts()]).toEqual([own, ['Pablo Moser=pablo']])
        // It was somebody else
        renamePerson(editor, 'Pablo Moser', 'Nadja Lang', { before: 'pablo', userId: 'nadja' })
        expect(read()).toEqual({ ...own, person: 'Nadja Lang', userId: 'nadja' })
        renamePerson(editor, 'Nadja Lang', 'Frau Huber', { before: 'nadja' })
        expect(read()).toEqual({ kind: 'task', text: 'Liste schicken', person: 'Frau Huber', at: 60 })
    })
    it('comes with the name of a voice after the end, and what stands beside it stays', () => {
        appendSection(editor, { ...spoken, speaker: 'B', startTime: 60, endTime: 70 }, 'Person 2')
        editor.view.dispatch(editor.state.tr)
        addNote(editor, { ...own, person: 'Person 2', userId: undefined })
        addNote(editor, { ...own, at: 61, person: 'Pablo Moser', userId: undefined, text: 'Stand schon da' })
        assignPerson(editor, 'name:Person 2', { name: 'Pablo Moser', userId: 'pablo' }, null, renameInNotes, [], true, passTasks)
        expect(readNotes(editor).map(({ person, userId }) => [person, userId])).toEqual([['Pablo Moser', 'pablo'], ['Pablo Moser', 'pablo']])
        assignPerson(editor, 'user:pablo', { name: 'Nadja Lang', userId: 'nadja' }, null, renameInNotes, [], true, passTasks)
        expect(readNotes(editor).map(({ person, userId }) => [person, userId])).toEqual([['Nadja Lang', 'nadja'], ['Nadja Lang', 'nadja']])
    })
    it('nobody guesses if two people have the name', () => {
        appendSection(editor, { ...spoken, speaker: 'B', startTime: 60, endTime: 70 }, 'Person 2')
        appendSection(editor, { ...spoken, speaker: 'C', startTime: 80, endTime: 90 }, 'Pablo Moser')
        addNote(editor, { ...own, userId: undefined })
        assignPerson(editor, 'name:Person 2', { name: 'Pablo Moser', userId: 'pablo' }, null, renameInNotes, [], true, passTasks)
        expect(listAccounts()).toEqual(['Pablo Moser=pablo'])
        expect(read().userId).toBeUndefined()
    })
})

/**
 * Whoever helps writes down the first entry before the first section has reached them, and Yjs puts the entry below it. With two
 * documents and the real Yjs: late.sh in the test folder.
 */
describe('an overview that has landed below a section', () => {
    const HEADER = '<h1>Budgetrunde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
    const section = (name, from, text) => `<p><strong>${name}</strong> <em>(00:00:${from} - 00:00:${Number(from) + 5})</em></p><p>${text}</p>`
    const [first, second] = [section('Anna', '10', 'Guten Morgen.'), section('Ben', '20', 'Ich rufe an.')]
    const list = (title, ...entries) => `<p><strong>${title}</strong></p><ul>${entries.map(entry => `<li><p>${entry}</p></li>`).join('')}</ul>`
    const decided = list('Beschlüsse', 'Der Ahorn wird gepflanzt <em>(00:00:09)</em>', 'Selbst getippt')
    const LATE = `<h2>Überblick</h2>${decided}`
    const open = (html) => { editor.commands.setContent(HEADER + html); return editor }
    const texts = () => readNotes(editor).map(({ kind, text }) => `${kind}: ${text}`)
    const own = () => listSections(editor).map(({ text }) => text)

    it.each([
        ['between two sections', first + LATE + second],
        ['at the end', first + second + LATE],
        ['above, as it should be', LATE + first + second],
        ['below another one, as in a real call', LATE.replace(decided, list('Aufgaben', 'Gießen <em>(00:00:00)</em>')) + first + LATE + second],
        ['without its heading, because that was known to both', `<h2>Überblick</h2>${list('Aufgaben', 'Gießen')}${first}${decided}${second}`],
        ['without any heading, because somebody has removed the only other entry', first + decided + second],
        ['above without a heading, for the same reason', decided + first + second],
    ])('is read, and nobody has said it: %s', (name, html) => {
        open(html)
        expect(texts()).toEqual(expect.arrayContaining(['decision: Der Ahorn wird gepflanzt', 'decision: Selbst getippt']))
        expect(own()).toEqual(['Guten Morgen.', 'Ich rufe an.'])
        expect(listPassages(editor).map(({ text }) => text)).toEqual(['Guten Morgen.', 'Ich rufe an.'])
        expect(listSaid(editor.state.doc).map(({ text }) => text).filter(Boolean)).toEqual(['Guten Morgen.', 'Ich rufe an.'])
        const { notes, body, participants } = readTranscript(textWithOverviewAbove(editor.state.doc) ?? editor.state.doc.children.flatMap(({ type, children, plainText }) => /List/.test(type.name) ? children.map(item => item.plainText) : [plainText]).join('\n\n'))
        if (html.includes('Überblick')) expect(notes.decision).toEqual(['Der Ahorn wird gepflanzt', 'Selbst getippt'])
        expect(Object.values(notes).flat()).not.toContain('Überblick')
        expect(body).toBe('Anna (00:00:10 - 00:00:15)\nGuten Morgen.\nBen (00:00:20 - 00:00:25)\nIch rufe an.')
        expect(participants).toEqual(['Anna', 'Ben'])
    })

    it.each([
        ['a heading with text', '<h2>Überblick</h2><p>Alles gut.</p>'],
        ['a heading with a list', '<h2>Notizen</h2><ul><li><p>Milch</p></li></ul>'],
        ['a heading of another level', '<h3>Overview</h3><p>Alles gut.</p>'],
        ['a list in the middle of what was said', `${list('Notizen', 'Milch')}<p>Und weiter.</p>`],
        ['the word alone', '<p>Notizen</p><ul><li><p>Milch</p></li></ul>'],
        ['a list without any overview', list('Notizen', 'Milch')],
    ])('what people write themselves stays what it is: %s', (name, html) => {
        open(first + html + second)
        expect(readNotes(editor)).toEqual([])
        expect(own()[0]).not.toBe('Guten Morgen.')
        expect(textWithOverviewAbove(editor.state.doc)).toBeNull()
        const before = editor.getHTML()
        addNote(editor, decision)
        expect(editor.getHTML()).toContain(before.slice(before.indexOf('<p><strong>Anna')))
    })

    it('stays where it is, and new entries go above the first section, where nothing can cross', () => {
        open(first + LATE + second)
        addNote(editor, { kind: 'decision', text: 'Neu', person: '', at: 30 })
        expect(editor.getHTML()).toBe(`${HEADER}<h2>Überblick</h2>${list('Beschlüsse', 'Neu <em>(00:00:30)</em>')}${first}${LATE}${second}<p></p>`)
        // By time, among those above
        expect(texts()).toEqual(['decision: Der Ahorn wird gepflanzt', 'decision: Neu', 'decision: Selbst getippt'])
    })

    it('can be changed, moved to another kind and removed, and leaves no heading behind', () => {
        open(first + LATE + second)
        const [maple, typed] = readNotes(editor)
        changeNote(editor, maple, { ...maple, text: 'Die Eiche wird gepflanzt' })
        expect(editor.getHTML()).toBe(`${HEADER}${first}${LATE.replace('Der Ahorn', 'Die Eiche')}${second}<p></p>`)
        expect(removeNote(editor, typed)).toBe(true)
        editor.transactions.length = 0
        changeNote(editor, readNotes(editor)[0], { ...maple, kind: 'task', text: 'Eiche pflanzen' })
        expect(editor.getHTML()).toBe(`${HEADER}<h2>Überblick</h2>${list('Aufgaben', 'Eiche pflanzen <em>(00:00:09)</em>')}${first}${second}<p></p>`)
        removeNote(editor, readNotes(editor)[0])
        expect(editor.getHTML()).toBe(`${HEADER}${first}${second}<p></p>`)
    })

    it('does not get what is still being said, also if somebody has corrected the section above it', () => {
        const said = { speaker: 'A', text: 'Guten Morgen.', startTime: 10, endTime: 15 }
        open(first.replace('Guten Morgen.', 'Schönen Tag') + LATE)
        continueSection(editor, said, { ...said, text: 'Guten Morgen. Wir beginnen.', endTime: 18 }, 'Wir beginnen.', true)
        expect(own()).toEqual(['Schönen Tag Wir beginnen.'])
        expect(texts()).toHaveLength(2)
    })

    it('stays whole when the sections around it get a name, are joined or cut', () => {
        open(first + LATE + second)
        assignPerson(editor, 'name:Ben', { name: 'Anna', userId: null })
        expect(texts()).toHaveLength(2)
        open(first.replace('Guten Morgen.', 'Guten Morgen. Hallo Anna.') + LATE + second)
        splitSection(editor, { name: 'Cem', userId: null }, { start: 10, end: 15, rest: 'Hallo Anna.' })
        expect(own()).toEqual(['Guten Morgen.', 'Hallo Anna.', 'Ich rufe an.'])
        expect(texts()).toHaveLength(2)
    })

    it('follows a new name', () => {
        open(first + `<h2>Überblick</h2>${list('Aufgaben', 'Person 2: anrufen <em>(00:00:09)</em>')}` + second)
        renamePerson(editor, 'Person 2', 'Ben')
        expect(readNotes(editor)[0].person).toBe('Ben')
        expect(hasOverview(editor)).toBe(true)
        // Also if a kind without a heading stands above the overview
        const task = list('Aufgaben', 'Person 2: anrufen <em>(00:00:09)</em>')
        open(`${task}<h2>Überblick</h2>${task}${first}${task}${second}`)
        renamePerson(editor, 'Person 2', 'Benjamin Berger')
        expect(readNotes(editor).map(({ person, text }) => `${person}: ${text}`)).toEqual(Array(3).fill('Benjamin Berger: anrufen'))
    })
})

describe('a voice gets its name, and tasks follow the account', () => {
    const ben = { name: 'Ben Wolf', userId: 'ben2' }
    const name = (isShared) => assignPerson(editor, 'name:Person 2', ben, null, renameInNotes, [], true, passTasks, isShared)
    beforeEach(() => {
        addNote(editor, { ...task, person: 'Ben Wolf' })
        appendSection(editor, { speaker: 'B', text: 'Gern.', startTime: 20, endTime: 21 }, 'Person 2')
    })
    const accounts = () => readNotes(editor).map(({ person, userId }) => [person, userId])

    it('but nobody gets one by the name alone if somebody else who takes part has the same, also without having said anything', () => {
        name(true)
        expect(accounts()).toEqual([['Ben Wolf', undefined]])
        expect(listSections(editor).at(-1)).toMatchObject(ben)
    })
    it('if there is only one, the task is theirs', () => {
        name(false)
        expect(accounts()).toEqual([['Ben Wolf', 'ben2']])
    })
})

it('a task for an account is nothing that was said, also if nothing was recognized', () => {
    editor.commands.setContent('<h1>Budgetrunde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>')
    addNote(editor, { ...task, userId: 'miriam' })
    expect(readNotes(editor)[0].userId).toBe('miriam')
    expect(countMentions(editor.state.doc)).toBe(0)
})
