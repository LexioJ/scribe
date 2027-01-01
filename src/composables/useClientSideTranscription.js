/**
 * Client-side Transcription Composable using Transformers.js
 *
 * Browser-based offline speech transcription with speaker diarization
 * Wraps the Transformers.js worker for production-ready offline transcription.
 *
 * Features:
 * - Offline transcription (no server required)
 * - Model selection (base/small) from admin config
 * - Speaker diarization (4 speakers max: A, B, C, D)
 * - Progress tracking for model downloads
 * - Graceful error handling and recovery
 * - Exact same interface as WhisperLiveKitAdapter
 */

import { ref, shallowRef, onBeforeUnmount } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { loadState } from '@nextcloud/initial-state'
import { generateFilePath, generateUrl } from '@nextcloud/router'
import { debug, warn, error } from '../utils/logger.js'
import { dropRepeatedStart } from '../utils/sections.js'
import { isKeptPage, partAddress } from '../utils/offlineStart.js'
import { WHISPER_MODEL } from '../utils/browserModels.js'
import { tellError } from '../utils/tell.js'

// Connection states (matching WhisperLiveKitAdapter)
export const ConnectionState = {
    DISCONNECTED: 'disconnected',
    CONNECTING: 'connecting',
    CONNECTED: 'connected',
    RECONNECTING: 'reconnecting',
    FAILED: 'failed'
}

// Processing parameters
// WINDOW_SIZE was 30s originally; shortened so the live caption reacts in
// ~window+inference time instead of 35s+. Inference per window MUST stay
// below the window duration (single-slot queue in the worker drops whole
// windows on sustained backlog) — verified with base/WASM in the E2E runs.
const WINDOW_SIZE = 12 // seconds - process in 12-second windows
const OVERLAP_S = 5 // seconds of already-sent audio kept as context for the next window
const SAMPLE_RATE = 16000 // Hz
const MIN_FINAL_AUDIO_S = 0.3 // Shorter leftovers at stop contain no usable speech
const LEAD_S = 1 // Kept of skipped silence: somebody may have begun to speak in it
const LOUD = 0.01 // Mean level of speech, far above the noise of a room
const JITTER_S = 0.1 // Times of the same word differ by that in two windows
const MAX_SEGMENTS = 1000 // Keep last 1000 segments
const MAX_BUFFER_DURATION = 120 // Maximum buffer duration in seconds (2 minutes)
const MAX_BUFFER_SAMPLES = MAX_BUFFER_DURATION * SAMPLE_RATE // Maximum samples in buffer

/**
 * Client-side transcription composable
 *
 * @returns {Object} Transcription interface matching WhisperLiveKitAdapter
 */
