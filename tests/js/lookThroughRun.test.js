import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { minutesLeft, useLookThrough } from '../../src/composables/useLookThrough.js'

vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna' }), getRequestToken: () => 'token' }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))

const passages = Array.from({ length: 60 }, (_, i) => ({ name: 'Anna', start: i * 30, end: i * 30 + 29, text: `About item ${i} there was a lot to say, and everybody has a view of it. `.repeat(6).trim() }))
const talk = { title: 'Summer party', passages, language: null }
const short = { ...talk, passages: passages.slice(0, 3) }
const status = code => Object.assign(new Error('no'), { response: { status: code } })
let asked, scope, look, ready
const isLast = ({ prompt }) => prompt.includes('These are drafts')
const runTask = (prompt, { signal }) => new Promise((resolve, reject) => {
    const task = { prompt, answer: resolve, fail: reject, isGone: false }
    signal.addEventListener('abort', () => { task.isGone = true; reject(signal.reason) })
    asked.push(task)
})
const begin = () => { scope = effectScope(); look = scope.run(() => useLookThrough({ runTask, onEnd: ready })) }
const settle = () => vi.advanceTimersByTimeAsync(0)
beforeEach(() => {
    vi.useFakeTimers()
    sessionStorage.clear()
    asked = []
    ready = vi.fn()
    begin()
})
afterEach(() => { scope.stop(); vi.useRealTimers() })

