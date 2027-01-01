import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
const http = vi.hoisted(() => ({}))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, params = {}) => path.replace(/\{(\w+)\}/g, (match, key) => params[key]) }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))

import { createFakeNotesServer } from './fakeNotesServer.js'
import { createFakeTiptap } from './fakeTiptap.js'
import { findKeptNotes } from '../../src/talk/keptNotes.js'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { appendSection, continueSection } from '../../src/utils/transcriptDocument.js'
import { addNote, readNotes, removeNote } from '../../src/utils/notesDocument.js'

const MINUTE = 60_000
let editor
let live
let asked // [{ prompt, signal, answer(text), fail() }]

let running = [] // what people are saying right now
let isClosed // the document
const runTask = vi.fn((prompt, { signal }) => new Promise((resolve, reject) => asked.push({ prompt, signal, answer: resolve, fail: reject })))
/** Whether the entries still hold is asked in requests of their own, see liveNotesChanged.test.js. Here nothing has changed. */
const runBoth = (prompt, options) => prompt.includes('=== Entries so far') ? Promise.resolve('-') : runTask(prompt, options)
const create = (options = {}) => useLiveNotes({ inDocument: (change, ...args) => isClosed ? undefined : change(editor, ...args), listNames: () => ['Anna', 'Miriam Kaya'], listRunning: () => running, runTask: runBoth, ...options })
const open = () => { live?.dispose(); live = create(); live.hasAi.value = true; live.open(7) }
const say = (name, startTime, text) => { appendSection(editor, { text, startTime, endTime: startTime + 9 }, name); live.tick() }
const filler = (name, startTime) => say(name, startTime, 'Darüber haben wir lange gesprochen, und es gab viele Meinungen dazu. '.repeat(24).trim())
const reply = async (text) => { asked.at(-1).answer(text); await vi.advanceTimersByTimeAsync(0) }
const texts = (list) => list.value.map(({ text }) => text)
const pass = (ms) => vi.advanceTimersByTimeAsync(ms)

