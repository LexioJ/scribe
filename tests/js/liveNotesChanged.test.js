import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
const http = vi.hoisted(() => ({}))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path, params = {}) => path.replace(/\{(\w+)\}/g, (all, key) => params[key]) }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))

import { createFakeNotesServer } from './fakeNotesServer.js'
import { createFakeTiptap } from './fakeTiptap.js'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { appendSection } from '../../src/utils/transcriptDocument.js'

const MINUTE = 60_000
const PARTY = { kind: 'decision', text: 'Das Fest ist am 3. Mai', person: '', at: 0 }
const RAFFLE = { kind: 'decision', text: 'Es gibt eine Tombola', person: '', at: 0 }
let editor
let live
let asked // the usual requests
let checks // whether the entries still hold
const create = () => useLiveNotes({
    inDocument: (change, ...args) => change(editor, ...args), listNames: () => ['Anna', 'Paul'],
    runTask: vi.fn((prompt, { signal }) => new Promise((resolve, reject) => (prompt.includes('=== Entries so far') ? checks : asked).push({ prompt, signal, answer: resolve, fail: reject }))),
})
const say = (name, startTime, text) => { appendSection(editor, { text, startTime, endTime: startTime + 9 }, name); live.tick() }
const talk = (startTime) => say('Anna', startTime, 'Darüber haben wir lange gesprochen, und es gab viele Meinungen dazu. '.repeat(24).trim())
const wait = () => vi.advanceTimersByTimeAsync(0)
/** So much text that it is worth a request of its own */
const talkLong = (from) => { for (let i = 0; i < 5; i++) talk(from + i * 10) }
/** The AI answers the usual requests, one after the other until it has read everything */
const read = async (decisions = '-') => {
    for (let i = 0; i < 9 && live.aiState.value === 'working'; i++) {
        // It only finds what it gets to read
        const { prompt, answer } = asked.at(-1)
        answer(`### 1 Decisions\n${prompt.includes('Der Eintritt kostet 20 Euro.') ? decisions : '-'}\n\n### 2 Tasks\n-\n\n### 3 Notes\n-`)
        await wait()
        live.tick()
    }
}
const check = async (changed) => { checks.at(-1).answer(`### 1 Changed later\n${changed}`); await wait() }
const again = async () => { await vi.advanceTimersByTimeAsync(6 * MINUTE); live.tick() }
const texts = () => live.notes.value.map(({ text }) => text)

const values = () => { const map = new Map(); return { get length() { return map.size }, key: i => [...map.keys()][i], getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) } }

beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2027-02-09T10:00:00') })
    vi.stubGlobal('localStorage', values())
    vi.stubGlobal('sessionStorage', values())
    asked = []
    checks = []
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Fest</h1><p>Scribe - 09.02.2027</p><hr>')
    live = create()
    live.hasAi.value = true
    live.open(7)
    live.setAi(true)
    say('Anna', 0, 'Das Fest ist am 3. Mai, und es gibt eine Tombola.')
    await live.add(PARTY)
    await live.add(RAFFLE)
    talk(600)
    await again()
    await read()
    say('Paul', 1200, 'Am 3. Mai ist der Saal weg. Dann nehmen wir doch den 4. Mai.')
    say('Anna', 1210, 'Die Tombola lassen wir weg. Der Eintritt kostet 20 Euro.')
    talkLong(1220)
    await again()
})
afterEach(() => {
    live.dispose()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})
const change = async () => { await read(); await check('1: Das Fest ist am 4. Mai [00:20:00]\n2: dropped [00:20:10]') }

