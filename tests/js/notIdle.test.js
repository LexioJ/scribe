// @vitest-environment jsdom
import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const core = vi.hoisted(() => ({ config: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => app === 'core' && key === 'config' ? core.config : fallback }))
import { useNotIdle } from '../../src/composables/useNotIdle.js'

const MINUTE = 60_000
const LIFETIME_S = 15 * 60
let scope, stored, tabs, heard, state, isUnstored, isAway, finish, idle, onStored
/** The part of core-main.js of Nextcloud 34 and 35 that signs people out, once for each open tab */
function openTab(isOwn) {
    const tab = { lastActive: Date.now(), signedOutAt: null, read: (value) => { tab.lastActive = JSON.parse(value) } }
    const listen = ({ key, newValue }) => { if (key === 'lastActive' && newValue !== null) tab.read(newValue) }
    if (isOwn) window.addEventListener('storage', listen)
    const timer = setInterval(() => {
        if (tab.lastActive >= Date.now() - 1000 * core.config.session_lifetime) return
        clearInterval(timer)
        tab.signedOutAt = Date.now()
    }, 1000)
    tab.close = () => { clearInterval(timer); window.removeEventListener('storage', listen) }
    return tab
}
/** Somebody moves the mouse */
function touch() {
    tabs[0].lastActive = Date.now()
    localStorage.setItem('lastActive', JSON.stringify(Date.now()))
}
const wait = minutes => vi.advanceTimersByTimeAsync(minutes * MINUTE)
/** In minutes after a moment, for each tab; null: still signed in */
const signedOut = since => tabs.map(tab => tab.signedOutAt && Math.round((tab.signedOutAt - since) / MINUTE))
const speak = async (minutes) => { for (let i = 0; i < minutes * 6; i++) { heard = Date.now(); await wait(1 / 6) } }
function begin() {
    core.config = { auto_logout: true, session_lifetime: LIFETIME_S, ...core.config }
    tabs = [openTab(true), openTab(false)]
    idle = scope.run(() => useNotIdle({ heardAt: () => heard, isRunning: () => ['recording', 'paused'].includes(state.value), isUnstored: () => isUnstored.value, finish, isAway: () => isAway }))
}

