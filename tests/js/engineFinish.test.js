import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr' }
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path) => path }))

import { useWhisperLiveKitAdapter } from '../../src/composables/engines/WhisperLiveKitAdapter.js'
import { useClientSideTranscription } from '../../src/composables/useClientSideTranscription.js'
import { useTranscriptionEngine, Provider } from '../../src/composables/useTranscriptionEngine.js'

class MockSocket extends EventTarget {
    static OPEN = 1
    constructor() {
        super()
        MockSocket.last = this
        this.readyState = 1
        this.sent = []
        queueMicrotask(() => this.onopen?.())
    }

    send(data) { this.sent.push(data) }
    close() { this.readyState = 3 }
}

class MockWorker extends EventTarget {
    constructor() {
        super()
        MockWorker.last = this
        this.received = []
        setTimeout(() => this.emit({ type: 'ready' }), 0)
    }

    emit(data) { this.dispatchEvent(new MessageEvent('message', { data })) }
    terminate() { this.terminated = true }
    postMessage(message) {
        this.received.push(message)
        if (message.type === 'init') queueMicrotask(() => this.emit({ type: 'initialized', data: {} }))
        if (message.type === 'transcribe') {
            this.emit({ type: 'segment', data: { text: 'rest', start: 0, end: 2, speaker: null } })
        }
        if (message.type === 'flush') setTimeout(() => this.emit({ type: 'flushed' }), 5)
    }
}

beforeEach(() => {
    vi.stubGlobal('WebSocket', MockSocket)
    vi.stubGlobal('Worker', MockWorker)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('finish()', () => {
    it('WhisperLiveKit: sends end-of-audio and waits for ready_to_stop', async () => {
        const adapter = useWhisperLiveKitAdapter('ws://host/asr')
        await adapter.connect({})
        let done = false
        const finished = adapter.finish().then(() => { done = true })
        await vi.waitFor(() => expect(MockSocket.last.sent).toHaveLength(1))
        expect(MockSocket.last.sent[0].size).toBe(0)
        expect(done).toBe(false)
        MockSocket.last.onmessage({ data: '{"type":"ready_to_stop"}' })
        await finished
    })

    it('Transformers.js: transcribes audio shorter than a full window', async () => {
        const engine = useClientSideTranscription()
        await engine.connect({})
        engine.sendAudio(new Float32Array(32000))
        expect(engine.segments.value).toHaveLength(0)
        await engine.finish()
        expect(engine.segments.value.map(s => s.text)).toEqual(['rest'])
    })

    it('Transformers.js: does not transcribe leftover overlap again', async () => {
        const engine = useClientSideTranscription()
        await engine.connect({})
        engine.sendAudio(new Float32Array(12 * 16000))
        await engine.finish()
        expect(MockWorker.last.received.filter(m => m.type === 'transcribe')).toHaveLength(1)
    })

    it('gives up on an engine that never answers', async () => {
        const engine = useTranscriptionEngine()
        await engine.connect({})
        vi.useFakeTimers()
        let done = false
        engine.finish().then(() => { done = true })
        await vi.advanceTimersByTimeAsync(29000)
        expect(done).toBe(false)
        await vi.advanceTimersByTimeAsync(2000)
        expect(done).toBe(true)
    })
})

it('offers only local and self-hosted providers', () => {
    expect(Object.values(Provider).sort()).toEqual(['transformers', 'webspeech', 'whisperlivekit'])
})
