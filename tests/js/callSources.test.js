import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const env = vi.hoisted(() => ({ capabilities: {}, speech: 'available', model: 'ready' }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => app === 'core' ? env.capabilities : fallback }))
vi.mock('../../src/utils/webSpeech.js', () => ({ hearsTracks: () => env.hearsTracks !== false, checkWebSpeechAvailability: async () => env.speech, installWebSpeechLanguage: vi.fn(), mapToBcp47: language => language }))

vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => env.model }))

import { findSources } from '../../src/talk/callSources.js'

const config = { transcriptionMode: 'auto', wsUrl: '', provider: 'transformers' }
beforeEach(() => {
    env.capabilities = {}
    env.speech = 'available'
    env.model = 'ready'
    const kept = new Map()
    vi.stubGlobal('localStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) })
    vi.stubGlobal('navigator', { userAgentData: {} })
})
afterEach(() => vi.unstubAllGlobals())

describe('sources for a call', () => {
    it('are the captions of Talk, if it announces them', async () => {
        env.capabilities = { spreed: { config: { call: { 'live-transcription': true } } } }
        expect(await findSources('de', { ...config, wsUrl: 'wss://host/asr' })).toEqual(['talk-captions', 'whisperlivekit', 'webspeech', 'transformers'])
    })

    it('are only in the browser if the call is encrypted: no server must hear it', async () => {
        env.capabilities = { spreed: { config: { call: { 'live-transcription': true, 'end-to-end-encryption': true } } } }
        expect(await findSources('de', { ...config, wsUrl: 'wss://host/asr' })).toEqual(['webspeech', 'transformers'])
        expect(await findSources('de', { ...config, wsUrl: 'wss://host/asr', transcriptionMode: 'server' })).toEqual([])
    })

    it('are found in the browser without any server', async () => {
        expect(await findSources('de', config)).toEqual(['webspeech', 'transformers'])
    })

    it('do not include a browser that can only listen to the microphone', async () => {
        vi.stubGlobal('navigator', {}) // not Chromium
        expect(await findSources('de', config)).toEqual(['transformers'])
    })

    it.each([
        // chosen by the administrators, language pack, Whisper → sources
        [null, 'downloadable', 'missing', ['webspeech']],
        [null, 'downloading', 'missing', ['webspeech']],
        [null, 'downloadable', 'ready', ['webspeech', 'transformers']],
        [null, 'available', 'missing', ['webspeech']],
        [null, 'unavailable', 'ready', ['transformers']],
        [null, 'unavailable', 'missing', []],
        [null, 'unavailable', 'unknown', ['transformers']],
        ['webspeech', 'downloadable', 'ready', ['webspeech', 'transformers']],
        // They want Whisper, so nothing is loaded for the browser, unless Whisper is not there
        ['transformers', 'downloadable', 'ready', ['transformers']],
        ['transformers', 'downloadable', 'missing', ['webspeech']],
    ])('chosen %s, language pack %s, Whisper %s: %j', async (provider, speech, model, expected) => {
        Object.assign(env, { speech, model })
        expect(await findSources('de', { ...config, provider })).toEqual(expected)
        expect(await findSources('de', { ...config, provider, transcriptionMode: 'offline' })).toEqual(expected)
        expect(await findSources('de', { ...config, provider, transcriptionMode: 'server' })).toEqual([])
    })

    it('do not begin with a language pack that did not come the last time, if there is something else', async () => {
        env.speech = 'downloadable'
        localStorage.setItem('scribe-language-pack-unanswered', JSON.stringify({ de: Date.now() - 1000 }))
        expect(await findSources('de', { ...config, provider: null })).toEqual(['transformers'])
        env.model = 'missing'
        expect(await findSources('de', { ...config, provider: null })).toEqual(['webspeech'])
    })

    it('nor with one that somebody has refused a few days ago', async () => {
        env.speech = 'downloadable'
        localStorage.setItem('scribe-language-pack-refused', JSON.stringify({ de: Date.now() - 5 * 24 * 3600_000 }))
        expect(await findSources('de', { ...config, provider: null })).toEqual(['transformers'])
        localStorage.setItem('scribe-language-pack-refused', JSON.stringify({ de: Date.now() - 8 * 24 * 3600_000 }))
        expect(await findSources('de', { ...config, provider: null })).toEqual(['webspeech', 'transformers'])
    })
})
