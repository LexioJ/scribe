import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/axios', () => ({ default: {} }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { renameIn } from '../../src/utils/notes.js'
import { addNote, readNotes, renameInNotes } from '../../src/utils/notesDocument.js'
import { appendSection, assignPerson } from '../../src/utils/transcriptDocument.js'

let editor, live, names, running, asked
const say = (name, startTime, text, endTime = startTime + 9) => appendSection(editor, { text, startTime, endTime }, name)
const task = (person, text, at = 10) => ({ kind: 'task', person, text, at })
const lines = () => readNotes(editor).map(({ person, text }) => `${person}: ${text}`)
const hasSeveral = passages => new Set(passages.map(({ name }) => name)).size > 1
const undoLast = (before) => { editor.state.doc = before }

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00') })
    const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } }
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    names = ['Anna', 'Paul Moser']
    running = []
    asked = []
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Sommerfest</h1><p>Scribe - 28.12.2026</p><hr>')
    live = useLiveNotes({
        inDocument: (change, ...args) => change(editor, ...args), listNames: () => names, listRunning: () => running,
        knowsSpeakers: hasSeveral, aiKey: 'app-ai',
        runTask: prompt => new Promise((resolve) => { asked.push({ prompt, answer: resolve }) }),
    })
    live.hasAi.value = true
    live.open(7)
})
afterEach(() => {
    live.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('nobody knows who is speaking', () => {
    it('proposes nobody instead of the wrong person', () => {
        say('Anna', 0, 'Ich hole bis Mittwoch drei Angebote für das Zelt ein.')
        expect(live.latest('task')).toMatchObject({ text: expect.stringContaining('Angebote'), person: '' })
        expect(live.recent('task').every(({ person, by }) => !person && !by)).toBe(true)
    })
    it('but somebody who was asked by name', () => {
        say('Anna', 0, 'Paul, kannst du bitte die Bühne reservieren?')
        expect(live.latest('task').person).toBe('Paul Moser')
    })
    it('the same for what is being said right now', () => {
        running = [{ name: 'Anna', start: 1, end: 5, text: 'Ich bestelle die Tische für das Fest.', isOver: true }]
        expect(live.latest('task')).toMatchObject({ text: 'Ich bestelle die Tische für das Fest.', person: '' })
    })
    it('and as soon as two people are told apart, it is whoever has promised it', () => {
        say('Anna', 0, 'Uns fehlt noch ein Zelt für das Fest.')
        say('Paul Moser', 10, 'Ich hole bis Mittwoch drei Angebote für das Zelt ein.')
        expect(live.latest('task').person).toBe('Paul Moser')
    })
    it('the AI does not get to know a name that is only a guess', async () => {
        say('Anna', 0, 'Ich hole bis Mittwoch drei Angebote für das Zelt ein.')
        live.refresh()
        expect(asked[0].prompt).not.toContain('Anna')
        asked[0].answer('### 2 Tasks\nAnna: Drei Angebote für das Zelt einholen [00:00:00]')
        await vi.advanceTimersByTimeAsync(0)
        expect(live.suggestions.value).toMatchObject([{ person: '', text: expect.stringContaining('Angebote') }])
    })
    it('a long speech has more times, otherwise a sentence of the last minute would get the time of its beginning', () => {
        say('Anna', 0, 'Darüber reden wir heute noch einmal in aller Ruhe miteinander. '.repeat(20) + 'Wir beschließen, das Fest findet im Stadtpark statt.', 100)
        expect(live.latest('decision').at).toBeGreaterThan(60)
    })
})

it('the choice for the AI is one of its own: a yes in a call is none for a meeting', () => {
    live.setAi(true)
    expect(localStorage.getItem('app-ai')).toBe('true')
    expect(localStorage.getItem('scribe-notes-ai')).toBeNull()
})

describe('a voice gets its name', () => {
    it('in a task, and wherever its number stands in the text', () => {
        expect(renameIn(task('Person 2', 'Stadt anrufen'), 'Person 2', 'Paul')).toEqual(task('Paul', 'Stadt anrufen'))
        expect(renameIn({ kind: 'point', person: '', text: 'Person 2 fragt Person 21, Person 2 wartet', at: 1 }, 'Person 2', 'Paul').text).toBe('Paul fragt Person 21, Paul wartet')
        // A real name may as well be somebody else's in the middle of a sentence
        expect(renameIn({ kind: 'point', person: '', text: 'Anna: die Schwester von Anna', at: 1 }, 'Anna', 'Berta').text).toBe('Berta: die Schwester von Anna')
        const other = task('Paul', 'Zelt')
        expect(renameIn(other, 'Person 2', 'Paul')).toBe(other)
    })
    it('in the document together with the headings, in one step that can be taken back', () => {
        say('Person 1', 0, 'Wer ruft die Stadt an?')
        say('Person 2', 10, 'Ich mache das.')
        for (const note of [task('Person 2', 'Stadt anrufen'), task('Person 1', 'Zelt bestellen', 12)]) addNote(editor, note)
        const [before, count] = [editor.state.doc, editor.transactions.length]
        assignPerson(editor, 'name:Person 2', { name: 'Paul', userId: null }, null, renameInNotes)
        expect(lines()).toEqual(['Paul: Stadt anrufen', 'Person 1: Zelt bestellen'])
        expect(editor.transactions).toHaveLength(count + 1)
        expect(editor.transactions.at(-1).meta.addToHistory).toBeUndefined()
        undoLast(before)
        expect(lines()).toEqual(['Person 2: Stadt anrufen', 'Person 1: Zelt bestellen'])
    })
    it('two voices become one person', () => {
        say('Paul', 0, 'Wer ruft die Stadt an?')
        say('Person 2', 10, 'Ich mache das.')
        addNote(editor, task('Paul', 'Zelt bestellen', 5))
        addNote(editor, task('Person 2', 'Stadt anrufen'))
        assignPerson(editor, 'name:Person 2', { name: 'Paul', userId: null }, null, renameInNotes)
        expect(lines()).toEqual(['Paul: Zelt bestellen', 'Paul: Stadt anrufen'])
    })
    it('not if only one section goes to somebody else, or if somebody else has the same name', () => {
        say('Paul', 0, 'Wer ruft die Stadt an?')
        addNote(editor, task('Paul', 'Stadt anrufen'))
        assignPerson(editor, 'name:Paul', { name: 'Eva', userId: null }, { start: 0, end: 9 }, renameInNotes)
        expect(lines()).toEqual(['Paul: Stadt anrufen'])
        say('Paul', 20, 'Und ich bin ein anderer Paul.')
        assignPerson(editor, 'name:Paul', { name: 'Paul', userId: 'paul' }, { start: 20, end: 29 })
        say('Paul', 40, 'Noch einmal der erste.')
        assignPerson(editor, 'name:Paul', { name: 'Eva', userId: null }, null, renameInNotes)
        expect(lines()).toEqual(['Paul: Stadt anrufen'])
    })
    it('in what the AI has suggested, also in an answer that is still on its way, and back again', async () => {
        say('Person 1', 0, 'Wer ruft die Stadt an?')
        say('Person 2', 10, 'Ich rufe die Stadt wegen der Genehmigung an.')
        names = ['Person 1', 'Person 2']
        live.refresh()
        names = ['Person 1', 'Paul']
        assignPerson(editor, 'name:Person 2', { name: 'Paul', userId: null }, null, renameInNotes)
        const takeBack = live.rename('Person 2', 'Paul')
        asked[0].answer('### 2 Tasks\nPerson 2: Die Stadt wegen der Genehmigung anrufen [00:00:10]')
        await vi.advanceTimersByTimeAsync(0)
        expect(live.suggestions.value).toMatchObject([{ person: 'Paul' }])
        takeBack()
        names = ['Person 1', 'Person 2']
        expect(live.suggestions.value).toMatchObject([{ person: 'Person 2' }])
    })
    it('while a form is open for that task: it stands there once', async () => {
        say('Person 2', 10, 'Ich mache das.')
        await live.add(task('Person 2', 'Stadt anrufen'))
        const [opened] = live.notes.value
        names = ['Paul']
        assignPerson(editor, 'name:Person 2', { name: 'Paul', userId: null }, null, renameInNotes)
        live.rename('Person 2', 'Paul')
        await live.change(opened, { ...opened, text: 'Stadt am Montag anrufen' })
        expect(lines()).toEqual(['Paul: Stadt am Montag anrufen'])
    })
})
