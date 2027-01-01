import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
const trial = vi.hoisted(() => ({ isRight: true }))
vi.mock('../../src/utils/trialSound.js', () => ({ TRIAL_LANGUAGE: 'de', trialSound: async () => new Float32Array(192000), hearsRight: () => trial.isRight }))

import { createBetterRecognizer, createWhisperRecognizer } from '../../src/utils/recognizers.js'

/** What a worker answers: (message, reply, worker) => void */
let answer
let workers
beforeEach(() => {
    workers = []
    trial.isRight = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    vi.stubGlobal('Worker', class {
        constructor(url) { this.url = url; workers.push(this); answer.starts?.(data => this.onmessage({ data })) }
        postMessage(message) { answer(message, data => setTimeout(() => this.onmessage({ data }), data.after ?? 10), this) }
        terminate() { this.isGone = true }
    })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
const run = async (work) => { const end = work.then(value => ({ value }), error => ({ error: error.message })); await vi.advanceTimersByTimeAsync(130_000); return end }

describe('the better recognizer', () => {
    const chunks = [{ text: ' Ja', timestamp: [0, 1] }]
    const works = (after = 1200) => { answer = ({ id, job }, reply) => reply({ type: 'answer', id, answer: job === 'hear' ? { chunks } : null, after: job === 'hear' ? after : 10 }) }

    it('is only taken if it is fast enough at this moment, and hears the right words', async () => {
        works()
        expect(await run(createBetterRecognizer('de').load())).toEqual({ value: undefined })
        expect(workers[0].url).toMatch(/\/apps\/scribe\/js\/scribe-better\.worker\.mjs/)
        works(7000)
        expect((await run(createBetterRecognizer('de').load())).error).toMatch(/second window/)
        works()
        trial.isRight = false
        expect((await run(createBetterRecognizer('de').load())).error).toMatch(/wrong words/)
    })

    it('the first window may take longer, because the card has to be prepared', async () => {
        let count = 0
        answer = ({ id, job }, reply) => reply({ type: 'answer', id, answer: { chunks }, after: job === 'hear' && count++ === 0 ? 12_000 : 1000 })
        expect(await run(createBetterRecognizer('de').load())).toEqual({ value: undefined })
    })

    it('hears the German trial sound in German, also before a recording in English', async () => {
        const heard = []
        answer = ({ id, job, language }, reply) => { heard.push([job, language]); reply({ type: 'answer', id, answer: { chunks } }) }
        const own = createBetterRecognizer('en')
        await run(own.load())
        await run(own.hear(new Float32Array(10)))
        expect(heard).toEqual([['load', 'en'], ['hear', 'de'], ['hear', 'de'], ['hear', undefined]])
    })

    it.each([
        ['never answers', () => {}],
        ['loads for 15 s and then hangs', ({ id, job }, reply) => { if (job === 'load') reply({ type: 'answer', id, answer: null, after: 15_000 }) }],
        ['hangs in the first window', ({ id, job }, reply) => { if (job === 'load') reply({ type: 'answer', id, answer: null }) }],
    ])('nobody waits longer than twenty seconds for a card that %s', async (_, how) => {
        answer = how
        let end = null
        createBetterRecognizer('de').load().catch((err) => { end = err.message })
        await vi.advanceTimersByTimeAsync(19_000)
        expect(end).toBe(null)
        await vi.advanceTimersByTimeAsync(1500)
        expect(end).toMatch(/no answer/)
    })

    it('passes on what the worker says about a window, or that it could not', async () => {
        works()
        const own = createBetterRecognizer('de')
        await run(own.load())
        expect(await run(own.hear(new Float32Array(10)))).toEqual({ value: { chunks } })
        answer = ({ id }, reply) => reply({ type: 'answer', id, error: 'out of memory' })
        expect(await run(own.hear(new Float32Array(10)))).toEqual({ error: 'out of memory' })
    })

    it('says when the graphics card has gone away, and nobody waits for a worker that is broken or ended', async () => {
        works()
        const onLost = vi.fn()
        const own = createBetterRecognizer('de', { onLost })
        await run(own.load())
        workers[0].onmessage({ data: { type: 'lost', message: 'x' } })
        expect(onLost).toHaveBeenCalledTimes(1)
        answer = () => {}
        const heard = run(own.hear(new Float32Array(10)))
        own.dispose()
        expect((await heard).error).toMatch(/ended/)
        expect(workers[0].isGone).toBe(true)
        const other = createBetterRecognizer('de')
        const loading = run(other.load())
        workers[1].onerror({ message: 'no such file' })
        expect((await loading).error).toBe('no such file')
    })
})

describe('Whisper Base for the same recording', () => {
    it('is loaded as always, and asked for single windows', async () => {
        const asked = []
        answer = (message, reply) => {
            asked.push(message)
            reply(message.type === 'init' ? { type: 'initialized', data: {} } : { type: 'heard', data: { chunks: [], padding: 0.5 } })
        }
        answer.starts = reply => setTimeout(() => reply({ type: 'ready' }), 10)
        const own = createWhisperRecognizer('de')
        expect(await run(own.load())).toEqual({ value: undefined })
        expect(await run(own.hear(new Float32Array(10)))).toEqual({ value: { chunks: [], padding: 0.5 } })
        expect(asked.map(({ type }) => type)).toEqual(['init', 'hear'])
        expect(asked[0].data).toMatchObject({ model: 'Xenova/whisper-base', language: 'de' })
        answer = (message, reply) => reply({ type: 'heard', data: { error: 'x' } })
        expect(await run(own.hear(new Float32Array(10)))).toEqual({ error: 'x' })
    })
})
