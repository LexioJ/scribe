import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp } from 'vue'
import { useAudioCapture } from '../../src/composables/useAudioCapture.js'

let app
let capture
let recorders
let taps

beforeEach(() => {
    recorders = []
    taps = []
    const node = () => ({ connect() {}, disconnect() {}, frequencyBinCount: 8, getByteTimeDomainData() {} })
    vi.stubGlobal('AudioContext', class {
        state = 'running'
        sampleRate = 16000
        createMediaStreamSource = node
        createAnalyser = node
        createGain = () => ({ ...node(), gain: {} })
        createScriptProcessor = () => { taps.push({ ...node(), disconnect: vi.fn() }); return taps.at(-1) }
        close() {}
    })
    vi.stubGlobal('MediaRecorder', class {
        constructor(stream) { this.stream = stream; recorders.push(this) }
        start() {}
        stop() {}
    })
    vi.stubGlobal('requestAnimationFrame', () => 1)
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } })
    app = createApp({ setup() { capture = useAudioCapture(); return () => null } })
    app.mount(document.createElement('div'))
})
afterEach(() => {
    app.unmount()
    vi.unstubAllGlobals()
})

it('takes sound that is there already instead of opening a microphone', async () => {
    const track = { stop: vi.fn() }
    const stream = { getTracks: () => [track] }
    const received = []
    await capture.startCapture('stream', chunk => received.push(chunk), 'transcribe', 'whisperlivekit', stream)
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    expect(recorders[0].stream).toBe(stream)
    recorders[0].ondataavailable({ data: { size: 3 } })
    expect(received).toHaveLength(1)
    capture.stopCapture()
    expect(track.stop).toHaveBeenCalled()
})

describe('the last piece, with which a last word may end', () => {
    const stream = { getTracks: () => [{ stop() {} }] }
    const begin = async (mode, received = []) => {
        await capture.startCapture('stream', sound => received.push(sound), mode, 'whisperlivekit', stream)
        recorders[0].ondataavailable({ data: new Blob(['first ']) })
        return received
    }
    const end = () => { recorders[0].ondataavailable({ data: new Blob(['last']) }); recorders[0].onstop?.() }
    const sizeOf = async (stopping) => (await stopping)?.size

    it('comes after the recorder was stopped, and belongs to the file and to the recognition', async () => {
        const received = await begin('both')
        const stopping = capture.stopCapture()
        end()
        expect(await sizeOf(stopping)).toBe('first last'.length)
        expect(received).toHaveLength(2)
    })
    it('the microphone has gone: the recorder has ended by itself, and tells it a moment later', async () => {
        await begin('store-audio')
        recorders[0].state = 'inactive'
        const stopping = capture.stopCapture()
        end()
        expect(await sizeOf(stopping)).toBe('first last'.length)
    })
    it('the recorder fails when it is stopped: everything else ends all the same, and the sound is kept', async () => {
        vi.useFakeTimers()
        const track = { stop: vi.fn() }
        await capture.startCapture('stream', null, 'both', 'whisperlivekit', { getTracks: () => [track] })
        recorders[0].ondataavailable({ data: new Blob(['first ']) })
        recorders[0].stop = () => { throw new DOMException('gone', 'InvalidStateError') }
        const stopping = capture.stopCapture()
        await vi.advanceTimersByTimeAsync(1000)
        expect([await sizeOf(stopping), track.stop.mock.calls.length > 0, capture.isRecording.value]).toEqual(['first '.length, true, false])
        vi.useRealTimers()
    })
    it('it never comes: nobody waits for long, and the rest is kept', async () => {
        vi.useFakeTimers()
        await begin('both')
        const stopping = capture.stopCapture()
        await vi.advanceTimersByTimeAsync(1000)
        expect(await sizeOf(stopping)).toBe('first '.length)
        vi.useRealTimers()
    })
    it('belongs to its own recording, also if the next one has begun', async () => {
        await begin('both')
        const stopping = capture.stopCapture()
        await capture.startCapture('stream', null, 'both', 'whisperlivekit', stream)
        end()
        expect(await sizeOf(stopping)).toBe('first last'.length)
        recorders[1].onstop?.()
    })
    it('nothing is kept if nobody wanted that', async () => {
        await begin('transcribe')
        const stopping = capture.stopCapture()
        end()
        expect(await stopping).toBe(null)
    })
})