function createStorage() {
    const values = new Map()
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
}

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-25T10:00:00') })
    vi.stubGlobal('localStorage', createStorage())
    vi.stubGlobal('sessionStorage', createStorage())
    runTask.mockClear()
    asked = []
    running = []
    isClosed = false
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Budgetrunde</h1><p>Scribe - 25.12.2026</p><hr>')
    open()
})
afterEach(() => {
    live.dispose()
    live = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('without an AI', () => {
    it('takes the last sentence, with the person who said it', () => {
        say('@Miriam Kaya', 740, 'Uns fehlen zwei Angebote. Die hole ich bis Mittwoch ein.')
        say('Jonas Wolf', 750, 'Gut.')
        expect(live.latest('task')).toEqual({ kind: 'task', text: 'Die hole ich bis Mittwoch ein.', person: 'Miriam Kaya', at: 740 })
        // Nothing sounds as if it was decided
        expect(live.latest('decision')).toEqual({ kind: 'decision', text: '', person: '', at: 740 })
    })

    it('takes what somebody has just said, although its text is not finished yet', async () => {
        say('@Miriam Kaya', 740, 'Uns fehlen zwei Angebote.')
        await pass(3000)
        live.tick()
        running = [
            { name: 'Jonas Wolf', text: 'Gut so', start: 749, end: 754, isOver: true },
            // Two at once: whoever has begun first is done first
            { name: 'Miriam Kaya', text: 'Das geht schon. Die hole ich bis Mittwoch ein', start: 750, end: 754, isOver: true },
            { name: 'Anna', text: 'Und jetzt zum Budget für das nächste Jahr', start: 752, end: 754, isOver: false },
        ]
        expect(live.latest('task')).toEqual({ kind: 'task', text: 'Die hole ich bis Mittwoch ein', person: 'Miriam Kaya', at: 750 })
        expect(live.readWords().at(-1)).toEqual(running[2])
        running = [running[0]]
        expect(live.latest('task')).toMatchObject({ text: '', at: 740 })
        // Somebody presses the button in the middle of a sentence
        running = [{ name: 'Anna', text: 'Dann holen wir zuerst die', start: 752, end: 754, isOver: false }]
        expect(live.latest('task').text).toBe('Dann holen wir zuerst die')
    })

    it('takes what was said last if two people are done', async () => {
        running = [
            { name: 'Anna', text: 'Ich schlage zwei Termine im Jänner vor', start: 740, end: 743, isOver: true },
            { name: 'Jonas Wolf', text: 'Der Saal ist da noch frei', start: 742, end: 745, isOver: true },
        ]
        expect(live.latest('point').text).toBe('Der Saal ist da noch frei')
        // That does not say what they have decided
        running[1] = { ...running[1], text: 'Ja das machen wir so' }
        expect(live.latest('decision')).toMatchObject({ text: 'Ich schlage zwei Termine im Jänner vor', at: 740 })
    })

    it('takes a quick answer, although the sentence before has only just been finished', () => {
        say('@Miriam Kaya', 740, 'Ich schlage zwei Termine im Jänner vor.')
        running = [{ name: 'Jonas Wolf', text: 'Der Saal ist da noch frei', start: 746, end: 748, isOver: true }]
        expect(live.latest('point').text).toBe('Der Saal ist da noch frei')
        running = [{ ...running[0], text: 'Ja das machen wir so' }]
        expect(live.latest('decision').text).toBe('Ich schlage zwei Termine im Jänner vor.')
        expect(live.isSettled()).toBe(false)
    })

    it('takes no half sentence for a note: it may still become a question', async () => {
        say('@Miriam Kaya', 740, 'Der Umbau kostet 40.000 Euro.')
        await pass(3000)
        live.tick()
        running = [{ name: 'Jonas Wolf', text: 'Und die Handwerker kommen im Februar', start: 750, end: 754, isOver: false }]
        expect(live.latest('point').text).toBe('Der Umbau kostet 40.000 Euro.')
        running = [{ ...running[0], isOver: true }]
        expect(live.latest('point').text).toBe('Und die Handwerker kommen im Februar')
    })

    it('stays with a sentence that was finished a moment ago while the next one begins', async () => {
        say('@Miriam Kaya', 740, 'Uns fehlen zwei Angebote.')
        running = [{ name: 'Jonas Wolf', text: 'Und wer kümmert sich um', start: 750, end: 752, isOver: false }]
        expect(live.isSettled()).toBe(true)
        expect(live.latest('point').text).toBe('Uns fehlen zwei Angebote.')
        expect(live.latest('task').text).toBe('')
        await pass(1000)
        live.tick()
        expect(live.latest('point').text).toBe('Uns fehlen zwei Angebote.')
        expect(live.latest('task').text).toBe('')
        await pass(2000)
        live.tick()
        expect(live.isSettled()).toBe(false)
        expect(live.latest('task').text).toBe('Und wer kümmert sich um')
    })

    it('takes the question itself, not the answer that shows that it is open', async () => {
        say('Anna', 740, 'Und wer hält die Rede?')
        await pass(3000)
        live.tick()
        running = [{ name: 'Jonas Wolf', text: 'das klären wir beim nächsten Mal', start: 750, end: 753, isOver: true }, { name: 'Anna', text: 'und wie geht es', start: 753, end: 754, isOver: false }]
        expect(live.latest('question')).toEqual({ kind: 'question', text: 'Wer hält die Rede?', person: '', at: 740 })
        expect(live.latest('point').text).toBe('das klären wir beim nächsten Mal')
        // Its finished text may be on its way
        running = [{ name: 'Miriam Kaya', text: 'und wer macht die Fotos', start: 753, end: 756, isOver: true }]
        expect(live.latest('question')).toMatchObject({ text: 'Wer macht die Fotos?', at: 753 })
        running = [{ name: 'Miriam Kaya', text: 'das ist so weit fertig', start: 900, end: 903, isOver: true }]
        expect(live.latest('question').text).toBe('')
    })

    it('takes what sounds like a task or a decision, although somebody else speaks already', async () => {
        say('Anna', 740, 'Also zwei Schulungen, am zehnten und am achtzehnten Februar. Das ist beschlossen.')
        say('Miriam Kaya', 750, 'Ich verschicke heute noch die Einladungen.')
        await pass(3000)
        live.tick()
        running = [{ name: 'Jonas Wolf', text: 'und der Kaffee ist schon wieder aus', start: 761, end: 764, isOver: true }]
        expect(live.latest('task')).toEqual({ kind: 'task', text: 'Ich verschicke heute noch die Einladungen.', person: 'Miriam Kaya', at: 750 })
        expect(live.latest('decision')).toEqual({ kind: 'decision', text: 'Also zwei Schulungen, am zehnten und am achtzehnten Februar.', person: '', at: 740 })
        expect(live.latest('point').text).toBe('und der Kaffee ist schon wieder aus')
        // Somebody presses in the middle of the sentence, and those who have only been asked are known by their name
        running = [{ name: 'Jonas Wolf', text: 'Miriam Kaya bestellst du bitte die', start: 765, end: 768, isOver: false }]
        expect(live.latest('task')).toEqual({ kind: 'task', text: 'Miriam Kaya bestellst du bitte die', person: 'Miriam Kaya', at: 765 })
    })

    it('proposes nothing if the text is far behind: the last sentence has nothing to do with what people mean', () => {
        live.dispose()
        live = create({ now: () => 900.4 })
        live.open(7)
        say('@Miriam Kaya', 740, 'Ich bestelle die Tische bis Freitag.')
        live.setLate(true)
        expect(live.latest('task')).toEqual({ kind: 'task', text: '', person: '', at: 895 })
        live.setLate(false)
        expect(live.latest('task')).toMatchObject({ text: 'Ich bestelle die Tische bis Freitag.', person: 'Miriam Kaya', at: 740 })
    })

    it('has nothing to take before somebody said something', () => {
        expect(live.latest('task')).toEqual({ kind: 'task', text: '', person: '', at: 0 })
    })

    it('writes into the document, changes and removes there', () => {
        const note = { kind: 'decision', text: 'Start im März', person: '', at: 740 }
        live.add(note)
        expect(readNotes(editor)).toEqual([note])
        expect(live.notes.value).toEqual([note])
        live.change(note, { ...note, text: 'Start im April' })
        expect(texts(live.notes)).toEqual(['Start im April'])
        expect(live.hasFailed.value).toBe(false)
        live.remove(live.notes.value[0])
        expect(live.notes.value).toEqual([])
    })

    it('loses nothing if somebody else was faster', () => {
        const note = { kind: 'decision', text: 'Start im März', person: '', at: 740 }
        live.add(note)
        editor.type('März', 'Mai')
        // Both versions stay, people can tell which one is right
        live.change(note, { ...note, text: 'Start im April' })
        expect(texts(live.notes)).toEqual(['Start im Mai', 'Start im April'])
        // A note that is only similar must not go instead of one that is gone already
        live.remove(note)
        expect(texts(live.notes)).toEqual(['Start im Mai', 'Start im April'])
    })

    it('changes nothing while the document cannot be edited, and says so', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const note = { kind: 'decision', text: 'Start im März', person: '', at: 740 }
        await live.add(note)
        editor.isEditable = false
        for (const press of [() => live.add({ ...note, text: 'Neu' }), () => live.change(note, { ...note, text: 'Anders' }), () => live.remove(note)]) {
            live.hasFailed.value = false
            await press()
            expect(live.hasFailed.value).toBe(true)
            expect(texts(live.notes)).toEqual(['Start im März'])
        }
        editor.isEditable = true
        await live.remove(note)
        expect(live.hasFailed.value).toBe(false)
        expect(live.notes.value).toEqual([])
        console.warn.mockRestore()
    })

    it('shows what others change in the document', () => {
        live.add({ kind: 'decision', text: 'Start im März', person: '', at: 740 })
        editor.type('März', 'Mai')
        live.tick()
        expect(texts(live.notes)).toEqual(['Start im Mai'])
    })

    it('never asks the AI', async () => {
        filler('Anna', 0)
        await vi.advanceTimersByTimeAsync(10 * MINUTE)
        live.tick()
        expect(runTask).not.toHaveBeenCalled()
    })
})

describe('what is in the chat already', () => {
    const printer = { kind: 'task', text: 'Angebot für den Drucker einholen', person: 'Miriam', at: 740 }
    const server = { ...printer, text: 'Angebot für den Server einholen' }
    const states = () => live.notes.value.map(note => live.chatState(note))

    beforeEach(() => {
        live.add(printer)
        live.add(server)
    })

    it('is known for every single note, however similar they are', async () => {
        expect(states()).toEqual([null, null])
        live.claim([server])
        expect(states()).toEqual([null, 'sent'])
        expect(live.unsent.value).toEqual([printer])
        // The other one is no newer version of it
        expect((await live.claim([printer])).notes).toEqual([printer])
        expect(states()).toEqual(['sent', 'sent'])
        expect((await live.claim([printer, server])).notes).toEqual([])
    })

    it('leaves out what does not stand in the document any more', async () => {
        editor.type('für den Drucker', 'für den großen Drucker')
        expect((await live.claim([printer, server])).notes).toEqual([server])
        expect(texts(live.unsent)).toEqual(['Angebot für den großen Drucker einholen'])
    })

    it('is an older version after somebody has changed the words', () => {
        live.claim([printer, server])
        live.change(printer, { ...printer, text: 'Zwei Angebote für den neuen Drucker einholen' })
        expect(states()).toEqual(['outdated', 'sent'])
        // It would stand there twice
        expect(live.unsent.value).toEqual([])
        live.claim([live.notes.value[0]])
        expect(states()).toEqual(['sent', 'sent'])
    })

    it('is also known if somebody else changes it in the document', () => {
        live.claim([printer])
        editor.type('für den Drucker', 'für den großen Drucker')
        live.tick()
        expect(states()).toEqual(['outdated', null])
        expect(live.unsent.value).toEqual([server])
    })

    it('is an older version if it stands under another heading now, whoever did that', () => {
        live.claim([printer, server])
        live.change(printer, { ...printer, kind: 'point', person: '' })
        expect(live.notes.value.map(({ kind }) => kind)).toEqual(['task', 'point'])
        expect(states()).toEqual(['sent', 'outdated'])
        expect(live.unsent.value).toEqual([])
        // By hand in the document: the name is a part of the line there
        removeNote(editor, server)
        addNote(editor, { ...server, kind: 'question', text: `Miriam: ${server.text}`, person: '' })
        live.tick()
        expect(live.notes.value.map(({ kind }) => kind)).toEqual(['question', 'point'])
        expect(states()).toEqual(['outdated', 'outdated'])
        live.claim(live.notes.value)
        expect(states()).toEqual(['sent', 'sent'])
        // Back again: the chat has the other one now
        live.change(live.notes.value[0], server)
        expect(states()).toEqual(['outdated', 'sent'])
    })

    it('counts for the one with the same words, not for a similar one', () => {
        live.claim([server])
        removeNote(editor, server)
        addNote(editor, { ...server, kind: 'point', text: `Miriam: ${server.text}`, person: '' })
        live.tick()
        expect(live.notes.value.map(({ kind }) => kind)).toEqual(['task', 'point'])
        expect(states()).toEqual([null, 'outdated'])
        // Even closer: the same words, still a task, only for somebody else
        live.add({ ...server, person: 'Jonas' })
        expect(live.notes.value.map(note => [note.person, live.chatState(note)])).toEqual([['Miriam', null], ['Jonas', 'outdated'], ['', null]])
    })

    it('is an older version if nothing else has changed than what it is', async () => {
        const start = { kind: 'decision', text: 'Start im März', person: '', at: 100 }
        live.add(start)
        live.claim([start])
        live.change(start, { ...start, kind: 'point' })
        const [, , note] = live.notes.value
        expect(note).toEqual({ ...start, kind: 'point' })
        expect(live.chatState(note)).toBe('outdated')
        expect((await live.claim([note])).notes).toEqual([note])
        expect(live.chatState(note)).toBe('sent')
    })

    it('is no older version of something else that only sounds alike', () => {
        const point = { ...printer, kind: 'point', text: 'Angebot für den Drucker fehlt noch', person: '' }
        live.add(point)
        live.claim([printer])
        removeNote(editor, printer)
        live.tick()
        expect(live.notes.value).toEqual([server, point])
        expect(live.chatState(point)).toBeNull()
        expect(live.unsent.value).toContainEqual(point)
    })

    it('does not count for a note that was removed and written anew', () => {
        live.claim([printer])
        live.remove(printer)
        expect(states()).toEqual([null])
        live.add({ ...printer, at: 900, text: 'Drucker anschließen' })
        expect(states()).toEqual([null, null])
    })
})

describe('with an AI', () => {
    beforeEach(() => { live.setAi(true) })

    it('asks when there is enough to read, and not too often', async () => {
        say('Anna', 0, 'Guten Morgen.')
        expect(runTask).not.toHaveBeenCalled()
        filler('Anna', 10)
        expect(runTask).toHaveBeenCalledOnce()
        expect(asked[0].prompt).toContain('Anna (00:00:10 - ')
        await reply('')
        filler('Ben', 60)
        await vi.advanceTimersByTimeAsync(4 * MINUTE)
        live.tick()
        expect(runTask).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(MINUTE)
        live.tick()
        expect(runTask).toHaveBeenCalledTimes(2)
        // One after the other
        filler('Anna', 400)
        await vi.advanceTimersByTimeAsync(6 * MINUTE)
        live.tick()
        expect(runTask).toHaveBeenCalledTimes(2)
    })

    it('shows suggestions only here until they are accepted', async () => {
        filler('Anna', 0)
        say('Miriam Kaya', 740, 'Uns fehlen zwei Angebote. Die hole ich bis Mittwoch ein.')
        await reply('### 1 Decisions\n-\n### 2 Tasks\nMiriam Kaya: zwei Angebote einholen, bis Mittwoch [00:00:00]\n### 3 Key points\nAngebote fehlen [00:00:00]')
        expect(texts(live.suggestions)).toEqual(['zwei Angebote einholen (by Wed, Dec 30, 2026)', 'Angebote fehlen'])
        expect(live.answeredAt.value).toEqual(new Date('2026-12-25T10:00:00'))
        expect(readNotes(editor)).toEqual([])

        const [task, point] = live.suggestions.value
        await live.accept(task, { ...task, text: 'drei Angebote für die Schulung einholen' })
        live.dismiss(point)
        expect(live.suggestions.value).toEqual([])
        expect(texts(live.notes)).toEqual(['drei Angebote für die Schulung einholen'])

        // The next answer does not bring them back
        live.refresh()
        await reply('### 2 Tasks\nMiriam Kaya: zwei Angebote einholen, bis Mittwoch [00:00:00]\n### 3 Key points\nEs fehlen Angebote [00:00:00]\nStart im März [00:12:20]')
        expect(texts(live.suggestions)).toEqual(['Start im März'])
    })

    it('does not show a newer version of what is just being accepted', async () => {
        filler('Anna', 0)
        await reply('### 1 Decisions\nStart im März [00:00:00]')
        const [old] = live.suggestions.value
        live.refresh()
        await reply('### 1 Decisions\nDer Start ist im März [00:00:00]')
        await live.accept(old, { ...old, text: 'Start am 1. März' })
        expect(live.suggestions.value).toEqual([])
    })

    it('leaves a similar suggestion alone', async () => {
        const answer = '### 2 Tasks\nAnna: Angebot für den Drucker einholen [00:00:00]\nAnna: Angebot für den Server einholen [00:00:00]'
        filler('Anna', 0)
        await reply(answer)
        live.dismiss(live.suggestions.value[0])
        expect(texts(live.suggestions)).toEqual(['Angebot für den Server einholen'])
        live.refresh()
        await reply(answer)
        expect(texts(live.suggestions)).toEqual(['Angebot für den Server einholen'])
        await live.accept(live.suggestions.value[0])
        live.refresh()
        await reply(answer)
        expect(live.suggestions.value).toEqual([])
    })

    it('leaves a similar suggestion alone, also if the AI does not mention the accepted one any more', async () => {
        filler('Anna', 0)
        await reply('### 2 Tasks\nAnna: Angebot für den Drucker einholen [00:00:00]')
        const [printer] = live.suggestions.value
        live.refresh()
        await reply('### 2 Tasks\nAnna: Angebot für den Drucker einholen [00:00:00]\nAnna: Angebot für den Server einholen [00:00:00]')
        await live.accept(printer)
        expect(texts(live.suggestions)).toEqual(['Angebot für den Server einholen'])
        expect(texts(live.notes)).toEqual(['Angebot für den Drucker einholen'])
    })

    it('does not suggest in other words what stands in the document', async () => {
        const suggested = '### 2 Tasks\nMiriam Kaya: schreibt die Presseaussendung [00:00:00]'
        const own = { kind: 'task', text: 'Presseaussendung zur Eröffnung verfassen', person: 'Miriam Kaya', at: 0 }
        filler('Miriam Kaya', 0)
        live.add(own)
        await reply(suggested)
        expect(live.suggestions.value).toEqual([])
        // Without it the suggestion is worth something, and after a wrong one the right one is welcome
        live.remove(own)
        live.refresh()
        await reply(suggested)
        expect(texts(live.suggestions)).toEqual(['schreibt die Presseaussendung'])
        live.dismiss(live.suggestions.value[0])
        live.refresh()
        await reply('### 2 Tasks\nMiriam Kaya: Presseaussendung mit Anna abstimmen [00:00:00]')
        expect(texts(live.suggestions)).toEqual(['Presseaussendung mit Anna abstimmen'])
    })

    it('does not suggest again what somebody removed', async () => {
        filler('Anna', 0)
        await reply('### 1 Decisions\nStart im März [00:00:00]')
        await live.accept(live.suggestions.value[0])
        live.remove(live.notes.value[0])
        live.refresh()
        await reply('### 1 Decisions\nStart im März [00:00:00]')
        expect(live.suggestions.value).toEqual([])
    })

    it('does not suggest again what somebody has put under another heading', async () => {
        filler('Anna', 0)
        await reply('### 1 Decisions\nStart im März [00:00:00]')
        const [suggestion] = live.suggestions.value
        await live.accept(suggestion, { ...suggestion, kind: 'point' })
        expect(live.notes.value.map(({ kind, text }) => [kind, text])).toEqual([['point', 'Start im März']])
        for (const answer of ['### 1 Decisions\nDer Start ist im März [00:00:00]', '### 3 Key points\nDer Start ist im März [00:00:00]']) {
            live.refresh()
            await reply(answer)
            expect(live.suggestions.value).toEqual([])
        }
    })

    it('reads a long conversation in parts, one right after the other', async () => {
        live.setAi(false)
        for (let i = 0; i < 12; i++) filler(`P${i % 2}`, i * 100)
        live.setAi(true)
        await reply('### 1 Decisions\nErster Teil [00:00:00]')
        live.tick()
        expect(runTask).toHaveBeenCalledTimes(2)
        expect(asked[1].prompt.length).toBeLessThan(15_000)
        await reply('### 1 Decisions\nZweiter Teil [00:15:00]')
        expect(texts(live.suggestions)).toEqual(['Erster Teil', 'Zweiter Teil'])
        live.tick()
        await reply('')
        live.tick()
        expect(asked.at(-1).prompt).toContain('(00:18:20 - ')
    })

    it('says when the AI does not answer, and tries again later', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        filler('Anna', 0)
        asked[0].fail(new Error('no'))
        await vi.advanceTimersByTimeAsync(0)
        expect(live.aiState.value).toBe('failed')
        live.refresh()
        expect(live.aiState.value).toBe('working')
        await reply('')
        expect(live.aiState.value).toBe('waiting')
        console.error.mockRestore()
    })

    it('can be switched off, also while it works', async () => {
        filler('Anna', 0)
        live.setAi(false)
        expect(asked[0].signal.aborted).toBe(true)
        expect(live.aiState.value).toBe('off')
        await reply('### 1 Decisions\nZu spät [00:00:00]')
        expect(live.suggestions.value).toEqual([])
        // The choice is remembered
        open()
        expect(live.aiState.value).toBe('off')
        live.setAi(true)
        open()
        expect(live.aiState.value).toBe('waiting')
    })

    it('is not asked if there is none any more', () => {
        live.hasAi.value = false
        filler('Anna', 0)
        expect(runTask).not.toHaveBeenCalled()
    })

    it('needs a new yes in every encrypted call', () => {
        live.close()
        live.open(8, { isEncrypted: true })
        filler('Anna', 0)
        expect(live.aiState.value).toBe('off')
        expect(runTask).not.toHaveBeenCalled()
        live.setAi(true)
        expect(runTask).toHaveBeenCalledOnce()
        // The usual choice stays as it is
        live.setAi(false)
        live.close()
        live.open(9)
        expect(live.aiState.value).toBe('waiting')
    })

    it('stops at the end of the call', () => {
        filler('Anna', 0)
        live.close()
        expect(asked[0].signal.aborted).toBe(true)
        live.tick()
        expect(runTask).toHaveBeenCalledOnce()
    })
})

