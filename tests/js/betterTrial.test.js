import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('../../src/utils/trialSound.js', async original => ({ ...await original(), trialSound: async () => new Float32Array(192000) }))

import { isWorthTrying, mayWork, tryRecognizer } from '../../src/utils/betterTrial.js'
import { hearsRight } from '../../src/utils/trialSound.js'

const RIGHT = 'Heute war es in der Werkstatt recht ruhig, also nehme ich mir jetzt die Zeit und sage das alles in einem durch. Gestern war ich noch einmal unten am Wasser, da war es so ruhig, dass man wirklich jeden Vogel gehört hat.'
const chunksOf = text => text.split(' ').map(word => ({ text: ` ${word}`, timestamp: [0, 1] }))

describe('the trial with the recognizer', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] }))
    afterEach(() => vi.useRealTimers())
    async function attempt({ times, text = RIGHT, start = async () => {} }) {
        let count = 0
        const own = { start, hear: async () => { await new Promise(resolve => setTimeout(resolve, times[Math.min(count++, times.length - 1)])); return { chunks: chunksOf(text) } }, dispose: vi.fn() }
        const end = tryRecognizer(() => own)
        await vi.advanceTimersByTimeAsync(200_000)
        expect(own.dispose).toHaveBeenCalledTimes(1)
        return end
    }
    it.each([
        ['fast', { times: [5000, 1200] }, 'fast'],
        ['only the first window is slow, it prepares the card', { times: [15_000, 3000] }, 'fast'],
        // Otherwise the settings said "Switched on", and no recording ever got it
        ['loading and the first window together take longer than a recording may wait', { times: [12_000, 1500], start: () => new Promise(resolve => setTimeout(resolve, 9000)) }, 'too-slow'],
        ['both are just in time', { times: [10_000, 1500], start: () => new Promise(resolve => setTimeout(resolve, 9000)) }, 'fast'],
        ['one slow one among them', { times: [2000, 1500, 9000, 1500] }, 'fast'],
        ['just fast enough for a recording, but with nothing left for a video call', { times: [5000, 5000] }, 'too-slow'],
        ['it does not answer at all', { times: [1e9] }, 'too-slow'],
        ['fast, but nonsense', { times: [500], text: 'the the und 7 7 7 oh' }, 'failed'],
        ['it does not even start: that says nothing about its speed', { times: [500], start: async () => { throw new Error('no memory') } }, 'failed'],
    ])('%s', async (_, how, expected) => expect(await attempt(how)).toBe(expected))
})

it('a few words may be misheard, but not many', () => {
    expect(hearsRight(chunksOf(RIGHT))).toBe(true)
    expect(hearsRight(chunksOf(RIGHT.replace('Werkstatt', 'Werkstadt').replace('Vogel', 'Fogel')))).toBe(true)
    expect(hearsRight(chunksOf(RIGHT.slice(0, 110)))).toBe(false)
    expect(hearsRight([])).toBe(false)
})

describe('the graphics card', () => {
    beforeEach(() => { WebAssembly.Suspending ??= class {} })
    afterEach(() => vi.unstubAllGlobals())
    const card = ({ info = { vendor: 'apple' }, features = ['shader-f16'], bytes = 2 ** 30, device = async () => { throw new Error('x') } } = {}) =>
        vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/159.0.0.0 Safari/537.36', gpu: { requestAdapter: async () => ({ info, features: new Set(features), limits: { maxStorageBufferBindingSize: bytes }, requestDevice: device }) } })
    it.each([
        ['a real one', {}, true],
        ['Brave tells no name', { info: { vendor: '', architecture: '' } }, true],
        ['only a program that acts as one', { info: { vendor: 'google', architecture: 'swiftshader' } }, false],
        ['… or says so itself', { info: { isFallbackAdapter: true } }, false],
        ['without small numbers', { features: [] }, false],
        ['too little room', { bytes: 2 ** 26 }, false],
    ])('%s', async (_, how, expected) => { card(how); expect(await mayWork()).toBe(expected) })
    it('Firefox can do it by now, but nobody has tried it there', async () => {
        card()
        vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:160.0) Gecko/20100101 Firefox/160.0' })
        expect(await mayWork()).toBe(false)
    })
    it('a browser that cannot run the program', async () => {
        card()
        const { Suspending } = WebAssembly
        delete WebAssembly.Suspending
        expect(await mayWork()).toBe(false)
        WebAssembly.Suspending = Suspending
    })
    it('none at all, or one that gives an error while it calculates', async () => {
        vi.stubGlobal('navigator', { userAgent: '' })
        expect(await mayWork()).toBe(false)
        expect(await isWorthTrying()).toBe(false)
        card()
        expect(await isWorthTrying()).toBe(false)
    })
})
