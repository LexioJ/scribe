import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/axios', () => ({ default: {} }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: () => '', generateRemoteUrl: () => '', generateUrl: path => path }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { followOthers, needsNews } from '../../src/utils/othersWriting.js'
import { readNotes, removeNote, renamePerson } from '../../src/utils/notesDocument.js'
import { waitingText } from '../../src/utils/noteKinds.js'

/** An entry that gets another kind is written anew, so it waits until nobody else is typing in it */
let editor
let live
let cursors
let isClosed
const entry = { kind: 'point', text: 'Start im März', person: '', at: 100 }
const wanted = { ...entry, kind: 'decision' }
const pass = (ms) => vi.advanceTimersByTimeAsync(ms)
const read = () => readNotes(editor).map(({ kind, text }) => `${kind}: ${text}`)
const placeOf = (word) => { let at; editor.state.doc.descendants((node, pos) => { if (node.isText && node.text.includes(word)) at = pos + node.text.indexOf(word) + word.length }); return at }
const typeAsOther = (behind, text) => { editor.view.dispatch(editor.state.tr.insertText(text, placeOf(behind)).setMeta('y-sync$', { isChangeOrigin: true })); live.look() }

/** Text knows of others with their next answer only: up to five seconds later if nobody has done anything */
let observers
let states // who has the document open
const answer = (url, startTime = performance.now()) => observers.forEach(observer => observer({ getEntries: () => [{ name: url, startTime }] }))
const STEPS = 'https://cloud.example/index.php/apps/text/session/7/push'
const setLocalState = vi.fn()

beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-25T10:00:00') })
    const values = new Map()
    vi.stubGlobal('sessionStorage', { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
    cursors = []
    isClosed = false
    observers = new Set()
    states = 1
    setLocalState.mockClear()
    vi.stubGlobal('PerformanceObserver', class {
        constructor(tell) { this.tell = tell }
        observe() { observers.add(this.tell) }
        disconnect() { observers.delete(this.tell) }
    })
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Budgetrunde</h1><p>Scribe - 25.12.2026</p><hr>')
    editor.state.plugins = [{ key: 'y-sync$' }, { key: 'yjs-cursor$', getState: () => ({ find: () => cursors }) }]
    editor.extensionManager = { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness: { getStates: () => ({ size: states }), getLocalState: () => ({ user: 'Anna' }), setLocalState } } } }] }
    const handlers = []
    editor.on = (event, handler) => handlers.push(handler)
    const { dispatch } = editor.view
    editor.view.dispatch = (tr) => {
        const before = editor.state.doc
        dispatch(tr)
        handlers.forEach(handler => handler({ editor, transaction: { docChanged: tr.docChanged, before, doc: tr.doc, getMeta: key => tr.meta[key] } }))
    }
    followOthers(editor)
    live = useLiveNotes({ inDocument: (change, ...args) => isClosed ? undefined : change(editor, ...args), listNames: () => [], listRunning: () => [], runTask: vi.fn() })
    live.open(7)
    await live.add(entry)
    await live.add({ ...entry, text: 'Der Saal ist frei', at: 200 })
    await pass(7000)
})
afterEach(() => {
    live.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it('moves at once if nobody is writing there, also if somebody writes in the next line', () => {
    typeAsOther('Saal ist frei', ' ab acht')
    live.change(entry, wanted)
    expect(read()).toEqual(['decision: Start im März', 'point: Der Saal ist frei ab acht'])
    expect(live.waitingFor.value).toBe(null)
})

it('waits for whoever is typing, says so, and takes their words along', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    const changing = live.change(note, { ...note, kind: 'decision' })
    expect(waitingText(live.waitingFor.value)).toBe('“Start im frühen März” moves to “Decisions” as soon as nobody else is writing in it.')
    await pass(4000)
    typeAsOther('März', ' in Wien')
    await pass(4000)
    expect(read()[0]).toBe('point: Start im frühen März in Wien')
    await pass(1500)
    expect(await changing).toBe(true)
    expect(read()).toEqual(['decision: Start im frühen März in Wien', 'point: Der Saal ist frei'])
    expect(live.waitingFor.value).toBe(null)
})

it('other words of the user count, and what others have typed meanwhile stays out of them', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    live.change(note, { ...note, kind: 'decision', text: 'Wir beginnen am 3. März' })
    await pass(5500)
    expect(read()).toEqual(['decision: Wir beginnen am 3. März', 'point: Der Saal ist frei'])
})

