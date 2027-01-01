import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, watch, nextTick } from 'vue'

const env = vi.hoisted(() => ({ state: {}, speech: 'unavailable', others: 'unavailable', model: 'ready', engines: [], install: null }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('../../src/utils/webSpeech.js', () => ({ hearsTracks: () => env.hearsTracks !== false,
    checkWebSpeechAvailability: vi.fn(async language => language === 'de' ? env.speech : env.others),
    installWebSpeechLanguage: vi.fn((language, timeoutMs) => Promise.race([env.install(), new Promise(resolve => setTimeout(() => resolve(false), timeoutMs))])),
    mapToBcp47: (lang) => lang,
}))
const http = vi.hoisted(() => ({ get: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => typeof env.model === 'function' ? env.model() : env.model }))
const fake = (name) => {
    const connectionState = ref('disconnected')
    const engine = {
        name,
        connectionState,
        segments: ref([]),
        connect: async (options) => {
            engine.options = options
            await env.loading[name]
            if (env.broken.includes(name)) throw new Error('not there')
            connectionState.value = 'connected'
        },
        disconnect() { connectionState.value = 'disconnected' },
        pause: vi.fn(),
        resume: vi.fn(),
        finish: vi.fn(async () => env.finishes),
        sendAudio: vi.fn(),
    }
    env.engines.push(engine)
    return engine
}
vi.mock('../../src/composables/useClientSideTranscription.js', () => ({ useClientSideTranscription: () => fake('transformers') }))
vi.mock('../../src/composables/useBetterTranscription.js', () => ({ useBetterTranscription: () => fake('better') }))
vi.mock('../../src/utils/betterChoice.js', () => ({ isBetterReady: async language => env.hasBetter && language === 'de' }))
vi.mock('../../src/composables/engines/WhisperLiveKitAdapter.js', () => ({ useWhisperLiveKitAdapter: wsUrl => Object.assign(fake('whisperlivekit'), { wsUrl }) }))
vi.mock('../../src/composables/engines/WebSpeechAdapter.js', () => ({ useWebSpeechAdapter: config => Object.assign(fake('webspeech'), { config, begin: vi.fn() }) }))

import { useTranscriptionEngine } from '../../src/composables/useTranscriptionEngine.js'
import { askSettings } from '../../src/utils/settingsNow.js'
import { Cancelled } from '../../src/utils/engineProblem.js'
import { forgetPacks, pack, prepareRecognizer } from '../../src/utils/languagePack.js'
import { showError, showInfo } from '@nextcloud/dialogs'
import { checkWebSpeechAvailability, installWebSpeechLanguage } from '../../src/utils/webSpeech.js'

/** Chrome loads its pack without a question */
const beChrome = () => Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Google Chrome', version: '159' }] } })
const beFirefox = () => {
    delete navigator.userAgentData
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0')
}
const beBrave = () => Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Brave', version: '159' }, { brand: 'Chromium', version: '159' }] } })
afterEach(() => { delete navigator.userAgentData })

beforeEach(() => {
    forgetPacks()
    beChrome()
    env.speech = env.others = 'unavailable'
    env.model = 'ready'
    env.install = async () => { env.speech = 'available'; return true }
    env.state = { provider: 'webspeech', wsUrl: '', language: 'de' }
    const kept = new Map()
    vi.stubGlobal('localStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) })
    vi.clearAllMocks()
    env.engines = []
    env.broken = []
    env.loading = {}
    env.hasBetter = false
    env.hearsTracks = true
    env.finishes = undefined
})

describe('engine selection', () => {
    it('falls back when browser speech is not available, e.g. in Firefox', async () => {
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(engine.activeProvider.value).toBe('transformers')
        expect(engine.isFallbackActive.value).toBe(true)
    })

    it('updates the connection state even if it was read before connecting', async () => {
        const engine = useTranscriptionEngine()
        expect(engine.connectionState.value).toBe('disconnected')
        await engine.connect({})
        expect(engine.connectionState.value).toBe('connected')
    })

    it('takes the better recognition if somebody has chosen it, but not to read along and not in another language', async () => {
        Object.assign(env, { hasBetter: true, speech: 'available' })
        const taken = async (options) => { env.engines = []; await useTranscriptionEngine().connect(options); return env.engines.map(({ name }) => name) }
        expect(await taken({ language: 'de' })).toEqual(['better'])
        expect(await taken({ language: 'de', source: 'tab' })).toEqual(['better'])
        expect(await taken({ language: 'de', readsAlong: true })).toEqual(['webspeech'])
        env.others = 'available'
        expect(await taken({ language: 'fr' })).toEqual(['webspeech'])
        env.others = 'unavailable'
        expect(await taken({ language: 'fr' })).toEqual(['transformers'])
        // Something else takes over if neither it nor Whisper can be loaded
        env.broken = ['better']
        expect(await taken({ language: 'de' })).toEqual(['better', 'webspeech'])
    })

    it('takes Whisper if a server goes away in the middle: it is there earlier, and what is said meanwhile is lost', async () => {
        Object.assign(env, { hasBetter: true })
        env.state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de' }
        const engine = useTranscriptionEngine()
        await engine.connect({ language: 'de' })
        env.engines[0].connectionState.value = 'reconnecting'
        env.engines[0].options.onConnectionLost()
        await vi.waitFor(() => expect(env.engines.map(({ name }) => name)).toEqual(['whisperlivekit', 'transformers']))
        // … and the one of the browser goes before Whisper then, as for everybody else
        Object.assign(env, { speech: 'available', engines: [] })
        const other = useTranscriptionEngine()
        await other.connect({ language: 'de' })
        env.engines[0].connectionState.value = 'reconnecting'
        env.engines[0].options.onConnectionLost()
        await vi.waitFor(() => expect(env.engines.map(({ name }) => name)).toEqual(['whisperlivekit', 'webspeech']))
    })

    it('for a tab, the recognizer of the browser waits for the sound, and never listens to the microphone', async () => {
        env.speech = 'available'
        const engine = useTranscriptionEngine()
        let sound = null
        await engine.connect({ language: 'de', source: 'tab', getSound: () => sound })
        const [own] = env.engines
        expect([own.name, own.config.getTrack()]).toEqual(['webspeech', null])
        sound = { getAudioTracks: () => ['the tab'] }
        engine.begin()
        expect([own.begin.mock.calls.length, own.config.getTrack()]).toEqual([1, 'the tab'])
        await useTranscriptionEngine().connect({ language: 'de' })
        expect(env.engines[1].config.getTrack).toBeUndefined()
    })

    it('if it gives up in the middle, Whisper goes on with the sound of the tab', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        env.speech = 'available'
        const engine = useTranscriptionEngine()
        await engine.connect({ language: 'de', source: 'tab', getSound: () => null })
        env.engines[0].connectionState.value = 'failed'
        await env.engines[0].options.onConnectionLost()
        expect(engine.activeProvider.value).toBe('transformers')
    })

    it('reports what the user is waiting for', async () => {
        env.speech = 'downloadable'
        const engine = useTranscriptionEngine()
        const steps = []
        watch(engine.connectStep, step => steps.push(step), { flush: 'sync' })
        await engine.connect({})
        await nextTick()
        expect(steps).toEqual(['preparing', 'language-pack', 'microphone', 'ready'])
    })

    it('takes another engine if the language pack does not arrive', async () => {
        env.speech = 'downloadable'
        env.install = async () => false
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(engine.activeProvider.value).toBe('transformers')
    })

    it('uses only the server when the user asked for it', async () => {
        env.speech = 'available'
        env.state = { provider: 'webspeech', wsUrl: 'ws://host/asr', transcriptionMode: 'server', language: 'de' }
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(engine.activeProvider.value).toBe('whisperlivekit')
    })

    it('never uses the server in offline mode', async () => {
        env.state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', transcriptionMode: 'offline', language: 'de' }
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(engine.activeProvider.value).toBe('transformers')
    })
})

/** After a long wait somebody has to press the button, see lateStart.js */
async function press(engine, connecting) {
    expect(engine.connectStep.value).toBe('confirm')
    engine.startNow()
    await vi.advanceTimersByTimeAsync(100)
    return connecting
}

describe('which one is used, or why there is none', () => {
    const NEVER = () => new Promise(() => {})
    const REFUSED = async () => false
    const LOADS = async () => { env.speech = 'available'; return true }
    const TAB = { source: 'tab' }
    afterEach(() => vi.useRealTimers())

    // chosen by the administrators | recognizer of the browser | its language pack | Whisper | what else → engine or problem
    it.each([
        // A new server: nobody has chosen, and Whisper is not loaded
        [null, 'available', null, 'missing', {}, 'webspeech'],
        [null, 'downloadable', LOADS, 'missing', {}, 'webspeech'],
        [null, 'downloading', LOADS, 'missing', {}, 'webspeech'],
        [null, 'downloadable', REFUSED, 'missing', {}, 'no-pack'],
        [null, 'downloadable', NEVER, 'missing', {}, 'pack-late'],
        [null, 'unavailable', null, 'missing', {}, 'no-recognizer'],
        [null, 'unavailable', null, 'missing', { others: 'available' }, 'no-language'],
        [null, 'available', null, 'missing', TAB, 'webspeech'],
        [null, 'downloadable', LOADS, 'missing', TAB, 'webspeech'],
        [null, 'downloadable', REFUSED, 'missing', TAB, 'no-pack'],
        // It would open the microphone instead
        [null, 'available', null, 'missing', { ...TAB, hearsTracks: false }, 'no-model'],
        [null, 'available', null, 'ready', { ...TAB, hearsTracks: false }, 'transformers'],
        [null, 'available', null, 'missing', { hearsTracks: false }, 'webspeech'],
        [null, 'downloadable', REFUSED, 'offline', {}, 'offline'],
        [null, 'unavailable', null, 'offline', {}, 'offline'],
        // Whisper is loaded
        [null, 'available', null, 'ready', {}, 'webspeech'],
        [null, 'downloadable', LOADS, 'ready', {}, 'webspeech'],
        [null, 'downloadable', REFUSED, 'ready', {}, 'transformers'],
        [null, 'downloadable', NEVER, 'ready', {}, 'transformers'],
        [null, 'unavailable', null, 'ready', {}, 'transformers'],
        [null, 'available', null, 'ready', TAB, 'webspeech'],
        ['transformers', 'available', null, 'ready', TAB, 'transformers'],
        [null, 'unavailable', null, 'unknown', {}, 'transformers'],
        // Somebody has chosen: that comes first, and what comes next gets its language pack as well
        ['transformers', 'available', null, 'ready', {}, 'transformers'],
        ['transformers', 'downloadable', LOADS, 'ready', {}, 'transformers'],
        ['transformers', 'available', null, 'missing', {}, 'webspeech'],
        ['transformers', 'downloadable', LOADS, 'missing', {}, 'webspeech'],
        ['transformers', 'downloadable', REFUSED, 'missing', {}, 'no-pack'],
        ['webspeech', 'downloadable', LOADS, 'ready', {}, 'webspeech'],
        ['webspeech', 'unavailable', null, 'missing', {}, 'no-recognizer'],
        ['whisperlivekit', 'available', null, 'missing', { wsUrl: 'ws://host/asr' }, 'whisperlivekit'],
        ['whisperlivekit', 'downloadable', LOADS, 'missing', { wsUrl: 'ws://host/asr', broken: ['whisperlivekit'] }, 'webspeech'],
        ['whisperlivekit', 'unavailable', null, 'missing', { wsUrl: 'ws://host/asr', broken: ['whisperlivekit'] }, 'server-failed'],
        // Nobody has chosen, but there is a server
        [null, 'unavailable', null, 'missing', { wsUrl: 'ws://host/asr' }, 'whisperlivekit'],
        // What the user allows
        [null, 'downloadable', LOADS, 'missing', { transcriptionMode: 'offline' }, 'webspeech'],
        ['whisperlivekit', 'unavailable', null, 'missing', { transcriptionMode: 'offline', wsUrl: 'ws://host/asr' }, 'no-recognizer'],
        [null, 'available', null, 'ready', { transcriptionMode: 'server' }, 'no-server'],
        [null, 'available', null, 'ready', { transcriptionMode: 'server', wsUrl: 'ws://host/asr', broken: ['whisperlivekit'] }, 'server-away'],
        // It is there, but does not begin
        [null, 'unavailable', null, 'ready', { broken: ['transformers'] }, 'engine'],
        [null, 'available', null, 'missing', { broken: ['webspeech'] }, 'engine'],
    ])('chosen: %s, recognizer: %s, %o, Whisper: %s, %j → %s', async (provider, speech, install, model, { source, broken = [], others = 'unavailable', hearsTracks = true, ...state }, expected) => {
        vi.useFakeTimers()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        Object.assign(env, { speech, model, broken, others, hearsTracks, install: install ?? (() => { throw new Error('Nothing to load') }), state: { wsUrl: '', language: 'de', ...state, provider } })
        const engine = useTranscriptionEngine()
        const connecting = engine.connect({ source }).then(() => engine.activeProvider.value, err => err.problem)
        await vi.advanceTimersByTimeAsync(60_000)
        engine.startNow()
        expect(await connecting).toBe(expected)
        // The page says it, and only once nothing works
        expect(showError).not.toHaveBeenCalled()
        // What was never there is no news
        if (!broken.length) expect(showInfo).not.toHaveBeenCalled()
    })

    it('asks the browser for its language pack right after the click, not after the server has answered', async () => {
        Object.assign(env, { speech: 'downloadable', model: new Promise(() => {}), state: { provider: null, language: 'de' } })
        await useTranscriptionEngine().connect({})
        expect(installWebSpeechLanguage).toHaveBeenCalledOnce()
    })

    it('says what it is waiting for, and after a while that it is still on its way', async () => {
        vi.useFakeTimers()
        Object.assign(env, { speech: 'downloadable', model: 'missing', install: NEVER, state: { provider: null, language: 'de' } })
        const engine = useTranscriptionEngine()
        const connecting = engine.connect({}).catch(() => {})
        await vi.advanceTimersByTimeAsync(100)
        expect(engine.connectStep.value).toBe('language-pack')
        await vi.advanceTimersByTimeAsync(10_000)
        expect(engine.connectStep.value).toBe('language-pack-slow')
        await vi.advanceTimersByTimeAsync(60_000)
        await connecting
        expect(engine.connectStep.value).toBe('idle')
    })

    it.each([['the language pack', { speech: 'downloadable', model: 'missing', install: NEVER }], ['Whisper', { model: 'ready', loading: { transformers: new Promise(() => {}) } }]])('can be cancelled while %s is loading, and nothing begins later', async (what, values) => {
        Object.assign(env, { state: { provider: null, language: 'de' }, ...values })
        const engine = useTranscriptionEngine()
        const connecting = engine.connect({})
        await new Promise(resolve => setTimeout(resolve, 20))
        engine.cancel()
        await expect(connecting).rejects.toBeInstanceOf(Cancelled)
        expect(engine.connectStep.value).toBe('idle')
        expect(engine.isConnected.value).toBe(false)
        expect(env.engines.every(({ connectionState }) => connectionState.value === 'disconnected')).toBe(true)
    })

    it('a pack that is still loading is not called one that could not be loaded', async () => {
        vi.useFakeTimers()
        // 110 MB with 11 Mbit/s
        const slowly = () => { env.speech = 'downloading'; return new Promise(resolve => setTimeout(() => { env.speech = 'available'; resolve(true) }, 80_000)) }
        Object.assign(env, { speech: 'downloadable', model: 'missing', install: slowly, state: { provider: null, language: 'de' } })
        const engine = useTranscriptionEngine()
        const connecting = engine.connect({}).then(() => engine.activeProvider.value, err => err.problem)
        await vi.advanceTimersByTimeAsync(100_000)
        expect(await press(engine, connecting)).toBe('webspeech')
    })

    it('a server that has just failed is nothing else that could take over: the pack gets all its time', async () => {
        vi.useFakeTimers()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const in30Seconds = () => new Promise(resolve => setTimeout(() => { env.speech = 'available'; resolve(true) }, 30_000))
        Object.assign(env, { speech: 'downloadable', model: 'missing', install: in30Seconds, broken: ['whisperlivekit'], state: { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de' } })
        const engine = useTranscriptionEngine()
        const connecting = engine.connect({}).then(() => engine.activeProvider.value, err => err.problem)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(await press(engine, connecting)).toBe('webspeech')
    })

    it('nobody reads that a tab needs Whisper if the server of the organization is only away for a moment', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        Object.assign(env, { speech: 'available', hearsTracks: false, model: 'missing', broken: ['whisperlivekit'], state: { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de' } })
        const problem = await useTranscriptionEngine().connect(TAB).catch(err => err.problem)
        expect(problem).toBe('server-failed')
    })

    describe('with a slow line', () => {
        /** Chrome says that it is loading */
        const slowly = seconds => () => { env.speech = 'downloading'; return new Promise(resolve => setTimeout(() => { env.speech = 'available'; resolve(true) }, seconds * 1000)) }
        const begin = (values) => {
            vi.useFakeTimers()
            Object.assign(env, { speech: 'downloadable', model: 'missing', install: slowly(600), state: { provider: null, language: 'de' }, ...values })
            const engine = useTranscriptionEngine()
            return { engine, connecting: engine.connect({}).then(() => engine.activeProvider.value, err => err.problem ?? err.constructor.name) }
        }

        it('it waits ten minutes, says so, and nobody asks the browser twice', async () => {
            const { engine, connecting } = begin()
            await vi.advanceTimersByTimeAsync(50_000)
            expect(engine.connectStep.value).toBe('language-pack-long')
            expect(engine.other.value).toBeNull()
            await vi.advanceTimersByTimeAsync(560_000)
            expect(await press(engine, connecting)).toBe('webspeech')
            expect(installWebSpeechLanguage).toHaveBeenCalledOnce()
        })

        it('it also waits for the largest pack with 1 Mbit/s: 147 MB, and what a new Chrome loads beside it, in 25 minutes', async () => {
            const { engine, connecting } = begin({ install: slowly(1500) })
            await vi.advanceTimersByTimeAsync(1490_000)
            expect(engine.connectStep.value).toBe('language-pack-long')
            await vi.advanceTimersByTimeAsync(15_000)
            expect(await press(engine, connecting)).toBe('webspeech')
        })

        it('and people can still cancel after twenty minutes', async () => {
            const { engine, connecting } = begin({ install: slowly(1500) })
            await vi.advanceTimersByTimeAsync(1200_000)
            engine.cancel()
            expect(await connecting).toBe('Cancelled')
            await vi.advanceTimersByTimeAsync(400_000)
            expect(pack.value).toMatchObject({ state: 'ready', isAwaited: true })
            expect(engine.connectStep.value).toBe('idle')
            expect(env.engines.every(({ connectionState }) => connectionState.value === 'disconnected')).toBe(true)
        })

        it('counts what is there, also if install() refuses or never answers', async () => {
            for (const answer of [async () => { env.speech = 'downloading'; return false }, () => { env.speech = 'downloading'; return NEVER() }]) {
                forgetPacks()
                const { engine, connecting } = begin({ install: answer })
                await vi.advanceTimersByTimeAsync(100_000)
                env.speech = 'available'
                await vi.advanceTimersByTimeAsync(5000)
                expect(await press(engine, connecting)).toBe('webspeech')
            }
        })

        it('it does not wait for ever, and does not say then that it has failed', async () => {
            const { connecting } = begin({ install: slowly(3000) })
            await vi.advanceTimersByTimeAsync(31 * 60_000)
            expect(await connecting).toBe('pack-late')
            expect(pack.value).toMatchObject({ state: 'loading', isAwaited: true })
        })

        it('whoever cancels gets to know when it is there, and the next try goes on with the same download', async () => {
            const { engine, connecting } = begin()
            await vi.advanceTimersByTimeAsync(60_000)
            engine.cancel()
            expect(await connecting).toBe('Cancelled')
            expect(pack.value).toMatchObject({ language: 'de', state: 'loading', isAwaited: true })
            const next = useTranscriptionEngine()
            const again = next.connect({})
            await vi.advanceTimersByTimeAsync(545_000)
            await press(next, again)
            expect(installWebSpeechLanguage).toHaveBeenCalledOnce()
        })

        it('… also if nobody tries again', async () => {
            const { engine, connecting } = begin()
            await vi.advanceTimersByTimeAsync(5000)
            engine.cancel()
            await connecting
            await vi.advanceTimersByTimeAsync(600_000)
            expect(pack.value).toMatchObject({ state: 'ready', isAwaited: true })
            // Once it is used, there is nothing to tell any more
            await useTranscriptionEngine().connect({})
            expect(pack.value).toBeNull()
        })

        it('a browser that did not even begin is asked again with the next click', async () => {
            // The first time the click was too long ago, or the network was gone: no answer, and nothing is loading
            const { connecting } = begin({ install: NEVER })
            await vi.advanceTimersByTimeAsync(50_000)
            expect(await connecting).toBe('pack-late')
            env.install = async () => { env.speech = 'available'; return true }
            const again = useTranscriptionEngine().connect({}).then(() => 'works', err => err.problem)
            await vi.advanceTimersByTimeAsync(50_000)
            expect(await again).toBe('works')
        })

        it('nothing is loaded and no step comes back after somebody has cancelled', async () => {
            vi.useFakeTimers()
            const answer = new Promise(resolve => setTimeout(() => resolve('downloadable'), 3000)) // see STATUS_TIMEOUT_MS
            Object.assign(env, { speech: answer, model: 'missing', install: NEVER, state: { provider: null, language: 'de' } })
            const engine = useTranscriptionEngine()
            const connecting = engine.connect({}).catch(err => err.constructor.name)
            await vi.advanceTimersByTimeAsync(1000)
            engine.cancel()
            expect(await connecting).toBe('Cancelled')
            await vi.advanceTimersByTimeAsync(15_000)
            expect(engine.connectStep.value).toBe('idle')
            expect(installWebSpeechLanguage).not.toHaveBeenCalled()
        })

        it('the microphone does not begin by itself after ten minutes, while nobody looks at the page', async () => {
            const { connecting } = begin()
            const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
            const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
            connecting.catch(() => {})
            await vi.advanceTimersByTimeAsync(610_000)
            hidden.mockRestore()
            seen.mockRestore()
            expect(env.engines).toHaveLength(0)
        })

        it.each([
            // the pack needs, out of sight between → asks first
            [10, null, false],
            [18, null, false],
            [30, null, true],
            [10, [3, 6], true],
        ])('the pack is there after %i s, out of sight: %j → a button first: %s', async (seconds, away, asks) => {
            const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
            const { engine, connecting } = begin({ install: slowly(seconds) })
            if (away) {
                await vi.advanceTimersByTimeAsync(away[0] * 1000)
                hidden.mockReturnValue(true)
                document.dispatchEvent(new Event('visibilitychange'))
                await vi.advanceTimersByTimeAsync((away[1] - away[0]) * 1000)
                hidden.mockReturnValue(false)
                document.dispatchEvent(new Event('visibilitychange'))
            }
            await vi.advanceTimersByTimeAsync(40_000)
            hidden.mockRestore()
            expect(env.engines).toHaveLength(asks ? 0 : 1)
            expect(asks ? await press(engine, connecting) : await connecting).toBe('webspeech')
        })

        it('Whisper that loads for a minute does not begin by itself either, and can be cancelled then', async () => {
            const { engine, connecting } = begin({ speech: 'unavailable', model: 'ready' })
            env.loading = { transformers: new Promise(resolve => setTimeout(resolve, 50_000)) }
            await vi.advanceTimersByTimeAsync(60_000)
            expect(engine.connectStep.value).toBe('confirm')
            engine.cancel()
            expect(await connecting).toBe('Cancelled')
            expect(env.engines[0].connectionState.value).toBe('disconnected')
        })

        it('a server that answers only after a while does not begin by itself either', async () => {
            const { engine, connecting } = begin({ speech: 'unavailable', state: { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de' } })
            env.loading = { whisperlivekit: new Promise(resolve => setTimeout(resolve, 60_000)) }
            await vi.advanceTimersByTimeAsync(61_000)
            // It does not listen as soon as it is connected: the microphone begins after connect()
            expect(engine.connectStep.value).toBe('confirm')
            expect(await press(engine, connecting)).toBe('whisperlivekit')
        })

        it('if Whisper breaks while the button is waiting, nothing else begins to listen', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {})
            const { engine, connecting } = begin({ speech: 'available', model: 'ready', state: { provider: 'transformers', language: 'de' } })
            env.loading = { transformers: new Promise(resolve => setTimeout(resolve, 50_000)) }
            await vi.advanceTimersByTimeAsync(51_000)
            expect(engine.connectStep.value).toBe('confirm')
            env.engines[0].connectionState.value = 'failed'
            env.engines[0].options.onConnectionLost()
            await vi.advanceTimersByTimeAsync(1000)
            const listening = env.engines.filter(({ name, connectionState }) => name === 'webspeech' && connectionState.value === 'connected')
            engine.cancel()
            await connecting
            expect(listening).toHaveLength(0)
        })

        it('… and with the click the next one begins', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {})
            const { engine, connecting } = begin({ speech: 'available', model: 'ready', state: { provider: 'transformers', language: 'de' } })
            env.loading = { transformers: new Promise(resolve => setTimeout(resolve, 50_000)) }
            await vi.advanceTimersByTimeAsync(51_000)
            env.engines[0].options.onConnectionLost()
            await vi.advanceTimersByTimeAsync(100)
            expect(await press(engine, connecting)).toBe('webspeech')
            expect(env.engines.map(({ name, connectionState }) => [name, connectionState.value])).toEqual([['transformers', 'disconnected'], ['webspeech', 'connected']])
        })

        it('a click is asked for at once if what comes next needs a fresh one', async () => {
            vi.useFakeTimers()
            Object.assign(env, { model: 'ready', state: { provider: null, language: 'de' } })
            const engine = useTranscriptionEngine()
            const connecting = engine.connect({ source: 'tab', needsClick: () => true }).then(() => engine.activeProvider.value)
            await vi.advanceTimersByTimeAsync(100)
            expect(await press(engine, connecting)).toBe('transformers')
        })

        it('whoever goes on with Whisper has just pressed a button', async () => {
            const { engine, connecting } = begin({ model: 'ready' })
            env.loading = { transformers: new Promise(resolve => setTimeout(resolve, 25_000)) }
            await vi.advanceTimersByTimeAsync(15_000)
            engine.useOther()
            await vi.advanceTimersByTimeAsync(12_000)
            expect(await connecting).toBe('transformers')
        })

        it('one click on what is ready in the very moment the pack arrives: one engine', async () => {
            const { engine, connecting } = begin({ model: 'ready', install: slowly(10) })
            await vi.advanceTimersByTimeAsync(9999)
            env.speech = 'available'
            engine.useOther()
            await vi.advanceTimersByTimeAsync(60_000)
            await connecting
            expect(env.engines.filter(({ connectionState }) => connectionState.value === 'connected')).toHaveLength(1)
        })

        it('what is ready is offered at once, and one click goes on with it', async () => {
            const { engine, connecting } = begin({ model: 'ready' })
            await vi.advanceTimersByTimeAsync(100)
            expect(engine.other.value).toBe('transformers')
            engine.useOther()
            await vi.advanceTimersByTimeAsync(100)
            expect(await connecting).toBe('transformers')
            expect(engine.other.value).toBeNull()
            // Nobody has to read about the pack: everything works
            expect(pack.value.isAwaited).toBe(false)
        })

        it('if what was offered does not work either, it goes on waiting for the pack', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {})
            const { engine, connecting } = begin({ install: slowly(120), broken: ['whisperlivekit'], state: { provider: null, wsUrl: 'ws://host/asr', language: 'de' } })
            await vi.advanceTimersByTimeAsync(100)
            expect(engine.other.value).toBe('whisperlivekit')
            engine.useOther()
            await vi.advanceTimersByTimeAsync(1000)
            expect(engine.connectStep.value).toBe('language-pack')
            expect(engine.other.value).toBeNull()
            await vi.advanceTimersByTimeAsync(125_000)
            expect(await press(engine, connecting)).toBe('webspeech')
        })
    })

    describe('a browser that asks before it loads its pack', () => {
        const ASKS = /^Your browser may ask whether it may load its own speech recognition/
        const HERE = 'The speech recognition of your browser is there now. The text appears while you speak.'
        const news = () => showInfo.mock.calls.map(([message]) => message).filter(message => ASKS.test(message) || message === HERE)
        /** @returns {[string, number, string[]]} which one, or why none; after how many seconds; and what people were told */
        const start = async (values = {}, longest = 60_000) => {
            Object.assign(env, { speech: 'downloadable', install: NEVER, state: { provider: null, language: 'de' } }, values)
            showInfo.mockClear()
            const engine = useTranscriptionEngine()
            const steps = []
            const stop = watch(engine.connectStep, (step) => { steps.push(step); if (step === 'confirm') queueMicrotask(engine.startNow) }, { flush: 'sync' })
            const begun = Date.now()
            const connecting = engine.connect({}).then(() => engine.activeProvider.value, err => err.problem).then(is => [is, Math.round((Date.now() - begun) / 1000), news()])
            await vi.advanceTimersByTimeAsync(longest)
            stop()
            start.steps = steps
            engine.disconnect()
            return connecting
        }
        beforeEach(() => { vi.useFakeTimers() })
        afterEach(() => vi.restoreAllMocks())

        describe.each([['Firefox', beFirefox], ['Brave', beBrave]])('%s', (name, be) => {
            beforeEach(be)
            it('nobody waits for the answer: the recording begins at once with what is ready, and one message says why the text is late', async () => {
                expect(await start()).toEqual(['transformers', 0, [expect.stringMatching(/the text comes a few seconds later.*If you allow it/)]])
                expect(start.steps.filter(step => step.startsWith('language-pack'))).toEqual([])
                expect(installWebSpeechLanguage).toHaveBeenCalledOnce()
                expect(news().join()).not.toContain('Whisper')
                // Three sentences, while Firefox asks two questions: after 7 s nobody has read them
                expect(showInfo.mock.lastCall[1]).toEqual({ timeout: 20_000 })
            })
            it('asks in the same click, before anything else is waited for', async () => {
                Object.assign(env, { speech: 'downloadable', install: NEVER, state: { provider: null, language: 'de' }, loading: { transformers: NEVER() } })
                useTranscriptionEngine().connect({}).catch(() => {})
                await vi.advanceTimersByTimeAsync(0)
                expect(installWebSpeechLanguage).toHaveBeenCalledOnce()
            })
            it('with a server the text is not late', async () => {
                const [, , [message]] = await start({ model: 'missing', state: { provider: null, language: 'de', wsUrl: 'wss://whisper.example.org/asr' } })
                expect(message).toMatch(/This recording does not wait for it\. If you allow it, later recordings use it\.$/)
            })
            it('is not asked again for a day if nobody has answered', async () => {
                await start()
                forgetPacks() // the page was loaded anew
                await vi.advanceTimersByTimeAsync(20 * 3600_000)
                expect(await start()).toEqual(['transformers', 0, []])
                expect(installWebSpeechLanguage).toHaveBeenCalledOnce()
                await vi.advanceTimersByTimeAsync(5 * 3600_000)
                await start()
                expect(installWebSpeechLanguage).toHaveBeenCalledTimes(2)
            })
            it('after a “no” not for a week, and nobody is told what they have just answered', async () => {
                expect(await start({ install: async () => false })).toEqual(['transformers', 0, []])
                forgetPacks()
                await vi.advanceTimersByTimeAsync(6 * 24 * 3600_000)
                await start()
                expect(installWebSpeechLanguage).toHaveBeenCalledOnce()
                await vi.advanceTimersByTimeAsync(2 * 24 * 3600_000)
                await start()
                expect(installWebSpeechLanguage).toHaveBeenCalledTimes(2)
            })
            describe('only a person says no', () => {
                const online = is => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(is)
                const asksAgain = async () => {
                    forgetPacks()
                    installWebSpeechLanguage.mockClear()
                    online(true)
                    expect((await start())[0]).toBe('transformers')
                    return installWebSpeechLanguage.mock.calls.length === 1
                }
                it('the click was too old, so the browser has refused and asked nobody: the next recording asks', async () => {
                    expect(await start({ install: async () => null })).toEqual(['transformers', 0, []])
                    expect(await asksAgain()).toBe(true)
                })
                it('… also if that comes later than the other recognizer', async () => {
                    await start({ install: () => new Promise(resolve => setTimeout(() => resolve(null), 5000)) })
                    expect(await asksAgain()).toBe(true)
                })
                it('asked beside a recording, without a click', async () => {
                    Object.assign(env, { speech: 'downloadable', install: async () => null })
                    expect(await prepareRecognizer('de', { canWait: false, hasOther: true })).toBe('pack-late')
                    await vi.advanceTimersByTimeAsync(5000)
                    expect(await asksAgain()).toBe(true)
                })
                it('somebody has said yes, and the connection breaks after four minutes', async () => {
                    const install = () => new Promise(resolve => setTimeout(() => { online(false); resolve(false) }, 4 * 60_000))
                    await start({ install }, 5 * 60_000)
                    expect(await asksAgain()).toBe(true)
                })
                it('a real no still counts', async () => {
                    online(true)
                    await start({ install: () => new Promise(resolve => setTimeout(() => resolve(false), 3000)) })
                    expect(await asksAgain()).toBe(false)
                })
            })
            it('the message goes as soon as somebody has said no', async () => {
                const hideToast = vi.fn()
                showInfo.mockReturnValue({ hideToast })
                await start({ install: () => new Promise(resolve => setTimeout(() => resolve(false), 3000)) }, 2900)
                expect(news()).toHaveLength(1)
                expect(hideToast).not.toHaveBeenCalled()
                await vi.advanceTimersByTimeAsync(200)
                expect(hideToast).toHaveBeenCalledOnce()
                showInfo.mockReset()
            })
            it('… but it is, if there is nothing else', async () => {
                await start({ install: async () => false })
                forgetPacks()
                expect((await start({ model: 'missing', install: async () => false }))[0]).toBe('no-pack')
                expect(installWebSpeechLanguage).toHaveBeenCalledTimes(2)
            })
            it('the first recording with the pack says so, and only that one', async () => {
                await start()
                expect(await start({ speech: 'available' })).toEqual(['webspeech', 0, [HERE]])
                expect(await start({ speech: 'available' })).toEqual(['webspeech', 0, []])
            })
            it('without anything else it waits as patiently as Chrome, for half an hour', async () => {
                let answer
                const install = () => new Promise((resolve) => { answer = () => { env.speech = 'available'; resolve(true) } })
                setTimeout(() => answer(), 20 * 60_000)
                const [provider, seconds] = await start({ model: 'missing', install }, 21 * 60_000)
                expect([provider, seconds]).toEqual(['webspeech', 1200])
                expect(start.steps).toContain('confirm') // nothing begins by itself after so long
                forgetPacks()
                localStorage.setItem('scribe-language-pack-unanswered', '{}')
                expect((await start({ model: 'missing' }, 40 * 60_000)).slice(0, 2)).toEqual(['pack-late', 1800])
            })
        })
        describe.each([['Firefox', beFirefox], ['Brave', beBrave]])('%s, and the server does not say whether it has Whisper', (name, be) => {
            beforeEach(be)
            it.each(['unknown', 'offline'])('%s: half an hour is only for whoever has certainly nothing else. Whisper is tried after 45 s, as before', async (model) => {
                const [provider, seconds] = await start({ model }, 40 * 60_000)
                expect([provider, seconds]).toEqual([model === 'unknown' ? 'transformers' : 'offline', 45])
            })
            it('it says so a little later: the recording begins with it, and nobody waits any longer', async () => {
                const since = Date.now()
                const [provider, seconds, told] = await start({ model: () => Date.now() - since < 12_000 ? 'unknown' : 'ready' }, 40 * 60_000)
                expect(provider).toBe('transformers')
                expect(seconds).toBeLessThanOrEqual(20)
                expect(seconds).toBeGreaterThanOrEqual(12)
                expect(told).toEqual([expect.stringMatching(/the text comes a few seconds later/)])
            })
            it('its first answer takes nine seconds: the page says meanwhile what is going on, and then it begins', async () => {
                const [provider, seconds] = await start({ model: () => new Promise(resolve => setTimeout(() => resolve('ready'), 9000)) }, 40 * 60_000)
                expect(provider).toBe('transformers')
                expect(seconds).toBeLessThanOrEqual(19) // 9 s for this, and once more when Whisper is used
                expect(start.steps).toContain('language-pack')
            })
            it('it says after a while that it has none: then the long wait is right', async () => {
                const since = Date.now()
                expect((await start({ model: () => Date.now() - since < 12_000 ? 'unknown' : 'missing' }, 40 * 60_000)).slice(0, 2)).toEqual(['pack-late', 1800])
            })
        })
        it('Chrome: Whisper that is only found later is offered, and taken after 20 s', async () => {
            beChrome()
            const since = Date.now()
            expect((await start({ model: () => Date.now() - since < 8000 ? 'unknown' : 'ready' }, 40 * 60_000)).slice(0, 2)).toEqual(['transformers', 20])
        })
        it('a browser nobody has tried is not waited for half an hour, only 45 s as before', async () => {
            Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Microsoft Edge', version: '159' }, { brand: 'Chromium', version: '159' }] } })
            expect((await start({ model: 'missing' }, 40 * 60_000)).slice(0, 2)).toEqual(['pack-late', 45])
            forgetPacks()
            localStorage.setItem('scribe-language-pack-unanswered', '{}')
            // Whisper is there, but does not start
            env.broken = ['transformers']
            expect((await start({ model: 'ready' }, 40 * 60_000)).slice(0, 2)).toEqual(['pack-late', 45])
        })
        it('Brave is loading already: somebody has said yes, so nobody reads that it may ask', async () => {
            beBrave()
            expect(await start({ speech: 'downloading' })).toEqual(['transformers', 0, []])
        })
        it('looks only once in Firefox: every look goes to a server of Mozilla', async () => {
            beFirefox()
            checkWebSpeechAvailability.mockClear()
            await start({}, 10 * 60_000)
            expect(checkWebSpeechAvailability).toHaveBeenCalledTimes(1)
        })
        it('after an hour without an answer nobody claims that it could not be loaded', async () => {
            beFirefox()
            await start()
            await vi.advanceTimersByTimeAsync(3 * 3600_000)
            expect(pack.value.state).toBe('unsure')
        })
        it('Chrome is waited for as before, and says nothing of all this', async () => {
            beChrome()
            expect(await start()).toEqual(['transformers', 20, []])
            expect(await start({ speech: 'available' })).toEqual(['webspeech', 0, []])
        })
    })

    it('a browser that has never answered is not waited for the next time, unless there is nothing else', async () => {
        vi.useFakeTimers()
        const start = async () => {
            const engine = useTranscriptionEngine(), begun = Date.now()
            const connecting = engine.connect({}).then(() => engine.activeProvider.value, err => err.problem).then(is => [is, Math.round((Date.now() - begun) / 1000)])
            const stop = watch(engine.connectStep, step => { if (step === 'confirm') queueMicrotask(engine.startNow) }, { flush: 'sync' })
            connecting.then(stop)
            await vi.advanceTimersByTimeAsync(60_000)
            return connecting
        }
        Object.assign(env, { speech: 'downloadable', install: NEVER, state: { provider: null, language: 'de' } })
        expect(await start()).toEqual(['transformers', 20])
        expect(await start()).toEqual(['transformers', 0])
        env.model = 'missing'
        expect(await start()).toEqual(['pack-late', 45])
        // It has come meanwhile
        env.speech = 'available'
        expect(await start()).toEqual(['webspeech', 0])
        // Whoever has loaded 785 MB wants to use them, whatever else there is
        env.model = 'ready'
        env.state.wsUrl = 'wss://whisper.example.org/asr'
        expect(await start()).toEqual(['webspeech', 0])
    })
})

describe('when an engine fails', () => {
    const used = () => env.engines.map(({ name, connectionState }) => [name, connectionState.value])
    const [server, whisper] = [() => env.engines[0], () => env.engines[1]]
    let changes
    let engine
    let options

    async function connect(state = {}) {
        env.state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de', ...state }
        changes = []
        options = { onReconnected: vi.fn(), onConnectionLost: vi.fn(), onSegments: vi.fn(), onBuffer: vi.fn() }
        engine = useTranscriptionEngine({ onProviderChange: (from, to) => changes.push([from, to, env.engines.at(-1).connectionState.value]) })
        await engine.connect(options)
    }
    /** Until it has found out what else there is */
    const soon = () => new Promise(resolve => setTimeout(resolve))
    const lose = (which = server()) => {
        which.connectionState.value = 'reconnecting'
        return which.options.onConnectionLost()
    }
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
    afterEach(() => vi.restoreAllMocks())

    it('in the middle of a recording, another one takes over and the old one is let go', async () => {
        await connect()
        expect(changes).toEqual([])
        await lose()
        expect(used()).toEqual([['whisperlivekit', 'disconnected'], ['transformers', 'connected']])
        expect(engine.activeProvider.value).toBe('transformers')
        // The sound can only change over when the other one is ready
        expect(changes).toEqual([['whisperlivekit', 'transformers', 'connected']])
        expect(options.onConnectionLost).toHaveBeenCalledOnce()
        expect(options.onReconnected).toHaveBeenCalledOnce()
        // What still comes from the old one does not count
        server().options.onSegments([{ text: 'zu spät' }])
        expect(options.onSegments).not.toHaveBeenCalled()
        whisper().options.onSegments([{ text: 'neu' }])
        expect(options.onSegments).toHaveBeenCalledOnce()
    })

    it('and no other one is ready, it is kept and may come back', async () => {
        await connect()
        env.broken = ['transformers']
        await lose()
        expect(used()).toEqual([['whisperlivekit', 'reconnecting'], ['transformers', 'disconnected']])
        expect(engine.activeProvider.value).toBe('whisperlivekit')
        expect(engine.connectionState.value).toBe('reconnecting')
        expect(changes).toEqual([])
        // A minute later
        env.broken = []
        await lose()
        expect(engine.activeProvider.value).toBe('transformers')
    })

    it('and there is no other, it is kept', async () => {
        await connect({ transcriptionMode: 'server' })
        await lose()
        expect(env.engines).toHaveLength(1)
        expect(engine.activeProvider.value).toBe('whisperlivekit')
    })

    it('and comes back while another one is loading, it goes on itself', async () => {
        await connect()
        let ready
        env.loading.transformers = new Promise((resolve) => { ready = resolve })
        const lost = lose()
        await soon()
        // Meanwhile everybody can see that the server is away
        expect(engine.connectionState.value).toBe('reconnecting')
        server().connectionState.value = 'connected'
        ready()
        await lost
        expect(used()).toEqual([['whisperlivekit', 'connected'], ['transformers', 'disconnected']])
        expect(changes).toEqual([])
    })

    it('and Whisper is ready, nobody waits for a language pack: what is said meanwhile is lost', async () => {
        await connect()
        vi.useFakeTimers()
        env.speech = 'downloadable'
        env.install = () => new Promise(() => {})
        lose()
        await vi.advanceTimersByTimeAsync(5000)
        const isUsed = engine.activeProvider.value
        vi.useRealTimers()
        expect(isUsed).toBe('transformers')
    })

    it('and nothing is ready, the pack is loaded beside it and takes over when it is there', async () => {
        await connect()
        vi.useFakeTimers()
        env.model = 'missing'
        env.speech = 'downloadable'
        env.install = () => { env.speech = 'downloading'; return new Promise(resolve => setTimeout(() => { env.speech = 'available'; resolve(true) }, 90_000)) }
        lose()
        await vi.advanceTimersByTimeAsync(1000)
        expect(engine.activeProvider.value).toBe('whisperlivekit')
        expect(engine.connectionState.value).toBe('reconnecting')
        await vi.advanceTimersByTimeAsync(95_000)
        vi.useRealTimers()
        expect(engine.activeProvider.value).toBe('webspeech')
        expect(changes).toHaveLength(1)
        // Not a word about a browser that had not answered
        expect(localStorage.getItem('scribe-language-pack-unanswered')).toBe('{}')
    })

    it('and the server reports that again every minute, the pack that comes later still takes over only once', async () => {
        await connect()
        vi.useFakeTimers()
        env.model = 'missing'
        env.speech = 'downloadable'
        env.install = () => { env.speech = 'downloading'; return new Promise(resolve => setTimeout(() => { env.speech = 'available'; resolve(true) }, 200_000)) }
        for (let minute = 0; minute < 3; minute++) {
            lose()
            await vi.advanceTimersByTimeAsync(60_000)
        }
        await vi.advanceTimersByTimeAsync(60_000)
        vi.useRealTimers()
        expect(used()).toEqual([['whisperlivekit', 'disconnected'], ['webspeech', 'connected']])
        expect(changes).toHaveLength(1)
    })

    it.each(['is back', 'was finished'])('and the server %s before the pack is there, nothing changes', async (what) => {
        await connect()
        vi.useFakeTimers()
        env.model = 'missing'
        env.speech = 'downloadable'
        env.install = () => new Promise(resolve => setTimeout(() => { env.speech = 'available'; resolve(true) }, 30_000))
        lose()
        await vi.advanceTimersByTimeAsync(1000)
        if (what === 'is back') server().connectionState.value = 'connected'
        else await engine.finish()
        await vi.advanceTimersByTimeAsync(60_000)
        vi.useRealTimers()
        expect(env.engines).toHaveLength(1)
    })

    it('for good and nothing takes over, it says so at once, and the end waits for nothing', async () => {
        env.state = { provider: 'transformers', wsUrl: '', language: 'de' }
        const own = useTranscriptionEngine()
        await own.connect({ source: 'tab' })
        server().connectionState.value = 'failed'
        await server().options.onConnectionLost()
        expect(own.hasStopped.value).toBe(true)
        expect(showError).toHaveBeenCalledOnce()
        own.sendAudio('Ton')
        expect(server().sendAudio).not.toHaveBeenCalled()
        expect(await own.finish()).toBe(false)
        expect(server().finish).not.toHaveBeenCalled()
        // The next recording begins afresh
        await own.connect({ source: 'tab' })
        expect(own.hasStopped.value).toBe(false)
    })

    it('nobody listens any more after the end of the recording', async () => {
        await connect()
        let finished
        server().finish = () => new Promise((resolve) => { finished = resolve })
        const end = engine.finish()
        await lose()
        expect(env.engines).toHaveLength(1)
        finished(false)
        expect(await end).toBe(false)
    })

    it('nobody listens during a pause', async () => {
        await connect()
        engine.pause()
        const lost = lose()
        await soon()
        expect(env.engines).toHaveLength(1)
        engine.resume()
        await lost
        expect(engine.activeProvider.value).toBe('transformers')
    })

    it('a pause that begins while another one is loading counts for it, too', async () => {
        await connect()
        let ready
        env.loading.transformers = new Promise((resolve) => { ready = resolve })
        const lost = lose()
        await soon()
        engine.pause()
        ready()
        await lost
        expect(whisper().pause).toHaveBeenCalled()
    })

    it('at the start, another one is used', async () => {
        env.broken = ['whisperlivekit']
        await connect()
        expect(env.engines.map(({ name }) => name)).toEqual(['whisperlivekit', 'transformers'])
        expect(engine.connectionState.value).toBe('connected')
        expect(engine.isFallbackActive.value).toBe(true)
    })

    it('and later its replacement does as well, a third one takes over', async () => {
        env.speech = 'available'
        env.broken = ['whisperlivekit']
        await connect()
        expect(engine.activeProvider.value).toBe('webspeech')
        await lose(env.engines[1])
        expect(engine.activeProvider.value).toBe('transformers')
    })

    it('every one is tried before the recording fails', async () => {
        env.speech = 'available'
        env.broken = ['whisperlivekit', 'webspeech']
        await connect()
        expect(engine.activeProvider.value).toBe('transformers')
        env.engines = []
        env.broken = ['whisperlivekit', 'webspeech', 'transformers']
        await expect(connect()).rejects.toThrow()
        expect(env.engines).toHaveLength(3)
    })
})

describe('the end of a recording', () => {
    it('tells if something is missing', async () => {
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(await engine.finish()).toBe(true) // engines that know nothing about it
        env.finishes = false
        expect(await engine.finish()).toBe(false)
    })
})

describe('the page has been open for days, and the administrators have changed something', () => {
    const OLD = 'wss://old.example.org/asr', NEW = 'wss://new.example.org/asr'
    const answer = data => { http.get = vi.fn(async () => ({ data })) }
    const connect = async () => {
        askSettings()
        const engine = useTranscriptionEngine()
        await engine.connect({ language: 'de' })
        return engine
    }
    beforeEach(() => { env.state = { provider: 'whisperlivekit', wsUrl: OLD, language: 'de' } })
    afterEach(() => { vi.useRealTimers(); answer(null); askSettings() })

    it('the sound goes to the server of now', async () => {
        answer({ wsUrl: NEW, provider: 'whisperlivekit', transcriptionMode: 'auto' })
        await connect()
        expect(env.engines.map(({ name, wsUrl }) => [name, wsUrl])).toEqual([['whisperlivekit', NEW]])
    })
    it.each([
        ['there is none any more', { wsUrl: '', provider: 'whisperlivekit' }],
        ['they have chosen recognition in the browser', { wsUrl: OLD, provider: 'transformers' }],
        ['this user has chosen “Only on this device” elsewhere', { wsUrl: OLD, provider: 'whisperlivekit', transcriptionMode: 'offline' }],
    ])('and to no server if %s', async (_, now) => {
        answer(now)
        const engine = await connect()
        expect(env.engines.map(({ name }) => name)).not.toContain('whisperlivekit')
        expect(engine.activeProvider.value).toBe('transformers')
    })
    it('a server that does not answer holds up nobody: after two seconds the page goes on with what it knows', async () => {
        vi.useFakeTimers()
        http.get = vi.fn(() => new Promise(() => {}))
        const connecting = connect()
        await vi.advanceTimersByTimeAsync(1900)
        expect(env.engines).toEqual([])
        await vi.advanceTimersByTimeAsync(200)
        await connecting
        expect(env.engines[0]).toMatchObject({ name: 'whisperlivekit', wsUrl: OLD })
    })
    it('recognition in the browser does not wait for it at all', async () => {
        env.state = { provider: 'transformers', wsUrl: OLD, language: 'de' }
        http.get = vi.fn(() => new Promise(() => {}))
        await connect()
        expect(env.engines.map(({ name }) => name)).toEqual(['transformers'])
    })
    it('an answer that comes after the start counts for whatever takes over', async () => {
        vi.useFakeTimers()
        env.state = { provider: 'transformers', wsUrl: OLD, language: 'de' }
        http.get = vi.fn(() => new Promise(resolve => { setTimeout(resolve, 5000, { data: { wsUrl: NEW, provider: 'transformers' } }) }))
        await connect()
        await vi.advanceTimersByTimeAsync(6000)
        const lose = env.engines[0]
        expect(lose.name).toBe('transformers')
        lose.connectionState.value = 'failed'
        lose.options.onConnectionLost()
        await vi.advanceTimersByTimeAsync(1000)
        expect(env.engines.filter(({ name }) => name === 'whisperlivekit').map(({ wsUrl }) => wsUrl)).toEqual([NEW])
    })
    it('if it takes over from the browser later, it is the server of the start', async () => {
        env.state = { provider: 'transformers', wsUrl: OLD, language: 'de' }
        env.broken = ['transformers']
        answer({ wsUrl: NEW, provider: 'transformers' })
        await connect()
        expect(env.engines.at(-1)).toMatchObject({ name: 'whisperlivekit', wsUrl: NEW })
    })
})
