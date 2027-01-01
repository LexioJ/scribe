import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'
import { useAudioCapture } from '../../src/composables/useAudioCapture.js'
import { useHearing } from '../../src/composables/useHearing.js'
import { useLevelHint } from '../../src/composables/useLevelHint.js'
import { useMicMeter } from '../../src/composables/useMicMeter.js'

/** What people have with a video call in another tab: Scribe goes on, but no picture is drawn, and timers are slow */
let app, capture, meter, hint, hearing, recorder, context, loudness, pieces, draws, received
const isActive = ref(false)

beforeEach(() => {
    vi.useFakeTimers()
    draws = []
    received = []
    loudness = 0
    isActive.value = false
    vi.stubGlobal('requestAnimationFrame', (next) => { draws.push(next); return draws.length })
    vi.stubGlobal('cancelAnimationFrame', () => { draws = [] })
    const node = () => ({
        connect() {}, disconnect() {}, frequencyBinCount: 8,
        getByteTimeDomainData: samples => samples.fill(128 + Math.round(loudness * 127)),
        getFloatTimeDomainData: samples => samples.fill(loudness),
    })
    vi.stubGlobal('AudioContext', class extends EventTarget {
        state = 'running'
        constructor() { super(); context = this }
        get currentTime() { return performance.now() / 1000 }
        createMediaStreamSource = node
        createAnalyser = node
        createMediaStreamDestination = () => ({ ...node(), stream: { getTracks: () => [] } })
        close() {}
    })
    vi.stubGlobal('MediaStream', class { getTracks() { return [] } })
    vi.stubGlobal('MediaRecorder', class {
        state = 'inactive'
        constructor() { recorder = this }
        start() { this.state = 'recording' }
        pause() { this.state = 'paused' }
        resume() { this.state = 'recording' }
        stop() { this.state = 'inactive' }
    })
    const stream = () => ({ getTracks: () => [], getAudioTracks: () => [{ stop() {} }], getVideoTracks: () => [] })
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => stream(), getDisplayMedia: async () => stream() } })
    app = createApp({ setup() {
        meter = useMicMeter(isActive)
        capture = useAudioCapture({ onMicSound: (...sound) => meter.hear(...sound) })
        hint = useLevelHint(capture.audioLevel, isActive)
        hearing = useHearing({ level: capture.audioLevel, words: ref(''), isActive })
        return () => null
    } })
    app.mount(document.createElement('div'))
})
afterEach(() => {
    app.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

async function begin(source = 'microphone') {
    await capture.startCapture(source, piece => received.push(piece), 'transcribe', 'whisperlivekit')
    isActive.value = true
}
/** The recorder goes on by itself. Nobody calls what waits for a picture. */
async function pass(seconds, { voice = 0, every = 100, arrives = true } = {}) {
    for (let ms = 0; ms < seconds * 1000; ms += every) {
        await vi.advanceTimersByTimeAsync(every)
        // Syllables, and gaps between them
        loudness = (ms / every) % 10 < 7 ? voice : 0.0005
        if (arrives && recorder.state === 'recording') recorder.ondataavailable({ data: { size: 3 } })
    }
}

it.each(['microphone', 'tab', 'both'])('somebody is heard although no picture is drawn: %s', async (source) => {
    await begin(source)
    await pass(90, { voice: 0.2 })
    expect(hint.isTooQuiet.value).toBe(false)
    expect(hearing.value).toBe('soon') // no words here, but no silence either
    expect(meter.verdict.value).toBe(source === 'tab' ? null : 'good')
})

it('the hint still comes if there is only silence', async () => {
    await begin()
    await pass(11)
    expect(hint.isTooQuiet.value).toBe(true)
    await pass(1, { voice: 0.2 })
    expect(hint.isTooQuiet.value).toBe(false)
    // Unplugged later
    await pass(61)
    expect(hint.isTooQuiet.value).toBe(true)
})

it('… and if nothing arrives at all', async () => {
    await begin('both')
    await pass(5, { voice: 0.2 })
    await pass(61, { voice: 0.2, arrives: false })
    expect(hint.isTooQuiet.value).toBe(true)
})

it('few values change no verdict, and nobody gets a wrong one after coming back', async () => {
    await begin()
    await pass(5, { voice: 0.2 })
    expect(meter.verdict.value).toBe('good')
    await pass(60, { voice: 0.2, every: 1000 })
    expect(meter.verdict.value).toBe('good')
    // Pictures again, one for the time before
    for (let i = 0; i < 300; i++) {
        await vi.advanceTimersByTimeAsync(16)
        loudness = i % 30 < 21 ? 0.2 : 0.0005
        const [next] = draws.splice(0)
        next()
        expect(meter.verdict.value).toBe('good')
    }
})

it('a page people see is measured with its pictures only, and there is one loop', async () => {
    await begin()
    const measure = vi.spyOn(meter, 'hear')
    for (let i = 0; i < 60; i++) {
        await vi.advanceTimersByTimeAsync(16)
        expect(draws).toHaveLength(1)
        draws.splice(0)[0]()
        if (i % 6 === 0) recorder.ondataavailable({ data: { size: 3 } })
    }
    expect(measure).toHaveBeenCalledTimes(60)
})

it('nothing is measured in a pause or after the end', async () => {
    await begin()
    await pass(3, { voice: 0.2 })
    capture.pauseCapture()
    recorder.ondataavailable({ data: { size: 3 } })
    expect(capture.audioLevel.value).toBe(0)
    capture.resumeCapture()
    await pass(1, { voice: 0.2 })
    expect(capture.audioLevel.value).toBeGreaterThan(0.1)
    const last = recorder
    capture.stopCapture()
    last.ondataavailable({ data: { size: 3 } })
    expect(capture.audioLevel.value).toBe(0)
})

it('a fault while measuring keeps no sound up', async () => {
    await begin()
    Object.defineProperty(context, 'currentTime', { get() { throw new Error('broken') } })
    received = []
    await pass(1, { voice: 0.2 })
    expect(received).toHaveLength(10)
})

describe('timers that tick only once a minute', () => {
    beforeEach(() => {
        const [ticks, waits] = [setInterval, setTimeout]
        // Chrome does it with repeated timers, five minutes after the page was seen last
        vi.stubGlobal('setInterval', (work, ms) => ticks(work, Math.max(ms, 60_000)))
        vi.stubGlobal('setTimeout', (work, ms) => waits(work, Math.max(ms ?? 0, 1000)))
    })

    it.each(['microphone', 'tab', 'both'])('the clock is right at every moment: %s', async (source) => {
        await begin(source)
        await pass(47)
        expect(capture.elapsedSeconds.value).toBe(47)
        await pass(553)
        expect(capture.elapsedSeconds.value).toBe(600)
        expect(capture.formattedTime.value).toBe('10:00')
    }, 30_000) // ten minutes, on a busy computer

    it('a pause does not count, however long it is', async () => {
        await begin()
        await pass(30.5)
        capture.pauseCapture()
        await pass(400)
        expect(capture.elapsedSeconds.value).toBe(30)
        capture.resumeCapture()
        await pass(30.5)
        expect(capture.elapsedSeconds.value).toBe(61)
    })

    it('a computer that was asleep has recorded nothing meanwhile', async () => {
        await begin()
        await pass(60)
        // The audio context stands still with it
        const heard = context.currentTime
        Object.defineProperty(context, 'currentTime', { get: () => heard })
        vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 3_600_000)
        recorder.ondataavailable({ data: { size: 3 } })
        expect(capture.elapsedSeconds.value).toBeLessThanOrEqual(63)
    })
})

it('the clock goes on without pieces as well, and begins at zero with every recording', async () => {
    await begin('both')
    await pass(20, { arrives: false })
    expect(capture.elapsedSeconds.value).toBe(20)
    capture.stopCapture()
    expect(capture.elapsedSeconds.value).toBe(0)
    await pass(5)
    await begin()
    await pass(3)
    expect(capture.elapsedSeconds.value).toBe(3)
})
