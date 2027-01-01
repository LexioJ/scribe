// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

const state = vi.hoisted(() => ({ isKept: false, who: 'same', isOnline: null }))
vi.mock('../../src/utils/offlineStart.js', () => ({ isKeptPage: () => state.isKept, keepForOffline: vi.fn(async () => true), wantOffline: vi.fn() }))
vi.mock('../../src/utils/logger.js', () => ({ debug: vi.fn() }))
vi.mock('../../src/utils/session.js', () => ({ SignedIn: { SAME: 'same', OTHER: 'other', NOBODY: 'nobody' }, renewToken: vi.fn(async () => { if (state.who instanceof Error) throw state.who; return state.who }) }))
vi.mock('../../src/composables/useConnection.js', () => ({ useConnection: () => ({ isOnline: state.isOnline }) }))
import { useKeptPage } from '../../src/composables/useKeptPage.js'
import { keepForOffline, wantOffline } from '../../src/utils/offlineStart.js'

let scope, isBusy, isWaiting, onBack, page, reload
const open = () => scope.run(() => useKeptPage({ isBusy: () => isBusy.value, isFree: isSame => !(isSame && isWaiting.value), onBack }))
const pass = ms => vi.advanceTimersByTimeAsync(ms)
beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    Object.assign(state, { isKept: false, who: 'same', isOnline: ref(false) })
    scope = effectScope()
    isBusy = ref(false)
    isWaiting = ref(false)
    onBack = vi.fn(async () => {})
    page = () => new Response('page')
    vi.stubGlobal('fetch', vi.fn(async () => page()))
    reload = vi.fn()
    vi.stubGlobal('window', Object.assign(Object.create(window), { location: { pathname: '/apps/scribe/', reload }, requestIdleCallback: undefined, addEventListener: window.addEventListener.bind(window), removeEventListener: window.removeEventListener.bind(window) }))
})
afterEach(() => { scope.stop(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('a page with a connection', () => {
    it('gets ready in a quiet moment: never during a recording, but after it', async () => {
        open()
        isBusy.value = true
        await nextTick()
        expect(wantOffline).toHaveBeenCalledOnce()
        await pass(60_000)
        expect(keepForOffline).not.toHaveBeenCalled()
        isBusy.value = false
        await pass(7000)
        expect(keepForOffline).toHaveBeenCalledOnce()
    })
    it('… and as soon as somebody has installed Scribe', async () => {
        open()
        await pass(7000)
        window.dispatchEvent(new Event('appinstalled'))
        await pass(7000)
        expect(keepForOffline).toHaveBeenCalledTimes(2)
        expect(wantOffline).not.toHaveBeenCalled()
    })
})

describe('a page that was opened without a connection comes back', () => {
    beforeEach(() => { state.isKept = true })
    const connect = async () => { state.isOnline.value = true; await pass(10) }

    it('as soon as the server answers', async () => {
        const { isAway } = open()
        await connect()
        expect([onBack.mock.calls.length, reload.mock.calls.length, isAway.value]).toEqual([1, 1, false])
    })
    it.each([
        ['the token', () => { state.who = new Error('no answer') }, () => { state.who = 'same' }],
        ['the page, as in maintenance', () => { page = () => new Response('', { status: 503 }) }, () => { page = () => new Response('page') }],
        ['a slow server, which would only bring the old page again', () => { page = () => { throw new DOMException('late', 'TimeoutError') } }, () => { page = () => new Response('page') }],
    ])('also if it fails at first: %s', async (what, breakIt, repair) => {
        breakIt()
        const { isAway } = open()
        await connect()
        await pass(40_000)
        expect([reload.mock.calls.length, isAway.value]).toEqual([0, true])
        repair()
        await pass(16_000)
        expect([reload.mock.calls.length, isAway.value]).toEqual([1, false])
    })
    it('waits for a recording that is not stored yet, but not if nobody is signed in: the new page leads to the login', async () => {
        isWaiting.value = true
        open()
        await connect()
        expect(reload).not.toHaveBeenCalled()
        isWaiting.value = false
        await nextTick()
        expect(reload).toHaveBeenCalledOnce()
        scope.stop()

        scope = effectScope()
        Object.assign(state, { who: 'nobody', isOnline: ref(false) })
        isWaiting.value = true
        open()
        await connect()
        expect(reload).toHaveBeenCalledTimes(2)
        expect(onBack).toHaveBeenCalledOnce()
    })
})
