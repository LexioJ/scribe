/**
 * One interface for all engines. connect() takes the first one that works, in the order of utils/engineChoice.js,
 * and gets each of them ready before: the recognizer of the browser may need a language pack, and Whisper a model
 * that an administrator has to load.
 *
 * Audio never leaves the browser or the organisation's own server; cloud
 * providers are deliberately not supported.
 */

import { ref, shallowRef, computed, watch } from 'vue'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { placeOf, settingsLater, settingsNow } from '../utils/settingsNow.js'
import { debug, warn, error } from '../utils/logger.js'

// Import engines
import { useBetterTranscription } from './useBetterTranscription.js'
import { useClientSideTranscription } from './useClientSideTranscription.js'
import { useWhisperLiveKitAdapter } from './engines/WhisperLiveKitAdapter.js'
import { useWebSpeechAdapter } from './engines/WebSpeechAdapter.js'
import { isBetterReady } from '../utils/betterChoice.js'
import { Provider, engineOrder } from '../utils/engineChoice.js'
import { Cancelled, NoEngine, whyNoEngine } from '../utils/engineProblem.js'
import { asksFirst } from '../utils/browserPack.js'
import { followPack, isThere, loadPack, mayLook, needsPack, pack, prepareRecognizer, takeArrival, wasInVain, whenKnown } from '../utils/languagePack.js'
import { watchWait } from '../utils/lateStart.js'
import { LONG_LOADING_MS, QUESTION_TOLD_MS, STILL_LOADING_MS } from '../utils/startLimits.js'
import { isKeptPage } from '../utils/offlineStart.js'
import { findModel } from '../utils/modelCache.js'
import { checkWebSpeechAvailability, hearsTracks, mapToBcp47 } from '../utils/webSpeech.js'
import { tellError, tellNews } from '../utils/tell.js'

export { Provider }

// Connection states (unified across all engines)
export const ConnectionState = {
    DISCONNECTED: 'disconnected',
    CONNECTING: 'connecting',
    CONNECTED: 'connected',
    RECONNECTING: 'reconnecting',
    FAILED: 'failed'
}

// Upper bound for collecting the last results after stop (slow WASM inference)
const FINISH_TIMEOUT_MS = 30000

/**
 * Detect browser capabilities for transcription
 */
async function detectBrowserCapabilities() {
    const capabilities = {
        webGPU: false,
        webAssembly: false,
        sharedArrayBuffer: false,
        mediaRecorder: false,
        webAudio: false,
        recommendedProvider: Provider.WHISPERLIVEKIT // Default fallback
    }

    try {
        // Check WebAssembly support
        if (typeof WebAssembly === 'object') {
            capabilities.webAssembly = true
            debug('Browser: WebAssembly supported')
        }

        // Check SharedArrayBuffer (required for WASM multithreading)
        if (typeof SharedArrayBuffer !== 'undefined') {
            capabilities.sharedArrayBuffer = true
            debug('Browser: SharedArrayBuffer supported')
        }

        // Check WebGPU support
        if ('gpu' in navigator) {
            try {
                const adapter = await navigator.gpu.requestAdapter()
                if (adapter) {
                    capabilities.webGPU = true
                    debug('Browser: WebGPU supported')
                    adapter.adapter = null // Release reference
                }
            } catch (e) {
                debug('Browser: WebGPU not available', e)
            }
        }

        // Check MediaRecorder support
        capabilities.mediaRecorder = typeof MediaRecorder !== 'undefined'
        debug('Browser: MediaRecorder', capabilities.mediaRecorder ? 'supported' : 'not supported')

        // Check Web Audio API support
        capabilities.webAudio = typeof AudioContext !== 'undefined' || typeof webkitAudioContext !== 'undefined'
        debug('Browser: Web Audio API', capabilities.webAudio ? 'supported' : 'not supported')

        // Determine recommended provider
        // Transformers.js works best with WebGPU + WASM + SharedArrayBuffer
        if (capabilities.webAssembly && capabilities.sharedArrayBuffer) {
            capabilities.recommendedProvider = Provider.TRANSFORMERS
            debug('Browser: Recommending Transformers.js (WASM + SharedArrayBuffer available)')
        } else if (capabilities.webAssembly) {
            capabilities.recommendedProvider = Provider.TRANSFORMERS
            debug('Browser: Recommending Transformers.js (WASM available, may be slower)')
        } else {
            capabilities.recommendedProvider = Provider.WHISPERLIVEKIT
            debug('Browser: Recommending WhisperLiveKit (WASM not available)')
        }

    } catch (err) {
        error('Browser: Capability detection failed', err)
        capabilities.recommendedProvider = Provider.WHISPERLIVEKIT
    }

    return capabilities
}

