// @vitest-environment jsdom
import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/router', () => ({ generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))
vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), debug: vi.fn(), error: vi.fn() }))
const page = vi.hoisted(() => ({ user: 'anna' }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => page.user ? { uid: page.user, displayName: page.user } : null, getRequestToken: () => 'anna-token', onRequestTokenUpdate: () => {} }))
/** What the browser makes of the header Nextcloud sends */
const asHeader = name => String.fromCharCode(...new TextEncoder().encode(name))
const { default: axios } = await import('@nextcloud/axios')
const { makeSure, reloadOnce } = await import('../../src/utils/session.js')
const { useSignedOut } = await import('../../src/composables/useSignedOut.js')
const { startAudioUpload } = await import('../../src/composables/useAudioUpload.js')

/** The server knows one session for each browser: that of whoever has signed in last */
let user, received, scope, recorder, isNamed
const tokenOf = () => `${user}-token`
function answer(config, status, data, headers = user && isNamed ? { 'x-user-id': asHeader(user) } : {}) {
    const response = { status, data, headers, config, request: { responseURL: config.url } }
    if (status < 300) return response
    throw Object.assign(new Error(String(status)), { isAxiosError: true, config, response, request: response.request })
}
const navigation = new EventTarget()
beforeEach(() => {
    user = page.user = 'anna'
    isNamed = true
    sessionStorage.clear()
    received = []
    axios.defaults.headers.requesttoken = 'anna-token'
    axios.defaults.adapter = async (config) => {
        if (config.url.includes('csrftoken')) return answer(config, 200, { token: tokenOf() })
        if (!user) return answer(config, 401, { message: 'Current user is not logged in' })
        if (config.method !== 'get' && config.headers.requesttoken !== tokenOf()) return answer(config, 412, { message: 'CSRF check failed' })
        received.push([user, config.method, config.data?.size ?? 0])
        return answer(config, 200, { id: 7 })
    }
    vi.stubGlobal('navigation', navigation)
    vi.stubGlobal('fetch', vi.fn(async url => new Response(JSON.stringify(url.endsWith('/api/session') ? { user } : { token: tokenOf() }))))
    vi.stubGlobal('MediaRecorder', class { state = 'recording'; constructor() { recorder = this } start() {} stop() { this.state = 'inactive'; this.onstop?.() } })
    scope = effectScope()
})
afterEach(() => { scope.stop(); vi.unstubAllGlobals() })
const settle = () => new Promise(resolve => setTimeout(resolve, 20))
const say = async (times = 3) => { for (let i = 0; i < times; i++) { recorder.ondataavailable({ data: new Blob(['what Anna said']) }); await settle() } }
const leaveToLogin = () => navigation.dispatchEvent(Object.assign(new Event('navigate', { cancelable: true }), { userInitiated: false, destination: { url: `${window.location.origin}/login` } }))
const open = (more = {}) => scope.run(() => useSignedOut(() => true, more))
const got = name => received.filter(([whose]) => whose === name)

describe('the page of Anna goes on, and Ben signs in', () => {
    it('sound without a number yet: Ben gets nothing, and Anna all of it as soon as she is back', async () => {
        const session = open()
        user = null
        startAudioUpload({})
        await say()
        leaveToLogin()
        user = 'ben'
        window.dispatchEvent(new Event('focus'))
        await settle()
        expect(session.isSomebodyElse.value).toBe(true)
        await say()
        expect(received).toEqual([])
        user = 'anna'
        window.dispatchEvent(new Event('focus'))
        await settle()
        expect(session.isSignedOut.value).toBe(false)
        await say(1)
        expect([got('ben').length, got('anna').filter(([, method]) => method === 'put').length]).toEqual([0, 7])
    })

    it('the change came without a connection, so nobody was ever sent to the login: the first answer tells it', async () => {
        const [out, session] = [vi.fn(), null]
        const own = open({ onSignedOut: out }) ?? session
        user = 'ben'
        startAudioUpload({})
        await say()
        expect(received).toEqual([])
        expect([own.isSignedOut.value, own.isSomebodyElse.value, out.mock.calls.length]).toEqual([true, true, 1])
    })

    it('Nextcloud hands the token of the next one to every part of the page, as it does when a connection is back', async () => {
        const session = open()
        user = 'ben'
        isNamed = false
        axios.defaults.headers.requesttoken = 'ben-token'
        startAudioUpload({})
        await say()
        expect(received).toEqual([])
        expect(session.isSomebodyElse.value).toBe(true)
    })

    it('also if a server in between leaves out the header with the name', async () => {
        open()
        isNamed = false
        user = 'ben'
        startAudioUpload({})
        await say()
        expect(received).toEqual([])
    })

    it('whatever wants to send something: texts, requests of the AI, questions', async () => {
        open()
        user = 'ben'
        for (const ask of [() => axios.post('/ai', { text: 'what Anna said' }), () => axios.put('/file', 'text'), () => axios.delete('/x'), () => axios({ method: 'PROPFIND', url: '/files' }), () => axios.get('/list')]) await expect(ask()).rejects.toThrow()
        expect(got('ben').filter(([, method]) => method !== 'get')).toEqual([])
        const { length } = received
        await expect(axios.get('/list')).rejects.toMatchObject({ code: 'ERR_SIGNED_OUT' })
        expect(received).toHaveLength(length)
    })
})

