import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeNotesServer } from './fakeNotesServer.js'

const http = vi.hoisted(() => ({}))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, params = {}) => path.replace(/\{(\w+)\}/g, (match, key) => params[key]) }))

import { createOwnNotes, createSharedNotes, EMPTY } from '../../src/talk/sharedNotes.js'

const note = (text) => ({ kind: 'task', text, person: 'Ben', at: 12 })
const withSuggestions = (...texts) => ({ ...EMPTY, suggestions: texts.map(note) })
const stored = () => { const { changes, ...state } = server.rows.get(1).state; return { ...state, changes: [] } }
const pass = (ms) => vi.advanceTimersByTimeAsync(ms)
/** Take a suggestion away, if it is still there */
const take = (text) => (state) => state.suggestions.some(other => other.text === text)
    ? { ...state, suggestions: state.suggestions.filter(other => other.text !== text) }
    : null

let server
let opened
/** One of the browsers */
function open(options = {}) {
    const browser = { shown: [], running: [], waiting: [], isGone: false }
    browser.notes = createSharedNotes({
        id: 1,
        onState: state => browser.shown.push(state.suggestions.map(({ text }) => text).join()),
        onRunning: isRunning => browser.running.push(isRunning),
        onWaiting: isWaiting => browser.waiting.push(isWaiting),
        onGone: () => { browser.isGone = true },
        ...options,
    })
    opened.push(browser)
    return browser
}

beforeEach(() => {
    vi.useFakeTimers()
    server = createFakeNotesServer()
    Object.assign(http, server.axios)
    opened = []
})
afterEach(() => {
    opened.forEach(({ notes }) => notes.stop())
    vi.useRealTimers()
})

describe('notes only for one person', () => {
    it('change at once, without the server', async () => {
        const shown = []
        const notes = createOwnNotes({ state: withSuggestions('eins', 'zwei'), onState: state => shown.push(state.suggestions.length) })
        expect(await notes.change(take('eins'))).toEqual(withSuggestions('eins', 'zwei'))
        expect(await notes.change(take('eins'))).toBe(null)
        expect(shown).toEqual([1])
        expect(notes.current()).toEqual(withSuggestions('zwei'))
        expect(server.calls).toEqual([])
    })
})

