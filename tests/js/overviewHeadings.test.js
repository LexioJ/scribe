import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { addNote, changeNote, hasOverview, listPassages, listSaid, readNotes, removeNote, textForMinutes } from '../../src/utils/notesDocument.js'
import { writeAgenda } from '../../src/utils/agendaDocument.js'
import { readTranscript } from '../../src/utils/minutes.js'
import { appendSection, assignPerson, continueSection, countWord, listSections, replaceWord, splitSection, textWithOverviewAbove } from '../../src/utils/transcriptDocument.js'

const HEADER = '<h1>Budgetrunde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
const decision = { kind: 'decision', text: 'Der Ahorn bleibt', person: '', at: 9 }
const task = { kind: 'task', text: 'Gießen', person: 'Ben', at: 12 }
const section = (name, from, text) => `<p><strong>${name}</strong> <em>(00:00:${from} - 00:00:${Number(from) + 5})</em></p><p>${text}</p>`
const [first, second] = [section('Anna', '10', 'Guten Morgen.'), section('Ben', '20', 'Ich rufe an.')]
const items = (...entries) => `<ul>${entries.map(entry => `<li><p>${entry}</p></li>`).join('')}</ul>`
const bold = (title, ...entries) => `<p><strong>${title}</strong></p>${items(...entries)}`
const real = (title, ...entries) => `<h4>${title}</h4>${items(...entries)}`

let editor
const open = (html) => { editor = createFakeTiptap(); editor.commands.setContent(HEADER + html); editor.transactions.length = 0 }
/** What stands below title and date, sections as their names */
const outline = () => editor.state.doc.children.slice(3).flatMap(({ type: { name }, attrs, plainText, children }) => name === 'heading' ? [`${'#'.repeat(attrs.level)} ${plainText}`]
    : /List/.test(name) ? children.map(item => `- ${item.plainText.replace(/ \(.*/, '')}`)
        : /\(\d\d:\d\d:\d\d - /.test(plainText) ? [plainText.split(' ')[0]] : children[0]?.marks.includes('strong') ? [`**${plainText}**`] : plainText ? [plainText] : [])
const texts = () => readNotes(editor).map(({ kind, text }) => `${kind}: ${text}`)
const plain = () => textWithOverviewAbove(editor.state.doc) ?? editor.state.doc.children.flatMap(({ type, children, plainText }) => /List/.test(type.name) ? children.map(item => item.plainText) : [plainText]).join('\n\n')
const said = () => listSaid(editor.state.doc).map(({ text }) => text).filter(Boolean)
/** Nobody has said a heading, for nobody who reads the document */
function expectOnlySaid(...spoken) {
    expect(listSections(editor).map(({ text }) => text)).toEqual(spoken)
    expect(listPassages(editor).map(({ text }) => text)).toEqual(spoken)
    expect(said()).toEqual(spoken)
    const { body, participants } = readTranscript(plain())
    expect(body.split('\n').filter((line, i) => i % 2)).toEqual(spoken)
    expect(participants).toEqual(['Anna', 'Ben'].slice(0, spoken.length))
}

beforeEach(() => open(first + second))

describe('the first entry gives the document its structure', () => {
    it('with one insertion, above the first section', () => {
        addNote(editor, decision)
        expect(editor.transactions).toHaveLength(1)
        expect(outline()).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '## Transcript', 'Anna', 'Guten Morgen.', 'Ben', 'Ich rufe an.'])
        addNote(editor, task)
        addNote(editor, { ...decision, kind: 'point', text: 'Es regnet' })
        expect(outline().slice(0, 8)).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '#### Tasks', '- Ben: Gießen', '#### Notes', '- Es regnet', '## Transcript'])
        expect(texts()).toEqual(['decision: Der Ahorn bleibt', 'task: Gießen', 'point: Es regnet'])
        expectOnlySaid('Guten Morgen.', 'Ich rufe an.')
    })
    it('also before anybody has said anything, and what is said later stands below', () => {
        open('')
        addNote(editor, decision)
        expect(said()).not.toContain('Transcript')
        expect(readTranscript(plain())).toMatchObject({ body: '', notes: { decision: ['Der Ahorn bleibt'] } })
        appendSection(editor, { text: 'Hallo.', startTime: 1, endTime: 2 }, 'Anna')
        addNote(editor, task)
        expect(outline()).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '#### Tasks', '- Ben: Gießen', '## Transcript', 'Anna', 'Hallo.'])
        expectOnlySaid('Hallo.')
    })
    it('and the last one takes it along, whatever was there in between', () => {
        const before = editor.getHTML()
        addNote(editor, decision)
        changeNote(editor, decision, { ...decision, kind: 'point' })
        expect(outline().slice(0, 4)).toEqual(['## Overview', '#### Notes', '- Der Ahorn bleibt', '## Transcript'])
        editor.transactions.length = 0
        removeNote(editor, { ...decision, kind: 'point' })
        expect(editor.transactions).toHaveLength(1)
        expect(editor.getHTML()).toBe(before)
        // Undo writes the entry anew
        addNote(editor, decision)
        expect(outline().slice(0, 4)).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '## Transcript'])
    })
})

