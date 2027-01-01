// @vitest-environment jsdom
import { createApp, effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/router', async (original) => ({ ...await original(), getRootUrl: () => '/cloud' }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = { render() { return h('div', [this.$attrs.name, this.$attrs.description, ...Object.values(this.$slots).map(slot => slot())]) } }
    return { NcButton: element, NcEmptyContent: element, NcLoadingIcon: element, NcPopover: element }
})
import ProblemView from '../../src/components/ProblemView.vue'
import RecordingBar from '../../src/components/RecordingBar.vue'
import { isWithoutAnswer, useConnection } from '../../src/composables/useConnection.js'

let scope, isRecording, connection, answer
const nextcloud = async () => new Response(JSON.stringify({ installed: true, maintenance: false }))
const away = async () => { throw new TypeError('Failed to fetch') }
beforeEach(() => {
    vi.useFakeTimers()
    answer = nextcloud
    vi.stubGlobal('fetch', vi.fn((...args) => answer(...args)))
    isRecording = ref(true)
    scope = effectScope()
    connection = scope.run(() => useConnection(() => isRecording.value))
})
afterEach(() => { scope.stop(); vi.useRealTimers(); vi.unstubAllGlobals() })
const after = seconds => vi.advanceTimersByTimeAsync(seconds * 1000)

it('says it after some seconds, and as soon as the server is back', async () => {
    await after(1)
    expect(connection.isOffline.value).toBe(false)
    answer = away
    await after(26)
    expect(connection.isOffline.value).toBe(true)
    answer = nextcloud
    await after(4)
    expect(connection.isOffline.value).toBe(false)
    expect(fetch.mock.calls[0]).toEqual(['/cloud/status.php', expect.objectContaining({ cache: 'no-store', credentials: 'omit' })])
})

it('tells apart whether there is no connection, or something answers in the place of the server', async () => {
    await after(1)
    answer = async () => new Response('<h1>Bad Gateway</h1>', { status: 502 })
    await after(26)
    expect([connection.isOffline.value, connection.isGateway.value]).toEqual([true, true])
    answer = away
    await after(5)
    expect([connection.isOffline.value, connection.isGateway.value]).toEqual([true, false])
    // A hotel answers as well, with a page to sign in: that is no connection
    answer = async () => new Response('<h1>Welcome</h1>')
    await after(5)
    expect([connection.isOffline.value, connection.isGateway.value]).toEqual([true, false])
    answer = nextcloud
    await after(5)
    expect([connection.isOffline.value, connection.isGateway.value]).toEqual([false, false])
})

it('the bar says which one it is', () => {
    expect(show(RecordingBar, { state: 'recording', isOffline: true, isGateway: true, isKept: true })).toMatch(/kept on this device\. .*cannot be reached at the moment\. Everything is stored as soon as that works again/)
    expect(show(RecordingBar, { state: 'finishing', isOffline: true, isGateway: true })).toMatch(/until everything is stored\. .*cannot be reached at the moment/)
})

it('says nothing about a single request that got lost', async () => {
    await after(1)
    answer = async () => { answer = nextcloud; return away() }
    await after(60)
    expect(connection.isOffline.value).toBe(false)
})

it('looks at once when the browser notices something', async () => {
    await after(1)
    answer = away
    window.dispatchEvent(new Event('offline'))
    await after(4.1)
    expect(connection.isOffline.value).toBe(true)
    answer = nextcloud
    window.dispatchEvent(new Event('online'))
    await after(0)
    expect(connection.isOffline.value).toBe(false)
})

it('the page of a hotel is no server', async () => {
    answer = async () => new Response('<!doctype html><title>Welcome</title>', { status: 200 })
    await after(30)
    expect(connection.isOffline.value).toBe(true)
})

it('an update is no missing connection', async () => {
    answer = async () => new Response(JSON.stringify({ installed: true, maintenance: true }), { status: 503 })
    await after(60)
    expect(connection.isOffline.value).toBe(false)
})

it('asks nobody as long as nothing is recorded, and a late answer changes nothing', async () => {
    let answerLate
    answer = () => new Promise((resolve, reject) => { answerLate = reject })
    await after(21)
    isRecording.value = false
    await nextTick()
    const count = fetch.mock.calls.length
    answerLate(new TypeError('Failed to fetch'))
    await after(120)
    expect([fetch.mock.calls.length, connection.isOffline.value]).toEqual([count, false])
})

it('a refusal is an answer', () => {
    expect(isWithoutAnswer(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', request: {} }))).toBe(true)
    expect(isWithoutAnswer({ request: {}, response: { status: 507 } })).toBe(false)
    expect(isWithoutAnswer(new Error('No free file name found'))).toBe(false)
    expect(isWithoutAnswer(undefined)).toBe(false)
})

const show = (component, props) => {
    const root = document.createElement('div')
    const app = createApp(component, props)
    app.mount(root)
    const text = root.textContent.replace(/\s+/g, ' ')
    app.unmount()
    return text
}
it('the bar says first what becomes of what is said', () => {
    expect(show(RecordingBar, { state: 'recording', isOffline: true, isServerAway: true })).toMatch(/The recording goes on, leave this page open\. There is no connection at the moment\. Everything is stored as soon as it is back\./)
    expect(show(RecordingBar, { state: 'paused', isOffline: true, isKept: true })).toContain('The recording goes on, everything is kept on this device. There is no connection at the moment.')
    expect(show(RecordingBar, { state: 'finishing', isOffline: true })).toContain('Leave this page open until everything is stored.')
    // What somebody has to look after now is more important
    expect(show(RecordingBar, { state: 'recording', isOffline: true, lostMicrophone: { isForbidden: false, hearsCall: false } })).toContain('The microphone is gone.')
})

it('somebody who starts without a connection does not look after their storage', () => {
    const text = show(ProblemView, { problem: 'offline' })
    expect(text).toContain('There is no connection')
    expect(text).not.toMatch(/storage/)
})