export function useClientSideTranscription() {
    // State (matching WhisperLiveKitAdapter interface)
    const isConnecting = ref(false)
    const isConnected = ref(false)
    const connectionState = ref(ConnectionState.DISCONNECTED)
    const segments = shallowRef([])
    const transcriptionLag = ref(0)
    const reconnectAttempt = ref(0)

    // Worker state
    let worker = null
    let workerReady = false
    let workerInitializing = false

    // Audio buffering for sliding window
    let audioBuffer = []
    // Absolute time (seconds since recording start) of the first sample in
    // audioBuffer. Differs from lastProcessedTime because the buffer keeps
    // OVERLAP_S seconds of already-transcribed audio as context.
    let bufferStartTime = 0
    // Absolute end time of audio already sent for transcription; the worker
    // uses it as the stitch boundary to avoid re-emitting overlap content.
    let lastProcessedTime = 0
    let processingTimeout = null
    let finishResolve = null
    // The worker recognizes one window and keeps one more waiting
    let isRecognizing = false
    let isWaiting = false
    // The last words of a window, which the next one hears better
    let held = null
    let mayHold = false
    // … and those the page has written itself. A window that comes all the same has them once more.
    let rescued = null

    // Callbacks
    let onSegmentCallback = null
    let onSegmentsCallback = null
    let onSilenceCallback = null
    let onLagUpdateCallback = null
    let onBufferCallback = null
    let onDroppedCallback = null // This computer is too slow at the moment, and some seconds were left out
    let onConnectionLostCallback = null
    let onReconnectedCallback = null

    // Model configuration
    let modelDownloadProgress = 0

    // Config promise
    let configReadyResolve = null
    let configReadyPromise = new Promise((r) => (configReadyResolve = r))

    /**
     * Get config ready promise
     */
    function getConfigReady() {
        return configReadyPromise
    }

    /**
     * Initialize worker with model
     */
    async function initializeWorker(languageOverride = null) {
        if (workerInitializing || (workerReady && worker)) {
            debug('ClientSide: Worker already initialized or initializing')
            return
        }

        workerInitializing = true
        connectionState.value = ConnectionState.CONNECTING
        isConnecting.value = true

        try {
            const config = loadState('scribe', 'config') || {}

            // Normalize configured language ('de-DE' → 'de') for Whisper's
            // forced-language decoding; undefined keeps Whisper's auto-detect.
            const wantedLanguage = languageOverride || config.language
            const language = typeof wantedLanguage === 'string' && wantedLanguage.trim()
                ? wantedLanguage.trim().toLowerCase().split(/[-_]/)[0]
                : undefined

            const tfModel = WHISPER_MODEL.id

            debug('ClientSide: Initializing worker with model', tfModel)

            // Load worker as a module worker (ES module syntax)
            // The worker uses static imports that are bundled by Vite
            // Note: Vite outputs to js/scribe-transcription.worker.mjs
            // Add cache-busting using build timestamp to force browser to reload
            const buildTime = '__BUILD_TIME__' // Will be replaced by Vite
            const script = 'scribe-transcription.worker.mjs'
            const workerUrl = isKeptPage() ? partAddress(script) : `${generateFilePath('scribe', 'js', script)}?v=${Date.now()}`

            debug('[Scribe] ClientSide: Worker URL:', workerUrl)
            debug('[Scribe] ClientSide: Worker type:', 'module')

            worker = new Worker(workerUrl, { type: 'module' })

            // The page of whoever uses this says what is wrong: while it starts, something else may still take over
            let refuse = null
            const broken = new Promise((resolve, reject) => { refuse = reject })
            broken.catch(() => {})
            worker.onerror = (event) => {
                error('[Scribe] Worker error', `${event.message} (${event.filename}:${event.lineno})`)

                // Update error state
                connectionState.value = ConnectionState.FAILED
                workerInitializing = false
                isConnecting.value = false

                const isStarting = !isConnected.value
                refuse(new Error(`Worker failed: ${event.message}`))
                writeHeld()
                if (!isStarting) onConnectionLostCallback?.()

                // Cleanup leaked worker
                if (worker) {
                    worker.terminate()
                    worker = null
                }

            }

            // Wait for worker to be ready
            await Promise.race([broken, new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    error('[Scribe] ClientSide: Worker initialization timeout')
                    error('[Scribe] ClientSide: Worker never sent "ready" message')
                    error('[Scribe] ClientSide: Check browser console for worker errors')
                    error('[Scribe] ClientSide: Check Application → Service Workers for worker-specific errors')
                    error('[Scribe] ClientSide: Current worker URL:', workerUrl)
                    reject(new Error('Worker initialization timeout'))
                }, 30000) // 30 second timeout for worker initialization

                const readyHandler = (event) => {
                    debug('[Scribe] ClientSide: Worker message received:', event.data)
                    if (event.data.type === 'ready') {
                        debug('[Scribe] ClientSide: Worker ready message received')
                        clearTimeout(timeout)
                        worker.removeEventListener('message', readyHandler)
                        // Set up the permanent message handler after ready
                        worker.addEventListener('message', handleWorkerMessage)
                        resolve()
                    }
                }

                debug('[Scribe] ClientSide: Waiting for worker ready message...')
                worker.addEventListener('message', readyHandler)
            })])

            workerReady = true
            debug('ClientSide: Worker ready, initializing model...')

            // Initialize model
            await Promise.race([broken, new Promise((resolve, reject) => {
                debug('[Scribe] ClientSide: Starting model initialization...')
                const timeout = setTimeout(() => {
                    error('[Scribe] ClientSide: Model initialization timeout')
                    error('[Scribe] ClientSide: Model failed to initialize within 2 minutes')
                    error('[Scribe] ClientSide: Model:', tfModel)
                    reject(new Error('Model initialization timeout'))
                }, 120000) // 2 minute timeout for model download

                const initHandler = (event) => {
                    debug('[Scribe] ClientSide: Model init message:', event.data)
                    if (event.data.type === 'initialized') {
                        debug('[Scribe] ClientSide: Model initialized successfully')
                        clearTimeout(timeout)
                        worker.removeEventListener('message', initHandler)
                        resolve(event.data.data)
                    } else if (event.data.type === 'error') {
                        error('[Scribe] ClientSide: Model initialization error:', event.data.data?.error)
                        clearTimeout(timeout)
                        worker.removeEventListener('message', initHandler)
                        reject(new Error(event.data.data?.error || 'Unknown error'))
                    } else if (event.data.type === 'progress') {
                        // Track model download progress
                        modelDownloadProgress = event.data.data?.progress
                        debug('[Scribe] ClientSide: Model download progress:', {
                            progress: modelDownloadProgress,
                            status: event.data.data?.status
                        })
                    }
                }

                worker.addEventListener('message', initHandler)

                debug('[Scribe] ClientSide: Sending init message to worker:', { model: tfModel })
                // Send init message
                const modelServeUrl = `${window.location.origin}${generateUrl('/apps/scribe/api/models/serve')}`

                worker.postMessage({
                    type: 'init',
                    data: { model: tfModel, options: {}, modelServeUrl, language }
                })
            })])

            workerInitializing = false
            isConnected.value = true
            connectionState.value = ConnectionState.CONNECTED
            isConnecting.value = false

            debug('ClientSide: Worker initialized successfully')
            if (configReadyResolve) configReadyResolve()

        } catch (err) {
            workerInitializing = false
            isConnected.value = false
            connectionState.value = ConnectionState.FAILED
            isConnecting.value = false

            error('ClientSide: Worker initialization failed', err)
            throw err
        }
    }

    /**
     * Handle messages from worker
     * Worker sends messages in format: { type, data }
     * where data contains the payload properties
     */
    function handleWorkerMessage(event) {
        const { type, data } = event.data

        debug('[Scribe] ClientSide: Worker message received:', { type, data })

        switch (type) {
            case 'segment':
                handleSegment(rescued ? withoutRescued(data) : data)
                break

            case 'held':
                held = data
                break

            case 'dropped':
                onDroppedCallback?.()
                break

            case 'flushed':
                finishResolve?.()
                break

            case 'transcription_complete':
                handleWindowDone()
                debug('ClientSide: Transcription complete')
                break

            case 'progress':
                debug('ClientSide: Progress update', { progress: data?.progress, status: data?.status })
                break

            case 'error':
                handleError(data)
                break

            default:
                debug('ClientSide: Unknown message type', { type })
        }
    }

    /**
     * Handle transcription segment from worker
     */
    function handleSegment(segmentData) {
        const { text, start, end, speaker, words } = segmentData

        // Create segment object
        const segment = {
            type: 'segment',
            text: text.trim(),
            start: parseFloat(start),
            end: parseFloat(end),
            speaker: speaker || 'A',
            words // with times, or null
        }

        // Skip empty segments
        if (!segment.text) {
            return
        }

        // Add to segments array
        segments.value = [...segments.value, segment]

        // Prune old segments
        if (segments.value.length > MAX_SEGMENTS) {
            const removed = segments.value.length - MAX_SEGMENTS
            segments.value = segments.value.slice(removed)
            debug('ClientSide: Pruned old segments', { count: removed })
        }

        debug('ClientSide: Segment received', {
            speaker: segment.speaker,
            start: segment.start,
            end: segment.end,
            text: segment.text.substring(0, 50) + (segment.text.length > 50 ? '...' : '')
        })

        // Emit callbacks
        onSegmentCallback?.(segment)
        onSegmentsCallback?.(segments.value)
    }

    /** Nobody waits for the worker any longer, or it is broken: what it holds back is better than nothing */
    function writeHeld() {
        if (!held) return
        rescued = held
        held = null
        handleSegment(rescued)
    }

    /** What is new in a window that comes later than that. Its first words may be another hearing of the same. */
    function withoutRescued(segment) {
        if (!segment.words) return { ...segment, text: dropRepeatedStart(rescued.text, segment.text) }
        const until = (rescued.words?.at(-1) ?? rescued).end - JITTER_S
        const words = segment.words.filter(({ start }) => start >= until)
        return { ...segment, words, text: words.map(({ text }) => text).join(' '), start: Math.max(segment.start, words[0]?.start ?? 0) }
    }

    function handleWindowDone() {
        isRecognizing = isWaiting
        isWaiting = false
    }

    /**
     * Handle worker error
     */
    function handleError(errorData) {
        handleWindowDone()
        const errorMessage = errorData.error || 'Unknown error'
        error('ClientSide: Worker error', errorMessage)
        // While it starts, connect() fails with it, and something else may take over
        if (!isConnected.value) return
        tellError(t('scribe', 'Transcription error: {error}', { error: errorMessage }, undefined, { escape: false, sanitize: false }))
    }

    /**
     * Connect to client-side transcription
     */
    async function connect(options = {}) {
        debug('ClientSide: Connecting...')

        // Store callbacks
        onSegmentCallback = options.onSegment
        onSegmentsCallback = options.onSegments
        onSilenceCallback = options.onSilence
        onLagUpdateCallback = options.onLagUpdate
        onBufferCallback = options.onBuffer
        onDroppedCallback = options.onDropped
        onConnectionLostCallback = options.onConnectionLost
        onReconnectedCallback = options.onReconnected

        try {
            await initializeWorker(options.language)
            debug('ClientSide: Connected')
        } catch (err) {
            connectionState.value = ConnectionState.FAILED
            throw err
        }
    }

    /**
     * Send audio to worker for transcription
     * Implements sliding window processing with bounded buffer
     */
    function sendAudio(data) {
        if (!workerReady || !isConnected.value) {
            warn('ClientSide: Worker not ready, dropping audio')
            return
        }

        try {
            // Handle multiple audio data formats
            let audioData

            if (data instanceof Float32Array) {
                // Already in correct format
                audioData = data
            } else if (data instanceof ArrayBuffer) {
                // Convert ArrayBuffer to Float32Array
                audioData = new Float32Array(data)
            } else if (data instanceof Int16Array) {
                // Convert Int16 to Float32 (normalize to [-1, 1])
                audioData = new Float32Array(data.length)
                for (let i = 0; i < data.length; i++) {
                    audioData[i] = data[i] / 32768.0
                }
            } else {
                warn('ClientSide: Unsupported audio format', {
                    type: typeof data,
                    constructor: data?.constructor?.name
                })
                return
            }

            // Verify audioData is valid before sending
            if (!audioData || audioData.length === 0) {
                warn('ClientSide: Empty audio data')
                return
            }

            // Add to buffer
            audioBuffer.push(audioData)

            // Calculate buffer duration
            const totalSamples = audioBuffer.reduce((sum, arr) => sum + arr.length, 0)
            const bufferDuration = totalSamples / SAMPLE_RATE

            // Prevent unbounded buffer growth
            if (totalSamples > MAX_BUFFER_SAMPLES) {
                warn('ClientSide: Buffer exceeds maximum size, processing immediately')
                processAudioWindow({ goesOn: true })
                return
            }

            // Process when we have enough audio (30-second window)
            if (bufferDuration >= WINDOW_SIZE) {
                processAudioWindow({ goesOn: true })
            }

        } catch (err) {
            error('ClientSide: Error processing audio', err)
        }
    }

    /**
     * Process audio window through worker
     *
     * @param {boolean} options.goesOn its end is a part of the next window as well
     */
    function processAudioWindow({ goesOn = false } = {}) {
        if (!workerReady || audioBuffer.length === 0) {
            return
        }

        try {
            // Combine audio chunks
            const totalSamples = audioBuffer.reduce((sum, arr) => sum + arr.length, 0)
            const combinedAudio = new Float32Array(totalSamples)
            let offset = 0

            for (const chunk of audioBuffer) {
                combinedAudio.set(chunk, offset)
                offset += chunk.length
            }

            // The window's audio begins at bufferStartTime; everything before
            // lastProcessedTime within it is overlap the worker has already
            // transcribed and must not re-emit (stitch boundary).
            const windowStartTime = bufferStartTime
            const stitchFrom = lastProcessedTime

            // Send to worker for transcription
            isWaiting = isRecognizing
            isRecognizing = true
            worker.postMessage({
                type: 'transcribe',
                data: {
                    audio: combinedAudio,
                    startTime: windowStartTime,
                    stitchFrom,
                    goesOn
                }
            })
            mayHold = goesOn

            // Update state
            const windowDuration = combinedAudio.length / SAMPLE_RATE
            lastProcessedTime = windowStartTime + windowDuration

            // Keep OVERLAP_S seconds of the tail as context for the next window
            const overlapSamples = OVERLAP_S * SAMPLE_RATE
            if (totalSamples > overlapSamples) {
                audioBuffer = [combinedAudio.slice(totalSamples - overlapSamples)]
                bufferStartTime = lastProcessedTime - OVERLAP_S
            } else {
                // Window shorter than the overlap (e.g. flush on stop): keep nothing
                audioBuffer = []
                bufferStartTime = lastProcessedTime
            }

            debug('ClientSide: Processed audio window', {
                duration: windowDuration.toFixed(2),
                startTime: windowStartTime.toFixed(2),
                stitchFrom: stitchFrom.toFixed(2),
                endTime: lastProcessedTime.toFixed(2)
            })

        } catch (err) {
            error('ClientSide: Error processing audio window', err)
        }
    }

    const bufferedSeconds = () => audioBuffer.reduce((sum, arr) => sum + arr.length, 0) / SAMPLE_RATE
    /** Without the part kept as context from the window before */
    const hasNewAudio = () => bufferStartTime + bufferedSeconds() - lastProcessedTime >= MIN_FINAL_AUDIO_S

    /** The sound at the end of the last window goes, so no other one will hear it again */
    function releaseHeld() {
        if (mayHold) worker?.postMessage({ type: 'release' })
        mayHold = false
    }

    /**
     * For callers who know when people speak: recognize what there is at a
     * pause. The next window starts afresh, which avoids words cut in half.
     *
     * @returns {boolean} false while the recognizer is busy. It keeps only one
     *   window waiting, so try again a little later.
     */
    function endWindow() {
        if (isRecognizing) return false
        if (hasNewAudio()) processAudioWindow()
        releaseHeld()
        audioBuffer = []
        bufferStartTime = lastProcessedTime
        return true
    }

    /**
     * Forget sound in which nobody spoke. It costs time, and Whisper makes up
     * text for it. Loud sound is kept: then the caller must have missed somebody.
     */
    function skipSilence(leadSeconds = LEAD_S) {
        const seconds = bufferedSeconds()
        if (seconds <= leadSeconds || audioBuffer.some(isLoud)) return
        const samples = new Float32Array(Math.round(seconds * SAMPLE_RATE))
        audioBuffer.reduce((offset, chunk) => { samples.set(chunk, offset); return offset + chunk.length }, 0)
        const lead = samples.slice(samples.length - leadSeconds * SAMPLE_RATE)
        audioBuffer = lead.length ? [lead] : []
        releaseHeld()
        bufferStartTime += seconds - leadSeconds
        lastProcessedTime = Math.max(lastProcessedTime, bufferStartTime)
    }

    const isLoud = (samples) => Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length) > LOUD

    /**
     * Transcribe the audio not yet covered by a full window and resolve once
     * the worker has delivered everything. Call disconnect() afterwards.
     */
    function finish() {
        if (!workerReady || !worker) {
            return Promise.resolve()
        }
        if (hasNewAudio()) {
            processAudioWindow()
        }
        return new Promise((resolve) => {
            finishResolve = resolve
            worker.postMessage({ type: 'flush' })
        })
    }

    /**
     * Disconnect and cleanup
     */
    function disconnect() {
        debug('ClientSide: Disconnecting...')

        isConnected.value = false
        isConnecting.value = false
        connectionState.value = ConnectionState.DISCONNECTED

        finishResolve = null
        isRecognizing = false
        isWaiting = false
        held = null
        mayHold = false
        rescued = null

        // Cleanup worker. Detach it first so the delayed terminate() can't hit
        // the worker of a session started in the meantime.
        if (worker) {
            const oldWorker = worker
            worker = null
            oldWorker.postMessage({ type: 'cleanup' })
            setTimeout(() => oldWorker.terminate(), 500)
        }

        // Clear state
        workerReady = false
        workerInitializing = false
        audioBuffer = []
        bufferStartTime = 0
        lastProcessedTime = 0
        modelDownloadProgress = 0

        // Reset config promise
        configReadyPromise = new Promise((r) => (configReadyResolve = r))

        debug('ClientSide: Disconnected')
    }

    /**
     * Manual reconnect (re-initialize worker)
     */
    async function manualReconnect() {
        debug('ClientSide: Manual reconnect...')

        // Cleanup existing worker
        if (worker) {
            worker.terminate()
            worker = null
        }

        workerReady = false
        workerInitializing = false

        // Re-initialize
        try {
            await initializeWorker()
            debug('ClientSide: Reconnected successfully')
        } catch (err) {
            error('ClientSide: Reconnect failed', err)
            throw err
        }
    }

    /**
     * Get current model download progress (0-100)
     */
    function getModelProgress() {
        return modelDownloadProgress
    }

    /**
     * Check if models are downloaded
     */
    function isModelReady() {
        return workerReady && isConnected.value
    }

    // Cleanup on unmount
    onBeforeUnmount(() => {
        disconnect()
    })

    return {
        // State
        isConnecting,
        isConnected,
        connectionState,
        reconnectAttempt,
        segments,
        transcriptionLag,

        // Methods
        connect,
        finish,
        writeHeld,
        disconnect,
        sendAudio,
        endWindow,
        skipSilence,
        manualReconnect,

        // Utilities
        configReady: getConfigReady,
        ConnectionState,
        getModelProgress,
        isModelReady
    }
}
