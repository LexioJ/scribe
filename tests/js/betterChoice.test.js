import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/axios', () => ({ default: { get: vi.fn() } }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))

import { isBetterReady, readChoice, storeChoice } from '../../src/utils/betterChoice.js'
import { BETTER_MODEL, WHISPER_MODEL } from '../../src/utils/browserModels.js'
import { callEngines, engineOrder, expectedEngine } from '../../src/utils/engineChoice.js'
import { deleteModel, downloadModel } from '../../src/utils/modelCache.js'

let stores
beforeEach(() => {
    stores = new Map()
    vi.stubGlobal('caches', {
        open: async (name) => {
            if (!stores.has(name)) stores.set(name, new Map())
            const own = stores.get(name)
            return { match: async key => own.get(key)?.clone(), put: async (key, response) => { own.set(key, response) }, delete: async key => own.delete(key) }
        },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(10), { headers: { 'Content-Type': 'application/octet-stream' } })))
})
afterEach(() => vi.unstubAllGlobals())

describe('whether a recording takes the better recognition', () => {
    it('only if it was chosen here, knows the language, and both are in the browser', async () => {
        expect(await isBetterReady('de')).toBe(false)
        await downloadModel(undefined, BETTER_MODEL)
        await storeChoice({ is: 'on' })
        expect(await isBetterReady('de')).toBe(false) // nothing could take over
        await downloadModel(undefined, WHISPER_MODEL)
        expect(await isBetterReady('de')).toBe(true)
        expect(await isBetterReady('de_AT')).toBe(true)
        expect(await isBetterReady('hi')).toBe(false)
        expect(await isBetterReady(undefined)).toBe(false)
        for (const is of ['too-slow', 'late']) {
            await storeChoice({ is })
            expect(await isBetterReady('de')).toBe(false)
        }
        await storeChoice({ is: 'on' })
        await deleteModel(BETTER_MODEL)
        expect(await isBetterReady('de')).toBe(false)
        await storeChoice(null)
        expect(await readChoice()).toBe(null)
    })

    it('a browser that keeps nothing, or does not answer, simply has none', async () => {
        vi.stubGlobal('caches', undefined)
        expect(await isBetterReady('de')).toBe(false)
        vi.stubGlobal('caches', { open: async () => { throw new Error('not allowed') } })
        expect(await isBetterReady('de')).toBe(false)
    })

    it('a download that broke off goes on with the files that are missing', async () => {
        fetch.mockImplementationOnce(async () => new Response('x')).mockImplementationOnce(async () => new Response('', { status: 500 }))
        await expect(downloadModel(undefined, BETTER_MODEL)).rejects.toThrow('HTTP 500')
        fetch.mockClear()
        await downloadModel(undefined, BETTER_MODEL)
        expect(fetch).toHaveBeenCalledTimes(BETTER_MODEL.files.length - 1)
        expect(fetch.mock.calls[0][0]).toContain(encodeURIComponent(BETTER_MODEL.id))
    })
})

describe('the order with the better recognition', () => {
    const order = (chosen, options) => engineOrder(chosen, { hasBetter: true, ...options })
    it.each([
        ['nobody has chosen a server', null, {}, ['transformers', 'webspeech', 'whisperlivekit']],
        ['the administrators prefer the browser', 'webspeech', {}, ['transformers', 'webspeech', 'whisperlivekit']],
        ['they prefer a server, which tells voices apart', 'whisperlivekit', {}, ['whisperlivekit', 'transformers', 'webspeech']],
        ['reading along needs every word at once', null, { readsAlong: true }, ['webspeech', 'transformers', 'whisperlivekit']],
        ['only on this device', 'whisperlivekit', { transcriptionMode: 'offline' }, ['transformers', 'webspeech']],
        ['only on the server', null, { transcriptionMode: 'server' }, ['whisperlivekit']],
    ])('%s', (_, chosen, options, expected) => expect(order(chosen, options)).toEqual(expected))

    it('in calls the captions and the server stay in front', () => {
        const all = { hasCaptions: true, hasServer: true, hasBrowserSpeech: true, hasBetter: true }
        expect(callEngines({ ...all, transcriptionMode: 'auto' })).toEqual(['talk-captions', 'whisperlivekit', 'transformers', 'webspeech'])
        expect(callEngines({ ...all, transcriptionMode: 'offline' })).toEqual(['transformers', 'webspeech'])
        expect(callEngines({ ...all, hasBetter: false, transcriptionMode: 'offline' })).toEqual(['webspeech', 'transformers'])
    })

    it('without it, everything is as before', () => {
        expect(engineOrder(null)).toEqual(['webspeech', 'transformers', 'whisperlivekit'])
        expect(expectedEngine(null, 'auto', ['webspeech', 'transformers'])).toBe('webspeech')
        expect(expectedEngine(null, 'auto', ['webspeech', 'transformers'], true)).toBe('transformers')
    })
})
