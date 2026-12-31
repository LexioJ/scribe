import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, values = {}) => text.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match) }))

import { createFakeTiptap } from './fakeTiptap.js'
import { adoptAgenda, keepAgenda, parseLine, readAgenda, readAgendaTitle, writeAgenda } from '../../src/utils/agendaDocument.js'
import { addNote, hasOverview, listPassages, readNotes } from '../../src/utils/notesDocument.js'
import { readTranscript, withoutItemNumbers } from '../../src/utils/minutes.js'
import { appendSection, listBlocks, listSections } from '../../src/utils/transcriptDocument.js'

let editor
let entries
const HEADER = '<h1>Budgetrunde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
const decision = { kind: 'decision', text: 'Die Einführung startet am 1. März.', person: '', at: 751 }
const say = (text = 'Guten Morgen.', startTime = 1) => appendSection(editor, { text, startTime, endTime: startTime + 4 }, '@Anna Berger')
const entry = (id, title, more = {}) => ({ id, number: id, title, at: null, mark: null, ...more })
const write = () => writeAgenda(editor, entries)
/** Below the line under the date, a line for each block and each item */
const lines = () => editor.state.doc.children.slice(3).flatMap(node => /List/.test(node.type.name) ? node.children.map(item => `- ${item.plainText}`) : node.plainText || [])
const agenda = () => lines().filter(line => /^- /.test(line)).map(line => line.slice(2))
/** What a user does by hand with a line */
function remove(text) {
    const { tr, doc } = editor.state
    doc.forEach((list, at) => list.type.name === 'bulletList' && list.forEach((item, offset) => { if (item.plainText.includes(text)) tr.delete(at + 1 + offset, at + 1 + offset + item.nodeSize) }))
    editor.view.dispatch(tr)
}

beforeEach(() => {
    editor = createFakeTiptap()
    editor.commands.setContent(HEADER)
    entries = [entry(1, 'Budget', { at: 130, mark: 'now' }), entry(2, 'Hiring'), entry(3, 'Party')]
})

describe('its heading is the word of the bot somebody has chosen', () => {
    it.each([['en', 'Agenda'], ['de', 'Agenda'], ['de_DE', 'Tagesordnung'], ['it', 'Agenda'], [undefined, 'Agenda']])('%s: %s', (language, word) => {
        writeAgenda(editor, entries, language)
        expect(lines()[0]).toBe(word)
        expect(readAgendaTitle(editor)).toBe(word)
        expect(readAgenda(editor)).toHaveLength(3)
        say()
        addNote(editor, decision)
        expect(readNotes(editor)).toEqual([decision])
        const read = readTranscript(`Runde\n\nScribe - 25.12.2026, 10:02:00\n\n${lines().join('\n\n').replace(/^- /gm, '')}`)
        expect([read.agenda.length, Object.keys(read.notes)]).toEqual([3, ['decision']])
    })
    it('a document keeps the word it has, whatever bot is chosen later', () => {
        writeAgenda(editor, entries, 'de_DE')
        entries.push(entry(4, 'Lunch'))
        writeAgenda(editor, entries, 'de')
        expect(lines().filter(line => /^(?:Agenda|Tagesordnung)$/.test(line))).toEqual(['Tagesordnung'])
        expect(readAgenda(editor)).toHaveLength(4)
    })
    it('without an agenda there is no word', () => { expect(readAgendaTitle(editor)).toBeNull() })
})

