import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { useAudioCapture } from '../../src/composables/useAudioCapture.js'

/** What drives the clock of a recording, and what happens when it is missing */
let app, capture, recorder, soundSeconds, samples, received

beforeEach(() => {
    vi.useFakeTimers()
    soundSeconds = 0 // of the audio context: goes on while a page hangs, and stands still while the computer sleeps
    received = []
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const node = () => ({ connect() {}, disconnect() {}, frequencyBinCount: 8, getByteTimeDomainData: all => all.fill(140), getFloatTimeDomainData: all => all.fill(0.1) })
    vi.stubGlobal('AudioContext', class extends EventTarget {
        state = 'running'
        sampleRate = 16000
        get currentTime() { return soundSeconds }
        createMediaStreamSource = node
        createAnalyser = node
        createGain = () => ({ ...node(), gain: {} })
        createScriptProcessor = () => { samples = node(); return samples }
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
    app = createApp({ setup() { capture = useAudioCapture(); return () => null } })
    app.mount(document.createElement('div'))
})
afterEach(() => {
    app.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

const piece = () => recorder.state === 'recording' && recorder.ondataavailable({ data: { size: 3 } })
async function pass(seconds) {
    for (let i = 0; i < seconds * 10; i++) {
        await vi.advanceTimersByTimeAsync(100)
        soundSeconds += 0.1
        piece()
    }
}
/** The browser asks "Leave this page?": no script runs, but the recorder records. Then everything arrives at once. */
function hang(seconds, { isAsleep = false, arrivesAsOne = isAsleep } = {}) {
    const now = performance.now() + seconds * 1000
    vi.setSystemTime(Date.now() + seconds * 1000)
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    if (!isAsleep) soundSeconds += seconds
    for (let i = 0; i < (arrivesAsOne ? 1 : seconds * 10); i++) piece()
}
const slowTimers = (least) => {
    const [ticks, waits] = [setInterval, setTimeout]
    vi.stubGlobal('setInterval', (work, ms) => ticks(work, Math.max(ms, least)))
    vi.stubGlobal('setTimeout', (work, ms) => waits(work, Math.max(ms ?? 0, Math.min(least, 1000))))
}

describe('the clock', () => {
    it('never runs backwards, whatever comes in between', async () => {
        await capture.startCapture('microphone', () => {}, 'transcribe', 'whisperlivekit')
        let before = 0
        const look = () => { expect(capture.elapsedSeconds.value).toBeGreaterThanOrEqual(before); before = capture.elapsedSeconds.value }
        for (let round = 0; round < 40; round++) {
            await pass(0.1 + (round * 7 % 13) / 10); look()
            capture.pauseCapture(); look()
            await pass(round % 5); look()
            capture.resumeCapture(); look()
            if (round % 9 === 4) await capture.changeFormat(round % 2 ? 'transformers' : 'whisperlivekit')
            look()
        }
        // 40 pieces of the time, each to the tenth, and nothing of the pauses
        const spoken = Array.from({ length: 40 }, (_, round) => Math.ceil((0.1 + (round * 7 % 13) / 10) * 10 - 1e-9) / 10).reduce((a, b) => a + b)
        expect(Math.abs(capture.elapsedSeconds.value - spoken)).toBeLessThan(2)
    })

    it('counts what was recorded while the page hung, for example behind the question of the browser whether to leave', async () => {
        await capture.startCapture('microphone', () => {}, 'transcribe', 'whisperlivekit')
        await pass(60)
        hang(20)
        expect(capture.elapsedSeconds.value).toBeGreaterThanOrEqual(79)
        expect(capture.elapsedSeconds.value).toBeLessThanOrEqual(80)
    })

    it('… also if all of it arrives as a single piece, and right after a pause', async () => {
        await capture.startCapture('microphone', () => {}, 'transcribe', 'whisperlivekit')
        await pass(60)
        capture.pauseCapture()
        await pass(50)
        capture.resumeCapture()
        hang(20.5, { arrivesAsOne: true })
        expect(capture.elapsedSeconds.value).toBe(80)
    })

    it('a context that stands still tells nothing: only a little counts', async () => {
        await capture.startCapture('microphone', () => {}, 'transcribe', 'whisperlivekit')
        await pass(10)
        hang(20, { isAsleep: true })
        expect(capture.elapsedSeconds.value).toBe(13)
    })

    it('a computer that was asleep: what the context has heard while falling asleep and waking up counts, and no more', async () => {
        await capture.startCapture('microphone', () => {}, 'transcribe', 'whisperlivekit')
        await pass(60)
        soundSeconds += 1.2
        hang(3600, { isAsleep: true })
        expect(capture.elapsedSeconds.value).toBe(61)
    })

    it('… but not a computer that was asleep', async () => {
        await capture.startCapture('microphone', () => {}, 'transcribe', 'whisperlivekit')
        await pass(60)
        hang(3600, { isAsleep: true })
        expect(capture.elapsedSeconds.value).toBeLessThanOrEqual(63)
    })

    it('goes on behind another tab if the recorder has ended by itself, as long as Whisper still gets sound', async () => {
        slowTimers(60_000)
        await capture.startCapture('microphone', sound => received.push(sound), 'transcribe', 'transformers')
        await pass(10)
        recorder.state = 'inactive'
        for (let i = 0; i < 300 * 4; i++) {
            await vi.advanceTimersByTimeAsync(250)
            soundSeconds += 0.25
            samples.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4000).fill(0.1) } })
        }
        expect(received.length).toBeGreaterThan(1000)
        expect(capture.elapsedSeconds.value).toBe(310)
        expect(capture.audioLevel.value).toBeGreaterThan(0.1)
    })

    it('stands still in a pause, and nobody listens, also if the recorder has ended by itself: the sharing of the tab was ended', async () => {
        await capture.startCapture('tab', sound => received.push(sound), 'transcribe', 'transformers')
        await pass(10)
        recorder.state = 'inactive'
        capture.pauseCapture()
        const time = capture.elapsedSeconds.value
        const heard = received.length
        await pass(30)
        samples.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4000).fill(0.1) } })
        expect([capture.isPaused.value, capture.elapsedSeconds.value, received.length]).toEqual([true, time, heard])
        capture.resumeCapture()
        await pass(5)
        expect([capture.isPaused.value, capture.elapsedSeconds.value]).toEqual([false, time + 5])
    })
})