describe('a document keeps the form it has', () => {
    it('in bold, as 1.3.0 has written it', () => {
        open(`<h2>Überblick</h2>${bold('Beschlüsse', 'Der Ahorn bleibt <em>(00:00:09)</em>')}${first}${second}`)
        addNote(editor, task)
        expect(outline().slice(0, 6)).toEqual(['## Überblick', '**Beschlüsse**', '- Der Ahorn bleibt', '**Aufgaben**', '- Ben: Gießen', 'Anna'])
        for (const note of readNotes(editor)) removeNote(editor, note)
        expect(outline()[0]).toBe('Anna')
        addNote(editor, task)
        expect(outline().slice(0, 4)).toEqual(['## Overview', '#### Tasks', '- Ben: Gießen', '## Transcript'])
    })
    it.each([['H3', 'h3', ''], ['H4', 'h4', ''], ['H3 in bold', 'h3', 'strong'], ['H4 in bold', 'h4', 'strong']])('made by hand with %s', (name, tag, mark) => {
        const title = (text) => `<${tag}>${mark ? `<${mark}>${text}</${mark}>` : text}</${tag}>`
        open(`<h2>Überblick</h2>${title('Beschlüsse')}${items('Der Ahorn bleibt <em>(00:00:09)</em>')}${title('Notizen')}${items('Es regnet <em>(00:00:11)</em>')}<h2>Mitschrift</h2>${first}${second}`)
        expect(texts()).toEqual(['decision: Der Ahorn bleibt', 'point: Es regnet'])
        expect(hasOverview(editor)).toBe(true)
        addNote(editor, task)
        const level = '#'.repeat(Number(tag[1]))
        expect(outline().slice(0, 8)).toEqual(['## Überblick', `${level} Beschlüsse`, '- Der Ahorn bleibt', `${level} Aufgaben`, '- Ben: Gießen', `${level} Notizen`, '- Es regnet', '## Mitschrift'])
        expectOnlySaid('Guten Morgen.', 'Ich rufe an.')
        for (const note of readNotes(editor)) removeNote(editor, note)
        expect(outline()[0]).toBe('Anna')
    })
    it('and the entries of a page from before the update, which writes below the heading', () => {
        open(`<h2>Overview</h2>${real('Decisions', 'Der Ahorn bleibt')}<h2>Transcript</h2>${bold('Notes', 'Es regnet')}${first}`)
        expect(texts()).toEqual(['decision: Der Ahorn bleibt', 'point: Es regnet'])
        addNote(editor, { ...task, person: '', kind: 'question' })
        expect(texts()).toEqual(['decision: Der Ahorn bleibt', 'question: Gießen', 'point: Es regnet'])
        expect(outline().slice(3, 5)).toEqual(['#### Open questions', '- Gießen'])
    })
})

