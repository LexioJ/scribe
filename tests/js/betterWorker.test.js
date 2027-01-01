import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const library = vi.hoisted(() => ({ env: { version: '4', backends: { onnx: { wasm: {}, webgpu: {} } } } }))
vi.mock('transformers-4', () => ({
    env: library.env,
    pipeline: vi.fn(async (...args) => { library.asked = args; await library.loads?.(); return library.recognize }),
}))

let sent
let listener
let kept
const ask = async (job, data = {}) => { await listener({ data: { id: 7, job, ...data } }); return sent.at(-1) }
beforeEach(async () => {
    sent = []
    kept = new Map([['https://huggingface.co/x/config.json', 'mine']])
    Object.assign(library, { loads: null, recognize: vi.fn(async () => ({ text: 'Ja. Gut.', chunks: [{ text: 'Ja.', timestamp: [0, 1] }, { text: ' Gut.', timestamp: [1, 2] }] })) })
    library.env.backends.onnx.webgpu = {}
    vi.stubGlobal('location', { href: 'https://cloud.example.org/apps/scribe/js/scribe-better.worker.mjs?v=1', origin: 'https://cloud.example.org' })
    vi.stubGlobal('caches', { match: async key => kept.has(key) ? new Response(kept.get(key)) : undefined })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('from the server')))
    vi.stubGlobal('postMessage', message => sent.push(message))
    vi.stubGlobal('addEventListener', (type, added) => { listener = added })
    vi.resetModules()
    await import('../../src/workers/better.worker.js')
})
afterEach(() => vi.unstubAllGlobals())

describe('the worker of the better recognition', () => {
    it('takes its program from this server and its model from the browser, and nothing from anywhere else', async () => {
        const real = globalThis.fetch
        expect(await ask('load', { language: 'de' })).toEqual({ type: 'answer', id: 7, answer: null })
        const { env } = library
        expect(env.backends.onnx.wasm.wasmPaths.wasm).toBe('https://cloud.example.org/apps/scribe/js/ort-wasm-simd-threaded.jspi.wasm?v=4')
        expect(library.asked[2]).toMatchObject({ device: 'webgpu', dtype: 'q4f16', revision: expect.stringMatching(/^[0-9a-f]{40}$/) })
        expect(await (await real('https://huggingface.co/x/config.json')).text()).toBe('mine')
        expect((await real('https://huggingface.co/x/none.json')).status).toBe(404)
        await expect(real('https://cdn.jsdelivr.net/x.wasm')).rejects.toThrow('Refused')
        expect(await (await real('ort.mjs')).text()).toBe('from the server')
    })

    it('never changes what the settings page has loaded', async () => {
        await ask('load', { language: 'de' })
        const { customCache, useBrowserCache } = library.env
        expect(useBrowserCache).toBe(false)
        await customCache.put('https://huggingface.co/x/config.json', new Response('other'))
        await customCache.delete('https://huggingface.co/x/config.json')
        expect(await (await customCache.match('https://huggingface.co/x/config.json')).text()).toBe('mine')
    })

    it('says what it hears, each word with a space in front, for the language of the recording', async () => {
        await ask('load', { language: 'en' })
        const audio = new Float32Array(10)
        expect((await ask('hear', { audio })).answer).toEqual({ chunks: [{ text: ' Ja.', timestamp: [0, 1] }, { text: ' Gut.', timestamp: [1, 2] }] })
        expect(library.recognize).toHaveBeenCalledWith(audio, { language: 'en', return_timestamps: 'word' })
        // The trial sound is German, whatever the recording is
        await ask('hear', { audio, language: 'de' })
        expect(library.recognize).toHaveBeenLastCalledWith(audio, { language: 'de', return_timestamps: 'word' })
        await ask('hear', { audio })
        expect(library.recognize).toHaveBeenLastCalledWith(audio, { language: 'en', return_timestamps: 'word' })
        library.recognize = vi.fn(async () => ({ text: ' Ja. ', chunks: [] }))
        await ask('load', { language: 'de' })
        expect((await ask('hear', { audio })).answer).toEqual({ chunks: [{ text: ' Ja.', timestamp: [null, null] }] })
    })

    it('says what went wrong, and when the graphics card is gone', async () => {
        library.loads = async () => { throw new Error('no memory') }
        expect(await ask('load', { language: 'de' })).toEqual({ type: 'answer', id: 7, error: 'no memory' })
        library.loads = null
        let lose
        library.env.backends.onnx.webgpu = { device: Promise.resolve({ lost: new Promise((resolve) => { lose = resolve }) }) }
        await ask('load', { language: 'de' })
        lose({ reason: 'unknown', message: 'driver' })
        await vi.waitFor(() => expect(sent.at(-1)).toEqual({ type: 'lost', message: 'unknown: driver' }))
    })
})