it('whoever only has the cursor there may just be reading', async () => {
    cursors = [{ from: placeOf('Start'), to: placeOf('Start') }]
    live.change(entry, wanted)
    await pass(4000)
    expect(read()[0]).toBe('point: Start im März')
    await pass(1500)
    expect(read()[0]).toBe('decision: Start im März')
})

it('does not come back if somebody has removed it meanwhile', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    const changing = live.change(note, { ...note, kind: 'decision' })
    removeNote(editor, note)
    await pass(1000)
    expect(await changing).toBe(true)
    expect(read()).toEqual(['point: Der Saal ist frei'])
    expect(live.waitingFor.value).toBe(null)
})

it('both write something else while it waits: both stay', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    live.change(note, { ...note, kind: 'decision', text: 'Wir beginnen am 3. März' })
    await pass(1000)
    typeAsOther('März', ', Raum 5 ist reserviert')
    await pass(6000)
    expect(read()).toEqual(['decision: Wir beginnen am 3. März', 'point: Start im frühen März, Raum 5 ist reserviert', 'point: Der Saal ist frei'])
})

it('somebody has removed it meanwhile, but the user had written something else: that is not lost', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    live.change(note, { ...note, kind: 'decision', text: 'Wir beginnen am 3. März' })
    removeNote(editor, note)
    await pass(1000)
    expect(read()).toEqual(['decision: Wir beginnen am 3. März', 'point: Der Saal ist frei'])
})

it('they have added to the entry before somebody has removed it: that is not lost either', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    live.change(note, { ...note, kind: 'decision', text: `${note.text} oder April` })
    removeNote(editor, note)
    await pass(1000)
    expect(read()).toEqual(['decision: Start im frühen März oder April', 'point: Der Saal ist frei'])
})

it('both have added something: one entry with both', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    live.change(note, { ...note, kind: 'decision', text: `${note.text} oder April` })
    await pass(1000)
    typeAsOther('März', ' in Wien')
    await pass(6000)
    expect(read()).toEqual(['decision: Start im frühen März in Wien oder April', 'point: Der Saal ist frei'])
})

it('an entry that names somebody becomes a task: nobody has typed other words, so it stands there once', async () => {
    await live.add({ ...entry, text: 'Anna: Saal buchen', at: 300 })
    typeAsOther('Saal buchen', ' heute')
    const note = live.notes.value.at(-1)
    live.change(note, { ...note, kind: 'task', person: 'Anna', text: 'Saal buchen heute' })
    await pass(1000)
    typeAsOther('heute', ' noch')
    await pass(6000)
    expect(live.notes.value.filter(({ text }) => /buchen/.test(text))).toEqual([{ kind: 'task', person: 'Anna', text: 'Saal buchen heute noch', at: 300 }])
})

it('a voice gets its name while it waits: that is no change by somebody else', async () => {
    await live.add({ ...entry, text: 'Person 2 druckt Plakate', at: 300 })
    typeAsOther('druckt', ' heute')
    const note = live.notes.value.at(-1)
    live.change(note, { ...note, kind: 'decision', text: 'Plakate kommen von Person 2' })
    renamePerson(editor, 'Person 2', 'Eva Huber')
    live.rename('Person 2', 'Eva Huber')
    await pass(6000)
    expect(read().filter(line => /Plakate/.test(line))).toEqual(['decision: Plakate kommen von Eva Huber'])
})

