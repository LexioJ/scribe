import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr' }
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path) => path }))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => 'ready' }))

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
        if (message.type === 'flush' && !this.isSlow) setTimeout(() => this.emit({ type: 'flushed' }), 5)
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

    describe('Whisper on a slow computer: when the limit is reached', () => {
        const word = (text, start, end) => ({ text, start, end })
        const segment = (...words) => ({ text: words.map(({ text }) => text).join(' '), start: words[0].start, end: words.at(-1).end, speaker: null, words })
        const HELD = { ...segment(word('900', 11.2, 11.7), word('Euro.', 11.7, 11.98)), end: 12 }
        const texts = []
        let engine
        beforeEach(async () => {
            state.provider = 'transformers'
            texts.length = 0
            engine = useTranscriptionEngine()
            await engine.connect({ onSegment: ({ text }) => texts.push(text) })
            expect(engine.activeProvider.value).toBe('transformers')
            MockWorker.last.isSlow = true
            MockWorker.last.emit({ type: 'held', data: HELD })
            vi.useFakeTimers()
        })
        afterEach(() => { state.provider = 'whisperlivekit' })
        const finish = async () => {
            const finished = engine.finish()
            await vi.advanceTimersByTimeAsync(29_000)
            expect(texts).toEqual([]) // The last window may still hear them better
            await vi.advanceTimersByTimeAsync(2000)
            expect(await finished).toBe(false)
        }

        it('what was held back is written, once', async () => {
            await finish()
            expect(texts).toEqual(['900 Euro.'])
            engine.disconnect()
            expect(texts).toEqual(['900 Euro.'])
        })

        it('a window that still comes only adds what follows', async () => {
            await finish()
            MockWorker.last.emit({ type: 'segment', data: segment(word('970', 11.2, 11.72), word('Euro.', 11.72, 12), word('Was', 12.3, 12.5), word('noch?', 12.5, 13)) })
            MockWorker.last.emit({ type: 'segment', data: segment(word('Danke.', 20, 20.4)) })
            expect(texts).toEqual(['900 Euro.', 'Was noch?', 'Danke.'])
            expect(engine.segments.value[1]).toMatchObject({ start: 12.3, end: 13 })
        })

        it('… also one without times, or with nothing new', async () => {
            await finish()
            MockWorker.last.emit({ type: 'segment', data: HELD })
            MockWorker.last.emit({ type: 'segment', data: { text: '900 Euro. Was noch?', start: 11.2, end: 19, speaker: null, words: null } })
            expect(texts).toEqual(['900 Euro.', 'Was noch?'])
        })
    })
})

it('offers only local and self-hosted providers', () => {
    expect(Object.values(Provider).sort()).toEqual(['transformers', 'webspeech', 'whisperlivekit'])
})
