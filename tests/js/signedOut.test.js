// @vitest-environment jsdom
import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const emit = vi.hoisted(() => vi.fn())
vi.mock('@nextcloud/event-bus', () => ({ emit, subscribe: vi.fn() }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'eva' }) }))
const server = vi.hoisted(() => ({ root: '/cloud/index.php' }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => `${server.root}${path}` }))
import { useSignedOut } from '../../src/composables/useSignedOut.js'

let scope, isNeeded, session, user, out, back, left
const navigation = new EventTarget()
/** Nextcloud, or somebody, leads elsewhere. @returns {boolean} whether the page stays */
function go(url, { userInitiated = false, cancelable = true } = {}) {
    const event = Object.assign(new Event('navigate', { cancelable }), { userInitiated, destination: { url: new URL(url, window.location.href).href } })
    navigation.dispatchEvent(event)
    return event.defaultPrevented
}
beforeEach(() => {
    vi.useFakeTimers()
    emit.mockReset()
    user = null
    isNeeded = ref(true)
    ;[out, back, left] = [vi.fn(), vi.fn(), vi.fn()]
    vi.stubGlobal('navigation', navigation)
    vi.stubGlobal('fetch', vi.fn(async url => new Response(JSON.stringify(url.endsWith('/api/session') ? { user } : { token: 'new' }))))
    scope = effectScope()
    session = scope.run(() => useSignedOut(() => isNeeded.value, { onSignedOut: out, onBack: back, onLeft: left }))
})
afterEach(() => { scope.stop(); vi.useRealTimers(); vi.unstubAllGlobals() })
const LOGIN = '/cloud/index.php/login?redirect_url=/apps/scribe/'

it('stays during a recording, and goes on as soon as the same person is signed in again', async () => {
    expect([go(LOGIN), go(LOGIN)]).toEqual([true, true])
    expect([session.isSignedOut.value, out.mock.calls.length]).toEqual([true, 1])
    await vi.advanceTimersByTimeAsync(11_000)
    expect(back).not.toHaveBeenCalled()
    user = 'eva'
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(back).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenCalledWith('csrf-token-update', { token: 'new' })
    expect(session.isSignedOut.value).toBe(false)
    const count = fetch.mock.calls.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch.mock.calls.length).toBe(count)
    // It never asks what makes Nextcloud empty the storage
    expect(new Set(fetch.mock.calls.map(([url]) => url))).toEqual(new Set(['/cloud/index.php/csrftoken', '/cloud/index.php/apps/scribe/api/session']))
})

it('somebody else signs in: nothing of this recording goes there', async () => {
    go('/cloud/login')
    user = 'ben'
    await vi.advanceTimersByTimeAsync(6000)
    expect([back.mock.calls.length, emit.mock.calls.length, session.isSomebodyElse.value, session.isSignedOut.value]).toEqual([0, 0, true, true])
    user = 'eva'
    await vi.advanceTimersByTimeAsync(6000)
    expect([back.mock.calls.length, session.isSomebodyElse.value]).toEqual([1, false])
})

it('holds nobody back who wants to go, nor any other address, nor without a reason', async () => {
    expect([go(LOGIN, { userInitiated: true }), go(LOGIN, { cancelable: false }), go('/cloud/index.php/apps/files'), go('https://elsewhere.example/login'), go('/cloud/index.php/login/flow')]).toEqual([false, false, false, false, false])
    isNeeded.value = false
    expect(go(LOGIN)).toBe(false)
    expect(session.isSignedOut.value).toBe(false)
})

it('knows the login with and without index.php, whatever the server prefers', () => {
    for (const root of ['/cloud/index.php', '/cloud', '']) {
        server.root = root
        const place = root.replace('/index.php', '')
        expect([go(`${place}/login?x`), go(`${place}/index.php/login?x`), go(`${place}/logout`)], root).toEqual([true, true, false])
    }
    server.root = '/cloud/index.php'
})

it('without a connection it waits. When nothing can be lost any more, the page gives way.', async () => {
    go(LOGIN)
    fetch.mockImplementation(async () => { throw new TypeError('Failed to fetch') })
    await vi.advanceTimersByTimeAsync(12_000)
    expect([session.isSignedOut.value, left.mock.calls.length]).toEqual([true, 0])
    isNeeded.value = false
    await nextTick()
    expect(left).toHaveBeenCalledOnce()
    const count = fetch.mock.calls.length
    await vi.advanceTimersByTimeAsync(12_000)
    expect(fetch.mock.calls.length).toBe(count)
    scope.stop()
    isNeeded.value = true
    expect(go(LOGIN)).toBe(false)
})
