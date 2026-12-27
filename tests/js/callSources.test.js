import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const env = vi.hoisted(() => ({ capabilities: {}, speech: 'available' }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => app === 'core' ? env.capabilities : fallback }))
vi.mock('../../src/utils/webSpeech.js', () => ({ checkWebSpeechAvailability: async () => env.speech, mapToBcp47: language => language }))

import { findSources } from '../../src/talk/callSources.js'

const config = { transcriptionMode: 'auto', wsUrl: '', provider: 'transformers' }
beforeEach(() => {
    env.capabilities = {}
    env.speech = 'available'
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

    it.each([['transformers', ['transformers']], ['webspeech', ['webspeech', 'transformers']]])(
        'include a language pack that has to be loaded only if the admin prefers it (%s)', async (provider, expected) => {
            env.speech = 'downloadable'
            expect(await findSources('de', { ...config, provider })).toEqual(expected)
        })
})
