import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const env = vi.hoisted(() => ({ state: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('../../src/utils/webSpeech.js', () => ({ hearsTracks: () => true, checkWebSpeechAvailability: async () => 'unavailable', installWebSpeechLanguage: async () => false, mapToBcp47: language => language }))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => 'ready' }))
vi.mock('../../src/composables/useClientSideTranscription.js', () => ({ useClientSideTranscription: () => ({ connect: async () => {}, disconnect() {}, sendAudio() {}, connectionState: { value: 'connected' } }) }))

import { useTranscriptionEngine } from '../../src/composables/useTranscriptionEngine.js'

let opensAfter
let sockets
let engine
let changedAt
/** A server that is switched off, or behind a firewall: the browser gives up after 75 s */
beforeEach(() => {
    vi.useFakeTimers()
    for (const level of ['warn', 'error']) vi.spyOn(console, level).mockImplementation(() => {})
    sockets = []
    opensAfter = Infinity
    changedAt = null
    vi.stubGlobal('WebSocket', class extends EventTarget {
        constructor() {
            super()
            this.readyState = 0
            sockets.push(this)
            if (opensAfter < Infinity) setTimeout(() => { if (!this.readyState) { this.readyState = 1; this.onopen?.() } }, opensAfter)
            else setTimeout(() => this.end(), 75_000)
        }

        send() {}
        close() { setTimeout(() => this.end()) }
        end() { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.() } }
    })
})
afterEach(() => {
    engine.disconnect()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
const pass = (seconds) => vi.advanceTimersByTimeAsync(seconds * 1000)
function connect(state = {}) {
    env.state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de', ...state }
    engine = useTranscriptionEngine({ onProviderChange: () => { changedAt = Date.now() } })
    const seen = { result: null, after: null }
    const from = Date.now()
    engine.connect({}).then(() => 'ready', () => 'failed').then(result => Object.assign(seen, { result, after: Math.round((Date.now() - from) / 1000) }))
    return seen
}

describe('the app with a server that does not answer', () => {
    it('begins with the next engine after ten seconds, and nobody has to press a button again', async () => {
        const seen = connect()
        await pass(200)
        expect(seen).toEqual({ result: 'ready', after: 10 })
        expect(engine.activeProvider.value).toBe('transformers')
        expect(engine.connectStep.value).toBe('ready')
    })

    it('says so after ten seconds if only the server may be used', async () => {
        const seen = connect({ transcriptionMode: 'server' })
        await pass(200)
        expect(seen).toEqual({ result: 'failed', after: 10 })
        expect(sockets).toHaveLength(1)
    })

    it('uses one that answers after nine seconds', async () => {
        opensAfter = 9000
        const seen = connect()
        await pass(60)
        expect(seen).toEqual({ result: 'ready', after: 9 })
        expect(engine.activeProvider.value).toBe('whisperlivekit')
        expect(sockets).toHaveLength(1)
    })

    it('still lets another engine take over if it falls silent during the recording, at the time it always did', async () => {
        opensAfter = 0
        connect()
        await pass(20)
        opensAfter = Infinity
        const lostAt = Date.now()
        sockets[0].end()
        await pass(200)
        expect(engine.activeProvider.value).toBe('transformers')
        expect(Math.round((changedAt - lostAt) / 1000)).toBe(78)
    })
})