describe('after the end of the call', () => {
    const LAST = 'Dann treffen wir uns am neunzehnten Jänner um zehn Uhr wieder hier im Videoraum. '.repeat(3).trim()
    /** The document is saved and closed, as useCallSession() does it */
    const end = (options = { readsRest: true }) => { live.close(options); isClosed = true }

    beforeEach(async () => {
        live.setAi(true)
        filler('Anna', 0)
        await reply('### 1 Decisions\nStart im März [00:00:00]\n### 3 Key points\nDas Budget reicht [00:00:00]')
        runTask.mockClear()
    })

    it('what nobody has looked at stays, and the AI reads what was said last', async () => {
        say('Ben', 400, LAST)
        end()
        expect(texts(live.suggestions)).toEqual(['Start im März', 'Das Budget reicht'])
        expect(live.hasRest.value).toBe(true)
        expect(live.aiState.value).toBe('working')
        expect(runTask).toHaveBeenCalledOnce()
        expect(asked.at(-1).prompt).toContain('Dann treffen wir uns am neunzehnten Jänner')
        // It does not mention the budget this time, and finds something else in the part it has read before
        await reply('### 1 Decisions\nDer Start ist im März [00:00:00]\nNächstes Treffen am 19. Jänner [00:06:40]\n### 3 Key points\nViele Meinungen dazu gehört [00:00:00]')
        expect(texts(live.suggestions)).toEqual(['Start im März', 'Das Budget reicht', 'Nächstes Treffen am 19. Jänner'])
        expect(live.hasRest.value).toBe(false)
        expect(live.aiState.value).toBe('waiting')
        await pass(10 * MINUTE)
        live.tick()
        expect(runTask).toHaveBeenCalledOnce()
    })

    it('what the AI has read before does not count again, not even the last passage', async () => {
        say('Miriam Kaya', 390, 'Ich gebe der IT wegen der Anschlüsse Bescheid.')
        live.refresh()
        await reply('### 2 Tasks\nMiriam Kaya: IT wegen der Anschlüsse informieren [00:06:30]')
        say('Ben', 400, LAST)
        end()
        await reply('### 1 Decisions\nDie Anschlüsse kommen von der IT [00:06:30]\nNächstes Treffen am 19. Jänner [00:06:40]')
        expect(texts(live.suggestions)).toEqual(['IT wegen der Anschlüsse informieren', 'Nächstes Treffen am 19. Jänner'])
    })

    it('unless somebody has gone on speaking there', async () => {
        const before = { text: 'Ich fasse zusammen.', startTime: 390, endTime: 399 }
        say('Ben', 390, before.text)
        live.refresh()
        await reply('### 1 Decisions\n-')
        continueSection(editor, before, { ...before, text: `${before.text} ${LAST}`, endTime: 420 }, LAST, true)
        end()
        await reply('### 1 Decisions\nNächstes Treffen am 19. Jänner [00:06:30]')
        expect(texts(live.suggestions)).toContain('Nächstes Treffen am 19. Jänner')
    })

    it('also after a call too short for suggestions until then', async () => {
        editor.commands.setContent('<h1>Kurz</h1><p>Scribe - 25.12.2026</p><hr>')
        live.dispose()
        sessionStorage.setItem('scribe-notes-7', 'null')
        open()
        say('Ben', 0, LAST)
        end()
        await reply('### 1 Decisions\nNächstes Treffen am 19. Jänner [00:00:00]')
        expect(texts(live.suggestions)).toEqual(['Nächstes Treffen am 19. Jänner'])
    })

    it('a goodbye is not worth a question', () => {
        say('Ben', 400, 'Danke euch allen, bis zum nächsten Mal und einen schönen Tag.')
        end()
        expect(runTask).not.toHaveBeenCalled()
        expect(live.hasRest.value).toBe(false)
        expect(texts(live.suggestions)).toEqual(['Start im März', 'Das Budget reicht'])
    })

    it('an answer on its way still counts, and nothing disappears for it', async () => {
        say('Ben', 300, LAST)
        live.refresh()
        say('Anna', 400, 'Danke euch allen, bis zum nächsten Mal.')
        end()
        expect(asked.at(-1).signal.aborted).toBe(false)
        expect(live.hasRest.value).toBe(true)
        await reply('### 1 Decisions\nNächstes Treffen am 19. Jänner [00:05:00]')
        expect(texts(live.suggestions)).toEqual(['Start im März', 'Das Budget reicht', 'Nächstes Treffen am 19. Jänner'])
        expect(runTask).toHaveBeenCalledOnce()
        expect(live.hasRest.value).toBe(false)
    })

    it('but if much was said since the question, there is a new one', async () => {
        live.refresh()
        say('Ben', 400, LAST)
        end()
        expect(asked.at(-2).signal.aborted).toBe(true)
        await reply('### 1 Decisions\nNächstes Treffen am 19. Jänner [00:06:40]')
        expect(texts(live.suggestions)).toContain('Nächstes Treffen am 19. Jänner')
        expect(runTask).toHaveBeenCalledTimes(2)
    })

    it('a question without an answer is asked again on demand, although the document is closed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        live.refresh()
        asked.at(-1).fail(new Error('no'))
        await pass(0)
        say('Ben', 400, 'Danke euch allen, bis zum nächsten Mal.')
        end() // nothing new, but the text before was never answered
        expect(runTask).toHaveBeenCalledOnce()
        expect(live.hasRest.value).toBe(false)
        open()
        isClosed = false
        say('Ben', 420, LAST)
        end()
        asked.at(-1).fail(new Error('no'))
        await pass(0)
        expect(live.aiState.value).toBe('failed')
        expect(live.hasRest.value).toBe(true)
        live.readRest()
        await reply('### 1 Decisions\nNächstes Treffen am 19. Jänner [00:07:00]')
        expect(texts(live.suggestions)).toContain('Nächstes Treffen am 19. Jänner')
        expect(live.hasRest.value).toBe(false)
        console.error.mockRestore()
    })

    it('nobody has to wait for it', async () => {
        say('Ben', 400, LAST)
        end()
        live.skipRest()
        expect(asked.at(-1).signal.aborted).toBe(true)
        expect(live.hasRest.value).toBe(false)
        expect(live.aiState.value).toBe('waiting')
        await reply('### 1 Decisions\nZu spät [00:06:40]')
        expect(texts(live.suggestions)).toEqual(['Start im März', 'Das Budget reicht'])
    })

    it('a long rest is read in parts', async () => {
        for (let i = 0; i < 12; i++) say(`P${i % 2}`, 400 + i * 100, 'Darüber haben wir lange gesprochen, und es gab viele Meinungen dazu. '.repeat(24).trim())
        end()
        for (let i = 0; i < 6 && live.hasRest.value; i++) await reply(`### 1 Decisions\nTeil ${i} der langen Besprechung [00:${10 + i * 5}:00]`)
        expect(live.hasRest.value).toBe(false)
        expect(runTask.mock.calls.length).toBeGreaterThan(1)
        expect(asked.at(-1).prompt).toContain('(00:25:00 - ')
    })

    it.each([
        ['the suggestions are switched off', () => live.setAi(false)],
        ['there is no AI any more', () => { live.hasAi.value = false }],
    ])('nothing is read if %s', (reason, change) => {
        change()
        say('Ben', 400, LAST)
        end()
        expect(runTask).not.toHaveBeenCalled()
        expect(live.hasRest.value).toBe(false)
    })

    it('what was said is still known, although the document is closed', () => {
        say('Ben', 400, LAST)
        end()
        expect(live.readWords().at(-1)).toMatchObject({ name: 'Ben', start: 400, text: LAST })
    })

    it('whoever leaves too early finds the suggestions later, and is offered the rest', async () => {
        say('Ben', 400, LAST)
        end()
        live.dispose()
        expect(asked.at(-1).signal.aborted).toBe(true)
        await reply('### 1 Decisions\nZu spät [00:06:40]')
        expect(findKeptNotes(7)).toMatchObject({ notes: [], hasRest: true, suggestions: [{ text: 'Start im März' }, { text: 'Das Budget reicht' }] })
        runTask.mockClear()
        // As useCallSession.restore(): the document is not open yet
        live = create()
        live.open(7)
        live.close()
        expect(live.hasRest.value).toBe(true)
        expect(runTask).not.toHaveBeenCalled()
        isClosed = false
        live.hear()
        isClosed = true
        live.readRest()
        expect(live.aiState.value).toBe('working')
        await reply('### 1 Decisions\nNächstes Treffen am 19. Jänner [00:06:40]')
        expect(texts(live.suggestions)).toEqual(['Start im März', 'Das Budget reicht', 'Nächstes Treffen am 19. Jänner'])
        expect(findKeptNotes(7)).toMatchObject({ hasRest: false, suggestions: [{}, {}, { text: 'Nächstes Treffen am 19. Jänner' }] })
    })

    it('and nobody waits for ever if others have removed that part of the transcript meanwhile', async () => {
        live.dispose()
        sessionStorage.setItem('scribe-notes-7', JSON.stringify({ openedAt: Date.now(), notes: [], suggestions: [], handled: [], sent: [], since: 5000, isBehind: true, hasRest: true }))
        live = create()
        live.open(7)
        live.close()
        live.hear()
        live.aiState.value = 'working' // as useCallSession.readRest() does it
        live.readRest()
        await pass(100)
        expect(runTask).not.toHaveBeenCalled()
        expect(live.aiState.value).toBe('waiting')
        expect(live.hasRest.value).toBe(false)
    })

    it.each([
        ['nothing is asked if nobody stays to see the answer, only offered later', () => {}, 0],
        ['also not if there is a question on its way', () => live.refresh(), 1],
    ])('%s', (what, ask, questions) => {
        say('Ben', 400, LAST)
        ask()
        end({ readsRest: true, isLeaving: true })
        expect(runTask).toHaveBeenCalledTimes(questions)
        if (questions) expect(asked.at(-1).signal.aborted).toBe(true)
        expect(live.aiState.value).toBe('waiting')
        expect(findKeptNotes(7).hasRest).toBe(true)
    })

    it('and nothing is offered later if the rest was only a goodbye', () => {
        say('Ben', 400, 'Danke euch allen, bis zum nächsten Mal.')
        end({ readsRest: true, isLeaving: true })
        expect(findKeptNotes(7).hasRest).toBe(false)
    })

    it('there is nothing to come back to if everything is settled', async () => {
        end()
        live.dismiss(live.suggestions.value[0])
        live.dismiss(live.suggestions.value[0])
        expect(findKeptNotes(7)).toBeNull()
    })

    it('the next transcript does not get the answer about this one', async () => {
        say('Ben', 400, LAST)
        end()
        isClosed = false
        live.open(8)
        expect(asked.at(-1).signal.aborted).toBe(true)
        expect(live.hasRest.value).toBe(false)
        expect(live.suggestions.value).toEqual([])
    })
})