it('keeps its kind if the document has to be closed and they go on, but gets the words of the user', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    live.change(note, { ...note, kind: 'decision', text: `${note.text} oder April` })
    live.close()
    const settled = vi.fn()
    live.settled(3000).then(settled)
    await pass(2000)
    expect(settled).not.toHaveBeenCalled()
    await pass(1500)
    expect(settled).toHaveBeenCalled()
    expect(read()).toEqual(['point: Start im frühen März oder April', 'point: Der Saal ist frei'])
    expect(waitingText(live.waitingFor.value)).toContain('stays where it is')
    await live.settled(3000) // nothing to wait for
})

it('fails if the document is gone', async () => {
    typeAsOther('Start im', ' frühen')
    const [note] = live.notes.value
    const changing = live.change(note, { ...note, kind: 'decision' })
    isClosed = true
    await pass(1000)
    expect(await changing).toBe(false)
    expect(live.waitingFor.value).toBe(null)
})

describe('somebody else has it open, and nobody knows yet whether they are typing', () => {
    beforeEach(async () => {
        await pass(20_000)
        states = 2
    })

    it('Text is made to ask its server, and with the answer comes what they type', async () => {
        const changing = live.change(entry, wanted)
        expect(setLocalState).toHaveBeenCalledWith({ user: 'Anna' })
        await pass(300)
        expect(read()[0]).toBe('point: Start im März')
        typeAsOther('Start im', ' frühen')
        answer(STEPS)
        await pass(1200)
        answer(STEPS)
        await pass(3000)
        expect(read()[0]).toBe('point: Start im frühen März')
        await pass(2000)
        expect(await changing).toBe(true)
        expect(read()[0]).toBe('decision: Start im frühen März')
        expect(observers.size).toBe(0)
    })

    it('if there is no news it moves with the answer, and only one that was asked for since counts', async () => {
        const before = performance.now() - 1
        live.change(entry, wanted)
        await pass(100)
        answer(STEPS, before)
        answer('https://cloud.example/index.php/apps/text/image')
        await pass(500)
        expect(read()[0]).toBe('point: Start im März')
        expect(live.waitingFor.value).toBe(null)
        answer(STEPS)
        await pass(1200)
        expect(read()[0]).toBe('point: Start im März')
        answer(STEPS)
        await pass(100)
        expect(read()[0]).toBe('decision: Start im März')
    })

    it('somebody who begins to type in this very moment is noticed with the second answer', async () => {
        live.change(entry, wanted)
        answer(STEPS)
        await pass(1200)
        typeAsOther('Start im', ' frühen')
        answer(STEPS)
        await pass(4000)
        expect(read()[0]).toBe('point: Start im frühen März')
        await pass(1500)
        expect(read()[0]).toBe('decision: Start im frühen März')
    })

    it('without an answer it goes after the time in which Text would have asked by itself', async () => {
        live.change(entry, wanted)
        await pass(5000)
        expect(read()[0]).toBe('point: Start im März')
        await pass(1500)
        expect(read()[0]).toBe('decision: Start im März')
    })

    it('the document waits for that before it is closed', async () => {
        live.change(entry, wanted)
        const settled = vi.fn()
        live.settled(30_000).then(settled)
        await pass(200)
        expect(settled).not.toHaveBeenCalled()
        answer(STEPS)
        await pass(1200)
        answer(STEPS)
        await pass(100)
        expect(settled).toHaveBeenCalled()
        expect(read()[0]).toBe('decision: Start im März')
    })

    it('other changes do not wait', () => {
        live.change(entry, { ...entry, text: 'Start im April' })
        expect(read()[0]).toBe('point: Start im April')
    })
})

it('a document that was opened just now does not know yet who is there', async () => {
    await pass(20_000)
    const other = createFakeTiptap()
    expect(needsNews(Object.assign(other, { on() {}, extensionManager: editor.extensionManager }))).toBe(false)
    followOthers(other)
    expect(needsNews(other)).toBe(true)
    await pass(7000)
    expect(needsNews(other)).toBe(false)
})
