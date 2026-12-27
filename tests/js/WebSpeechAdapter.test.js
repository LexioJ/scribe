import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { useWebSpeechAdapter } from '../../src/composables/engines/WebSpeechAdapter.js'

/** Minimal controllable SpeechRecognition mock */
class MockRecognition {
    constructor() {
        MockRecognition.instances.push(this)
        this.started = false
    }

    start(...args) {
        this.started = true
        this.startedWith = args
        queueMicrotask(() => this.onstart?.())
    }

    stop() {
        this.started = false
        queueMicrotask(() => this.onend?.())
    }

    abort() {
        this.started = false
    }

    emitResult(items) {
        // items: [{ transcript, isFinal }]
        const results = items.map(({ transcript, isFinal }) => {
            const r = [{ transcript, confidence: 0.9 }]
            r.isFinal = isFinal
            return r
        })
        this.onresult?.({ resultIndex: 0, results })
    }
}
MockRecognition.instances = []

function flush() {
    return new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
    MockRecognition.instances = []
    window.SpeechRecognition = MockRecognition
})

afterEach(() => {
    delete window.SpeechRecognition
    vi.restoreAllMocks()
})

describe('useWebSpeechAdapter', () => {
    it('listens to a given sound, also after a restart', async () => {
        const track = { kind: 'audio' }
        const adapter = useWebSpeechAdapter({ language: 'de', track })
        await adapter.connect({})
        const rec = MockRecognition.instances[0]
        expect(rec.startedWith).toEqual([track])
        rec.startedWith = null
        rec.onend()
        expect(rec.startedWith).toEqual([track])
        adapter.disconnect()
    })

    it('opens the microphone itself without one', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        expect(MockRecognition.instances[0].startedWith).toEqual([])
        adapter.disconnect()
    })

    it('connects and configures on-device recognition', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        const rec = MockRecognition.instances[0]
        expect(rec.lang).toBe('de-DE')
        expect(rec.processLocally).toBe(true)
        expect(rec.continuous).toBe(true)
        expect(rec.interimResults).toBe(true)
        expect(adapter.isConnected.value).toBe(true)
    })

    it('routes interim results to onBuffer (Stage 1)', async () => {
        const onBuffer = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({ onBuffer })
        await flush()
        MockRecognition.instances[0].emitResult([{ transcript: 'hallo we', isFinal: false }])
        expect(onBuffer).toHaveBeenCalledWith({ text: 'hallo we', speaker: 'A', isProcessing: false })
        expect(adapter.segments.value).toHaveLength(0)
    })

    it('turns final results into speaker-A segments with app-timer timestamps', async () => {
        const onSegment = vi.fn()
        const onSegments = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({ onSegment, onSegments })
        await flush()
        MockRecognition.instances[0].emitResult([{ transcript: 'hallo welt', isFinal: true }])
        expect(adapter.segments.value).toHaveLength(1)
        const seg = adapter.segments.value[0]
        expect(seg).toMatchObject({ type: 'segment', text: 'hallo welt', speaker: 'A' })
        expect(seg.end).toBeGreaterThanOrEqual(seg.start)
        expect(onSegment).toHaveBeenCalledOnce()
        expect(onSegments).toHaveBeenCalledWith(adapter.segments.value)
    })

    it('chains start times across consecutive final segments', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        const rec = MockRecognition.instances[0]
        rec.emitResult([{ transcript: 'eins', isFinal: true }])
        rec.emitResult([{ transcript: 'zwei', isFinal: true }])
        const [a, b] = adapter.segments.value
        expect(b.start).toBe(a.end)
    })

    it('sendAudio is a harmless no-op', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        expect(() => adapter.sendAudio(new Blob(['x']))).not.toThrow()
    })

    it('auto-restarts recognition when the browser ends it', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        const rec = MockRecognition.instances[0]
        rec.started = false
        rec.onend?.()
        await flush()
        expect(rec.started).toBe(true)
        expect(adapter.isConnected.value).toBe(true)
    })

    it('does not restart after manual disconnect', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        const rec = MockRecognition.instances[0]
        adapter.disconnect()
        await flush()
        expect(rec.started).toBe(false)
        expect(adapter.isConnected.value).toBe(false)
        expect(adapter.connectionState.value).toBe('disconnected')
    })

    it('rejects on a pre-settle fatal error without signaling onConnectionLost (no double fallback)', async () => {
        const onConnectionLost = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de' })
        const connectPromise = adapter.connect({ onConnectionLost })
        // Fire the fatal error synchronously, before the mock's queueMicrotask(onstart) flushes,
        // so connect() has not settled yet.
        const rec = MockRecognition.instances[0]
        rec.onerror?.({ error: 'not-allowed' })
        await expect(connectPromise).rejects.toThrow()
        expect(adapter.connectionState.value).toBe('failed')
        expect(onConnectionLost).not.toHaveBeenCalled()
    })

    it('fails and reports lost connection on a post-connect fatal error (runtime degradation)', async () => {
        const onConnectionLost = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({ onConnectionLost })
        await flush()
        const rec = MockRecognition.instances[0]
        rec.onerror?.({ error: 'not-allowed' })
        await flush()
        expect(adapter.connectionState.value).toBe('failed')
        expect(onConnectionLost).toHaveBeenCalledTimes(1)
        // and it must not restart
        expect(rec.started).toBe(false)
    })

    it('fails exactly once after repeated rapid restarts post-connect', async () => {
        const onConnectionLost = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({ onConnectionLost })
        await flush()
        const rec = MockRecognition.instances[0]
        for (let i = 0; i < 5; i++) {
            rec.started = false
            rec.onend?.()
        }
        await flush()
        expect(adapter.connectionState.value).toBe('failed')
        expect(onConnectionLost).toHaveBeenCalledTimes(1)
    })

    it('treats no-speech as benign (no failure)', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        MockRecognition.instances[0].onerror?.({ error: 'no-speech' })
        await flush()
        expect(adapter.connectionState.value).not.toBe('failed')
    })

    it('rejects connect when the API is missing', async () => {
        delete window.SpeechRecognition
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await expect(adapter.connect({})).rejects.toThrow()
        expect(adapter.connectionState.value).toBe('failed')
    })

    it('clearSegments empties the segment list', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        MockRecognition.instances[0].emitResult([{ transcript: 'x', isFinal: true }])
        adapter.clearSegments()
        expect(adapter.segments.value).toHaveLength(0)
    })

    it('finish() delivers the last result, then stops for good', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        const rec = MockRecognition.instances[0]
        rec.stop = function () {
            this.started = false
            setTimeout(() => {
                this.emitResult([{ transcript: 'letzter satz', isFinal: true }])
                this.onend?.()
            }, 5)
        }
        await adapter.finish()
        expect(adapter.segments.value.at(-1).text).toBe('letzter satz')
        await flush()
        expect(rec.started).toBe(false)
    })

    it('finish() resolves when the recognizer is not running', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.finish()
        await adapter.connect({})
        await flush()
        adapter.pause()
        await flush()
        await adapter.finish()
    })

    it('does not listen while paused and listens again after resume', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        const rec = MockRecognition.instances[0]
        adapter.pause()
        await flush()
        expect(rec.started).toBe(false)
        adapter.resume()
        await flush()
        expect(rec.started).toBe(true)
    })

    it('keeps listening when resumed before the pause took effect', async () => {
        const adapter = useWebSpeechAdapter({ language: 'de' })
        await adapter.connect({})
        await flush()
        const rec = MockRecognition.instances[0]
        adapter.pause()
        adapter.resume()
        await flush()
        expect(rec.started).toBe(true)
    })
})
