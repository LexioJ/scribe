import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({}) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path) => path }))

import { useClientSideTranscription } from '../../src/composables/useClientSideTranscription.js'

let worker
class MockWorker extends EventTarget {
    constructor() {
        super()
        worker = this
        this.windows = []
        this.goesOn = []
        this.releases = 0
        setTimeout(() => this.emit({ type: 'ready' }))
    }

    emit(data) { this.dispatchEvent(new MessageEvent('message', { data })) }
    terminate() {}
    postMessage({ type, data }) {
        if (type === 'init') queueMicrotask(() => this.emit({ type: 'initialized', data: {} }))
        if (type === 'release') this.releases++
        if (type === 'transcribe') this.goesOn.push(data.goesOn)
        if (type === 'transcribe') this.windows.push({ start: data.startTime, seconds: data.audio.length / 16000, stitchFrom: data.stitchFrom })
        if (type === 'flush') setTimeout(() => this.emit({ type: 'flushed' }))
    }
}
let engine
beforeEach(async () => {
    vi.stubGlobal('Worker', MockWorker)
    engine = useClientSideTranscription()
    await engine.connect({})
})
afterEach(() => {
    engine.disconnect()
    vi.unstubAllGlobals()
})
const hear = (seconds, level = 0.1) => engine.sendAudio(new Float32Array(seconds * 16000).fill(level))

describe('windows cut by somebody who knows when people speak', () => {
    it('end at a pause, and the next one does not look back', () => {
        hear(4)
        expect(engine.endWindow()).toBe(true)
        worker.emit({ type: 'transcription_complete' })
        hear(3)
        engine.endWindow()
        expect(worker.windows).toEqual([{ start: 0, seconds: 4, stitchFrom: 0 }, { start: 4, seconds: 3, stitchFrom: 4 }])
    })

    it('wait while the recognizer is busy, so nothing gets lost', () => {
        hear(2)
        engine.endWindow()
        hear(2)
        expect(engine.endWindow()).toBe(false)
        hear(1)
        worker.emit({ type: 'transcription_complete' })
        expect(engine.endWindow()).toBe(true)
        expect(worker.windows).toEqual([{ start: 0, seconds: 2, stitchFrom: 0 }, { start: 2, seconds: 3, stitchFrom: 2 }])
    })

    it('wait for a window that is queued behind the running one', () => {
        hear(12) // recognized by itself when it is full
        hear(7) // so is the next one
        expect(worker.windows).toHaveLength(2)
        worker.emit({ type: 'transcription_complete' })
        hear(2)
        expect(engine.endWindow()).toBe(false)
        worker.emit({ type: 'transcription_complete' })
        expect(engine.endWindow()).toBe(true)
    })

    it('go on after an error', () => {
        hear(2)
        engine.endWindow()
        worker.emit({ type: 'error', data: { error: 'x' } })
        hear(2)
        expect(engine.endWindow()).toBe(true)
    })

    it('leave out silence, but keep the beginning of a word', () => {
        hear(5, 0)
        engine.skipSilence()
        hear(3)
        engine.endWindow()
        expect(worker.windows).toEqual([{ start: 4, seconds: 4, stitchFrom: 4 }])
    })

    it('do not leave out loud sound, even if Talk says that nobody speaks', () => {
        hear(5)
        engine.skipSilence()
        engine.endWindow()
        expect(worker.windows).toEqual([{ start: 0, seconds: 5, stitchFrom: 0 }])
    })

    it('are not needed for silence at the end', async () => {
        hear(3, 0)
        engine.skipSilence(0)
        await engine.finish()
        expect(worker.windows).toEqual([])
    })
})

describe('the last words of a window are held back for the next one', () => {
    it('only if it hears them as well', async () => {
        hear(12)
        worker.emit({ type: 'transcription_complete' })
        hear(3)
        await engine.finish()
        expect(worker.goesOn).toEqual([true, false])
    })

    it('not if the sound behind them goes: at a pause without anything new, or in silence', () => {
        hear(12)
        worker.emit({ type: 'transcription_complete' })
        engine.endWindow()
        engine.endWindow()
        expect(worker.releases).toBe(1)
        hear(12, 0)
        engine.skipSilence()
        expect(worker.releases).toBe(2)
    })

    it('if the worker breaks, the page writes them before something else takes over', async () => {
        const order = []
        engine.disconnect()
        await engine.connect({ onSegment: ({ text }) => order.push(text), onConnectionLost: () => order.push('lost') })
        worker.emit({ type: 'held', data: { text: '900 Euro.', start: 11, end: 12, speaker: null, words: null } })
        worker.onerror({ message: 'out of memory' })
        expect(order).toEqual(['900 Euro.', 'lost'])
    })
})