describe('the agenda in the document', () => {
    it('stands below the date, above everything else', () => {
        addNote(editor, decision)
        say()
        write()
        expect(lines()).toEqual(['Agenda', '- 1. Budget (00:02:10) – now', '- 2. Hiring', '- 3. Party', 'Overview', 'Decisions', '- Die Einführung startet am 1. März. (00:12:31)', 'Transcript', '@Anna Berger (00:00:01 - 00:00:05)', 'Guten Morgen.'])
    })

    it('goes on with the next item, with single changes and without undo', () => {
        write()
        say()
        editor.transactions.length = 0
        Object.assign(entries[0], { mark: null })
        Object.assign(entries[1], { at: 875, mark: 'now' })
        write()
        expect(agenda()).toEqual(['1. Budget (00:02:10)', '2. Hiring (00:14:35) – now', '3. Party'])
        expect(editor.transactions).toHaveLength(2)
        expect(editor.transactions.every(({ meta }) => meta.addToHistory === false)).toBe(true)
        write()
        expect(editor.transactions).toHaveLength(2)
    })

    it('says at the end what was not reached', () => {
        write()
        entries[0].mark = null
        entries[1].mark = 'done'
        entries[2].mark = 'notReached'
        write()
        expect(agenda()).toEqual(['1. Budget (00:02:10)', '2. Hiring – done', '3. Party – not reached'])
        // The transcript goes on after all
        Object.assign(entries[2], { at: 900, mark: 'now' })
        write()
        expect(agenda()[2]).toBe('3. Party (00:15:00) – now')
    })

    it('takes over new items, other titles and another order, with the numbers of the bot', () => {
        write()
        entries.splice(1, 0, entry(9, 'Printer', { number: 2 }))
        entries[2].number = 3
        entries[3].number = 4
        write()
        expect(agenda()).toEqual(['1. Budget (00:02:10) – now', '2. Printer', '3. Hiring', '4. Party'])
        entries[2].title = 'Hiring in May'
        entries = [entries[0], entries[3], entries[2], entries[1]]
        entries.forEach((item, i) => { item.number = i + 1 })
        write()
        expect(agenda()).toEqual(['1. Budget (00:02:10) – now', '2. Party', '3. Hiring in May', '4. Printer'])
    })

    it('moves the first one to the end and back', () => {
        write()
        for (const order of [[1, 2, 0], [2, 0, 1]]) {
            entries = order.map(i => entries[i])
            entries.forEach((item, i) => { item.number = i + 1 })
            write()
            expect(agenda().map(line => parseLine(line).title)).toEqual(entries.map(({ title }) => title))
        }
    })

    it('forgets what was taken off before anybody talked about it, and keeps the rest without a number', () => {
        write()
        entries = [{ ...entries[2], number: 1 }, { ...entries[0], number: null, mark: 'removed' }, { ...entries[1], isWithdrawn: true }]
        write()
        expect(agenda()).toEqual(['1. Party', 'Budget (00:02:10) – removed'])
    })

    it('goes completely if nothing is left of it, and may come back', () => {
        entries = [entry(1, 'Budget')]
        write()
        say()
        entries[0].isWithdrawn = true
        write()
        expect(lines()).toEqual(['@Anna Berger (00:00:01 - 00:00:05)', 'Guten Morgen.'])
        entries = [entry(2, 'Hiring')]
        write()
        expect(lines()[0]).toBe('Agenda')
    })

    it('stands in front of what is there if somebody has removed the line below the date', () => {
        editor.commands.setContent('<h1>Budgetrunde</h1>')
        write()
        say()
        expect(editor.getText()).toContain('Budgetrunde\n\nAgenda')
        expect(listSections(editor)).toHaveLength(1)
    })
})