beforeEach(() => {
    vi.useFakeTimers()
    stored = {}
    tabs = []
    vi.stubGlobal('localStorage', { getItem: key => stored[key] ?? null, setItem(key, value) { stored[key] = value; if (key === 'lastActive') tabs[1]?.read(value) } })
    core.config = {}
    heard = 0
    state = ref('idle')
    isUnstored = ref(false)
    isAway = false
    onStored = () => {}
    /** Storing takes 40 seconds */
    finish = vi.fn(async () => {
        state.value = 'finishing'
        isUnstored.value = true
        await new Promise(resolve => setTimeout(resolve, 40_000))
        state.value = 'done'
        isUnstored.value = false
        onStored()
    })
    scope = effectScope()
})
afterEach(() => { scope.stop(); tabs.forEach(tab => tab.close()); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('as long as somebody is heard', () => {
    it('nobody touches the mouse in a long meeting: signed in, also in the other tab', async () => {
        begin()
        await wait(14)
        state.value = 'recording'
        await speak(50)
        expect([signedOut(0), finish.mock.calls.length]).toEqual([[null, null], 0])
    })
    it('a silence that is shorter does not matter', async () => {
        begin()
        state.value = 'recording'
        for (let i = 0; i < 4; i++) { await speak(1); await wait(10) }
        expect([signedOut(0), finish.mock.calls.length]).toEqual([[null, null], 0])
    })
    it('from a normal end on, the time of the administrators counts again', async () => {
        begin()
        state.value = 'recording'
        await speak(60)
        state.value = 'done'
        const end = Date.now()
        await wait(20)
        expect([signedOut(end), idle.hasFinished.value]).toEqual([[15, 15], false])
    })
})

describe.each(['paused', 'recording'])('nobody is there, and it is %s', (how) => {
    it('is finished and stored in good time, then everybody is signed out as without Scribe', async () => {
        begin()
        state.value = 'recording'
        await speak(5)
        state.value = how
        const last = heard
        let storedAt = null
        onStored = () => { storedAt = Date.now() }
        await wait(12.5)
        expect(finish).not.toHaveBeenCalled()
        await wait(10)
        expect(finish).toHaveBeenCalledOnce()
        expect((storedAt - last) / MINUTE).toBeLessThan(14)
        expect(signedOut(last)).toEqual([15, 15])
        expect([idle.hasFinished.value, idle.hasGivenUp.value]).toEqual([true, false])
    })
    it('the mouse in any tab counts', async () => {
        begin()
        state.value = 'recording'
        await speak(1)
        state.value = how
        for (let i = 0; i < 5; i++) { await wait(10); touch() }
        expect([finish.mock.calls.length, signedOut(0)]).toEqual([0, [null, null]])
    })
    it('storing takes longer than that: signed in until it is done', async () => {
        begin()
        finish.mockImplementation(async () => {
            state.value = 'done'
            isUnstored.value = true
        })
        state.value = how
        const start = Date.now()
        await wait(20)
        expect(signedOut(start)).toEqual([null, null])
        isUnstored.value = false
        await wait(1)
        expect([signedOut(start), idle.hasGivenUp.value]).toEqual([[20, 20], false])
    })
    it('the text is stored first and the sound a moment later: nobody is signed out in between, and nobody gets the whole time once more', async () => {
        begin()
        finish.mockImplementation(async () => {
            state.value = 'done'
            isUnstored.value = true
        })
        state.value = how
        const start = Date.now()
        await wait(20)
        isUnstored.value = false
        await vi.advanceTimersByTimeAsync(1500)
        isUnstored.value = true
        await wait(2)
        expect(signedOut(start)).toEqual([null, null])
        isUnstored.value = false
        await wait(1)
        expect(signedOut(start)).toEqual([22, 22])
    })
    it('it cannot be stored at all: signed out after as long again', async () => {
        begin()
        finish.mockImplementation(async () => {
            state.value = 'done'
            isUnstored.value = true
        })
        state.value = how
        const start = Date.now()
        await wait(40)
        expect([signedOut(start), finish.mock.calls.length, idle.hasGivenUp.value]).toEqual([[30, 30], 1, true])
    })
})

it('… and after an hour at most', async () => {
    core.config = { session_lifetime: 2 * 3600 }
    begin()
    isUnstored.value = true
    const start = Date.now()
    await wait(3.5 * 60)
    expect(signedOut(start)).toEqual([180, 180])
})

it('they come back while it is being stored: nobody is signed out', async () => {
    begin()
    state.value = 'paused'
    await wait(13.3)
    expect(state.value).toBe('finishing')
    touch()
    await wait(10)
    expect([signedOut(0), idle.hasFinished.value]).toEqual([[null, null], true])
    state.value = 'recording'
    expect(idle.hasFinished.value).toBe(false)
})

it('finishing fails: the page does not try it for ever, and says nothing wrong', async () => {
    begin()
    finish.mockImplementation(async () => { state.value = 'done'; throw new Error('broken') })
    state.value = 'paused'
    const start = Date.now()
    await wait(20)
    expect([finish.mock.calls.length, signedOut(start)]).toEqual([1, [15, 15]])
})

it('a call in Talk: words count, and nothing is finished', async () => {
    core.config = { auto_logout: true, session_lifetime: LIFETIME_S }
    tabs = [openTab(true), openTab(false)]
    scope.run(() => useNotIdle({ heardAt: () => heard, isRunning: () => state.value === 'recording' }))
    state.value = 'recording'
    await speak(40)
    expect(signedOut(0)).toEqual([null, null])
    const last = heard
    await wait(16)
    expect(signedOut(last)).toEqual([15, 15])
})

it('says nothing for somebody else who is signed in by now, and nothing where nobody is signed out like that', async () => {
    begin()
    isAway = true
    state.value = 'recording'
    await speak(5)
    expect(stored).toEqual({})
    scope.stop()
    isAway = false
    scope = effectScope()
    core.config = { auto_logout: false, session_lifetime: LIFETIME_S }
    begin()
    state.value = 'done'
    await nextTick()
    state.value = 'recording'
    await speak(5)
    expect(stored).toEqual({})
})

it('a browser without storage: this page stays all the same', async () => {
    begin()
    vi.stubGlobal('localStorage', { getItem() { throw new Error('no') }, setItem() { throw new Error('full') } })
    state.value = 'recording'
    await speak(30)
    expect(signedOut(0)[0]).toBe(null)
})

describe('two tabs with Scribe', () => {
    /** A second page, 2 seconds later. The mouse is moved so that the first one looks first. */
    async function openSecond(options) {
        begin()
        await vi.advanceTimersByTimeAsync(2000)
        scope.run(() => useNotIdle({ heardAt: () => 0, isRunning: () => false, finish: async () => {}, ...options }))
        await vi.advanceTimersByTimeAsync(MINUTE + 1000)
        touch()
    }
    it.each([['is stored', false, 15], ['cannot be stored', true, 30]])('the first one %s: the paused recording in the second one is finished in good time all the same', async (what, isBroken, minutes) => {
        if (isBroken) finish.mockImplementation(async () => { state.value = 'done'; isUnstored.value = true })
        state.value = 'paused'
        let finishedAt = null
        await openSecond({ isRunning: () => finishedAt === null, finish: async () => { finishedAt = Date.now() } })
        const last = Date.now()
        await wait(90)
        expect(finish).toHaveBeenCalledOnce()
        expect((finishedAt - last) / MINUTE).toBeLessThan(14)
        expect(signedOut(last)).toEqual([minutes, minutes])
    })
    it('one is stored, the other one is not yet: nobody is signed out until both are', async () => {
        let isBusy = true
        isUnstored.value = true
        await openSecond({ isUnstored: () => isBusy })
        const last = Date.now()
        await wait(18)
        isUnstored.value = false
        await wait(4)
        expect(signedOut(last)).toEqual([null, null])
        isBusy = false
        await wait(2)
        expect(signedOut(last)[0]).toBeLessThanOrEqual(24)
        expect(signedOut(last)[0]).toBeGreaterThanOrEqual(22)
    })
})

it('the computer was asleep during a pause: the recording is finished before anybody gives up', async () => {
    begin()
    tabs.forEach(tab => tab.close()) // Nextcloud may be faster then, see useNotIdle()
    state.value = 'paused'
    await wait(5)
    vi.setSystemTime(Date.now() + 3 * 60 * MINUTE)
    await wait(0.2)
    expect([finish.mock.calls.length, idle.hasGivenUp.value]).toEqual([1, false])
    await wait(1)
    expect([idle.hasFinished.value, idle.hasGivenUp.value]).toEqual([true, false])
    expect(Date.now() - JSON.parse(stored.lastActive)).toBeGreaterThan(3 * 60 * MINUTE)
})

it('somebody corrects the text with the keyboard during a pause: they are there', async () => {
    begin()
    state.value = 'paused'
    for (let i = 0; i < 40; i++) { await wait(1); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })) }
    expect([finish.mock.calls.length, signedOut(0)]).toEqual([0, [null, null]])
})

it('something is not stored although nobody was there: that is no person', async () => {
    begin()
    const start = Date.now()
    await wait(10)
    isUnstored.value = true
    await wait(1)
    isUnstored.value = false
    await wait(10)
    expect(signedOut(start)).toEqual([15, 15])
})

it('tells until when it is tried, as long as something is not stored', async () => {
    begin()
    expect(idle.storesUntil.value).toBe(null)
    isUnstored.value = true
    const start = Date.now()
    await wait(16)
    expect((idle.storesUntil.value - start) / MINUTE).toBeCloseTo(30, 1)
    touch()
    await wait(1)
    expect((idle.storesUntil.value - start) / MINUTE).toBeCloseTo(46, 1)
    isUnstored.value = false
    await wait(1)
    expect(idle.storesUntil.value).toBe(null)
})