describe('after a reload', () => {
    it('everything is there again', async () => {
        live.setAi(true)
        filler('Anna', 0)
        await reply('### 1 Decisions\nStart im März [00:00:00]\nHomeoffice bleibt [00:00:00]\n### 3 Key points\nBudget reicht [00:00:00]')
        await live.accept(live.suggestions.value[0])
        live.claim(live.notes.value)
        live.dismiss(live.suggestions.value[0])
        open()
        expect(texts(live.notes)).toEqual(['Start im März'])
        expect(texts(live.suggestions)).toEqual(['Budget reicht'])
        expect(live.unsent.value).toEqual([])
        live.refresh()
        await reply('### 1 Decisions\nHomeoffice bleibt [00:00:00]')
        expect(live.suggestions.value).toEqual([])
    })

    it('the AI is not asked again right away', async () => {
        live.setAi(true)
        filler('Anna', 0)
        await reply('')
        open()
        live.tick()
        expect(runTask).toHaveBeenCalledOnce()
        expect(live.answeredAt.value).toEqual(new Date('2026-12-25T10:00:00'))
        filler('Ben', 60)
        await vi.advanceTimersByTimeAsync(5 * MINUTE)
        live.tick()
        expect(runTask).toHaveBeenCalledTimes(2)
    })

    it('what went into the chat after the end is still known when the transcript goes on', () => {
        live.add({ kind: 'decision', text: 'Start im März', person: '', at: 740 })
        live.close()
        live.claim(live.notes.value)
        open()
        expect(live.notes.value).toHaveLength(1)
        expect(live.unsent.value).toEqual([])
    })

    it('but not in the transcript of another call', async () => {
        live.setAi(true)
        filler('Anna', 0)
        await reply('### 1 Decisions\nStart im März [00:00:00]')
        live.close()
        live.open(8)
        expect(live.suggestions.value).toEqual([])
    })
})

