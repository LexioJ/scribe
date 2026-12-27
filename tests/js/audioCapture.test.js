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