describe('when another engine takes over in the middle', () => {
    const piece = (name) => recorders[0].ondataavailable({ data: { size: 3, name } })
    const samples = (value) => taps.at(-1).onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4000).fill(value) } })
    const begin = async (format, received) => {
        const stream = { getTracks: () => [{ stop() {} }] }
        await capture.startCapture('stream', sound => received.push(sound.name ?? sound[0]), 'transcribe', format, stream)
    }

    it('it gets samples instead of WebM', async () => {
        const received = []
        await begin('whisperlivekit', received)
        piece('first')
        await capture.changeFormat('transformers')
        piece('second')
        samples(0.5)
        expect(received).toEqual(['first', 0.5])
    })

    it('it gets WebM instead of samples, with the piece that tells the format', async () => {
        const received = []
        await begin('transformers', received)
        piece('first')
        samples(0.5)
        await capture.changeFormat('whisperlivekit')
        piece('second')
        expect(taps[0].disconnect).toHaveBeenCalled()
        expect(received).toEqual([0.5, 'first', 'second'])
    })

    it('nothing happens without a recording', async () => {
        await capture.changeFormat('transformers')
        expect(taps).toHaveLength(0)
    })
})

it('passes on the very last piece, which comes after the end', async () => {
    const received = []
    await capture.startCapture('stream', chunk => received.push(chunk), 'transcribe', 'whisperlivekit', { getTracks: () => [] })
    capture.stopCapture()
    recorders[0].ondataavailable({ data: { size: 3 } })
    expect(received).toHaveLength(1)
})

describe('a tab or a screen', () => {
    const track = (surface) => ({ stop: vi.fn(), getSettings: () => ({ displaySurface: surface }) })
    function share(surface, hasSound) {
        const [video, audio] = [track(surface), track()]
        const tracks = [video, ...(hasSound ? [audio] : [])]
        navigator.mediaDevices.getDisplayMedia = vi.fn(async () => ({ getTracks: () => tracks, getVideoTracks: () => [video], getAudioTracks: () => hasSound ? [audio] : [] }))
        return tracks
    }
    it('is asked for with the sound of the computer', async () => {
        share('monitor', true)
        await capture.prepareDisplay()
        expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ systemAudio: 'include', windowAudio: 'system' }))
        // With 1, Chrome 159 failed in 23 of 60 tries, with 5 in none
        expect(navigator.mediaDevices.getDisplayMedia.mock.calls[0][0].video.frameRate).toBeGreaterThanOrEqual(5)
    })
    it.each(['monitor', 'browser', 'window'])('without sound is let go at once: %s', async (surface) => {
        const tracks = share(surface, false)
        await expect(capture.prepareDisplay()).rejects.toMatchObject({ silentSurface: surface })
        expect(tracks[0].stop).toHaveBeenCalled()
    })
})

