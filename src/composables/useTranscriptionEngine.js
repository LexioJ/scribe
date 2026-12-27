/**
 * Transcription Engine Factory
 *
 * Provides unified access to all transcription engines with automatic provider
 * selection and intelligent fallback logic.
 *
 * Provider Priority:
 * 1. webspeech (when available) - On-device browser speech recognition, NO diarization
 * 2. transformers (default) - Local browser-based, works offline, NO diarization
 * 3. whisperlivekit (fallback) - Self-hosted server, supports diarization
 *
 * Audio never leaves the browser or the organisation's own server; cloud
 * providers are deliberately not supported.
 *
 * Features:
 * - Auto-select engine based on provider config
 * - Browser capability detection (WebGPU, WASM, SharedArrayBuffer)
 * - Automatic fallback on failure
 * - User notifications for provider changes
 * - Manual override via settings
 */

import { ref, shallowRef, computed } from 'vue'
import { loadState } from '@nextcloud/initial-state'
import { showError, showInfo } from '@nextcloud/dialogs'
import { translate as t } from '@nextcloud/l10n'
import { debug, warn, error, info } from '../utils/logger.js'

// Import engines
import { useClientSideTranscription } from './useClientSideTranscription.js'
import { useWhisperLiveKitAdapter } from './engines/WhisperLiveKitAdapter.js'
import { useWebSpeechAdapter } from './engines/WebSpeechAdapter.js'
import { Provider, FALLBACK_ORDER, isEngineAllowed } from '../utils/engineChoice.js'
import { checkWebSpeechAvailability, installWebSpeechLanguage, mapToBcp47 } from '../utils/webSpeech.js'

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
 * Validate provider configuration
 * Returns empty array if provider is properly configured
 */
export function validateProviderConfig(provider, config) {
    const errors = []

    switch (provider) {
        case Provider.TRANSFORMERS:
            // Transformers.js works out of the box, no config needed
            // Always available
            break

        case Provider.WHISPERLIVEKIT:
            // WhisperLiveKit requires a configured WebSocket endpoint
            if (!config.wsUrl || config.wsUrl.trim() === '') {
                errors.push('WhisperLiveKit endpoint URL is required')
            }
            break

        case Provider.WEBSPEECH:
            // Availability is checked fresh on every connect (never cached —
            // Chrome can disable on-device speech via server-side field trial).
            if (config.webSpeechStatus !== 'available') {
                errors.push('On-device browser speech recognition is not available')
            }
            break
    }

    return errors
}

/**
 * Transcription engine factory
 *
 * @param {Object} options - Configuration options
 * @param {string} options.provider - Override provider (optional)
 * @param {Object} options.config - Provider configuration (optional)
 * @param {Function} options.onProviderChange - Called with (from, to) once another provider has taken over (optional)
 * @returns {Object} Unified transcription engine interface
 */