describe('several people work on it', () => {
    const printer = { kind: 'task', text: 'Angebot für den Drucker einholen', person: 'Miriam', at: 740 }
    const decision = { kind: 'decision', text: 'Start im März', person: '', at: 0 }
    let server
    let ben // works on the notes of `live`, in the same document
    let isGone

    beforeEach(async () => {
        server = createFakeNotesServer()
        Object.assign(http, server.axios)
        live.setAi(true)
        filler('Anna', 0)
        await reply('### 1 Decisions\nStart im März [00:00:00]\n### 3 Key points\nBudget reicht [00:00:00]')
        live.add(printer)
        server.open(1)
        live.shareAs(1)
        await pass(10)
        isGone = false
        ben = create()
        ben.open(7, { sharedId: 1, isHelping: true, onGone: () => { isGone = true } })
        await pass(10)
        server.delayMs = 20
    })
    afterEach(() => ben.dispose())
    /** Presses at the same time, and what everybody sees a few seconds later */
    async function together(...work) {
        const all = Promise.all(work.map(press => press()))
        await pass(1000)
        live.tick()
        ben.tick()
        await pass(3000)
        return all
    }

    it('sees the same', () => {
        expect(texts(ben.suggestions)).toEqual(['Start im März', 'Budget reicht'])
        expect(texts(ben.notes)).toEqual([printer.text])
        expect(ben.unsent.value).toEqual([printer])
    })

    it('knows whether the text is far behind', async () => {
        live.setLate(true)
        await pass(4000)
        expect(ben.isLate.value).toBe(true)
        const { version } = server.rows.get(1)
        live.setLate(true) // every second
        await pass(4000)
        expect(server.rows.get(1).version).toBe(version)
        live.setLate(false)
        await pass(4000)
        expect(ben.isLate.value).toBe(false)
    })

    it('can accept a suggestion while the server does not know yet that the AI has found it', async () => {
        server.delayMs = 500
        live.refresh()
        await reply('### 1 Decisions\nDie Schulung ist im Mai [00:00:00]')
        const [fresh] = live.suggestions.value
        expect(fresh.text).toBe('Die Schulung ist im Mai')
        await pass(200)
        live.accept(fresh, { ...fresh, text: 'Die Schulung ist im Juni' })
        await pass(9000)
        expect(texts(live.notes)).toContain('Die Schulung ist im Juni')
        expect(server.rows.get(1).state.suggestions).toEqual([])
        expect(texts(live.suggestions)).toEqual([])
        expect(texts(ben.suggestions)).toEqual([])
    })

    it('tells those who have left the call already what somebody writes down by hand', async () => {
        const onNews = vi.fn()
        const mia = create({ onNews })
        mia.open(7, { sharedId: 1, isHelping: true })
        await pass(100)
        mia.close()
        ben.dismiss(ben.suggestions.value[0])
        await pass(4000)
        expect(onNews).not.toHaveBeenCalled()
        ben.add({ kind: 'question', text: 'Wer schult?', person: '', at: 9 })
        await pass(4000)
        expect(onNews).toHaveBeenCalledOnce()
        mia.dispose()
        // It stays, also if the server does not take the news
        server.refuses = true
        ben.add({ kind: 'question', text: 'Und wann?', person: '', at: 9 })
        await pass(4000)
        expect(texts(ben.notes)).toContain('Und wann?')
        expect(ben.hasFailed.value).toBe(false)
        server.refuses = false
    })

    it('gets to know what somebody else has removed, but nothing about the own work', async () => {
        const note = { kind: 'decision', text: 'Umzug im Juni', person: '', at: 0 }
        ben.add(note)
        live.tick()
        expect(texts(live.notes)).toContain('Umzug im Juni')
        expect(live.lost.value).toBeNull()
        await together(() => ben.remove(note))
        expect(live.lost.value).toEqual(note)
        expect(ben.lost.value).toBeNull()
        // Other words, or another heading, are no loss
        live.add(note)
        ben.tick()
        await together(() => ben.change(note, { ...note, text: 'Fest im Juli' }))
        await together(() => ben.change({ ...note, text: 'Fest im Juli' }, { kind: 'point', text: 'Fest im Juli', person: '', at: 0 }))
        expect(live.lost.value).toEqual(note)
        expect(texts(live.notes)).toContain('Fest im Juli')
        // The next transcript has nothing to do with it
        live.close()
        live.open(8)
        expect(live.lost.value).toBeNull()
    })

    it('brings it back as it was, also for the chat: otherwise it went there twice', async () => {
        await together(() => live.claim(live.notes.value))
        expect([live, ben].map(({ chatState, notes }) => chatState(notes.value[0]))).toEqual(['sent', 'sent'])
        // One's own mistake …
        await together(() => live.remove(printer))
        expect(server.rows.get(1).state.sent).toEqual([])
        await together(() => live.bringBack(printer))
        expect(texts(live.notes)).toEqual([printer.text])
        expect([live, ben].map(({ chatState, notes }) => chatState(notes.value[0]))).toEqual(['sent', 'sent'])
        // … or that of somebody else, after other words than in the chat
        const changed = { ...printer, text: 'Zwei Angebote für den Drucker einholen' }
        await together(() => live.change(printer, changed))
        await together(() => ben.remove(changed))
        await together(() => live.bringBack(live.lost.value))
        expect(texts(live.notes)).toEqual([changed.text])
        expect([live, ben].map(({ chatState, notes }) => chatState(notes.value[0]))).toEqual(['outdated', 'outdated'])
        expect(await together(() => live.claim(live.notes.value)).then(([{ notes }]) => texts({ value: notes }))).toEqual([changed.text])
    })

    it('… and what never stood in the chat still does not', async () => {
        const [{ giveBack }] = await together(() => live.claim(live.notes.value))
        await together(() => giveBack()) // the message did not go out
        await together(() => live.remove(printer))
        await together(() => live.bringBack(printer))
        expect([live, ben].map(({ chatState, notes }) => chatState(notes.value[0]))).toEqual([null, null])
    })

    it('… and nothing if somebody was too late and takes the own line back', async () => {
        await together(() => live.accept(live.suggestions.value[0]), () => ben.accept(ben.suggestions.value[0]))
        expect([live.lost.value, ben.lost.value]).toEqual([null, null])
    })

    it('… nor if nobody else works on it: then it was the same person, in the text', async () => {
        live.keepToMyself()
        removeNote(editor, printer)
        live.tick()
        expect(texts(live.notes)).toEqual([])
        expect(live.lost.value).toBeNull()
    })

    it('gets to know that somebody else was faster, while a form is still open', async () => {
        const [start, budget] = ben.suggestions.value
        expect(ben.settledAs(start)).toBeNull()
        await together(() => live.accept(start), () => live.dismiss(budget))
        expect([start, budget].map(ben.settledAs)).toEqual(['accepted', 'dismissed'])
        // A newer answer of the AI is no other person
        live.refresh()
        await reply('### 1 Decisions\nDie Schulung ist im Mai [00:00:00]')
        await pass(4000)
        const [training] = ben.suggestions.value
        live.refresh()
        await reply('')
        await pass(4000)
        expect(ben.suggestions.value).toEqual([])
        expect(ben.settledAs(training)).toBeNull()
    })

    describe('and sees what somebody else is writing right now', () => {
        let anna // writes down the call
        const writing = (person) => person.others.value.map(({ by, kind, person }) => [by, kind, person])
        beforeEach(async () => {
            anna = create({ ownName: 'Anna Berger' })
            anna.open(7)
            anna.shareAs(1)
            ben.dispose()
            ben = create({ ownName: 'Ben Huber' })
            ben.open(7, { sharedId: 1, isHelping: true })
            await pass(4000)
        })
        afterEach(() => anna.dispose())

        it('what it is and who shall do it, but not half a sentence', async () => {
            anna.tellWriting({ kind: 'task', text: 'Den Ver', person: 'Jonas Wolf', at: 740 })
            await pass(4000)
            expect(writing(ben)).toEqual([['Anna Berger', 'task', 'Jonas Wolf']])
            expect(writing(anna)).toEqual([]) // own forms are no news
            expect(JSON.stringify(server.rows.get(1).state)).not.toContain('Den Ver')
            anna.tellWriting({ kind: 'point', text: 'Den Vertrag', person: '', at: 740 })
            await pass(4000)
            expect(writing(ben)).toEqual([['Anna Berger', 'point', '']])
            anna.tellWriting(null)
            await pass(4000)
            expect(writing(ben)).toEqual([])
        })

        it('without a request for every key', async () => {
            const requests = () => server.calls.filter(([method]) => method === 'put').length
            anna.tellWriting({ kind: 'task', text: 'D', person: '', at: 740 })
            await pass(1000)
            const before = requests()
            for (const text of ['De', 'Den', 'Den Vertrag']) anna.tellWriting({ kind: 'task', text, person: '', at: 740 })
            await pass(1000)
            expect(requests()).toBe(before)
        })

        it('both at the same time', async () => {
            anna.tellWriting({ kind: 'task', text: '', person: '', at: 740 })
            ben.tellWriting({ kind: 'decision', text: '', person: '', at: 740 })
            await pass(4000)
            expect([writing(anna), writing(ben)]).toEqual([[['Ben Huber', 'decision', '']], [['Anna Berger', 'task', '']]])
        })

        it('as long as the form is open, but not for ever if the browser has crashed', async () => {
            anna.tellWriting({ kind: 'task', text: '', person: '', at: 740 })
            for (let i = 0; i < 30; i++) { await pass(10_000); ben.tick() }
            expect(writing(ben)).toHaveLength(1)
            anna.dispose() // … without a word
            server.rows.get(1).state.writing = [{ id: 'crashed', by: 'Anna Berger', kind: 'task', person: '', beat: 1 }]
            server.rows.get(1).version++
            for (let i = 0; i < 8; i++) { await pass(10_000); ben.tick() }
            expect(writing(ben)).toEqual([])
            // … and with the next change it is out of the way for those who come later
            ben.tellWriting({ kind: 'decision', text: '', person: '', at: 740 })
            await pass(1000)
            expect(server.rows.get(1).state.writing.map(({ by }) => by)).toEqual(['Ben Huber'])
        })

        it('… also after the end of the call, when nobody looks every second any more', async () => {
            const { state } = server.rows.get(1)
            server.rows.get(1).state = { ...state, writing: [{ id: 'crashed', by: 'Anna Berger', kind: 'task', person: '', beat: 1 }] }
            server.rows.get(1).version++
            await pass(4000)
            ben.close()
            expect(ben.others.value).toHaveLength(1)
            await pass(80_000)
            expect(ben.others.value).toEqual([])
        })

        it('and nobody else gets to know it if nobody else works on it', async () => {
            const alone = create({ ownName: 'Clara' })
            alone.open(8)
            const before = server.calls.length
            alone.tellWriting({ kind: 'task', text: '', person: '', at: 740 })
            await pass(1000)
            expect(server.calls.length - before).toBeLessThanOrEqual(2) // the others only look for news
            expect(alone.others.value).toEqual([])
            alone.dispose()
        })
    })

    it('dismisses several in one go: one change for everybody, and none of them comes back', async () => {
        const all = [...ben.suggestions.value]
        expect(all).toHaveLength(2)
        const puts = () => server.calls.filter(([method]) => method === 'put').length
        const before = puts()
        await together(() => ben.dismiss(...all))
        expect(puts() - before).toBe(1)
        expect([live.suggestions.value, ben.suggestions.value]).toEqual([[], []])
        live.refresh()
        await reply('### 1 Decisions\nStart im März [00:00:00]\n### 3 Key points\nBudget reicht [00:00:00]')
        expect(live.suggestions.value).toEqual([])
    })

    it('brings back what was dismissed by mistake, for everybody and in its place', async () => {
        const all = texts(ben.suggestions)
        const [first, second] = ben.suggestions.value
        await together(() => ben.dismiss(first))
        expect(texts(live.suggestions)).toEqual(all.slice(1))
        await together(() => ben.undismiss(first))
        expect([texts(live.suggestions), texts(ben.suggestions)]).toEqual([all, all])
        // Several at once
        await together(() => live.dismiss(...live.suggestions.value))
        await together(() => live.undismiss(first, second))
        expect(texts(ben.suggestions)).toEqual(all)
        // Not if somebody has accepted it meanwhile
        await together(() => live.accept(live.suggestions.value[0]))
        await together(() => ben.undismiss(first))
        expect(texts(ben.suggestions)).toEqual(all.slice(1))
    })

    it('writes down a suggestion once, however many people accept it', async () => {
        await together(() => live.accept(live.suggestions.value[0]), () => ben.accept(ben.suggestions.value[0]))
        expect(texts(live.notes)).toEqual([decision.text, printer.text])
        expect(texts(live.suggestions)).toEqual(['Budget reicht'])
        expect(texts(ben.suggestions)).toEqual(['Budget reicht'])
        // It does not come back with the next answer
        live.refresh()
        await reply('### 1 Decisions\nStart ist im März [00:00:00]')
        await pass(4000)
        expect(ben.suggestions.value).toEqual([])
    })

    it('does not lose a note if the first one relies on the line of somebody who is too late', async () => {
        // Anna's line is in the document already when Ben presses, but his click reaches the server first
        const [suggestion] = live.suggestions.value
        server.delayMs = 400
        const slow = live.accept(suggestion)
        server.delayMs = 10
        await pass(20)
        const fast = ben.accept(ben.suggestions.value[0])
        await pass(8000)
        await Promise.all([slow, fast])
        await together()
        expect(texts(live.notes)).toEqual([decision.text, printer.text])
        expect(texts(live.suggestions)).toEqual(['Budget reicht'])
    })

    it('keeps what somebody has typed, even if somebody else was faster', async () => {
        const [suggestion] = ben.suggestions.value
        await together(() => live.accept(live.suggestions.value[0]))
        await together(() => ben.accept(suggestion, { ...suggestion, text: 'Start am 1. März' }))
        expect(texts(live.notes)).toEqual(['Start am 1. März', printer.text])
    })

    it('puts typed words into the place of the accepted version, not of a similar note', async () => {
        const answer = '### 2 Tasks\nMiriam Kaya: Angebot für den Drucker einholen [00:00:00]\nMiriam Kaya: Angebot für den Server einholen [00:00:00]'
        live.remove(printer)
        live.add({ ...printer, person: 'Miriam Kaya', at: 0 })
        live.refresh()
        await reply(answer)
        await pass(4000)
        const suggestion = ben.suggestions.value.find(({ kind }) => kind === 'task')
        await together(() => live.accept(live.suggestions.value.find(({ kind }) => kind === 'task')))
        await together(() => live.claim(live.notes.value))
        await together(() => ben.accept(suggestion, { ...suggestion, text: 'Zwei Angebote für den Server einholen' }))
        expect(texts(live.notes)).toEqual([printer.text, 'Zwei Angebote für den Server einholen'])
        // … also for the chat
        expect(live.notes.value.map(live.chatState)).toEqual(['sent', 'outdated'])
    })

    it('adds typed words if the other one has dismissed the suggestion', async () => {
        const [suggestion] = ben.suggestions.value
        await together(() => live.dismiss(live.suggestions.value[0]))
        await together(() => ben.accept(suggestion, { ...suggestion, text: 'Start am 1. März' }))
        expect(texts(live.notes)).toEqual(['Start am 1. März', printer.text])
    })

    it('waits for the accepted version if the document needs a moment', async () => {
        const [suggestion] = ben.suggestions.value
        // The documents of the two browsers are not the same yet
        const shared = editor
        const bens = createFakeTiptap()
        bens.commands.setContent('<h1>Budgetrunde</h1><p>Scribe - 25.12.2026</p><hr>')
        const accepted = live.accept(live.suggestions.value[0])
        await pass(100)
        await accepted
        editor = bens
        const typed = ben.accept(suggestion, { ...suggestion, text: 'Start am 1. März' })
        await pass(1000)
        expect(texts(ben.notes)).toEqual(['Start am 1. März'])
        addNote(bens, decision)
        await pass(1000)
        await typed
        expect(readNotes(bens).map(({ text }) => text)).toEqual(['Start am 1. März'])
        editor = shared
    })

    it('knows a suggestion again after the AI has found other words for it', async () => {
        const [older] = ben.suggestions.value
        live.refresh()
        await reply('### 1 Decisions\nDer Start ist im März [00:00:00]')
        await together(() => live.accept(live.suggestions.value[0]))
        await together(() => ben.accept(older))
        expect(texts(live.notes)).toEqual(['Der Start ist im März', printer.text])
    })

    it('counts the first click if one accepts what the other one dismisses', async () => {
        await together(() => live.dismiss(live.suggestions.value[0]), () => ben.accept(ben.suggestions.value[0]))
        expect(texts(ben.notes)).toEqual([printer.text])
        expect(texts(ben.suggestions)).toEqual(['Budget reicht'])
    })

    it('sends every note into the chat once', async () => {
        const claimed = await together(() => live.claim(live.unsent.value), () => ben.claim(ben.unsent.value))
        expect(claimed.map(({ notes }) => texts({ value: notes }))).toEqual([[printer.text], []])
        expect(live.unsent.value).toEqual([])
        expect(ben.chatState(ben.notes.value[0])).toBe('sent')
    })

    it('does not send what somebody has removed in the meantime', async () => {
        server.delayMs = 400
        const claimed = ben.claim(ben.unsent.value)
        await pass(500)
        live.remove(live.notes.value[0])
        await pass(8000)
        expect((await claimed).notes).toEqual([])
        expect(server.rows.get(1).state.sent).toEqual([])
    })

    it('does not suggest what stands in the document already', async () => {
        server.isDown = true // nobody has told the others yet
        live.accept(live.suggestions.value[0])
        ben.tick()
        expect(texts(ben.notes)).toEqual([decision.text, printer.text])
        expect(texts(ben.suggestions)).toEqual(['Budget reicht'])
    })

    it('can send it again if the message did not go out', async () => {
        const [{ giveBack }] = await together(() => ben.claim(ben.unsent.value))
        expect(live.unsent.value).toEqual([])
        await together(giveBack)
        expect(live.unsent.value).toEqual([printer])
    })

    it('can send it again also if somebody has changed it while the message did not go out', async () => {
        const [{ giveBack }] = await together(() => ben.claim(ben.unsent.value))
        const changed = { ...printer, text: 'Zwei Angebote für den Drucker einholen' }
        await together(() => live.change(printer, changed))
        await together(giveBack)
        expect(live.chatState(live.notes.value[0])).toBeNull()
        expect(ben.unsent.value).toEqual([changed])
    })

    it('knows an older version in the chat, whoever changed it', async () => {
        await together(() => live.claim([printer]))
        await together(() => ben.change(printer, { ...printer, text: 'Zwei Angebote für den neuen Drucker einholen' }))
        expect(live.chatState(live.notes.value[0])).toBe('outdated')
        expect(live.unsent.value).toEqual([])
        // Sent again by both: still only once
        const claimed = await together(() => live.claim(live.notes.value), () => ben.claim(ben.notes.value))
        expect(claimed.map(({ notes }) => notes.length)).toEqual([1, 0])
        await together(() => ben.remove(ben.notes.value[0]))
        expect(live.notes.value).toEqual([])
        expect(server.rows.get(1).state.sent).toEqual([])
    })

    it('can put it under another heading, and everybody knows that the chat is older', async () => {
        await together(() => live.claim([printer]))
        const question = { ...printer, kind: 'question', text: 'Wer holt das Angebot für den Drucker ein?', person: '' }
        await together(() => ben.change(printer, question))
        for (const one of [live, ben]) {
            expect(one.notes.value).toEqual([question])
            expect(one.chatState(one.notes.value[0])).toBe('outdated')
            expect(one.unsent.value).toEqual([])
        }
        const [{ notes }] = await together(() => live.claim(live.notes.value))
        expect(notes).toEqual([question])
        expect(ben.chatState(ben.notes.value[0])).toBe('sent')
        expect(server.rows.get(1).state.sent).toHaveLength(1)
    })

    it('corrects the same mistake at the same time: it stands there once', async () => {
        const changed = { ...printer, text: 'Angebot für zwei Drucker einholen' }
        await together(() => live.change(printer, changed), () => ben.change(printer, changed))
        expect(live.notes.value).toEqual([changed])
    })

    it('cannot agree on the heading: the later choice counts, and nothing stands there twice', async () => {
        await together(() => live.claim([printer]))
        const question = { ...printer, kind: 'question', person: '' }
        const point = { ...printer, kind: 'point', person: '' }
        await together(() => live.change(printer, question), () => ben.change(printer, question))
        expect(live.notes.value).toEqual([question])
        await together(() => live.change(question, printer), () => ben.change(question, point))
        for (const one of [live, ben]) {
            expect(one.notes.value).toEqual([point])
            expect(one.chatState(one.notes.value[0])).toBe('outdated')
        }
        // The same if one of them removes it
        const task = { ...printer, person: '' }
        await together(() => live.change(point, task), () => ben.remove(point))
        expect(live.notes.value).toEqual([])
        live.add(point)
        await together()
        // Different words are different: both stay
        await together(() => live.change(point, { ...point, text: 'Angebot für zwei Drucker einholen' }), () => ben.change(point, { ...question, text: 'Wer holt Angebote ein?' }))
        expect(texts(live.notes)).toEqual(['Wer holt Angebote ein?', 'Angebot für zwei Drucker einholen'])
    })

    it('does not take away what somebody else has made of it', async () => {
        const [suggestion] = ben.suggestions.value
        await together(() => live.accept(live.suggestions.value[0]))
        // Ben still has the form open and saves it without any change
        const saved = ben.accept(suggestion, { ...suggestion })
        await pass(500)
        live.change(live.notes.value[0], { ...decision, text: 'Start im März oder April' })
        await pass(8000)
        await saved
        await together()
        expect(live.notes.value).toEqual([{ ...decision, text: 'Start im März oder April' }, printer])
        expect(ben.notes.value).toEqual(live.notes.value)
    })

    it('decides at the same time what it is: it stands there once', async () => {
        const as = (one, kind) => () => { const [suggestion] = one.suggestions.value; return one.accept(suggestion, { ...suggestion, kind }) }
        await together(as(live, 'point'), as(ben, 'question'))
        await pass(6000)
        expect(live.notes.value.filter(({ text }) => text === decision.text)).toHaveLength(1)
        expect(ben.notes.value).toEqual(live.notes.value)
        expect(texts(live.suggestions)).toEqual(['Budget reicht'])
    })

    it('mixes new suggestions with what others have done meanwhile', async () => {
        live.refresh()
        const answered = reply('### 1 Decisions\nStart im März [00:00:00]\nHomeoffice bleibt [00:00:00]')
        await together(() => answered, () => ben.accept(ben.suggestions.value[0]))
        expect(texts(live.suggestions)).toEqual(['Homeoffice bleibt'])
        expect(texts(ben.suggestions)).toEqual(['Homeoffice bleibt'])
        expect(texts(ben.notes)).toEqual([decision.text, printer.text])
    })

    it('leaves the AI to whoever writes down the call, and nothing in the browser of the others', async () => {
        live.dispose()
        sessionStorage.setItem('scribe-notes', 'null')
        runTask.mockClear()
        filler('Anna', 400)
        await pass(10 * MINUTE)
        await together(() => ben.dismiss(ben.suggestions.value[0]))
        expect(texts(ben.suggestions)).toEqual(['Budget reicht'])
        expect(ben.aiState.value).toBe('off')
        expect(runTask).not.toHaveBeenCalled()
        expect(sessionStorage.getItem('scribe-notes')).toBe('null')
    })

    it('comes back to one browser when the permission is taken back, with what the others have done', async () => {
        await together(() => ben.dismiss(ben.suggestions.value[1]))
        // The server hands over the last state, Ben has just accepted something
        const last = { ...server.rows.get(1).state, suggestions: [] }
        Object.assign(server.rows.get(1), { audience: 'none', state: null })
        live.keepToMyself(last)
        await pass(4000)
        expect(isGone).toBe(true)
        expect(live.suggestions.value).toEqual([])
        const count = server.calls.length
        await live.claim([printer])
        await pass(10_000)
        expect(server.calls).toHaveLength(count)
        open()
        expect(live.unsent.value).toEqual([])
    })

    it('does not get to know what was dismissed before', async () => {
        live.keepToMyself()
        live.dismiss(live.suggestions.value[1])
        server.open(2)
        live.shareAs(2)
        await pass(100)
        expect(JSON.stringify(server.rows.get(2).state)).not.toContain('Budget reicht')
        // It does not come back nevertheless, also after a reload
        for (const reload of [false, true]) {
            if (reload) {
                open()
                live.shareAs(2)
                await pass(100)
            }
            live.refresh()
            await reply('### 3 Key points\nDas Budget reicht [00:00:00]')
            await pass(100)
            expect(texts(live.suggestions)).toEqual([])
        }
    })

    it('has an accepted suggestion in the document at once, whatever the server does', async () => {
        server.isDown = true
        ben.accept(ben.suggestions.value[0])
        expect(texts(ben.notes)).toEqual([decision.text, printer.text])
        await pass(3000)
        expect(ben.isWaiting.value).toBe(true)
        expect(texts(ben.suggestions)).toEqual(['Budget reicht'])
        server.isDown = false
        await pass(10_000)
        expect(ben.isWaiting.value).toBe(false)
        expect(ben.hasFailed.value).toBe(false)
        await together()
        expect(texts(live.suggestions)).toEqual(['Budget reicht'])
        expect(texts(live.notes)).toEqual([decision.text, printer.text])
    })

    it('leaves the document as it was if the server refuses, but never what somebody has typed', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        await together(() => live.dismiss(live.suggestions.value[1]))
        const [suggestion] = ben.suggestions.value
        server.refuses = true
        await together(() => ben.accept(suggestion))
        expect(ben.hasFailed.value).toBe(true)
        expect(texts(ben.notes)).toEqual([printer.text])
        await together(() => ben.accept(suggestion, { ...suggestion, text: 'Start am 1. März' }))
        expect(texts(ben.notes)).toEqual(['Start am 1. März', printer.text])
        console.warn.mockRestore()
    })

    it('sends nothing into the chat if the server does not answer, and nobody believes that it stands there', async () => {
        server.isDown = true
        const claimed = ben.claim(ben.unsent.value).then(() => 'claimed', () => 'refused')
        await pass(11_000)
        expect(await claimed).toBe('refused')
        server.isDown = false
        await pass(15_000)
        expect(texts(live.unsent)).toEqual([printer.text])
        expect(texts(ben.unsent)).toEqual([printer.text])
        const [{ notes }] = await together(() => ben.claim(ben.unsent.value))
        expect(notes).toEqual([printer])
    })

    it('goes on after a reload with what the others have done', async () => {
        await together(() => ben.accept(ben.suggestions.value[0]))
        live.dispose()
        live = create()
        live.open(7, { sharedId: 1 })
        await pass(100)
        expect(texts(live.suggestions)).toEqual(['Budget reicht'])
    })
})