describe('what people change', () => {
    beforeEach(() => { write(); say() })

    it('a corrected title stays, also if the bot has another one', () => {
        editor.type('Hiring', 'Hiring two developers')
        Object.assign(entries[1], { title: 'Hiring!', at: 875, mark: 'now' })
        entries[0].mark = null
        write()
        entries[1].mark = null
        write()
        expect(agenda()).toEqual(['1. Budget (00:02:10)', '2. Hiring two developers (00:14:35)', '3. Party'])
    })

    it('a title in completely other words is known by its number, and one without a number by its words', () => {
        editor.type('Hiring', 'People')
        editor.type('3. Party', 'Party in the garden')
        Object.assign(entries[1], { at: 875, mark: 'now' })
        entries[2].mark = 'notReached'
        write()
        expect(agenda().slice(1)).toEqual(['2. People (00:14:35) – now', 'Party in the garden – not reached'])
    })

    it('what stands behind the time stays, and "now" still goes', () => {
        editor.type(' – now', ' – now, with the figures of May')
        entries[0].mark = null
        write()
        expect(agenda()[0]).toBe('1. Budget (00:02:10), with the figures of May')
    })

    it('a removed time does not come back', () => {
        editor.type(' (00:02:10)', '')
        entries[0].mark = null
        write()
        expect(agenda()[0]).toBe('1. Budget')
    })

    it('a deleted line does not come back, whatever happens to its item', () => {
        remove('Hiring')
        Object.assign(entries[1], { at: 875, mark: 'now' })
        write()
        entries[1].mark = null
        entries.push(entry(4, 'Lunch'))
        write()
        expect(agenda()).toEqual(['1. Budget (00:02:10) – now', '3. Party', '4. Lunch'])
    })

    it('… unless they take that back', () => {
        const before = editor.state.doc
        remove('Hiring')
        entries[0].mark = null
        write()
        expect(entries[1].isGone).toBe(true)
        editor.state.doc = before
        Object.assign(entries[1], { at: 875, mark: 'now' })
        write()
        expect(agenda()[1]).toBe('2. Hiring (00:14:35) – now')
    })

    it('after the whole agenda was deleted, nothing is written any more', () => {
        const { doc } = editor.state
        editor.state.doc = doc.with(doc.children.filter((node, i) => i < 3 || i > 4))
        const text = editor.getText()
        entries.push(entry(4, 'Lunch'))
        entries[0].mark = null
        write()
        write()
        expect(editor.getText()).toBe(text)
    })

    it('a line of their own stays where it is', () => {
        const { schema, tr, doc } = editor.state
        const list = listBlocks(doc).find(({ node }) => node.type.name === 'bulletList')
        editor.view.dispatch(tr.insert(list.pos + 1 + list.node.child(0).nodeSize, schema.nodes.listItem.create(null, [schema.nodes.paragraph.create(null, [schema.text('Coffee')])])))
        entries = [entries[0], { ...entries[2], number: 2 }, { ...entries[1], number: 3 }]
        write()
        expect(agenda()).toContain('Coffee')
        expect(agenda().filter(line => line !== 'Coffee')).toEqual(['1. Budget (00:02:10) – now', '2. Party', '3. Hiring'])
    })

    it('something added below an item keeps it when the item is taken off', () => {
        const { schema, tr, doc } = editor.state
        const list = listBlocks(doc).find(({ node }) => node.type.name === 'bulletList')
        const at = list.pos + 1 + list.node.child(0).nodeSize + list.node.child(1).nodeSize - 1
        editor.view.dispatch(tr.insert(at, schema.nodes.paragraph.create(null, [schema.text('Ask Ben')])))
        entries[1].isWithdrawn = true
        write()
        expect(editor.getText()).toContain('Ask Ben')
    })

    it('… and so does a corrected title, without its number: another item has that now', () => {
        editor.type('Hiring', 'Hiring in May')
        entries = [entries[0], { ...entries[2], number: 2 }, { ...entries[1], number: null, mark: 'removed', isWithdrawn: true }]
        write()
        entries[1].mark = 'notReached'
        write()
        expect(agenda()).toEqual(['1. Budget (00:02:10) – now', '2. Party – not reached', 'Hiring in May – removed'])
    })

    it('a line of their own with the same number is not taken for an item', () => {
        const { schema, tr, doc } = editor.state
        const list = listBlocks(doc).find(({ node }) => node.type.name === 'bulletList')
        editor.view.dispatch(tr.insert(list.pos + 1, schema.nodes.listItem.create(null, [schema.nodes.paragraph.create(null, [schema.text('2. Coffee')])])))
        editor.type('Hiring', 'Hiring in May')
        entries[1].mark = 'notReached'
        write()
        expect(agenda()).toEqual(['2. Coffee', '1. Budget (00:02:10) – now', '2. Hiring in May – not reached', '3. Party'])
    })

    it('their own lines and the heading stay if the bot has nothing any more, and new items join them', () => {
        const { schema, tr, doc } = editor.state
        const list = listBlocks(doc).find(({ node }) => node.type.name === 'bulletList')
        editor.view.dispatch(tr.insert(list.pos + 1, schema.nodes.listItem.create(null, [schema.nodes.paragraph.create(null, [schema.text('Coffee')])])))
        for (const item of entries) Object.assign(item, { isWithdrawn: true })
        write()
        expect(lines().slice(0, 2)).toEqual(['Agenda', '- Coffee'])
        entries = [entry(7, 'Lunch', { number: 1 })]
        write()
        expect(lines().slice(0, 3)).toEqual(['Agenda', '- 1. Lunch', '- Coffee'])
        expect(lines().filter(line => line === 'Agenda')).toHaveLength(1)
    })

    it('the heading may have other words', () => {
        editor.type('Agenda', 'What we talk about')
        entries[0].mark = null
        write()
        expect(agenda()[0]).toBe('1. Budget (00:02:10)')
    })
})

