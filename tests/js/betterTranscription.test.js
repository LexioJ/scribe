import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const news = vi.hoisted(() => vi.fn())
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({}) }))
const stored = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../src/utils/betterChoice.js', () => ({ storeChoice: stored }))
vi.mock('../../src/utils/tell.js', () => ({ tellNews: news, tellError: vi.fn() }))

import { useBetterTranscription } from '../../src/composables/useBetterTranscription.js'

const RATE = 16000
/** Hears one word for each second, named after it */
const standIn = (name, { loads = async () => {}, hears = async () => {} } = {}) => {
    const own = {
        load: vi.fn(loads),
        hear: vi.fn(async (audio) => {
            await hears(own.hear.mock.calls.length)
            const from = Math.round(audio[0])
            return { chunks: Array.from({ length: Math.floor(audio.length / RATE) }, (_, i) => ({ text: ` ${name}${from + i}`, timestamp: [i + 0.1, i + 0.8] })) }
        }),
        dispose: vi.fn(),
    }
    return own
}
let better, whisper, lose, said, options
const engine = () => useBetterTranscription({ createBetter: (language, { onLost }) => { lose = onLost; better.language = language; return better }, createWhisper: () => whisper })
async function speak(own, from, to) {
    for (let at = from; at < to; at++) {
        own.sendAudio(Float32Array.from({ length: RATE }, (_, i) => at + i / RATE))
        await vi.advanceTimersByTimeAsync(1000)
    }
}
const numbers = () => said.flatMap(text => text.split(' ')).map(word => parseInt(word.replace(/\D/g, '')))
const upTo = (n) => Array.from({ length: n }, (_, i) => i)

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    news.mockClear()
    stored.mockClear()
    better = standIn('b')
    whisper = standIn('w')
    said = []
    options = { language: 'de-AT', onSegment: vi.fn(({ text }) => said.push(text)), onSegments: vi.fn(), onDropped: vi.fn(), onConnectionLost: vi.fn() }
})
afterEach(() => vi.useRealTimers())

describe('the better recognition', () => {
    it('writes what it hears, with a time for every word, and never loads Whisper beside it', async () => {
        const own = engine()
        await own.connect(options)
        expect(better.language).toBe('de')
        expect(own.isConnected.value).toBe(true)
        await speak(own, 0, 30)
        expect(await own.finish()).toBe(true)
        expect(numbers()).toEqual(upTo(30))
        expect(own.segments.value[0]).toMatchObject({ type: 'segment', speaker: 'A', start: 0, words: expect.arrayContaining([{ text: 'b0', start: expect.any(Number), end: 0.8 }]) })
        expect(options.onSegments).toHaveBeenLastCalledWith(own.segments.value)
        expect(whisper.load).not.toHaveBeenCalled()
        expect(news).not.toHaveBeenCalled()
    })

    it('goes on with Whisper if the graphics card goes away, says so once, and loses nothing', async () => {
        const own = engine()
        await own.connect(options)
        await speak(own, 0, 14)
        lose()
        lose()
        await speak(own, 14, 40)
        await own.finish()
        expect(numbers()).toEqual(upTo(40))
        expect(said.join(' ')).toMatch(/^b0.* w39$/)
        expect(better.dispose).toHaveBeenCalled()
        // Something else was busy in the middle of it. The next recording may try again.
        expect(stored).not.toHaveBeenCalled()
        expect(news.mock.calls).toEqual([['The recording goes on. Your computer is busy, so speech recognition is simpler from here on.']])
        expect(options.onConnectionLost).not.toHaveBeenCalled()
        expect(own.isConnected.value).toBe(true)
    })

    it('begins with Whisper if the better one is not fast enough right now', async () => {
        better = standIn('b', { loads: async () => { throw new Error('The second window: no answer') } })
        const own = engine()
        await own.connect(options)
        expect(better.dispose).toHaveBeenCalled()
        expect(news.mock.calls).toEqual([['The more accurate speech recognition could not begin in time. Recordings now use the simpler one, until you try again in your personal settings.']])
        // Otherwise everybody would wait before every recording
        expect(stored.mock.calls).toEqual([[{ is: 'late' }]])
        await speak(own, 0, 20)
        await own.finish()
        expect(said.join(' ')).toMatch(/^w0/)
        expect(numbers()).toEqual(upTo(20))
    })

    it('tells it only when somebody looks at the page: in a video call it lies behind another tab', async () => {
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
        const own = engine()
        await own.connect(options)
        await speak(own, 0, 13)
        lose()
        expect(news).not.toHaveBeenCalled()
        hidden.mockReturnValue(false)
        document.dispatchEvent(new Event('visibilitychange'))
        document.dispatchEvent(new Event('visibilitychange'))
        expect(news).toHaveBeenCalledTimes(1)
        hidden.mockRestore()
    })

    it('fails if neither can be loaded, so that something else can take over', async () => {
        const broken = { loads: async () => { throw new Error('x') } }
        better = standIn('b', broken)
        whisper = standIn('w', broken)
        const own = engine()
        await expect(own.connect(options)).rejects.toThrow('x')
        expect(own.connectionState.value).toBe('failed')
        expect(news).not.toHaveBeenCalled()
    })

    it('tells the recording if both are gone in the middle of it', async () => {
        whisper = standIn('w', { loads: async () => { throw new Error('no memory') } })
        const own = engine()
        await own.connect(options)
        await speak(own, 0, 14)
        lose()
        await speak(own, 14, 20)
        expect(options.onConnectionLost).toHaveBeenCalledTimes(1)
        expect(own.connectionState.value).toBe('failed')
        expect(await own.finish()).toBe(false)
    })

    it('says when a computer is too slow for both', async () => {
        const slowly = () => new Promise(resolve => setTimeout(resolve, 20_000))
        better = standIn('b', { hears: slowly })
        whisper = standIn('w', { hears: slowly })
        const own = engine()
        await own.connect(options)
        await speak(own, 0, 250)
        expect(options.onDropped).toHaveBeenCalled()
    })

    it('stops at once when somebody cancels while it is loading', async () => {
        let loaded
        better = standIn('b', { loads: () => new Promise((resolve) => { loaded = resolve }) })
        const own = engine()
        const connecting = expect(own.connect(options)).rejects.toThrow()
        await vi.advanceTimersByTimeAsync(10)
        own.disconnect()
        loaded()
        await connecting
        expect(better.dispose).toHaveBeenCalled()
        expect(whisper.load).not.toHaveBeenCalled()
        expect(own.connectionState.value).toBe('disconnected')
        expect(news).not.toHaveBeenCalled()
        expect(stored).not.toHaveBeenCalled()
    })
})
