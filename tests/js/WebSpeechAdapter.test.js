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

    it('waits for a sound that comes later, and starts nothing without it', async () => {
        let track = null
        const onConnectionLost = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de', getTrack: () => track })
        await adapter.connect({ onConnectionLost })
        const rec = MockRecognition.instances[0]
        expect([adapter.isConnected.value, rec.started]).toEqual([true, false])
        track = { kind: 'audio', readyState: 'live' }
        adapter.begin()
        adapter.begin()
        expect(rec.startedWith).toEqual([track])
        await flush()
        // Silence ends it, and it goes on with the same sound
        rec.startedWith = null
        rec.onend()
        expect(rec.startedWith).toEqual([track])
        // Somebody has stopped sharing: nothing is wrong, and nothing starts
        track.readyState = 'ended'
        rec.startedWith = null
        rec.onend()
        expect([rec.startedWith, onConnectionLost.mock.calls.length]).toEqual([null, 0])
        await adapter.finish()
        adapter.disconnect()
    })

    it('stays quiet after a pause if sharing has ended meanwhile', async () => {
        const track = { kind: 'audio', readyState: 'live' }
        const onConnectionLost = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de', getTrack: () => track })
        await adapter.connect({ onConnectionLost })
        adapter.begin()
        const rec = MockRecognition.instances[0]
        await flush()
        track.readyState = 'ended'
        rec.onend()
        adapter.pause()
        rec.startedWith = null
        adapter.resume()
        expect([rec.startedWith, onConnectionLost.mock.calls.length, adapter.isConnected.value]).toEqual([null, 0, true])
        adapter.disconnect()
    })

    it.each([['track', undefined], ['track', null]])('refuses a sound that is missing by mistake, and never takes the microphone instead: %s: %s', async (name, value) => {
        const adapter = useWebSpeechAdapter({ language: 'de', [name]: value })
        await expect(adapter.connect({})).rejects.toThrow('no sound')
        adapter.begin()
        adapter.resume()
        expect(MockRecognition.instances.filter(({ started }) => started)).toEqual([])
    })
    it('starts nothing either if nobody can say where the sound comes from', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const adapter = useWebSpeechAdapter({ language: 'de', getTrack: undefined })
        await adapter.connect({})
        adapter.begin()
        expect(MockRecognition.instances[0].started).toBe(false)
    })

    it('never opens the microphone if the sound does not come', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const onConnectionLost = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de', getTrack: () => null })
        await adapter.connect({ onConnectionLost })
        adapter.begin()
        expect([MockRecognition.instances[0].started, onConnectionLost.mock.calls.length]).toEqual([false, 1])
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

describe('full stops, commas and capitals', () => {
    /** Chrome from 151 on: it knows the switch */
    class Knowing extends MockRecognition { unspokenPunctuation = false }
    async function open(config = {}, Recognition = Knowing) {
        window.SpeechRecognition = Recognition
        const heard = []
        const adapter = useWebSpeechAdapter({ language: 'de', wantsMarks: true, ...config })
        await adapter.connect({ onSegment: ({ text }) => heard.push(['final', text]), onBuffer: ({ text }) => heard.push(['running', text]) })
        const rec = MockRecognition.instances.at(-1)
        return { adapter, rec, heard, hear: (final, running = '') => rec.emitResult([final && { transcript: final, isFinal: true }, running && { transcript: running, isFinal: false }].filter(Boolean)) }
    }

    it.each([
        ['German', {}, true], ['English', { language: 'en' }, true],
        ['a language nobody has measured', { language: 'fr' }, false],
        ['a call: there the rest behind a sentence would stand twice', { wantsMarks: undefined }, false],
    ])('%s', async (name, config, expected) => {
        expect((await open(config)).rec.unspokenPunctuation).toBe(expected)
    })
    it('a browser that does not know them gets nothing it does not know, and its question marks stay', async () => {
        const { rec, hear, heard } = await open({}, MockRecognition)
        expect('unspokenPunctuation' in rec).toBe(false)
        hear('Wer kommt?')
        expect(heard).toEqual([['final', 'Wer kommt?'], ['running', '']])
    })
    it('has no question marks: they swallow the answer', async () => {
        const { hear, heard } = await open()
        hear('', 'Wie viel Geld haben wir 12.840 Euro?')
        hear('Wie viel Geld haben wir 12.840 Euro? Waren es am 31. Dezember.')
        expect(heard).toEqual([['running', 'Wie viel Geld haben wir 12.840 Euro.'], ['final', 'Wie viel Geld haben wir 12.840 Euro. Waren es am 31. Dezember.'], ['running', '']])
    })
    it('at the end, Chrome only hands over whole sentences: the last words stay in the running text', async () => {
        const { adapter, rec, hear, heard } = await open()
        hear('', 'Das ist schade, dass alle Vereine weniger bekommen. Na gut und das Sommerfest')
        rec.stop = () => { hear('Das ist schade, dass alle Vereine weniger bekommen.'); queueMicrotask(() => rec.onend()) }
        await adapter.finish()
        expect(heard.slice(-2)).toEqual([['final', 'Das ist schade, dass alle Vereine weniger bekommen.'], ['running', 'Na gut und das Sommerfest']])
    })
    it('… and in the middle they come once more, so they do not stand there twice', async () => {
        const { hear, heard } = await open()
        hear('', 'Das passt. Dann fangen')
        hear('Das passt.')
        hear('', 'Dann fangen wir an')
        hear('Dann fangen wir an.')
        expect(heard.slice(1)).toEqual([['final', 'Das passt.'], ['running', 'Dann fangen'], ['running', 'Dann fangen wir an'], ['final', 'Dann fangen wir an.'], ['running', '']])
    })
    it('at a pause everything has been written down already', async () => {
        const { adapter, hear, heard } = await open()
        hear('', 'Das passt. Dann fangen')
        adapter.pause()
        hear('Das passt.')
        expect(heard.at(-1)).toEqual(['running', ''])
    })
    it.each([['Chrome ends by itself and begins anew', rec => rec.onend()], ['it has failed, and another engine takes over', rec => rec.onerror({ error: 'service-not-allowed' })]])('%s: what it has not finished is handed over', async (name, end) => {
        const { rec, hear, heard } = await open()
        hear('', 'Das passt. Dann fangen')
        hear('Das passt.')
        end(rec)
        expect(heard.slice(-2)).toEqual([['final', 'Dann fangen'], ['running', '']])
    })
    it('without them, everything is as before: a final result is the whole text', async () => {
        const { hear, heard } = await open({ wantsMarks: false })
        hear('', 'das passt dann fangen')
        hear('das passt')
        expect(heard.at(-1)).toEqual(['running', ''])
    })
})

describe('a recognizer that is stuck and does not say so', () => {
    /** Starts, ends and answers only if the test wants it */
    class Silent extends MockRecognition {
        static starts = true
        start(...args) { this.startedWith = args; if (Silent.starts) queueMicrotask(() => this.onstart?.()) }
        stop() {}
        abort() { this.isGone = true }
    }
    const track = { kind: 'audio', readyState: 'live' }
    let heard, onConnectionLost
    async function open(config = { track }) {
        window.SpeechRecognition = Silent
        heard = []
        onConnectionLost = vi.fn()
        const adapter = useWebSpeechAdapter({ language: 'de', wantsMarks: true, ...config })
        await adapter.connect({ onSegment: ({ text }) => heard.push(text), onConnectionLost })
        return adapter
    }
    const latest = () => MockRecognition.instances.at(-1)
    beforeEach(() => { vi.useFakeTimers(); Silent.starts = true })
    afterEach(() => vi.useRealTimers())

    it('people speak, and no word comes: a new one listens, to the same sound, and what stood in the running text stays', async () => {
        const adapter = await open()
        const old = latest()
        old.emitResult([{ transcript: 'Dann nehmen wir', isFinal: false }])
        adapter.noteSound(7900)
        expect(latest()).toBe(old)
        adapter.noteSound(200)
        expect([old.isGone, latest() === old, latest().startedWith, heard]).toEqual([true, false, [track], ['Dann nehmen wir']])
        await vi.advanceTimersByTimeAsync(10_000)
        latest().emitResult([{ transcript: 'das kleine', isFinal: true }])
        expect([heard, onConnectionLost.mock.calls.length]).toEqual([['Dann nehmen wir', 'das kleine'], 0])
    })
    it('every word begins the time anew, and music does not make it begin anew all the time', async () => {
        const adapter = await open()
        const [count, before] = [() => MockRecognition.instances.length, MockRecognition.instances.length]
        for (let i = 0; i < 20; i++) { adapter.noteSound(5000); latest().emitResult([{ transcript: 'ja', isFinal: false }]) }
        expect(count()).toBe(before)
        for (let i = 0; i < 600; i++) { adapter.noteSound(1000); await vi.advanceTimersByTimeAsync(10) }
        expect(count() - before).toBeLessThan(13) // ten minutes
        expect(onConnectionLost).not.toHaveBeenCalled()
    })
    it('silence, a pause and the end are no reason', async () => {
        const adapter = await open()
        const before = MockRecognition.instances.length
        await vi.advanceTimersByTimeAsync(600_000)
        adapter.pause()
        adapter.noteSound(60_000)
        adapter.resume()
        adapter.finish()
        adapter.noteSound(60_000)
        expect(MockRecognition.instances.length).toBe(before)
    })
    it('it ends after a silence and does not start again: a new one, and if that does not start either, something else takes over', async () => {
        await open()
        const old = latest()
        Silent.starts = false
        old.onend()
        await vi.advanceTimersByTimeAsync(5100)
        expect([latest() === old, onConnectionLost.mock.calls.length]).toEqual([false, 0])
        await vi.advanceTimersByTimeAsync(5100)
        expect(onConnectionLost).toHaveBeenCalledTimes(1)
    })
    it('… but if the new one starts, the recording goes on', async () => {
        await open()
        Silent.starts = false
        latest().onend()
        Silent.starts = true
        await vi.advanceTimersByTimeAsync(20_000)
        latest().emitResult([{ transcript: 'weiter', isFinal: true }])
        expect([heard, onConnectionLost.mock.calls.length]).toEqual([['weiter'], 0])
    })
    it('a sound that never starts is told, and the question for the microphone may take as long as it takes', async () => {
        Silent.starts = false
        const failed = open().catch(err => err.message)
        await vi.advanceTimersByTimeAsync(10_200)
        expect(await failed).toMatch(/does not start/)
        let isDone = false
        open({}).then(() => { isDone = true }, () => { isDone = true })
        await vi.advanceTimersByTimeAsync(120_000)
        expect(isDone).toBe(false)
        latest().onstart()
        await vi.advanceTimersByTimeAsync(1)
        expect(isDone).toBe(true)
    })
    it('the end does not come: nobody waits for half a minute', async () => {
        const adapter = await open()
        let isDone = false
        adapter.finish().then(() => { isDone = true })
        await vi.advanceTimersByTimeAsync(5100)
        expect(isDone).toBe(true)
    })
    it('it ends by itself in the middle of a sentence: these words will not come again', async () => {
        await open()
        latest().emitResult([{ transcript: 'Na gut und das', isFinal: false }])
        latest().onend()
        expect(heard).toEqual(['Na gut und das'])
    })
})