it('asks nobody before somebody has said so', () => {
    expect([look.find(7), asked.length]).toEqual([null, 0])
})
it('reads the parts, then merges what was found', async () => {
    look.start(7, talk)
    const parts = asked.length
    expect(parts).toBeGreaterThan(2)
    expect(look.find(7)).toMatchObject({ state: 'reading', done: 0, total: parts + 1 })
    asked.slice(0, parts).forEach(({ answer }, i) => answer(`part ${i}`))
    await settle()
    expect(look.find(7)).toMatchObject({ state: 'reading', done: parts })
    expect(isLast(asked.at(-1)) && asked.at(-1).prompt.includes('part 1')).toBe(true)
    asked.at(-1).answer('merged')
    await settle()
    expect(ready).toHaveBeenCalledExactlyOnceWith(7)
    expect(look.take(7)).toMatchObject({ answers: asked.slice(0, parts).map((_, i) => `part ${i}`), last: 'merged' })
    look.finish(7, { count: 5, ids: ['a'] })
    expect(look.find(7)).toMatchObject({ state: 'done', missing: 0, count: 5 })
    expect(sessionStorage.getItem('scribe-notes-look-7')).not.toContain('part 1')
})
it('a short one is a single request', async () => {
    look.start(7, short)
    expect(look.find(7).total).toBe(1)
    asked[0].answer('all')
    await settle()
    expect([asked.length, look.take(7).last]).toEqual([1, null])
})
it('a second click does nothing', () => {
    look.start(7, talk)
    const { length } = asked
    look.start(7, talk)
    expect(asked.length).toBe(length)
})
it('two transcripts at the same time do not mix', async () => {
    look.start(7, short)
    look.start(8, short)
    asked[1].answer('eight')
    await settle()
    expect([look.find(7).state, look.take(8).answers]).toEqual(['reading', ['eight']])
})
it('several transcripts share the eight tasks, others need the server as well', async () => {
    for (const id of [7, 8, 9]) look.start(id, talk)
    expect(asked.length).toBe(8)
    asked[0].answer('x')
    await settle()
    expect(asked.length).toBe(9)
})
it('at most eight tasks at once, and whoever has asked too much waits', async () => {
    look.start(7, { ...talk, passages: Array.from({ length: 5 }, (_, n) => passages.map(passage => ({ ...passage, start: passage.start + n * 1800, end: passage.end + n * 1800, text: `${n} ${passage.text}` }))).flat() })
    expect(asked.length).toBe(8)
    asked[0].fail(status(429))
    await settle()
    expect(asked.length).toBe(8)
    await vi.advanceTimersByTimeAsync(30_000)
    expect([asked.length, asked[8].prompt === asked[0].prompt]).toEqual([9, true])
})
describe('what does not work', () => {
    it('a part without an answer is asked once more, then the rest is there all the same', async () => {
        look.start(7, talk)
        const parts = asked.length
        asked[0].fail(status(500))
        asked.slice(1).forEach(({ answer }) => answer('found'))
        await settle()
        expect(asked.length).toBe(parts + 1)
        asked.at(-1).fail(status(500))
        await settle()
        asked.at(-1).answer('merged')
        await settle()
        look.finish(7, { count: 3, ids: ['a'] })
        expect(look.find(7)).toMatchObject({ state: 'done', missing: 1 })
        // … and only that part is asked again
        look.start(7, talk)
        expect([asked.length, asked.at(-1).prompt]).toEqual([parts + 3, asked[0].prompt])
        expect(look.find(7).done).toBe(parts - 1)
        // What it has found before gives way then
        asked.at(-1).answer('now')
        await settle()
        asked.at(-1).answer('merged')
        await settle()
        expect(look.take(7)).toMatchObject({ last: 'merged', replaced: ['a'] })
    })
    it('a second try still replaces the first one if the page was loaded anew meanwhile', async () => {
        look.start(7, talk)
        const parts = asked.length
        const failFirst = () => { asked.at(asked.length === parts ? 0 : -1).fail(status(500)); return settle() }
        asked.slice(1).forEach(({ answer }) => answer('found'))
        await failFirst()
        await failFirst()
        asked.at(-1).answer('merged')
        await settle()
        look.finish(7, { count: 5, ids: ['a', 'b'] })
        look.start(7, talk)
        scope.stop()
        begin()
        look.start(7, talk)
        asked.at(-1).answer('now')
        await settle()
        asked.at(-1).answer('merged')
        await settle()
        expect(look.take(7).replaced).toEqual(['a', 'b'])
    })
    it('switched off after some parts: what was found is there, and the next click says why there is no more', async () => {
        look.start(7, talk)
        asked[0].answer('found')
        asked.slice(1).forEach(({ fail }) => fail(status(409)))
        await settle()
        expect(look.find(7)).toMatchObject({ state: 'ready', isOff: true })
        look.finish(7, { count: 1, ids: ['a'] })
        const before = asked.length
        look.start(7, talk)
        asked.slice(before).forEach(({ fail }) => fail(status(409)))
        await settle()
        expect(look.find(7).state).toBe('off')
    })
    it('without merging the parts count', async () => {
        look.start(7, talk)
        asked.forEach(({ answer }) => answer('found'))
        await settle()
        asked.at(-1).fail(status(400))
        await settle()
        expect(look.take(7)).toMatchObject({ last: null, answers: expect.arrayContaining(['found']) })
    })
    it('no answer at all', async () => {
        look.start(7, short)
        asked[0].fail(new Error('Failed'))
        await settle()
        asked[1].fail(new Error('Failed'))
        await settle()
        expect([look.find(7).state, ready.mock.calls.length]).toEqual(['failed', 1])
        look.start(7, short)
        expect(asked.length).toBe(3)
    })
    it('the administrators have switched the AI off', async () => {
        look.start(7, short)
        asked[0].fail(status(409))
        await settle()
        expect([look.find(7).state, asked.length]).toEqual(['off', 1])
    })
})
it('cancel gives up every task and keeps nothing', async () => {
    look.start(7, talk)
    look.cancel(7)
    await settle()
    expect([asked.every(({ isGone }) => isGone), look.find(7), sessionStorage.length]).toEqual([true, null, 0])
    look.start(7, talk)
    expect(look.find(7)).toMatchObject({ state: 'reading', done: 0 })
})
it('closing the page as well', () => {
    look.start(7, talk)
    scope.stop()
    expect(asked.every(({ isGone }) => isGone)).toBe(true)
})
it('a page that was loaded anew goes on with the rest, if somebody wants that', async () => {
    look.start(7, talk)
    const parts = asked.length
    asked[0].answer('first')
    await settle()
    scope.stop()
    begin()
    expect(look.find(7)).toMatchObject({ state: 'interrupted', done: 1 })
    expect(asked.length).toBe(parts)
    look.start(7, talk)
    expect(asked.length).toBe(parts * 2 - 1)
})
it('… but a part that has changed is read again', async () => {
    look.start(7, short)
    asked[0].answer('first')
    await settle()
    look.finish(7, { count: 1, ids: ['a'] })
    look.start(7, short)
    expect(asked.length).toBe(2)
})
it('what has come while another transcript was open waits, also after loading the page anew', async () => {
    look.start(7, short)
    look.rename(7, 'Person 2', 'Eva')
    look.rename(7, 'Person 3', 'Ben')()
    asked[0].answer('found')
    await settle()
    scope.stop()
    begin()
    expect(look.take(7)).toEqual({ answers: ['found'], last: null, renames: [{ from: 'Person 2', to: 'Eva' }], replaced: [], checks: [], entries: [] })
})
it('nobody else in this browser gets to see it', async () => {
    look.start(7, short)
    asked[0].answer('found')
    await settle()
    sessionStorage.setItem('scribe-notes-look-7', sessionStorage.getItem('scribe-notes-look-7').replace('"anna"', '"ben"'))
    scope.stop()
    begin()
    expect(look.find(7)).toBeNull()
})
describe('how long it still takes', () => {
    const run = (more) => ({ done: 0, known: 0, total: 9, startedAt: 0, answeredAt: 0, ...more }), MIN = 60_000
    it.each([
        ['about a minute for each part in the beginning', {}, 0, 9],
        ['with the pace it has', { done: 3, answeredAt: 3 * MIN }, 3 * MIN, 6],
        // Seen on a real server: the first task began at once, and every other one waited a minute
        ['one quick answer proves nothing yet', { total: 8, done: 1, answeredAt: 13_000 }, 13_000, 6],
        ['several do', { done: 6, answeredAt: 12_000 }, 12_000, 2],
        ['never less than one', { done: 8, answeredAt: 8 * MIN }, 8.9 * MIN, 1],
        ['parts from before say nothing', { done: 5, known: 5 }, 0, 4],
        ['nobody knows if it takes much longer', { done: 3, answeredAt: 3 * MIN }, 6 * MIN, null],
        ['… also if nothing comes at all', {}, 3 * MIN, null],
    ])('%s', (_, more, now, expected) => { expect(minutesLeft(run(more), now)).toBe(expected) })
})
it('asks for the rest about the same entries, also if somebody has written down another one meanwhile: the answers that are there stay', async () => {
    const entries = [{ kind: 'decision', text: 'Das Fest ist im Mai', person: '', at: 0 }]
    look.start(7, { ...short, entries })
    expect(asked).toHaveLength(2)
    expect(asked.map(({ prompt }) => prompt.includes('=== Entries so far'))).toEqual([false, true])
    asked[0].answer('first')
    await settle()
    scope.stop()
    begin()
    asked.length = 0
    look.start(7, { ...short, entries: [...entries, { kind: 'decision', text: 'Neu', person: '', at: 1 }] })
    expect(look.find(7).known).toBe(1)
    expect(asked).toHaveLength(1)
    expect(asked[0].prompt).not.toContain('Neu')
    asked[0].answer('second')
    await settle()
    expect(look.take(7)).toMatchObject({ answers: ['first'], checks: ['second'], last: null, entries })
})