describe('what people make of the heading above the transcript is theirs', () => {
    it('another name stays, and entries go above it', () => {
        addNote(editor, decision)
        editor.type('Transcript', 'Protokoll')
        addNote(editor, task)
        expect(outline().slice(0, 6)).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '#### Tasks', '- Ben: Gießen', '## Protokoll'])
        for (const note of readNotes(editor)) removeNote(editor, note)
        expect(outline().slice(0, 2)).toEqual(['## Protokoll', 'Anna'])
        addNote(editor, task)
        expect(outline().slice(0, 5)).toEqual(['## Overview', '#### Tasks', '- Ben: Gießen', '## Protokoll', 'Anna'])
    })
    it('it stays if they have written something below it', () => {
        open(`<h2>Overview</h2>${real('Decisions', 'Der Ahorn bleibt')}<h2>Transcript</h2><p>Bitte vertraulich</p>${first}`)
        expect(readTranscript(plain()).notes).toEqual({ decision: ['Der Ahorn bleibt'] })
        removeNote(editor, readNotes(editor)[0])
        expect(outline().slice(0, 3)).toEqual(['## Transcript', 'Bitte vertraulich', 'Anna'])
        addNote(editor, task)
        expect(outline().slice(0, 5)).toEqual(['## Overview', '#### Tasks', '- Ben: Gießen', '## Transcript', 'Bitte vertraulich'])
    })
    it('one of their own is used, and a deleted one does not come back', () => {
        open(`<h2>Mitschrift</h2>${first}`)
        addNote(editor, decision)
        expect(outline().slice(0, 5)).toEqual(['## Überblick', '#### Beschlüsse', '- Der Ahorn bleibt', '## Mitschrift', 'Anna'])
        open(`<h2>Überblick</h2>${real('Beschlüsse', 'Der Ahorn bleibt')}${first}`)
        addNote(editor, task)
        expect(outline().slice(0, 6)).toEqual(['## Überblick', '#### Beschlüsse', '- Der Ahorn bleibt', '#### Aufgaben', '- Ben: Gießen', 'Anna'])
    })
    it('in the middle of what was said, a heading is an edit', () => {
        open(`${first}<h2>Mitschrift</h2>${second}`)
        expect(said()).toEqual(['Guten Morgen.', 'Mitschrift', 'Ich rufe an.'])
    })
    it('correcting a word does not touch the headings', () => {
        addNote(editor, decision)
        open(`<h2>Überblick</h2>${real('Notizen', 'Die Mitschrift kommt')}<h2>Mitschrift</h2>${section('Anna', '10', 'Die Mitschrift, Notizen.')}`)
        expect(countWord(editor, 'Mitschrift', 'Abschrift')).toBe(2)
        replaceWord(editor, 'Mitschrift', 'Abschrift')
        replaceWord(editor, 'Notizen', 'Notizbuch')
        expect(outline()).toEqual(['## Überblick', '#### Notizen', '- Die Abschrift kommt', '## Mitschrift', 'Anna', 'Die Abschrift, Notizbuch.'])
    })
    it('… but in a dictation all of them are said', () => {
        open('<h2>Transcript</h2><p>Transcript of today</p>')
        expect(countWord(editor, 'Transcript', 'Notes')).toBe(2)
    })
})