describe('the audio context stops by itself', () => {
    let context, hears, onNoSound, refuses
    const change = (state) => { context.state = state; context.dispatchEvent(new Event('statechange')) }
    beforeEach(() => {
        vi.useFakeTimers()
        refuses = false
        const node = () => ({ connect() {}, disconnect() {}, frequencyBinCount: 8, getByteTimeDomainData() {}, getFloatTimeDomainData() {} })
        vi.stubGlobal('AudioContext', class extends EventTarget {
            state = 'running'
            constructor() { super(); context = this }
            createMediaStreamSource = node
            createAnalyser = node
            createMediaStreamDestination = () => ({ ...node(), stream: { getTracks: () => [] } })
            createScriptProcessor = node
            createGain = () => ({ ...node(), gain: {} })
            resume = vi.fn(async () => { if (refuses) throw new Error('no'); change('running') })
            close() { this.state = 'closed' }
        })
        vi.stubGlobal('MediaStream', class { getTracks() { return [] } })
        const stream = () => { const track = Object.assign(new EventTarget(), { stop() {} }); return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] } }
        Object.assign(navigator.mediaDevices, { getUserMedia: async () => stream(), getDisplayMedia: async () => stream() })
        app.unmount()
        hears = vi.fn()
        onNoSound = vi.fn()
        app = createApp({ setup() { capture = useAudioCapture({ onMicSound: hears, onNoSound }); return () => null } })
        app.mount(document.createElement('div'))
    })
    afterEach(() => { vi.useRealTimers() })

    it.each(['suspended', 'interrupted'])('it is started again at once (%s), and nobody has to know', async (state) => {
        await capture.startCapture('both', null, 'both')
        change(state)
        await vi.advanceTimersByTimeAsync(10_000)
        expect(context.state).toBe('running')
        expect(context.resume).toHaveBeenCalledOnce()
        expect(onNoSound).not.toHaveBeenCalled()
    })
    it('the page says so if that does not work within some seconds, and Scribe goes on trying', async () => {
        await capture.startCapture('both', null, 'both')
        refuses = true
        change('suspended')
        await vi.advanceTimersByTimeAsync(2000)
        expect(capture.hasNoSound.value).toBe(false)
        await vi.advanceTimersByTimeAsync(2000)
        expect(capture.hasNoSound.value).toBe(true)
        expect(onNoSound).toHaveBeenCalledOnce()
        refuses = false
        await vi.advanceTimersByTimeAsync(3000)
        expect(capture.hasNoSound.value).toBe(false)
    })
    it('during our own pause nothing is missing, however long it lasts', async () => {
        await capture.startCapture('both', null, 'both')
        capture.pauseCapture()
        refuses = true
        change('suspended')
        await vi.advanceTimersByTimeAsync(10_000)
        expect(onNoSound).not.toHaveBeenCalled()
        // Whoever goes on wakes it up again
        refuses = false
        capture.resumeCapture()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(context.state).toBe('running')
        expect(capture.hasNoSound.value).toBe(false)
        expect(onNoSound).not.toHaveBeenCalled()
    })
    it('… but if it stays away after the pause, that is told', async () => {
        await capture.startCapture('both', null, 'both')
        capture.pauseCapture()
        refuses = true
        change('suspended')
        await vi.advanceTimersByTimeAsync(10_000)
        capture.resumeCapture()
        await vi.advanceTimersByTimeAsync(2000)
        expect(onNoSound).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(2000)
        expect(onNoSound).toHaveBeenCalledOnce()
    })
    it('… and not if the recording has ended or paused again meanwhile', async () => {
        await capture.startCapture('both', null, 'both')
        capture.pauseCapture()
        refuses = true
        change('suspended')
        await vi.advanceTimersByTimeAsync(10_000)
        capture.resumeCapture()
        await vi.advanceTimersByTimeAsync(1000)
        capture.pauseCapture()
        await vi.advanceTimersByTimeAsync(5000)
        capture.resumeCapture()
        capture.stopCapture()
        await vi.advanceTimersByTimeAsync(5000)
        expect(onNoSound).not.toHaveBeenCalled()
    })
    it.each([['microphone', 'whisperlivekit', false], ['microphone', 'transformers', true], ['tab', 'transformers', true]])('only where the sound comes through it: %s, %s → %s', async (source, format, expected) => {
        await capture.startCapture(source, () => {}, 'both', format)
        refuses = true
        change('suspended')
        await vi.advanceTimersByTimeAsync(4000)
        expect(capture.hasNoSound.value).toBe(expected)
    })
    it('a context that stops again and again is not started without a break', async () => {
        await capture.startCapture('both', null, 'both')
        context.resume = vi.fn(async () => { change('running'); change('suspended') })
        change('suspended')
        await vi.advanceTimersByTimeAsync(9000)
        expect(context.resume.mock.calls.length).toBeLessThan(6)
    })
    it('nothing is started again after the end', async () => {
        await capture.startCapture('both', null, 'both')
        capture.stopCapture()
        change('suspended')
        await vi.advanceTimersByTimeAsync(10_000)
        expect(context.resume).not.toHaveBeenCalled()
    })
    it.each([['has stopped', () => { refuses = true; change('suspended') }], ['only stands still', () => {}]])('nobody judges old sound: it %s', async (what, stop) => {
        let draw
        vi.stubGlobal('requestAnimationFrame', (next) => { draw = next; return 1 })
        await capture.startCapture('both', null, 'both')
        context.currentTime = 5
        draw()
        expect(hears.mock.lastCall[0]).not.toBeNull()
        stop()
        await vi.advanceTimersByTimeAsync(1500)
        draw()
        expect(hears.mock.lastCall[0]).toBeNull()
    })
})