describe('an entry that may no longer hold', () => {
    it('goes to the AI in a request of its own, behind the usual one, which knows nothing about it', async () => {
        expect(asked.at(-1).prompt).not.toContain('Entries so far')
        expect(checks).toHaveLength(0)
        await read()
        expect(checks).toHaveLength(1)
        expect(checks[0].prompt).toContain('1: Das Fest ist am 3. Mai [00:00:00]\n2: Es gibt eine Tombola [00:00:00]')
    })
    it('is not asked about while little was said, but at the end', async () => {
        await change()
        say('Anna', 1300, 'Der Bürgermeister hat angerufen, er kommt gern, möchte aber nicht reden. Wir stellen ihm einen Platz ganz vorne hin, und das Fest ist doch erst am 5. Mai, da hat er Zeit.')
        await again()
        await read()
        expect(checks).toHaveLength(1)
        live.close({ readsRest: true })
        await read()
        await wait()
        expect(checks).toHaveLength(2)
        await check('1: Das Fest ist am 5. Mai [00:21:40]')
        expect(live.changeOf(live.notes.value[0])).toMatchObject({ now: 'Das Fest ist am 5. Mai' })
    })
    it('is not asked about if there is none, or for a goodbye', async () => {
        await change()
        say('Anna', 1300, 'Danke euch allen, bis zum nächsten Mal.')
        live.close({ readsRest: true })
        await wait()
        expect(checks).toHaveLength(1)
    })
    it('costs nobody their suggestions if there is no answer: the next time it reads the same once more', async () => {
        await read()
        checks[0].fail(new Error('no'))
        await wait()
        expect(live.aiState.value).toBe('waiting')
        talkLong(1300)
        await again()
        await read()
        expect(checks[1].prompt).toContain('doch den 4. Mai')
    })
    it('nobody is asked any more once the suggestions are switched off', async () => {
        await read()
        live.setAi(false)
        expect(checks[0].signal.aborted).toBe(true)
        await check('1: Das Fest ist am 4. Mai [00:20:00]')
        expect(live.changes.value).toEqual([])
    })
    it('gets a hint with the quote, and stays as it is', async () => {
        await change()
        expect(texts()).toEqual([PARTY.text, RAFFLE.text])
        expect(live.changeOf(live.notes.value[0])).toMatchObject({ now: 'Das Fest ist am 4. Mai', quote: { name: 'Paul', at: 1200, text: '', around: expect.arrayContaining([{ name: 'Paul', text: 'Am 3. Mai ist der Saal weg. Dann nehmen wir doch den 4. Mai.', isIt: true }]) } })
        expect(live.changeOf(live.notes.value[1])).toMatchObject({ now: null })
        expect(live.changes.value).toHaveLength(2)
    })
    it('has none if nobody has said anything else', async () => {
        await read()
        await check('-')
        expect(live.changes.value).toEqual([])
        expect(live.changeOf(live.notes.value[0])).toBeNull()
    })
    it('is replaced by what somebody has saved in the form, once, and the hint and the same suggestion are gone', async () => {
        await read('Das Fest findet am 4. Mai statt [00:20:00]')
        await check('1: Das Fest ist am 4. Mai [00:20:00]')
        expect(live.suggestions.value).toHaveLength(1)
        const [party] = live.notes.value
        await live.correct(party, { ...party, text: 'Das Fest ist am 4. Mai', at: 1200 })
        expect(texts()).toEqual(['Das Fest ist am 4. Mai', RAFFLE.text])
        expect(live.suggestions.value).toEqual([])
        expect(live.changes.value).toEqual([])
    })
    it('counts as right if somebody saves it as it was', async () => {
        await change()
        await live.correct(live.notes.value[0], { ...live.notes.value[0], at: 1200 })
        expect(live.notes.value[0]).toMatchObject(PARTY)
        expect(live.changeOf(live.notes.value[0])).toBeNull()
    })
    it('goes with one step if it was dropped, and the hint is there again if that was a mistake', async () => {
        await change()
        const raffle = live.notes.value[1]
        await live.remove(raffle)
        expect(texts()).toEqual([PARTY.text])
        expect(live.changes.value).toHaveLength(1)
        await live.bringBack(raffle)
        expect(live.changeOf(live.notes.value.find(({ text }) => text === RAFFLE.text))).toMatchObject({ now: null })
    })
    it('stands there only once if somebody has accepted the new version already', async () => {
        await read('Das Fest findet am 4. Mai statt [00:20:00]')
        await check('1: Das Fest ist am 4. Mai [00:20:00]')
        await live.accept(live.suggestions.value[0])
        const party = live.notes.value.find(({ text }) => text === PARTY.text)
        await live.correct(party, { ...party, text: 'Das Fest ist am 4. Mai', at: 1200 })
        expect(texts().sort()).toEqual(['Das Fest findet am 4. Mai statt', RAFFLE.text])
    })
    it('keeps what somebody has typed beyond an entry that stands there already, in the place of both', async () => {
        await read('Das Fest ist am 4. Mai [00:20:00]')
        await check('1: Das Fest ist am 4. Mai [00:20:00]')
        await live.accept(live.suggestions.value[0])
        const party = live.notes.value.find(({ text }) => text === PARTY.text)
        await live.correct(party, { ...party, text: 'Das Fest ist am 4. Mai im Hof, Einlass durch die Garage', at: 1200 })
        expect(texts().sort()).toEqual(['Das Fest ist am 4. Mai im Hof, Einlass durch die Garage', RAFFLE.text])
        expect(live.changes.value.filter(({ note }) => note.text === PARTY.text)).toEqual([])
    })
    it('is left alone if somebody wants that, also when the AI says it once more in other words', async () => {
        await change()
        await live.leaveAsIs(live.notes.value[0])
        expect(live.changeOf(live.notes.value[0])).toBeNull()
        talkLong(1400)
        await again()
        await read()
        await check('1: Das Fest findet am 4. Mai statt [00:20:00]')
        expect(live.changeOf(live.notes.value[0])).toBeNull()
    })
    it('gets a new hint if it changes once more', async () => {
        await change()
        await live.leaveAsIs(live.notes.value[0])
        say('Paul', 1500, 'Nein, dann halt doch am 5. Mai.')
        talkLong(1510)
        await again()
        await read()
        await check('1: Das Fest ist am 5. Mai [00:25:00]')
        expect(live.changeOf(live.notes.value[0])).toMatchObject({ now: 'Das Fest ist am 5. Mai' })
    })
    it('loses it when somebody corrects the entry by hand', async () => {
        await change()
        await live.change(live.notes.value[0], { ...live.notes.value[0], text: 'Das Fest ist am 10. Mai' })
        expect(live.changes.value).toHaveLength(1)
    })
    it('keeps it after the page was loaded anew', async () => {
        await change()
        live.dispose()
        live = create()
        live.open(7)
        expect(live.changeOf(live.notes.value[0])).toMatchObject({ now: 'Das Fest ist am 4. Mai' })
    })
    it('gets the name of a voice as well', async () => {
        await change()
        live.rename('Paul', 'Paul Wolf')
        expect(live.changeOf(live.notes.value[0]).quote.name).toBe('Paul Wolf')
    })
})