describe('two people write the first at the same moment', () => {
    const LATE = `<h2>Overview</h2>${real('Decisions', 'Der Ahorn bleibt <em>(00:00:09)</em>', 'Selbst getippt')}<h2>Transcript</h2>`
    it.each([
        ['the overview has landed below the first section', first + LATE + second],
        ['… at the end', first + second + LATE],
        ['… and there is another one above', `<h2>Overview</h2>${real('Tasks', 'Ben: Gießen')}<h2>Transcript</h2>${first}${LATE}${second}`],
        ['two overviews above', `<h2>Overview</h2>${real('Tasks', 'Ben: Gießen')}<h2>Transcript</h2>${LATE}${first}${second}`],
        ['two overviews below', `${first}<h2>Overview</h2>${real('Tasks', 'Ben: Gießen')}<h2>Transcript</h2>${LATE}${second}`],
        ['a list is gone and its name is left', first + LATE.replace('<h4>', '<h4>Notes</h4><h4>') + second],
        ['one is left without headings, because somebody has removed the only other entry', `${real('Decisions', 'Der Ahorn bleibt <em>(00:00:09)</em>', 'Selbst getippt')}${first}${second}`],
        ['… below as well, where somebody has deleted the heading of the transcript', `${first}${real('Decisions', 'Der Ahorn bleibt <em>(00:00:09)</em>', 'Selbst getippt')}${second}`],
    ])('%s: nothing is lost, and nobody has said a heading', (name, html) => {
        open(html)
        expect(texts()).toEqual(expect.arrayContaining(['decision: Der Ahorn bleibt', 'decision: Selbst getippt']))
        expectOnlySaid('Guten Morgen.', 'Ich rufe an.')
        if (html.includes('Overview')) expect(readTranscript(plain()).notes.decision).toEqual(['Der Ahorn bleibt', 'Selbst getippt'])
        addNote(editor, { ...decision, kind: 'question', text: 'Neu' })
        const all = outline()
        expect(all.indexOf('- Neu')).toBeLessThan(all.indexOf('Anna'))
        expect(all.lastIndexOf('## Transcript', all.indexOf('Anna'))).toBeGreaterThan(all.indexOf('- Neu'))
        for (const note of readNotes(editor).toReversed()) removeNote(editor, note)
        expect(texts()).toEqual([])
        expect(editor.getHTML().replace('<h4>Notes</h4>', '')).not.toContain('<h4>')
    })
    it('an entry that was written while somebody has removed the last one is found below the heading', () => {
        open(`<h2>Overview</h2>${real('Tasks', 'Ben: Gießen')}<h2>Transcript</h2>${real('Notes', 'Es regnet')}${first}${second}`)
        expect(texts()).toEqual(['task: Gießen', 'point: Es regnet'])
        expect(readTranscript(plain()).notes).toEqual({ task: ['Ben: Gießen'], point: ['Es regnet'] })
        addNote(editor, decision)
        expect(outline().slice(0, 3)).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt'])
        for (const note of readNotes(editor)) removeNote(editor, note)
        expect(texts()).toEqual([])
        expectOnlySaid('Guten Morgen.', 'Ich rufe an.')
    })
    it('what is still being said goes on in its section', () => {
        open(first.replace('Guten Morgen.', 'Schönen Tag') + LATE)
        continueSection(editor, { text: 'Guten Morgen.', startTime: 10, endTime: 15 }, { text: 'Guten Morgen. Los.', startTime: 10, endTime: 18 }, 'Los.', true)
        expectOnlySaid('Schönen Tag Los.')
    })
})