describe('notes several people work on', () => {
    it('bring along what one person had so far', async () => {
        server.open(1)
        const anna = open({ state: withSuggestions('eins'), isOwner: true })
        await pass(10)
        expect(stored()).toEqual(withSuggestions('eins'))
        const ben = open()
        await pass(10)
        expect(ben.shown).toEqual(['eins'])
        expect(anna.running).toEqual([true])
    })

    it('of whoever has invited the others come first, however fast these are: with an empty state in front, all suggestions were gone', async () => {
        server.open(1)
        server.delayMs = 50
        const ben = open()
        const anna = open({ state: withSuggestions('alt'), isOwner: true })
        const added = ben.notes.change(state => ({ ...state, suggestions: [...state.suggestions, note('neu')] }))
        await pass(5000)
        await added
        expect(stored()).toEqual(withSuggestions('alt', 'neu'))
        expect(anna.shown.at(-1)).toBe('alt,neu')
        expect(ben.waiting.at(-1) ?? false).toBe(false)
    })

    it('keep what is there already when the page was reloaded', async () => {
        server.open(1, { version: 5, state: withSuggestions('neuer') })
        const anna = open({ state: withSuggestions('alt'), isOwner: true })
        await pass(10)
        expect(anna.shown).toEqual(['neuer'])
        expect(server.rows.get(1).version).toBe(5)
    })

    it('reach the others within a few seconds', async () => {
        server.open(1, { state: withSuggestions('eins', 'zwei') })
        const [anna, ben] = [open(), open()]
        await pass(10)
        anna.notes.change(take('eins'))
        await pass(3000)
        expect(ben.shown.at(-1)).toBe('zwei')
        // Without news nothing is shown again
        const count = ben.shown.length
        await pass(9000)
        expect(ben.shown).toHaveLength(count)
    })

    it('change on the screen at once, however slow the server is', async () => {
        server.open(1, { state: withSuggestions('eins', 'zwei') })
        const anna = open()
        await pass(10)
        server.delayMs = 1000
        pass(2900) // the next look at the server is under way when somebody clicks
        const changed = anna.notes.change(take('eins'))
        expect(anna.shown.at(-1)).toBe('zwei')
        await pass(10_000)
        expect(await changed).toEqual(withSuggestions('eins', 'zwei'))
        expect(anna.shown.slice(1).every(shown => shown === 'zwei')).toBe(true)
    })

    it('count for the first of two people who press at the same time', async () => {
        server.open(1, { state: withSuggestions('eins', 'zwei') })
        const [anna, ben] = [open(), open()]
        await pass(10)
        server.delayMs = 50
        const both = Promise.all([anna.notes.change(take('eins')), ben.notes.change(take('eins'))])
        await pass(1000)
        expect(await both).toEqual([withSuggestions('eins', 'zwei'), null])
        expect(ben.shown.at(-1)).toBe('zwei')
    })

    it('lose nothing if both change something else at the same time', async () => {
        server.open(1, { state: withSuggestions('eins', 'zwei', 'drei') })
        const [anna, ben] = [open(), open()]
        await pass(10)
        server.delayMs = 50
        const all = Promise.all([anna.notes.change(take('eins')), ben.notes.change(take('zwei')), ben.notes.change(take('drei'))])
        await pass(2000)
        expect((await all).every(Boolean)).toBe(true)
        expect(stored()).toEqual(EMPTY)
    })

    it('are caught up as soon as the server answers again', async () => {
        server.open(1)
        const anna = open({ state: withSuggestions('eins', 'zwei'), isOwner: true })
        await pass(10)
        server.isDown = true
        const changed = anna.notes.change(take('eins'))
        await pass(20_000)
        expect(anna.shown.at(-1)).toBe('zwei')
        expect(anna.waiting).toEqual([true])
        server.isDown = false
        await pass(9000)
        expect((await changed).suggestions).toEqual([note('eins'), note('zwei')])
        expect(stored()).toEqual(withSuggestions('zwei'))
        expect(anna.waiting).toEqual([true, false])
    })

    it('count once although an answer gets lost', async () => {
        server.open(1, { state: withSuggestions('eins', 'zwei') })
        const [anna, ben] = [open(), open()]
        await pass(10)
        let lost = 0
        server.loses = (method, url, body) => method === 'put' && body.state.suggestions.length === 1 && ++lost === 1
        const changed = anna.notes.change(take('eins')) // done, but Anna does not get to know it
        await pass(500)
        const added = ben.notes.change(state => ({ ...state, suggestions: [...state.suggestions, note('drei')] }))
        await pass(5000)
        // Not "somebody was faster": that was herself
        expect((await changed).suggestions).toEqual([note('eins'), note('zwei')])
        await added
        expect(stored()).toEqual(withSuggestions('zwei', 'drei'))
        expect(server.rows.get(1).state.changes).toHaveLength(2)
    })

    it('are not sent again if the server refuses them', async () => {
        server.open(1, { state: withSuggestions('eins') })
        const anna = open()
        await pass(10)
        const refused = expect(anna.notes.change(() => withSuggestions('refuse this'))).rejects.toThrow('400')
        await pass(100)
        await refused
        expect(anna.shown.at(-1)).toBe('eins')
        // The next one still works
        anna.notes.change(take('eins'))
        await pass(100)
        expect(stored()).toEqual(EMPTY)
    })

    it('survive for whoever invited the others, even if the server does not know them for a moment', async () => {
        const row = server.open(1, { state: withSuggestions('eins') })
        const anna = open({ isOwner: true })
        await pass(10)
        Object.assign(row, { audience: 'none', state: null, version: 7 })
        await pass(4000)
        Object.assign(row, { audience: 'all' })
        await pass(4000)
        // Nothing is lost
        expect(stored()).toEqual(withSuggestions('eins'))
        anna.notes.change(take('eins'))
        await pass(4000)
        expect(anna.isGone).toBe(false)
        expect(stored()).toEqual(EMPTY)
    })

    it('tell when nothing is on its way any more', async () => {
        server.open(1, { state: withSuggestions('eins') })
        const anna = open()
        await pass(10)
        server.delayMs = 1000
        anna.notes.change(take('eins'))
        let isDone = false
        anna.notes.idle().then(() => { isDone = true })
        await pass(1500)
        expect(isDone).toBe(false)
        await pass(1000)
        expect(isDone).toBe(true)
    })

    it('are over when the permission is taken back', async () => {
        const row = server.open(1, { state: withSuggestions('eins') })
        const ben = open()
        await pass(10)
        row.audience = 'none'
        await pass(3000)
        expect(ben.isGone).toBe(true)
        const count = server.calls.length
        await pass(10_000)
        expect(server.calls).toHaveLength(count)
    })

    it('tell when nobody writes down the call any more', async () => {
        const row = server.open(1)
        const ben = open()
        await pass(10)
        row.isRunning = false
        await pass(3000)
        expect(ben.running.at(-1)).toBe(false)
        expect(ben.isGone).toBe(false)
    })

    it('do not ask again while the server still thinks, and rarely if nobody looks', async () => {
        server.open(1)
        server.delayMs = 5000
        open()
        await pass(9000)
        expect(server.calls).toHaveLength(1)
        await pass(5000)
        server.delayMs = 0
        server.calls.length = 0
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
        await pass(60_000)
        expect(server.calls.length).toBeLessThan(4)
        vi.restoreAllMocks()
    })

    it('whoever writes the call looks more often: the others wait for their topics', async () => {
        server.open(1)
        open({ isOwner: true })
        await pass(100)
        server.calls.length = 0
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
        await pass(30_000)
        expect(server.calls.length).toBeGreaterThanOrEqual(3)
        vi.restoreAllMocks()
    })
})

it('a proxy gives up waiting, Scribe asks again, and then the server does both: it counts once', async () => {
    server.open(1, { state: withSuggestions('eins', 'zwei') })
    const anna = open({ isOwner: true })
    await pass(10)
    const { put } = http
    let late = null
    http.put = async (...request) => {
        // The first one is on its way all the time …
        if (!late) { late = request; throw new Error('Network Error') }
        // … and arrives right before the second one
        const [again, before] = [request, late]
        if (before !== 'done') { late = 'done'; await put(...before) }
        return put(...again)
    }
    const add = state => ({ ...state, suggestions: [...state.suggestions, note('neu')] })
    const change = anna.notes.change(add)
    await pass(60_000)
    await change
    expect(stored().suggestions.map(({ text }) => text)).toEqual(['eins', 'zwei', 'neu'])
})