describe('whoever reads the document', () => {
    it('finds the same items', () => {
        write()
        expect(readAgenda(editor)).toEqual([
            { number: 1, title: 'Budget', at: 130, mark: 'now' }, { number: 2, title: 'Hiring', at: null, mark: null }, { number: 3, title: 'Party', at: null, mark: null },
        ])
        expect(parseLine('3. Fest – nicht behandelt')).toEqual({ number: 3, title: 'Fest', at: null, mark: 'notReached' })
        expect(parseLine('Q1 – Q2 (draft)')).toEqual({ number: null, title: 'Q1 – Q2 (draft)', at: null, mark: null })
    })

    it('finds none where there is none', () => {
        expect(readAgenda(editor)).toBeNull()
        addNote(editor, decision)
        expect(readAgenda(editor)).toBeNull()
    })

    it.each([['the agenda first', [write, () => addNote(editor, decision)]], ['the overview first', [() => addNote(editor, decision), write]]])('the overview is still the overview: %s', (name, steps) => {
        steps.forEach(step => step())
        say()
        addNote(editor, { ...decision, kind: 'point', text: '40.000 Euro.' })
        expect(readNotes(editor).map(({ kind, text }) => [kind, text])).toEqual([['decision', decision.text], ['point', '40.000 Euro.']])
        expect(hasOverview(editor)).toBe(true)
        expect(lines().filter(line => line === 'Overview')).toHaveLength(1)
        expect(readAgenda(editor)).toHaveLength(3)
        expect(listPassages(editor)).toEqual([expect.objectContaining({ text: 'Guten Morgen.' })])
    })

    it.each([['', 7], [', and somebody has deleted a heading', 6]])('… also if both were written in the same moment and the agenda stands below%s', (name, behind) => {
        addNote(editor, decision)
        const overview = editor.state.doc.children.slice(3, behind)
        editor.commands.setContent(HEADER)
        write()
        say()
        const { doc } = editor.state
        editor.state.doc = doc.with([...doc.children.slice(0, 3), ...overview, ...doc.children.slice(3)])
        addNote(editor, { ...decision, kind: 'task', text: 'Angebot holen' })
        expect(lines().filter((line, i) => line !== 'Transcript' || i > 5).slice(0, 7)).toEqual(['Overview', 'Decisions', `- ${decision.text} (00:12:31)`, 'Tasks', '- Angebot holen (00:12:31)', 'Agenda', '- 1. Budget (00:02:10) – now'])
        entries[0].mark = null
        write()
        expect(readAgenda(editor)[0].mark).toBeNull()
        expect(readNotes(editor)).toHaveLength(2)
        expect(readAgenda(editor)).toHaveLength(3)
    })

    it('entries whose heading is gone are still found below it', () => {
        write()
        addNote(editor, decision)
        say()
        const { doc } = editor.state
        editor.state.doc = doc.with(doc.children.filter(({ plainText }) => plainText !== 'Overview'))
        expect(readNotes(editor).map(({ text }) => text)).toEqual([decision.text])
    })

    it('… on both sides of the agenda', () => {
        addNote(editor, decision)
        const overview = editor.state.doc.children.slice(3, 6)
        editor.commands.setContent(HEADER)
        addNote(editor, { ...decision, kind: 'task', text: 'Angebot holen' })
        write()
        say()
        const { doc } = editor.state
        editor.state.doc = doc.with([...doc.children.slice(0, 3), ...overview, ...doc.children.slice(3)])
        expect(readNotes(editor).map(({ text }) => text).sort()).toEqual(['Angebot holen', decision.text])
        expect(readAgenda(editor)).toHaveLength(3)
    })

    it('an entry of the overview is never taken for an item', () => {
        entries = [entry(1, 'Decide about the printer')]
        write()
        addNote(editor, { ...decision, text: 'Decide about the printer' })
        remove('1. Decide')
        entries[0].mark = 'notReached'
        write()
        expect(readNotes(editor)[0].text).toBe('Decide about the printer')
    })

    it('an agenda from before a reload is recognized, without memory', () => {
        write()
        const again = [entry(1, 'Budget', { at: 130 }), entry(2, 'Hiring', { at: 875, mark: 'now' }), entry(3, 'Party'), entry(4, 'Lunch')]
        adoptAgenda(editor, again)
        writeAgenda(editor, again)
        expect(agenda()).toEqual(['1. Budget (00:02:10)', '2. Hiring (00:14:35) – now', '3. Party', '4. Lunch'])
        expect(lines().filter(line => line === 'Agenda')).toHaveLength(1)
    })
})