/**
 * Transcription engine factory
 *
 * @param {Object} options - Configuration options
 * @param {string} options.provider - Override provider (optional)
 * @param {Object} options.config - Provider configuration (optional)
 * @param {(from: string) => string} options.tellMore What else people have to know if another provider takes over from this one (optional)
 * @param {Function} options.onProviderChange - Called with (from, to) once another provider has taken over (optional)
 * @returns {Object} Unified transcription engine interface
 */
export function useTranscriptionEngine(options = {}) {
    // State
    const activeProvider = ref(Provider.TRANSFORMERS)
    const browserCapabilities = ref(null)
    const isFallbackActive = ref(false)

    // Engine instances
    // Reactive so the computed state below follows engine changes; shallow so
    // the engine's own refs are not unwrapped
    const engine = shallowRef(null)
    /** What connect() is waiting for: idle | preparing | language-pack | language-pack-slow | language-pack-long | model | confirm | microphone | ready */
    const connectStep = ref('idle')

    /** While the language pack is loading: what is ready, so that nobody has to wait for it */
    const other = ref(null)
    /** Nothing recognizes speech any more in the middle of a recording, and nothing could take over */
    const hasStopped = ref(false)

    // Of the recording
    let isEnding = false
    let isPaused = false
    let takingOver = null
    let onResume = null

    // Callbacks
    const onProviderChangeCallback = options.onProviderChange || null

    /**
     * Load provider configuration from multiple sources
     */
    function loadProviderConfig() {
        const initialState = loadState('scribe', 'config') || {}
        // null if no administrator has chosen anything
        const provider = options.provider || initialState.provider || null

        // Build config object
        const config = {
            wsUrl: initialState.wsUrl || '',
            transcriptionMode: initialState.transcriptionMode || 'auto',
            language: initialState.language || 'en',
        }

        debug('Engine: Loaded provider config', { provider, configKeys: Object.keys(config) })

        return { provider, config }
    }

    /**
     * Detect browser capabilities
     */
    async function initializeCapabilities() {
        if (browserCapabilities.value) {
            return browserCapabilities.value
        }

        browserCapabilities.value = await detectBrowserCapabilities()
        debug('Engine: Browser capabilities', browserCapabilities.value)

        return browserCapabilities.value
    }

    const isMicrophone = ({ source = 'microphone' }) => source === 'microphone'

    /** What the user has to wait for while the given engine connects */
    function stepFor(provider) {
        return provider === Provider.WEBSPEECH ? 'microphone' : provider === Provider.TRANSFORMERS ? 'model' : 'preparing'
    }

    /**
     * Get an engine everything it needs. The first one is not the only one: on a new server the next one is what works.
     *
     * @returns {Promise<string|null>} why it cannot be used, see whyNoEngine()
     */
    async function prepare(provider, config, waiting) {
        if (provider === Provider.WHISPERLIVEKIT) return config.wsUrl.trim() ? null : 'no-server'
        // It would open the microphone instead
        if (provider === Provider.WEBSPEECH && !isMicrophone(config) && !hearsTracks()) return 'no-tracks'
        if (provider === Provider.WEBSPEECH) return prepareRecognizer(mapToBcp47(config.language), waiting)
        if (typeof WebAssembly !== 'object') return 'failed'
        return { missing: 'no-model', offline: 'offline' }[await findModel()] ?? null
    }
    /** What can be used instead of the recognizer of the browser: the next one, of those that have not failed yet. undefined: not known */
    async function findOther(order, reasons, config) {
        let isKnown = true
        for (const provider of order) {
            if (provider in reasons) continue
            if (provider === Provider.WHISPERLIVEKIT && config.wsUrl.trim()) return provider
            const is = provider === Provider.TRANSFORMERS ? isThere(await findModel()) : false
            if (is) return provider
            isKnown &&= is !== undefined
        }
        return isKnown ? null : undefined
    }

    /** What is known by now, without waiting any longer */
    const lastKnown = async (first, later) => await Promise.race([later, Promise.resolve()]) ?? await first

    /** All that may be used, best first. A language pack that did not come the last time is waited for only if nothing else works. */
    async function listCandidates(chosen, config) {
        const order = engineOrder(chosen, config)
        const language = mapToBcp47(config.language)
        const isTedious = order.includes(Provider.WEBSPEECH) && wasInVain(language) && (!mayLook(language) || needsPack(await checkWebSpeechAvailability(language)))
        return isTedious ? [...order.filter(provider => provider !== Provider.WEBSPEECH), Provider.WEBSPEECH] : order
    }

    /**
     * Create engine instance for provider
     */
    function createEngine(provider, config) {
        debug('Engine: Creating engine instance', provider)

        switch (provider) {
            case Provider.TRANSFORMERS:
                return config.hasBetter ? useBetterTranscription() : useClientSideTranscription()

            case Provider.WHISPERLIVEKIT:
                return useWhisperLiveKitAdapter(config.wsUrl)

            case Provider.WEBSPEECH:
                return useWebSpeechAdapter({ language: config.language, wantsMarks: true, ...(!isMicrophone(config) && { getTrack: () => config.getSound?.()?.getAudioTracks()[0] ?? null }) })

            default:
                throw new Error(`Unknown provider: ${provider}`)
        }
    }

    function announce(provider, config, more = '') {
        const providerName = {
            // For whoever has chosen the better one, that is not Whisper
            [Provider.TRANSFORMERS]: config.hasBetter ? t('scribe', 'Recognition in your browser') : t('scribe', 'Whisper (browser)'),
            [Provider.WHISPERLIVEKIT]: t('scribe', 'WhisperLiveKit (server)'),
            [Provider.WEBSPEECH]: t('scribe', 'Browser speech recognition (on-device)')
        }[provider]
        const change = t('scribe', 'Switching to {provider}...', { provider: providerName }, undefined, { escape: false, sanitize: false })
        tellNews(more ? `${change} ${more}` : change)
    }

    /**
     * The recording has not waited for the question of the browser. Whoever allows 785 MB would think that this is what they get for
     * it. Later, the first recording with it says that it has come. Otherwise nobody has to know what recognizes speech.
     */
    function tellAboutPack(provider, reasons, language) {
        if (provider === Provider.WEBSPEECH) {
            if (takeArrival(language)) tellNews(t('scribe', 'The speech recognition of your browser is there now. The text appears while you speak.'))
            return
        }
        // Not if somebody has answered already
        if (!asksFirst() || reasons[Provider.WEBSPEECH] !== 'pack-late' || pack.value?.state !== 'unsure') return
        const message = tellNews(provider === Provider.TRANSFORMERS
            ? t('scribe', 'Your browser may ask whether it may load its own speech recognition. This recording does not wait for it, so the text comes a few seconds later. If you allow it, the text of later recordings appears while you speak.')
            : t('scribe', 'Your browser may ask whether it may load its own speech recognition. This recording does not wait for it. If you allow it, later recordings use it.'), QUESTION_TOLD_MS)
        // Once somebody has answered, "If you allow it" is over
        const end = () => { stop(); clearTimeout(timer) }
        const stop = watch(pack, (now) => { if (now?.state !== 'unsure') { message?.hideToast?.(); end() } }, { flush: 'sync' })
        const timer = setTimeout(end, QUESTION_TOLD_MS)
    }

    /** What an engine reports only counts while it is in use, not before and not after */
    function connectEngine(own, provider, config, connectOptions) {
        const whileUsed = callback => (...args) => engine.value === own ? callback?.(...args) : undefined
        return own.connect({
            ...connectOptions,
            onSegments: whileUsed(connectOptions.onSegments),
            onBuffer: whileUsed(connectOptions.onBuffer),
            onReconnected: whileUsed(connectOptions.onReconnected),
            onDropped: whileUsed(connectOptions.onDropped),
            // Before the recording has begun nothing takes over: connect() looks for the next one, and asks before that listens
            onConnectionLost: whileUsed(() => breakStart ? breakStart(new Error('Lost before the recording began')) : takeOver(provider, config, connectOptions)),
        })
    }

    /**
     * An engine has failed in the middle of a recording. It stays until another one
     * is ready: it may come back, and maybe there is no other.
     */
    function takeOver(failed, config, connectOptions) {
        if (takingOver || isEnding) return takingOver
        connectOptions.onConnectionLost?.()
        const own = takingOver = replace(engine.value, failed, config, connectOptions).finally(() => {
            if (takingOver === own) takingOver = null
        })
        return own
    }

    async function replace(old, failed, wanted, connectOptions) {
        // The better recognition needs some seconds to begin, and what is said meanwhile is lost
        const config = { ...wanted, hasBetter: false }
        const isNeeded = () => !isEnding && engine.value === old && old?.connectionState?.value !== ConnectionState.CONNECTED
        for (const provider of engineOrder(config.chosen, config)) {
            if (provider === failed) continue
            // What is said meanwhile is lost, so nobody waits for a language pack
            const problem = await prepare(provider, config, { canWait: false })
            if (problem) {
                debug('Engine: Cannot take over', { provider, problem })
                if (problem === 'pack-late') {
                    loadPack(mapToBcp47(config.language)).then(async (state) => {
                        await takingOver
                        if (state === 'ready' && isNeeded()) takeOver(failed, config, connectOptions)
                    })
                }
                continue
            }
            // Nobody may listen during a pause
            if (isPaused) await new Promise(resolve => { onResume = resolve })
            if (!isNeeded()) return
            const own = createEngine(provider, config)
            announce(provider, config, options.tellMore?.(failed))
            const isReady = await connectEngine(own, provider, config, connectOptions).then(() => true, (err) => {
                error(`Engine: ${provider} could not take over`, err)
                return false
            })
            if (!isReady || !isNeeded()) {
                own.disconnect()
                if (isReady) return
                continue
            }
            engine.value = own
            activeProvider.value = provider
            isFallbackActive.value = true
            hasStopped.value = false
            // It would go on trying
            old.disconnect()
            if (isPaused) own.pause?.()
            onProviderChangeCallback?.(failed, provider)
            connectOptions.onReconnected?.()
            return
        }
        // A server may come back. Whatever runs in the browser does not.
        if (isNeeded() && old?.connectionState?.value === ConnectionState.FAILED && !hasStopped.value) {
            hasStopped.value = true
            tellError(t('scribe', 'Speech recognition has stopped.'))
        }
    }

    /** Set while connect() is working */
    let giveUp = null
    /** Nobody wants to wait any longer. connect() fails with Cancelled then; the browser goes on loading its language pack. */
    function cancel() {
        stopWaiting('cancelled')
        giveUp?.(new Cancelled())
    }
    let stopWaiting = () => {}
    /** Go on with what is ready instead of waiting for the language pack */
    function useOther() {
        waited?.startOver()
        stopWaiting('skipped')
    }
    let waited = null
    let startNow = () => {}
    /** Set until connect() is done: the engine in use has failed */
    let breakStart = null
    /**
     * After a long wait nothing listens until somebody presses a button, see startNow(). Whatever opens the microphone comes
     * behind this: the recognizer of the browser, which does it while it connects, and the end of connect() for all others.
     */
    async function waitForClick(unlessCancelled, needsClick) {
        if (!waited.isTooLong() && !await (needsClick && unlessCancelled(needsClick()))) return
        connectStep.value = 'confirm'
        await unlessCancelled(new Promise((resolve) => { startNow = resolve }))
        waited.startOver()
    }

    /**
     * Use the best engine that works.
     *
     * @param {() => MediaStream|null} connectOptions.getSound for everything but the microphone: what is recorded. It is there only after
     *   connect(), then begin() has to be called.
     * @param {() => boolean|Promise<boolean>} connectOptions.needsClick what comes next only works shortly after a click, and that is too long ago. It may try it
     * @throws {NoEngine|Cancelled} or the refusal of the microphone
     */
    async function connect(connectOptions = {}) {
        debug('Engine: Connecting...')
        isEnding = isPaused = hasStopped.value = false
        takingOver = null
        connectStep.value = 'preparing'
        waited = watchWait()
        const cancelled = new Promise((resolve, reject) => { giveUp = reject })
        cancelled.catch(() => {})
        const unlessCancelled = (work) => Promise.race([work, cancelled])
        try {
            await unlessCancelled(findEngine(connectOptions, unlessCancelled))
        } catch (err) {
            engine.value?.disconnect()
            // The browser goes on loading it, so the page tells when it is there
            if (err.problem === 'pack-late' || (err instanceof Cancelled && connectStep.value.startsWith('language-pack'))) followPack()
            connectStep.value = 'idle'
            throw err
        } finally {
            giveUp = null
            stopWaiting = startNow = () => {}
            breakStart = null
            waited.end()
        }
    }

    async function findEngine(connectOptions, unlessCancelled) {
        await initializeCapabilities()

        const { provider: chosen, config } = loadProviderConfig()
        if (connectOptions.language) config.language = connectOptions.language
        const hasBetter = await unlessCancelled(isBetterReady(config.language))
        Object.assign(config, { chosen, source: connectOptions.source || 'microphone', getSound: connectOptions.getSound, hasBetter, readsAlong: Boolean(connectOptions.readsAlong) })

        /** As the administrators and this user want it now. A server that takes over later in this recording is this one as well. */
        const readAnew = () => {
            // Also if the answer comes too late for the start: then it counts for whatever takes over
            const read = settingsLater().then((now) => {
                const { provider, ...place } = placeOf({ ...config, provider: config.chosen }, now)
                Object.assign(config, { wsUrl: place.wsUrl, transcriptionMode: place.transcriptionMode, chosen: provider })
            })
            return Promise.race([read, settingsNow().then(now => now && read)])
        }
        let order = [...await unlessCancelled(listCandidates(chosen, config))]
        const isServerFirst = order[0] === Provider.WHISPERLIVEKIT
        // Only sound for a server has to wait for that. The language pack of the browser has to be asked for right after the click.
        const hasRead = readAnew()
        if (isServerFirst) {
            await unlessCancelled(hasRead)
            order = [...await unlessCancelled(listCandidates(config.chosen, config))]
        }
        const reasons = {}
        let cause
        let isLastTry = false
        for (const candidate of order) {
            if (candidate === Provider.WHISPERLIVEKIT && !isServerFirst) {
                await unlessCancelled(hasRead)
                if (!engineOrder(config.chosen, config).includes(candidate)) continue
            }
            const timers = []
            let isWaiting = false
            const onLoading = () => {
                isWaiting = true
                waited.waitForPack()
                connectStep.value = 'language-pack'
                timers.push(...[[STILL_LOADING_MS, 'language-pack-slow'], [LONG_LOADING_MS, 'language-pack-long']]
                    .map(([ms, step]) => setTimeout(() => { connectStep.value = step }, ms)))
                hasOther.then((provider) => { if (isWaiting) other.value = provider ?? null })
                knownOther.then((provider) => { if (isWaiting) other.value = provider ?? null })
            }
            let isDone = false
            const lookForOther = () => findOther(order.slice(order.indexOf(candidate) + 1), reasons, config)
            const hasOther = candidate === Provider.WEBSPEECH ? lookForOther() : null
            const knownOther = hasOther && whenKnown(lookForOther, hasOther, () => isDone)
            const until = new Promise(resolve => { stopWaiting = resolve })
            const problem = await unlessCancelled(prepare(candidate, config, { onLoading, hasOther, knownOther, until })).finally(() => {
                timers.forEach(clearTimeout)
                isWaiting = false
                isDone = true
                other.value = null
            })
            // If the others do not work either, waiting is all that is left
            if (problem === 'pack-late' && !isLastTry && await unlessCancelled(lastKnown(hasOther, knownOther))) {
                isLastTry = true
                order.push(candidate)
            }
            if (problem) {
                debug('Engine: Skipping provider', { candidate, problem })
                reasons[candidate] = problem
                continue
            }
            // It listens as soon as it is connected. The others only get sound afterwards, and may need a minute until then.
            const opensMicrophone = candidate === Provider.WEBSPEECH && isMicrophone(config)
            if (opensMicrophone) await waitForClick(unlessCancelled)
            // Only if something has failed that should work. What was never there is no news.
            if (cause) announce(candidate, config)
            activeProvider.value = candidate
            connectStep.value = opensMicrophone || candidate !== Provider.WEBSPEECH ? stepFor(candidate) : 'preparing'
            isFallbackActive.value = candidate !== order[0]
            const own = engine.value = createEngine(candidate, config)
            const lost = new Promise((resolve, reject) => { breakStart = reject })
            lost.catch(() => {})
            try {
                await unlessCancelled(connectEngine(own, candidate, config, connectOptions))
                if (!opensMicrophone) await Promise.race([waitForClick(unlessCancelled, connectOptions.needsClick), lost])
                debug('Engine: Connected successfully', candidate)
                connectStep.value = 'ready'
                tellAboutPack(candidate, reasons, mapToBcp47(config.language))
                return
            } catch (err) {
                own.disconnect()
                // Another engine would be refused the microphone just the same
                if (err instanceof Cancelled || /: not-allowed/.test(err?.message)) throw err
                error(`Engine: ${candidate} did not connect`, err)
                reasons[candidate] = 'failed'
                cause = err
            }
        }
        throw new NoEngine(whyNoEngine(reasons, { ...config, isKept: isKeptPage() }), cause)
    }

    /**
     * Stop feeding the engine and wait for its remaining results. Never
     * rejects and never waits longer than FINISH_TIMEOUT_MS, so a hanging
     * engine cannot keep the session open. Call disconnect() afterwards.
     *
     * @returns {Promise<boolean>} false if a part of the text is missing
     */
    async function finish() {
        isEnding = true
        if (hasStopped.value) return false
        if (!engine.value?.finish) return true
        let timer
        const timeout = new Promise((resolve) => {
            timer = setTimeout(() => {
                warn('Engine: Timed out waiting for final results')
                engine.value?.writeHeld?.()
                resolve(false)
            }, FINISH_TIMEOUT_MS)
        })
        try {
            const hasFailed = engine.value.connectionState?.value === ConnectionState.FAILED
            return await Promise.race([engine.value.finish(), timeout]) !== false && !hasFailed
        } catch (err) {
            warn('Engine: Finishing failed', err)
            return false
        } finally {
            clearTimeout(timer)
        }
    }

    /** The sound of a tab is there now, see getSound. All others get it through sendAudio(). */
    function begin() {
        engine.value?.begin?.()
    }

    /** For the recognizer of the browser, which does not say so if it is stuck. See noteSound() in WebSpeechAdapter. */
    const noteSound = ms => engine.value?.noteSound?.(ms)

    /** Pause/resume engines that capture audio themselves (Web Speech) */
    function pause() {
        isPaused = true
        engine.value?.pause?.()
    }

    function resume() {
        isPaused = false
        engine.value?.resume?.()
        onResume?.()
    }

    /**
     * Disconnect from transcription engine
     */
    function disconnect() {
        debug('Engine: Disconnecting...')

        if (engine.value) {
            engine.value.disconnect()
            engine.value = null
        }

        isFallbackActive.value = hasStopped.value = false
        connectStep.value = 'idle'
        debug('Engine: Disconnected')
    }

    /**
     * Send audio data to transcription engine
     */
    function sendAudio(data) {
        if (!engine.value) {
            warn('Engine: No active engine, dropping audio')
            return
        }

        if (!hasStopped.value) engine.value.sendAudio(data)
    }

    /**
     * Get current provider info
     */
    function getProviderInfo() {
        const capabilities = browserCapabilities.value || { recommendedProvider: Provider.TRANSFORMERS }

        return {
            id: activeProvider.value,
            name: {
                [Provider.TRANSFORMERS]: 'Transformers.js',
                [Provider.WHISPERLIVEKIT]: 'WhisperLiveKit',
                [Provider.WEBSPEECH]: 'Browser Speech'
            }[activeProvider.value] || 'Unknown',
            type: {
                [Provider.TRANSFORMERS]: 'local',
                [Provider.WHISPERLIVEKIT]: 'self-hosted',
                [Provider.WEBSPEECH]: 'local'
            }[activeProvider.value] || 'unknown',
            supportsDiarization: {
                [Provider.TRANSFORMERS]: false,
                [Provider.WHISPERLIVEKIT]: true,
                [Provider.WEBSPEECH]: false
            }[activeProvider.value] || false,
            isRecommended: activeProvider.value === capabilities.recommendedProvider,
            isFallback: isFallbackActive.value
        }
    }

    // Computed state
    const isConnected = computed(() => engine.value?.isConnected?.value || false)
    const isConnecting = computed(() => engine.value?.isConnecting?.value || false)
    const connectionState = computed(() => engine.value?.connectionState?.value || ConnectionState.DISCONNECTED)
    const reconnectAttempt = computed(() => engine.value?.reconnectAttempt?.value || 0)
    const segments = computed(() => engine.value?.segments?.value || [])
    const transcriptionLag = computed(() => engine.value?.transcriptionLag?.value || 0)

    return {
        // State
        activeProvider,
        connectStep,
        other,
        hasStopped,
        isConnected,
        isConnecting,
        connectionState,
        reconnectAttempt,
        segments,
        transcriptionLag,
        browserCapabilities,
        isFallbackActive,

        // Methods
        connect,
        cancel,
        useOther,
        startNow: () => startNow(),
        begin,
        noteSound,
        pause,
        resume,
        finish,
        disconnect,
        sendAudio,

        // Utilities
        getProviderInfo,
        detectBrowserCapabilities: initializeCapabilities,

        // Constants
        Provider,
        ConnectionState
    }
}