it('nothing here would be lost: the page gives way to one of whoever is signed in', async () => {
    const left = vi.fn()
    scope.run(() => useSignedOut(() => false, { onLeft: left }))
    user = 'ben'
    await expect(axios.post('/x', {})).rejects.toThrow()
    expect(left).toHaveBeenCalledOnce()
})

it('an old token of the same user is renewed as ever', async () => {
    const session = open()
    axios.defaults.headers.requesttoken = 'an old one'
    await axios.post('/x', {})
    expect([got('anna').length, session.isSignedOut.value]).toEqual([1, false])
})

it('a new token of the same user is looked at once, and then it counts', async () => {
    open()
    axios.defaults.headers.requesttoken = 'anna-token-2'
    const known = axios.defaults.adapter
    axios.defaults.adapter = config => known({ ...config, headers: { ...config.headers, requesttoken: 'anna-token' } })
    const { length } = fetch.mock.calls
    await Promise.all([axios.post('/x', {}), axios.post('/y', {})])
    await axios.post('/z', {})
    expect([got('anna').length, fetch.mock.calls.length - length]).toEqual([3, 1])
})

describe('names of accounts', () => {
    it.each(['jörg', 'anna maria', 'anna@example.org', 'Γιώργος', '李娜', '100%'])('%s works as everybody else, and nobody asks who that is', async (name) => {
        user = page.user = name
        const left = vi.fn()
        const session = scope.run(() => useSignedOut(() => false, { onLeft: left }))
        axios.defaults.headers.requesttoken = 'anna-token'
        axios.defaults.adapter = async config => answer(config, 200, { list: [] })
        await axios.get('/list') // the token of the tests before was another one
        fetch.mockClear()
        for (let i = 0; i < 3; i++) await axios.get('/list')
        expect([left.mock.calls.length, session.isSignedOut.value, fetch.mock.calls.length]).toEqual([0, false, 0])
    })
    it('a header nobody can read is only a reason to ask, once', async () => {
        const session = open()
        axios.defaults.adapter = async config => answer(config, 200, {}, { 'x-user-id': '?nn?' })
        for (let i = 0; i < 3; i++) await axios.get('/list')
        expect([session.isSignedOut.value, fetch.mock.calls.length]).toEqual([false, 1])
    })
    it('somebody else with such a name is somebody else', async () => {
        const session = open()
        user = 'jörg'
        await expect(axios.get('/list')).rejects.toMatchObject({ code: 'ERR_SIGNED_OUT' })
        expect(session.isSomebodyElse.value).toBe(true)
    })
})

it('a page is loaded anew once for this reason, and then not again for some minutes', () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload, href: 'http://localhost/' })
    expect([reloadOnce(), reloadOnce(), reloadOnce(), reload.mock.calls.length]).toEqual([true, false, false, 1])
    sessionStorage.setItem('scribe-reloaded', String(Date.now() - 11 * 60_000))
    expect(reloadOnce()).toBe(true)
})

describe('where nobody looks whether the user is back, as on the page of Talk', () => {
    it('the next request does, and what does not look at the token asks before', async () => {
        user = 'ben'
        await expect(makeSure()).rejects.toMatchObject({ code: 'ERR_SIGNED_OUT' })
        const { length } = fetch.mock.calls
        await expect(axios.get('/list')).rejects.toMatchObject({ code: 'ERR_SIGNED_OUT' })
        await expect(axios.get('/list')).rejects.toMatchObject({ code: 'ERR_SIGNED_OUT' })
        // Not each of many
        expect(fetch.mock.calls.length - length).toBeLessThanOrEqual(2)
        user = 'anna'
        vi.setSystemTime(Date.now() + 6000)
        await makeSure()
        await axios.get('/list')
        expect(got('ben')).toEqual([])
        vi.useRealTimers()
    })
    it('a guest has no account, so there is nothing to ask', async () => {
        page.user = null
        await makeSure()
        expect(fetch).not.toHaveBeenCalled()
    })
})