describe('the planned minutes', () => {
    beforeEach(() => { entries = [entry(1, 'Budget', { planned: 10, at: 130, mark: 'now' }), entry(2, 'Hiring (5 min)', { planned: 15 }), entry(3, 'Party')] })
    /** The page is loaded anew. The titles come from the bot again. */
    const reload = (more = {}) => { entries = JSON.parse(JSON.stringify(keepAgenda(entries))).map((kept, i) => ({ ...entries[i], written: undefined, ...kept, ...more[kept.id] })); adoptAgenda(editor, entries) }

    it('stand behind the title, in front of the time, and whoever reads the document finds them', () => {
        write()
        expect(agenda()).toEqual(['1. Budget (10 min) (00:02:10) – now', '2. Hiring (5 min) (15 min)', '3. Party'])
        expect(readAgenda(editor)).toEqual([
            { number: 1, title: 'Budget', planned: 10, at: 130, mark: 'now' }, { number: 2, title: 'Hiring (5 min)', planned: 15, at: null, mark: null }, { number: 3, title: 'Party', at: null, mark: null },
        ])
    })

    it('go on with one change for each line', () => {
        write()
        editor.transactions.length = 0
        entries[0].mark = 'took:12'
        Object.assign(entries[1], { at: 875, mark: 'now' })
        write()
        expect(agenda()).toEqual(['1. Budget (10 min) (00:02:10) – took 12 min', '2. Hiring (5 min) (15 min) (00:14:35) – now', '3. Party'])
        expect(readAgenda(editor)[0]).toEqual({ number: 1, title: 'Budget', planned: 10, at: 130, mark: 'took:12' })
        expect(editor.transactions).toHaveLength(2)
    })

    it.each([['early:3', 'now, began 3 min before the transcript'], ['again', 'now again'], ['took:120', 'took 120 min']])('%s', (mark, words) => {
        entries[0].mark = mark
        write()
        expect(agenda()[0]).toBe(`1. Budget (10 min) (00:02:10) – ${words}`)
        expect(readAgenda(editor)[0].mark).toBe(mark)
        entries[0].mark = null
        write()
        expect(agenda()[0]).toBe('1. Budget (10 min) (00:02:10)')
    })

    it('change with the bot, also together with everything else', () => {
        write()
        entries = [entries[1], entries[0], entries[2]]
        Object.assign(entries[0], { number: 1, planned: 20, title: 'People (5 min)', at: 900, mark: 'now' })
        Object.assign(entries[1], { number: 2, planned: 30, mark: null })
        entries[2].planned = 5
        write()
        expect(agenda()).toEqual(['1. People (5 min) (20 min) (00:15:00) – now', '2. Budget (30 min) (00:02:10)', '3. Party (5 min)'])
    })

    it('come later, in front of a time and a word that stand there already', () => {
        entries[0].planned = null
        write()
        entries[0].planned = 10
        write()
        expect(agenda()[0]).toBe('1. Budget (10 min) (00:02:10) – now')
    })

    it('that people have changed or taken away stay as they are', () => {
        write()
        editor.type('(10 min)', '(25 min)')
        editor.type(' (15 min)', '')
        Object.assign(entries[0], { planned: 12, mark: null })
        Object.assign(entries[1], { planned: 5, at: 900, mark: 'now' })
        write()
        expect(agenda().slice(0, 2)).toEqual(['1. Budget (25 min) (00:02:10)', '2. Hiring (5 min) (00:15:00) – now'])
        entries[1].planned = 7 // "(5 min)" is their title
        write()
        expect(agenda()[1]).toBe('2. Hiring (5 min) (00:15:00) – now')
    })

    it('after a reload nothing stands there twice, and corrections stay', () => {
        write()
        editor.type('Party', 'Party (5 min)')
        editor.type('(10 min)', '(25 min)')
        reload({ 1: { mark: 'took:12' } })
        write()
        expect(agenda()).toEqual(['1. Budget (25 min) (00:02:10) – took 12 min', '2. Hiring (5 min) (15 min)', '3. Party (5 min)'])
        Object.assign(entries[1], { title: 'People', planned: 20 })
        write()
        expect(agenda()[1]).toBe('2. People (20 min)')
    })

    it('a title that sounds like them is still one after a reload', () => {
        entries = [entry(1, 'Break (10 min)')]
        write()
        reload()
        write()
        entries[0].title = 'Lunch'
        write()
        expect(agenda()).toEqual(['1. Lunch'])
    })

    it('in another browser: the first start stands there, so the time is not certain', () => {
        write()
        const again = [entry(1, 'Budget', { planned: 10, at: 700, mark: 'now' }), entry(2, 'Hiring (5 min)', { planned: 15 })]
        adoptAgenda(editor, again)
        expect(again.map(({ isAgain }) => Boolean(isAgain))).toEqual([true, false])
    })
})