describe('later, items of an agenda may stand between the sections', () => {
    const own = `<h2>Overview</h2>${real('Tasks', 'Ben: Gießen <em>(00:00:09)</em>')}<h2>Transcript</h2>`
    it.each(['Budget', 'Beschlüsse', 'Notes'])('“%s” is no speech and no kind', (title) => {
        open(`${own}<h4>${title}</h4>${first}<h4>${title}</h4>${second}`)
        expect(listSections(editor).map(({ text }) => text)).toEqual(['Guten Morgen.', 'Ich rufe an.'])
        expect(listPassages(editor).map(({ text }) => text)).toEqual(['Guten Morgen.', 'Ich rufe an.'])
        expect(texts()).toEqual(['task: Gießen'])
        addNote(editor, decision)
        expect(outline()).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '#### Tasks', '- Ben: Gießen', '## Transcript', `#### ${title}`, 'Anna', 'Guten Morgen.', `#### ${title}`, 'Ben', 'Ich rufe an.'])
        expect(readTranscript(plain()).notes).toEqual({ decision: ['Der Ahorn bleibt'], task: ['Ben: Gießen'] })
    })
    it('… also with a list below it', () => {
        open(`${own}${first}${real('Notes', 'Milch')}${second}`)
        expect(texts()).toEqual(['task: Gießen'])
    })
    it('what is still being said does not get into it, and sections stay on their side', () => {
        open(`${own}${first.replace('Guten Morgen.', 'Schönen Tag')}<h4>Budget</h4>`)
        continueSection(editor, { text: 'Guten Morgen.', startTime: 10, endTime: 15 }, { text: 'Guten Morgen. Los.', startTime: 10, endTime: 18 }, 'Los.', true)
        expect(outline().slice(-3)).toEqual(['Anna', 'Schönen Tag Los.', '#### Budget'])
        const next = section('Ben', '16', 'Ich rufe an.')
        open(`${own}${first}<h4>Budget</h4>${next}`)
        assignPerson(editor, 'name:Ben', { name: 'Anna', userId: null })
        expect(outline().slice(-5)).toEqual(['Anna', 'Guten Morgen.', '#### Budget', 'Anna', 'Ich rufe an.'])
        open(own + first + next)
        assignPerson(editor, 'name:Ben', { name: 'Anna', userId: null })
        expect(outline().slice(-3)).toEqual(['Anna', 'Guten Morgen.', 'Ich rufe an.'])
    })
    it('they are no edit, but one with a time and what stands below one are', () => {
        open(`${own}${first}<h4>Budget</h4>${second}`)
        expect(said()).toEqual(['Guten Morgen.', 'Ich rufe an.'])
        open(`${own}${first}<h4>Budget (00:00:16 - 00:00:18) neu</h4><p>Bitte prüfen!</p>${second}`)
        expect(said()).toEqual(['Guten Morgen.', 'Budget (00:00:16 - 00:00:18) neu', 'Bitte prüfen!', 'Ich rufe an.'])
    })
})

describe('with an agenda', () => {
    const agenda = () => [{ id: 1, number: 1, title: 'Budget', at: null, mark: 'now' }]
    it.each([['before anybody has said something', ''], ['above the first section', first]])('the heading stands there without an entry as well: %s', (name, html) => {
        open(html)
        const entries = agenda()
        writeAgenda(editor, entries)
        const spoken = html ? ['Anna', 'Guten Morgen.'] : []
        expect(outline()).toEqual(['## Agenda', '- 1. Budget – now', '## Transcript', ...spoken])
        addNote(editor, decision)
        expect(outline()).toEqual(['## Agenda', '- 1. Budget – now', '## Overview', '#### Decisions', '- Der Ahorn bleibt', '## Transcript', ...spoken])
        expect(readTranscript(plain())).toMatchObject({ agenda: ['1. Budget'], notes: { decision: ['Der Ahorn bleibt'] } })
        removeNote(editor, decision)
        expect(outline()).toEqual(['## Agenda', '- 1. Budget – now', '## Transcript', ...spoken])
        expect(readTranscript(plain())).toMatchObject({ agenda: ['1. Budget'], notes: {} })
        entries[0].isWithdrawn = true
        writeAgenda(editor, entries)
        expect(outline()).toEqual(spoken)
    })
    it('it is not written twice', () => {
        addNote(editor, decision)
        const entries = agenda()
        writeAgenda(editor, entries)
        expect(outline().filter(line => line === '## Transcript')).toHaveLength(1)
        entries[0].isWithdrawn = true
        writeAgenda(editor, entries)
        expect(outline().slice(0, 5)).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '## Transcript', 'Anna'])
    })
    it('it stands directly above the first section, also if people have written something there', () => {
        open(`<p>Raum 3</p>${first}`)
        writeAgenda(editor, agenda())
        expect(outline()).toEqual(['## Agenda', '- 1. Budget – now', 'Raum 3', '## Transcript', 'Anna', 'Guten Morgen.'])
    })
})

