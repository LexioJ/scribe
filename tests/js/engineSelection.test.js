import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, watch, nextTick } from 'vue'

const env = vi.hoisted(() => ({ state: {}, speech: 'unavailable', engines: [] }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('../../src/utils/webSpeech.js', () => ({
    checkWebSpeechAvailability: async () => env.speech,
    installWebSpeechLanguage: vi.fn(async () => { env.speech = 'available' }),
    mapToBcp47: (lang) => lang,
}))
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
import { installWebSpeechLanguage } from '../../src/utils/webSpeech.js'

beforeEach(() => {
    env.speech = 'unavailable'
    env.state = { provider: 'webspeech', wsUrl: '' }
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
        installWebSpeechLanguage.mockImplementationOnce(async () => false)
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(engine.activeProvider.value).toBe('transformers')
    })

    it('uses only the server when the user asked for it', async () => {
        env.speech = 'available'
        env.state = { provider: 'webspeech', wsUrl: 'ws://host/asr', transcriptionMode: 'server' }
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(engine.activeProvider.value).toBe('whisperlivekit')
    })

    it('never uses the server in offline mode', async () => {
        env.state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', transcriptionMode: 'offline' }
        const engine = useTranscriptionEngine()
        await engine.connect({})
        expect(engine.activeProvider.value).toBe('transformers')
    })
})

describe('when an engine fails', () => {
    const used = () => env.engines.map(({ name, connectionState }) => [name, connectionState.value])
    const [server, whisper] = [() => env.engines[0], () => env.engines[1]]
    let changes
    let engine
    let options

    async function connect(state = {}) {
        env.state = { provider: 'whisperlivekit', wsUrl: 'ws://host/asr', ...state }
        changes = []
        options = { onReconnected: vi.fn(), onConnectionLost: vi.fn(), onSegments: vi.fn(), onBuffer: vi.fn() }
        engine = useTranscriptionEngine({ onProviderChange: (from, to) => changes.push([from, to, env.engines.at(-1).connectionState.value]) })
        await engine.connect(options)
    }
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
        await nextTick()
        // Meanwhile everybody can see that the server is away
        expect(engine.connectionState.value).toBe('reconnecting')
        server().connectionState.value = 'connected'
        ready()
        await lost
        expect(used()).toEqual([['whisperlivekit', 'connected'], ['transformers', 'disconnected']])
        expect(changes).toEqual([])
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
        await nextTick()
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
        await nextTick()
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