describe('the minutes', () => {
    const text = (above) => `Budgetrunde\n\nScribe - 25.12.2026, 10:02:00\n\n${above}\n\nAnna (00:00:01 - 00:00:05)\n\nGuten Morgen.`
    it('know the agenda, without the times', () => {
        const { agenda, notes, body } = readTranscript(text('Agenda\n\n1. Budget (00:02:10)\n\n2. Hiring – not reached\n\nLunch (00:05:00) – removed\n\nOverview\n\nDecisions\n\nWir kaufen. (00:12:31)'))
        expect(agenda).toEqual(['1. Budget', '2. Hiring – not reached', 'Lunch'])
        expect(notes).toEqual({ decision: ['Wir kaufen.'] })
        expect(body).toBe('Anna (00:00:01 - 00:00:05)\nGuten Morgen.')
    })
    it('say what was planned, and what it took if that stands there', () => {
        const { agenda } = readTranscript(text('Tagesordnung\n\n1. Budget (10 min) (00:02:10) – dauerte 12 min\n\n2. Hiring (5 min) (15 min) (00:14:35)\n\n3. Fest (5 min) – nicht behandelt'))
        expect(agenda).toEqual(['1. Budget (10 min planned, took 12 min)', '2. Hiring (5 min) (15 min planned)', '3. Fest (5 min planned) – not reached'])
    })
    it('say only what it took if somebody has deleted the planned minutes', () => {
        const block = '2. Budget (00:10:00) – took 12 min'
        expect(readTranscript(text(`Agenda\n\n${block}`)).agenda).toEqual(['2. Budget (took 12 min)'])
        expect(withoutItemNumbers(`Agenda\n${block}`)).toBe('Agenda\nBudget')
    })
    it('take no number of the agenda for something that was said', () => {
        expect(withoutItemNumbers('Agenda\n1. Budget 2027 (10 min) (00:02:10) – took 12 min\n2. Party\nAnna (00:00:01 - 00:00:05)\n2. Mai (10 min)')).toBe('Agenda\nBudget 2027\nParty\nAnna (00:00:01 - 00:00:05)\n2. Mai (10 min)')
    })
    it('are not misled by an item with the name of a kind', () => {
        expect(readTranscript(text('Tagesordnung\n\nAufgaben\n\nTermine')).notes).toEqual({})
    })
    it('find the overview above it as well', () => {
        expect(readTranscript(text('Überblick\n\nBeschlüsse\n\nWir kaufen. (00:12:31)\n\nTagesordnung\n\n1. Budget'))).toMatchObject({ notes: { decision: ['Wir kaufen.'] }, agenda: ['1. Budget'] })
    })
    it('a transcript called "Agenda" has none, and neither has a dictation with this word', () => {
        const titled = text('Overview\n\nDecisions\n\nWir kaufen.').replace('Budgetrunde', 'Agenda')
        expect(readTranscript(titled)).toMatchObject({ agenda: [], notes: { decision: ['Wir kaufen.'] } })
        expect(readTranscript('Diktat\n\nScribe - 25.12.2026, 10:02:00\n\nAgenda\n\nEin Satz.').body).toBe('Agenda\nEin Satz.')
    })
})