describe('the minutes read the document, not only its words', () => {
    const minutes = () => readTranscript(textForMinutes(editor) ?? plain())
    const own = (title, more = '') => `<h2>Überblick</h2>${real('Aufgaben', 'Ben: Gießen <em>(00:00:09)</em>')}<h2>${title}</h2>${more}`
    it.each([['as it was', 'Mitschrift', ''], ['with another name', 'Wortprotokoll', ''], ['… and a remark below it', 'Wortprotokoll', '<p>Bitte vertraulich</p>'], ['… and an item with the name of a kind', 'Wortprotokoll', '<h4>Notizen</h4>']])('the heading above the transcript is no entry: %s', (name, title, more) => {
        for (const spoken of [first + second, '']) {
            open(own(title, more) + spoken)
            expect(minutes().notes).toEqual({ task: ['Ben: Gießen'] })
        }
    })
    it('also in a document of 1.3.0, and with a part of the overview further down', () => {
        open(`<h2>Überblick</h2>${bold('Aufgaben', 'Ben: Gießen')}<h2>Gesagt</h2>${first}<h2>Überblick</h2>${real('Notizen', 'Es regnet')}<h2>Mitschrift</h2>${second}`)
        expect(minutes().notes).toEqual({ task: ['Ben: Gießen'], point: ['Es regnet'] })
        expect(minutes().body.split('\n').filter((line, i) => i % 2)).toEqual(['Guten Morgen.', 'Ich rufe an.'])
    })
    it('nobody has said a heading between the sections', () => {
        open(`${own('Mitschrift')}<h4>Budget</h4>${first}<h4>Beschlüsse</h4>${second}`)
        expect(minutes()).toMatchObject({ notes: { task: ['Ben: Gießen'] }, participants: ['Anna', 'Ben'] })
        expect(minutes().body).toBe('Anna (00:00:10 - 00:00:15)\nGuten Morgen.\nBen (00:00:20 - 00:00:25)\nIch rufe an.')
    })
    it('in a dictation every heading is a part of the text', () => {
        open('<h2>Transcript</h2><h4>Garten</h4><p>Wir pflanzen Rosen.</p>')
        expect(textForMinutes(editor)).toBeNull()
    })
})

describe.each([3, 4, 5, 6])('a heading H%i that people put into the transcript', (level) => {
    const title = (text) => `<h${level}>${text}</h${level}>`
    const mark = '#'.repeat(level)
    const own = `<h2>Overview</h2>${real('Tasks', 'Ben: Gießen <em>(00:00:09)</em>')}<h2>Transcript</h2>`
    it.each([['with an overview', own], ['without one', ''], ['in a document of 1.3.0', `<h2>Overview</h2>${bold('Tasks', 'Ben: Gießen')}`]])('is no speech, no person and no entry: %s', (name, above) => {
        for (const text of ['Budget 2027', 'Beschlüsse', 'Transcript']) {
            open(`${above}${title(text)}${first}${title(text)}${second}${title(text)}`)
            const spoken = ['Guten Morgen.', 'Ich rufe an.']
            expect(listSections(editor).map(({ name, text }) => [name, text])).toEqual([['Anna', spoken[0]], ['Ben', spoken[1]]])
            expect(listPassages(editor).map(({ text }) => text)).toEqual(spoken)
            expect(texts()).toEqual(above ? ['task: Gießen'] : [])
            const { notes, body, participants, agenda } = readTranscript(textForMinutes(editor))
            expect({ notes, participants, agenda }).toEqual({ notes: above ? { task: ['Ben: Gießen'] } : {}, participants: ['Anna', 'Ben'], agenda: [] })
            expect(body).toBe('Anna (00:00:10 - 00:00:15)\nGuten Morgen.\nBen (00:00:20 - 00:00:25)\nIch rufe an.')
        }
    })
    it('stays where it is while sections get names, are cut and go on', () => {
        open(`${own}${first.replace('Morgen.', 'Morgen. Hallo.')}${title('Budget')}${section('Ben', '16', 'Ich rufe an.')}${title('Personal')}`)
        splitSection(editor, { name: 'Cem', userId: null }, { start: 10, end: 15, rest: 'Hallo.' })
        assignPerson(editor, 'name:Cem', { name: 'Ben', userId: null })
        assignPerson(editor, 'name:Ben', { name: 'Dora', userId: null })
        continueSection(editor, { text: 'Rufe an', startTime: 16, endTime: 21 }, { text: 'Rufe an. Gut.', startTime: 16, endTime: 24 }, 'Gut.', true)
        appendSection(editor, { text: 'Danke.', startTime: 40, endTime: 42 }, 'Anna')
        expect(outline().slice(4)).toEqual(['Anna', 'Guten Morgen.', 'Dora', 'Hallo.', `${mark} Budget`, 'Dora', 'Ich rufe an. Gut.', `${mark} Personal`, 'Anna', 'Danke.'])
    })
    it('is no edit, wherever it stands: the more accurate text keeps it', () => {
        open(`${own}${first}${title('Budget')}${second}`)
        expect(said()).toEqual(['Guten Morgen.', 'Ich rufe an.'])
        // Above the first section it stays in any case
        open(`${own}${title('Budget')}${first}${second}`)
        expect(said()).toEqual(['Guten Morgen.', 'Ich rufe an.'])
    })
})

