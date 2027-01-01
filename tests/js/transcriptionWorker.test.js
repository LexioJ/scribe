import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/** What Whisper answers, one after the other. A function may wait or fail. */
const answers = []
vi.mock('@huggingface/transformers', () => ({
    RawImage: null,
    env: { version: '1', backends: { onnx: { wasm: {} } } },
    pipeline: async () => Object.assign(async () => {
        const answer = answers.shift()
        return typeof answer === 'function' ? answer() : answer
    }, { model: {}, dispose() {} }),
}))
vi.mock('../../src/utils/whisperFrames.js', () => ({ lookOnlyAtWindow() {} }))

const say = (...words) => ({ text: words.map(([text]) => text).join(' '), chunks: words.map(([text, from, to]) => ({ text: ` ${text}`, timestamp: [from, to] })) })
let sent
let listener
const ask = (type, data) => listener({ data: { type, data } })
const texts = () => sent.filter(({ type }) => type === 'segment').map(({ data }) => data.text)
/** Silence, so nothing is recognized a second time */
const window = (start, end, stitchFrom, goesOn) => ({ audio: new Float32Array((end - start) * 16000), startTime: start, stitchFrom, goesOn })

beforeEach(async () => {
    sent = []
    answers.length = 0
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.stubGlobal('postMessage', message => sent.push(message))
    vi.stubGlobal('addEventListener', (type, added) => { if (type === 'message') listener = added })
    vi.resetModules()
    await import('../../src/workers/transcription.worker.js')
    await ask('init', { model: 'Xenova/whisper-base' })
})
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

const FIRST = say(['Es', 9, 9.3], ['bleiben', 9.3, 9.8], ['900', 11.2, 11.9])
describe('the worker', () => {
    it('writes an amount at the joint as the next window hears it', async () => {
        answers.push(FIRST, say(['bleiben', 2.3, 2.8], ['970', 4.2, 5.3], ['Euro.', 5.3, 5.8]))
        await ask('transcribe', window(0, 12, 0, true))
        expect(texts()).toEqual(['Es bleiben'])
        await ask('transcribe', window(7, 14, 12, false))
        expect(texts()).toEqual(['Es bleiben', '970 Euro.'])
    })

    it('tells the page about a window that nobody recognizes, because it is too slow', async () => {
        let goOn
        answers.push(() => new Promise((resolve) => { goOn = () => resolve(FIRST) }), say(['Danke.', 9, 9.4]))
        const work = ask('transcribe', window(0, 12, 0, true))
        await ask('transcribe', window(7, 19, 12, true))
        expect(sent.some(({ type }) => type === 'dropped')).toBe(false)
        await ask('transcribe', window(14, 26, 19, true))
        expect(sent.filter(({ type }) => type === 'dropped')).toHaveLength(1)
        await vi.waitFor(() => expect(goOn).toBeTypeOf('function'))
        goOn()
        await work
    })

    it('has written everything before it says so at the end, also while it is still busy', async () => {
        answers.push(FIRST)
        await ask('transcribe', window(0, 12, 0, true))
        await ask('flush')
        expect(texts()).toEqual(['Es bleiben', '900'])
        expect(sent.at(-1).type).toBe('flushed')

        let goOn
        answers.push(() => new Promise((resolve) => { goOn = () => resolve(FIRST) }))
        const work = ask('transcribe', window(12, 24, 12, true))
        await ask('flush')
        await vi.waitFor(() => expect(goOn).toBeTypeOf('function'))
        expect(sent.at(-1).type).not.toBe('flushed')
        goOn()
        await work
        expect(texts().slice(2)).toEqual(['Es bleiben', '900'])
        expect(sent.at(-1).type).toBe('flushed')
    })

    it('writes what it holds back if the sound behind it never comes, once', async () => {
        answers.push(FIRST)
        await ask('transcribe', window(0, 12, 0, true))
        await ask('release')
        await ask('release')
        await ask('flush')
        expect(texts()).toEqual(['Es bleiben', '900'])
    })

    it('… or if the next window fails, and the page knows it in case the worker breaks', async () => {
        answers.push(FIRST, () => { throw new Error('x') })
        await ask('transcribe', window(0, 12, 0, true))
        expect(sent.filter(({ type }) => type === 'held').at(-1).data).toMatchObject({ text: '900', start: 11.2, end: 12 })
        await ask('transcribe', window(7, 19, 12, true))
        await ask('flush')
        expect(texts()).toEqual(['Es bleiben', '900'])
        expect(sent.filter(({ type }) => type === 'held').at(-1).data).toBe(null)
    })

    it('tells the page the bare words of a window if it puts them together itself', async () => {
        const heard = () => sent.filter(({ type }) => type === 'heard').at(-1).data
        answers.push(FIRST)
        await ask('hear', { audio: new Float32Array(12 * 16000) })
        expect(heard()).toEqual({ chunks: FIRST.chunks, padding: 0 })
        // Nothing of it is held back or written here
        await ask('flush')
        expect(texts()).toEqual([])
        // A word for 12 s of speech: once more, with silence in front
        answers.push(say(['Es', 0, 0.3]), FIRST)
        await ask('hear', { audio: new Float32Array(12 * 16000).fill(0.1) })
        expect(heard()).toEqual({ chunks: FIRST.chunks, padding: 0.5 })
        // Without times it is better than nothing
        answers.push({ text: 'Es bleiben 900' })
        await ask('hear', { audio: new Float32Array(16000) })
        expect(heard()).toEqual({ chunks: [{ text: ' Es bleiben 900', timestamp: [null, null] }], padding: 0 })
        answers.push(() => { throw new Error('x') })
        await ask('hear', { audio: new Float32Array(16000) })
        expect(heard()).toEqual({ error: 'x' })
    })

    it('writes nothing for sounds', async () => {
        answers.push(say(['[Musik]', 10, 11.9]))
        await ask('transcribe', window(0, 12, 0, true))
        await ask('flush')
        expect(texts()).toEqual([])
    })
})
