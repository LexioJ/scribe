import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, watch, nextTick } from 'vue'

const env = vi.hoisted(() => ({ state: {}, speech: 'unavailable', others: 'unavailable', model: 'ready', engines: [], install: null }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('../../src/utils/webSpeech.js', () => ({
    checkWebSpeechAvailability: vi.fn(async language => language === 'de' ? env.speech : env.others),
    installWebSpeechLanguage: vi.fn((language, timeoutMs) => Promise.race([env.install(), new Promise(resolve => setTimeout(() => resolve(false), timeoutMs))])),
    mapToBcp47: (lang) => lang,
}))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => env.model }))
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
vi.mock('../../src/composables/engines/WhisperLiveKitAdapter.js', () => ({ useWhisperLiveKitAdapter: () => fake('whisperlivekit') }))
vi.mock('../../src/composables/engines/WebSpeechAdapter.js', () => ({ useWebSpeechAdapter: () => fake('webspeech') }))

import { useTranscriptionEngine } from '../../src/composables/useTranscriptionEngine.js'
import { Cancelled } from '../../src/utils/engineProblem.js'
import { forgetPacks, pack } from '../../src/utils/languagePack.js'
import { showError, showInfo } from '@nextcloud/dialogs'
import { checkWebSpeechAvailability, installWebSpeechLanguage } from '../../src/utils/webSpeech.js'

beforeEach(() => {
    forgetPacks()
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
        [null, 'available', null, 'missing', TAB, 'no-model'],
        [null, 'downloadable', REFUSED, 'offline', {}, 'offline'],
        [null, 'unavailable', null, 'offline', {}, 'offline'],
        // Whisper is loaded
        [null, 'available', null, 'ready', {}, 'webspeech'],
        [null, 'downloadable', LOADS, 'ready', {}, 'webspeech'],
        [null, 'downloadable', REFUSED, 'ready', {}, 'transformers'],
        [null, 'downloadable', NEVER, 'ready', {}, 'transformers'],
        [null, 'unavailable', null, 'ready', {}, 'transformers'],
        [null, 'available', null, 'ready', TAB, 'transformers'],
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
    ])('chosen: %s, recognizer: %s, %o, Whisper: %s, %j → %s', async (provider, speech, install, model, { source, broken = [], others = 'unavailable', ...state }, expected) => {
        vi.useFakeTimers()
        vi.spyOn(console, 'error').mockImplementation(() => {})
        Object.assign(env, { speech, model, broken, others, install: install ?? (() => { throw new Error('Nothing to load') }), state: { wsUrl: '', language: 'de', ...state, provider } })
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
        Object.assign(env, { speech: 'available', model: 'missing', broken: ['whisperlivekit'], state: { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de' } })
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

    describe('something else begins while Firefox is still loading', () => {
        const LATER = /^If you have allowed it, Firefox is still loading its own speech recognition/
        const news = () => showInfo.mock.calls.map(([message]) => message).filter(message => LATER.test(message))
        const start = async (values) => {
            Object.assign(env, { speech: 'downloadable', install: NEVER, state: { provider: null, language: 'de' } }, values)
            const engine = useTranscriptionEngine()
            const connecting = engine.connect({}).then(() => engine.activeProvider.value, err => err.problem)
            await vi.advanceTimersByTimeAsync(60_000)
            return connecting
        }
        beforeEach(() => {
            vi.useFakeTimers()
            vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0')
        })
        afterEach(() => vi.restoreAllMocks())
        it('says once that a later recording uses the better one', async () => {
            const engine = useTranscriptionEngine()
            const stop = watch(engine.connectStep, step => { if (step === 'confirm') queueMicrotask(engine.startNow) }, { flush: 'sync' })
            Object.assign(env, { speech: 'downloadable', install: NEVER, state: { provider: null, language: 'de' } })
            const connecting = engine.connect({})
            await vi.advanceTimersByTimeAsync(19_000)
            expect(news()).toEqual([])
            await vi.advanceTimersByTimeAsync(10_000)
            await connecting
            stop()
            expect([engine.activeProvider.value, news()]).toEqual(['transformers', [expect.stringMatching(/new recordings use it\. This speech recognition is often better than Whisper\.$/)]])
        })
        it.each([
            ['somebody has chosen "Not now"', { install: async () => false }],
            ['it is there', { speech: 'available' }],
        ])('not if %s', async (what, values) => {
            await start(values)
            expect(news()).toEqual([])
        })
        it.each([['English has another, smaller model', { language: 'en-US' }], ['the server has taken over', { wsUrl: 'wss://whisper.example.org/asr' }]])('does not praise it if %s', async (what, state) => {
            const engine = useTranscriptionEngine()
            Object.assign(env, { speech: 'downloadable', others: 'downloadable', model: state.wsUrl ? 'missing' : 'ready', install: NEVER, state: { provider: null, language: 'de', ...state } })
            engine.connect({}).catch(() => {})
            await vi.advanceTimersByTimeAsync(1000)
            engine.useOther()
            await vi.advanceTimersByTimeAsync(1000)
            expect(news()).toEqual([expect.stringMatching(/new recordings use it\.$/)])
        })
        it('looks only once: every look goes to a server of Mozilla', async () => {
            const engine = useTranscriptionEngine()
            Object.assign(env, { speech: 'downloadable', install: NEVER, state: { provider: null, language: 'de' } })
            checkWebSpeechAvailability.mockClear()
            engine.connect({}).catch(() => {})
            await vi.advanceTimersByTimeAsync(10 * 60_000)
            expect(checkWebSpeechAvailability).toHaveBeenCalledTimes(1)
        })
        it('not in another browser', async () => {
            vi.restoreAllMocks()
            const engine = useTranscriptionEngine()
            Object.assign(env, { speech: 'downloadable', install: NEVER, state: { provider: null, language: 'de' } })
            engine.connect({}).catch(() => {})
            await vi.advanceTimersByTimeAsync(1000)
            engine.useOther()
            await vi.advanceTimersByTimeAsync(1000)
            expect([engine.activeProvider.value, news()]).toEqual(['transformers', []])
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