describe('somebody has divided the transcript before there is an overview', () => {
    const divided = `<h4>Budget</h4>${first}<h4>Personal</h4>${second}`
    it('the first entry stands above their headings', () => {
        open(divided)
        addNote(editor, decision)
        expect(outline().slice(0, 6)).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '## Transcript', '#### Budget', 'Anna'])
        removeNote(editor, decision)
        expect(outline().slice(0, 2)).toEqual(['#### Budget', 'Anna'])
    })
    it('… below a heading of their own, and in a document of 1.3.0', () => {
        open(`<h2>Protokoll</h2>${divided}`)
        addNote(editor, decision)
        expect(outline().slice(0, 5)).toEqual(['## Overview', '#### Decisions', '- Der Ahorn bleibt', '## Protokoll', '#### Budget'])
        open(`<h2>Überblick</h2>${bold('Beschlüsse', 'Der Ahorn bleibt')}${divided}`)
        addNote(editor, task)
        expect(outline().slice(3, 6)).toEqual(['**Aufgaben**', '- Ben: Gießen', '#### Budget'])
    })
    it('… and so does an agenda', () => {
        open(divided)
        const entries = [{ id: 1, number: 1, title: 'Budget', at: null, mark: 'now' }]
        writeAgenda(editor, entries)
        expect(outline().slice(0, 5)).toEqual(['## Agenda', '- 1. Budget – now', '## Transcript', '#### Budget', 'Anna'])
        entries[0].isWithdrawn = true
        writeAgenda(editor, entries)
        expect(outline().slice(0, 2)).toEqual(['#### Budget', 'Anna'])
    })
})

it('a tidied dictation has no overview of ours, whatever its headings are', () => {
    const tasks = '<ul data-type="taskList"><li><p>Rosen pflanzen</p></li></ul>'
    for (const html of [`<h2>Overview</h2><h3>Tasks</h3>${tasks}`, `<h2>Overview</h2><h3>Tasks</h3>${tasks}<h2>Transcript</h2><p>We planted roses.</p>`, `<h2>Transcript</h2><h3>Notes</h3>${tasks}`]) {
        open(html)
        expect(hasOverview(editor)).toBe(false)
        expect(textWithOverviewAbove(editor.state.doc)).toBeNull()
    }
    for (const at of [12, null]) {
        open('')
        addNote(editor, { ...decision, at })
        expect(hasOverview(editor)).toBe(true)
    }
})