describe('for a suggestion nobody has looked at', () => {
    it('is the same: it stays, and says what they have settled later', async () => {
        await read('Der Eintritt kostet 20 Euro [00:20:10]')
        await check('-')
        say('Paul', 1500, 'Der Eintritt kostet dann doch 15 Euro.')
        talkLong(1510)
        await again()
        await read('Der Eintritt kostet 20 Euro [00:20:10]')
        const [, number] = checks.at(-1).prompt.match(/(\d+): Der Eintritt kostet 20 Euro \[/)
        await check(`${number}: Der Eintritt kostet 15 Euro [00:25:00]`)
        const [old] = live.suggestions.value
        expect(live.changeOf(old)).toMatchObject({ now: 'Der Eintritt kostet 15 Euro' })
        await live.accept(old, { ...old, text: 'Der Eintritt kostet 15 Euro', at: 1500 })
        expect(live.suggestions.value).toEqual([])
        expect(live.changes.value).toEqual([])
        expect(texts()).toContain('Der Eintritt kostet 15 Euro')
    })
})

describe('several people', () => {
    it('see the same hint, and whoever settles it does it for all', async () => {
        const server = createFakeNotesServer()
        Object.assign(http, server.axios)
        server.open(1)
        await change()
        live.shareAs(1)
        await vi.advanceTimersByTimeAsync(4000)
        expect(server.rows.get(1).state.changed).toHaveLength(2)
        const helper = create()
        helper.open(7, { sharedId: 1, isHelping: true })
        await vi.advanceTimersByTimeAsync(4000)
        expect(helper.changeOf(helper.notes.value[0])).toMatchObject({ now: 'Das Fest ist am 4. Mai' })
        // Both press at the same moment, on a slow server: it stands there once
        server.delayMs = 400
        const both = [live, helper].map(own => own.remove(own.notes.value[1]))
        both.push(...[live, helper].map(own => own.correct(own.notes.value[0], { ...own.notes.value[0], text: 'Das Fest ist am 4. Mai', at: 1200 })))
        await vi.advanceTimersByTimeAsync(20_000)
        await Promise.all(both)
        expect(texts()).toEqual(['Das Fest ist am 4. Mai'])
        expect([live, helper].map(own => own.changes.value)).toEqual([[], []])
        helper.dispose()
    })
    it('… and so does “Leave as it is”', async () => {
        const server = createFakeNotesServer()
        Object.assign(http, server.axios)
        server.open(1)
        await change()
        live.shareAs(1)
        const helper = create()
        helper.open(7, { sharedId: 1, isHelping: true })
        await vi.advanceTimersByTimeAsync(4000)
        await helper.leaveAsIs(helper.notes.value[0])
        await vi.advanceTimersByTimeAsync(4000)
        expect(live.changeOf(live.notes.value[0])).toBeNull()
        helper.dispose()
    })
})