export function useTranscriptionEngine(options = {}) {
    // State
    const activeProvider = ref(Provider.TRANSFORMERS)
    const browserCapabilities = ref(null)
    const providerErrors = ref([])
    const isFallbackActive = ref(false)

    // Engine instances
    // Reactive so the computed state below follows engine changes; shallow so
    // the engine's own refs are not unwrapped
    const engine = shallowRef(null)
    /** What connect() is waiting for: idle | preparing | language-pack | model | microphone | ready */
    const connectStep = ref('idle')

    // Of the recording
    let isEnding = false
    let isPaused = false
    let isTakingOver = false
    let onResume = null

    // Callbacks
    const onProviderChangeCallback = options.onProviderChange || null

    /**
     * Load provider configuration from multiple sources
     */
    function loadProviderConfig() {
        // Priority: options parameter > OC.InitialState > default
        const initialState = loadState('scribe', 'config') || {}

        // Determine provider
        let provider = options.provider
            || initialState.provider
            || Provider.TRANSFORMERS

        // Normalize provider name
        provider = provider.toLowerCase().trim()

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

    /** What the user has to wait for while the given engine connects */
    function stepFor(provider) {
        return provider === Provider.WEBSPEECH ? 'microphone' : provider === Provider.TRANSFORMERS ? 'model' : 'preparing'
    }

    /** Engines that can be used now, best first */
    function listCandidates(config, except = []) {
        return FALLBACK_ORDER.filter((provider) => {
            if (except.includes(provider) || !isEngineAllowed(provider, config)) return false
            const errors = validateProviderConfig(provider, config)
            if (errors.length) debug('Engine: Skipping provider', { provider, errors })
            return !errors.length
        })
    }

    /**
     * Select best provider based on config and capabilities
     */
    function selectProvider(preferredProvider, config) {
        const isUsable = isEngineAllowed(preferredProvider, config) && !validateProviderConfig(preferredProvider, config).length
        const provider = isUsable ? preferredProvider : listCandidates(config)[0]
        if (!provider) {
            error('Engine: No valid provider available')
            throw new Error('No valid transcription provider available. Please configure a provider in settings.')
        }
        debug('Engine: Selected provider', provider)
        return provider
    }

    /**
     * Create engine instance for provider
     */
    function createEngine(provider, config) {
        debug('Engine: Creating engine instance', provider)

        switch (provider) {
            case Provider.TRANSFORMERS:
                return useClientSideTranscription()

            case Provider.WHISPERLIVEKIT:
                return useWhisperLiveKitAdapter(config.wsUrl)

            case Provider.WEBSPEECH:
                return useWebSpeechAdapter({ language: config.language })

            default:
                throw new Error(`Unknown provider: ${provider}`)
        }
    }

    function announce(provider) {
        const providerName = {
            [Provider.TRANSFORMERS]: t('scribe', 'Transformers.js (browser)'),
            [Provider.WHISPERLIVEKIT]: t('scribe', 'WhisperLiveKit (server)'),
            [Provider.WEBSPEECH]: t('scribe', 'Browser speech recognition (on-device)')
        }[provider]
        showInfo(t('scribe', 'Switching to {provider}...', { provider: providerName }))
    }

    /** What an engine reports only counts while it is in use, not before and not after */
    function connectEngine(own, provider, config, connectOptions) {
        const whileUsed = callback => (...args) => engine.value === own ? callback?.(...args) : undefined
        return own.connect({
            ...connectOptions,
            onSegments: whileUsed(connectOptions.onSegments),
            onBuffer: whileUsed(connectOptions.onBuffer),
            onReconnected: whileUsed(connectOptions.onReconnected),
            onConnectionLost: whileUsed(() => takeOver(provider, config, connectOptions)),
        })
    }

    /**
     * An engine has failed in the middle of a recording. It stays until another one
     * is ready: it may come back, and maybe there is no other.
     */
    async function takeOver(failed, config, connectOptions) {
        if (isTakingOver || isEnding) return
        isTakingOver = true
        connectOptions.onConnectionLost?.()
        const old = engine.value
        for (const provider of listCandidates(config, [failed])) {
            // Nobody may listen during a pause
            if (isPaused) await new Promise(resolve => { onResume = resolve })
            const own = createEngine(provider, config)
            announce(provider)
            const isReady = await connectEngine(own, provider, config, connectOptions).then(() => true, (err) => {
                error(`Engine: ${provider} could not take over`, err)
                return false
            })
            const isBack = old?.connectionState?.value === ConnectionState.CONNECTED
            if (!isReady || engine.value !== old || isEnding || isBack) {
                own.disconnect()
                if (isReady) break
                continue
            }
            engine.value = own
            activeProvider.value = provider
            isFallbackActive.value = true
            // It would go on trying
            old.disconnect()
            if (isPaused) own.pause?.()
            onProviderChangeCallback?.(failed, provider)
            connectOptions.onReconnected?.()
            break
        }
        isTakingOver = false
    }

    /**
     * Connect to transcription engine
     */
    async function connect(connectOptions = {}) {
        debug('Engine: Connecting...')
        isEnding = isPaused = isTakingOver = false
        connectStep.value = 'preparing'

        // Initialize browser capabilities
        await initializeCapabilities()

        // Load provider configuration
        const { provider, config } = loadProviderConfig()
        if (connectOptions.language) config.language = connectOptions.language
        config.source = connectOptions.source || 'microphone'

        // Fresh per-connect check — NEVER cache (Chrome field-trial fragility)
        const bcp47 = mapToBcp47(config.language)
        config.webSpeechStatus = await checkWebSpeechAvailability(bcp47)
        debug('Engine: Web Speech on-device availability', config.webSpeechStatus)

        // 'downloadable' means Chrome can fetch the on-device language pack —
        // e.g. after a browser update or on a new origin/profile. The connect
        // click provides the required user activation, so install it now
        // instead of failing the session with a config error.
        if (isEngineAllowed(Provider.WEBSPEECH, config) && provider === Provider.WEBSPEECH && (config.webSpeechStatus === 'downloadable' || config.webSpeechStatus === 'downloading')) {
            debug('Engine: Installing Web Speech language pack', bcp47)
            connectStep.value = 'language-pack'
            try {
                await installWebSpeechLanguage(bcp47)
                config.webSpeechStatus = await checkWebSpeechAvailability(bcp47)
                debug('Engine: Web Speech availability after install', config.webSpeechStatus)
            } catch (e) {
                warn('Engine: Web Speech language pack install failed', e)
            }
        }

        // A preferred engine that is not usable here (e.g. browser speech in
        // Firefox) is not an error: selectProvider() moves on to the next one
        providerErrors.value = validateProviderConfig(provider, config)

        const first = selectProvider(provider, config)
        let reason
        for (const candidate of [first, ...listCandidates(config, [first])]) {
            if (candidate !== first) announce(candidate)
            activeProvider.value = candidate
            connectStep.value = stepFor(candidate)
            isFallbackActive.value = candidate !== provider
            const own = engine.value = createEngine(candidate, config)
            try {
                await connectEngine(own, candidate, config, connectOptions)
                debug('Engine: Connected successfully', candidate)
                connectStep.value = 'ready'
                return
            } catch (err) {
                error(`Engine: ${candidate} did not connect`, err)
                own.disconnect()
                // Another engine would be refused the microphone just the same
                if (/: not-allowed/.test(err?.message)) throw err
                reason = err
            }
        }
        connectStep.value = 'idle'
        showError(t('scribe', 'Failed to connect to any transcription provider.'))
        throw reason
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
        if (!engine.value?.finish) return true
        let timer
        const timeout = new Promise((resolve) => {
            timer = setTimeout(() => {
                warn('Engine: Timed out waiting for final results')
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

        isFallbackActive.value = false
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

        engine.value.sendAudio(data)
    }

    /**
     * Clear all segments
     */
    function clearSegments() {
        if (!engine.value) {
            return
        }

        engine.value.clearSegments()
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

    /**
     * Check if specific provider is available
     */
    function isProviderAvailable(provider) {
        if (provider === Provider.WEBSPEECH) {
            // Requires an async availability check; only known after connect()
            return false
        }
        const { config } = loadProviderConfig()
        const errors = validateProviderConfig(provider, config)
        return errors.length === 0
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
        isConnected,
        isConnecting,
        connectionState,
        reconnectAttempt,
        segments,
        transcriptionLag,
        browserCapabilities,
        providerErrors,
        isFallbackActive,

        // Methods
        connect,
        pause,
        resume,
        finish,
        disconnect,
        sendAudio,
        clearSegments,

        // Utilities
        getProviderInfo,
        isProviderAvailable,
        detectBrowserCapabilities: initializeCapabilities,

        // Constants
        Provider,
        ConnectionState
    }
}
