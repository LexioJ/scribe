import { ref, shallowRef, onBeforeUnmount, getCurrentInstance } from 'vue'
import { debug, error } from '../../utils/logger.js'
import { getSpeechRecognitionCtor, mapToBcp47 } from '../../utils/webSpeech.js'

export const ConnectionState = {
    DISCONNECTED: 'disconnected',
    CONNECTING: 'connecting',
    CONNECTED: 'connected',
    RECONNECTING: 'reconnecting',
    FAILED: 'failed'
}

// Errors after which restarting is pointless
const FATAL_ERRORS = ['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture', 'phrases-not-supported']

// onend within this window of the last start counts as a rapid restart
const RAPID_RESTART_WINDOW_MS = 1000
const MAX_RAPID_RESTARTS = 5

/**
 * Adapter for the on-device Web Speech API (Chrome Desktop).
 *
 * Differences from the other adapters:
 * - SpeechRecognition captures the microphone itself; sendAudio() is a no-op.
 * - Interim results feed Stage 1 via onBuffer; final results become segments.
 * - Timestamps come from an app-side timer (API timestamps are unreliable).
 * - No diarization: speaker is always 'A' (same as Transformers.js).
 *
 * @param {{language?: string, track?: MediaStreamTrack}} config With a track, Chrome
 *   recognizes that sound instead of the microphone
 */
export function useWebSpeechAdapter(config = {}) {
    const language = mapToBcp47(config.language || 'en')
    const sound = config.track ? [config.track] : []

    const isConnecting = ref(false)
    const isConnected = ref(false)
    const connectionState = ref(ConnectionState.DISCONNECTED)
    const segments = shallowRef([])
    const transcriptionLag = ref(0)
    const reconnectAttempt = ref(0)
    const MAX_SEGMENTS = 1000

    let recognition = null
    let manualDisconnect = false
    let isPaused = false
    let isListening = false // recognizer started and not yet ended
    let finishResolve = null
    let sessionStartTime = null
    let lastSegmentEnd = 0
    let lastStartTime = 0
    let rapidRestarts = 0
    let callbacks = {}
    let configReadyResolve = null
    let configReadyPromise = new Promise((r) => (configReadyResolve = r))

    function getConfigReady() {
        return configReadyPromise
    }

    function elapsedSeconds() {
        return sessionStartTime ? (Date.now() - sessionStartTime) / 1000 : 0
    }

    function addSegment(text) {
        const end = elapsedSeconds()
        const segment = {
            type: 'segment',
            text,
            start: lastSegmentEnd,
            end,
            speaker: 'A' // no diarization; manual assignment in App.vue
        }
        lastSegmentEnd = end

        const newSegments = [...segments.value, segment]
        if (newSegments.length > MAX_SEGMENTS) {
            newSegments.splice(0, newSegments.length - MAX_SEGMENTS)
        }
        segments.value = newSegments

        debug('WebSpeech Segment', `${text.substring(0, 80)}${text.length > 80 ? '...' : ''}`)
        callbacks.onSegment?.(segment)
        callbacks.onSegments?.(segments.value)
    }

    /**
     * Strip Chrome's non-speech annotations from recognition output:
     * asterisk markers like "*lacht *" and parenthesized sound descriptions
     * like "(Sie lacht.)", "(Sie lachen)", "(Applaus)", "(Musik)".
     * @param {string} text - Raw transcript from the recognizer
     * @returns {string} Cleaned text
     */
    function stripNoiseAnnotations(text) {
        return text
            .replace(/\*[^*]*\*/g, '')
            .replace(/\((?:[^)]*(?:lach|applaus|musik|räusper|husten|seufz)[^)]*)\)/gi, '')
            .replace(/\s+/g, ' ')
            .trim()
    }

    function handleResult(event) {
        let interim = ''
        for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i]
            const transcript = result[0]?.transcript || ''
            if (result.isFinal) {
                const text = stripNoiseAnnotations(transcript)
                if (text) {
                    addSegment(text)
                }
            } else {
                interim += transcript
            }
        }
        // Stage 1 caption via buffer updates
        callbacks.onBuffer?.({ text: stripNoiseAnnotations(interim), speaker: 'A', isProcessing: false })
    }

    function fail(reason) {
        const wasConnected = isConnected.value
        isConnecting.value = false
        isConnected.value = false
        connectionState.value = ConnectionState.FAILED
        if (recognition) {
            const rec = recognition
            recognition = null
            rec.onstart = rec.onresult = rec.onerror = rec.onend = null
            try { rec.abort() } catch (e) { /* already stopped */ }
        }
        error('WebSpeech: failed', reason)
        if (wasConnected) {
            callbacks.onConnectionLost?.()
        }
    }

    function startRecognition() {
        lastStartTime = Date.now()
        isListening = true
        recognition.start(...sound)
    }

    function connect(options = {}) {
        return new Promise((resolve, reject) => {
            callbacks = options
            manualDisconnect = false
            isPaused = false
            rapidRestarts = 0

            const Ctor = getSpeechRecognitionCtor()
            if (!Ctor) {
                connectionState.value = ConnectionState.FAILED
                reject(new Error('Web Speech API not available in this browser'))
                return
            }

            isConnecting.value = true
            connectionState.value = ConnectionState.CONNECTING

            recognition = new Ctor()
            recognition.lang = language
            recognition.continuous = true
            recognition.interimResults = true
            recognition.processLocally = true // NEVER allow silent cloud fallback

            let settled = false

            recognition.onstart = () => {
                isConnecting.value = false
                isConnected.value = true
                connectionState.value = ConnectionState.CONNECTED
                if (!sessionStartTime) {
                    sessionStartTime = Date.now()
                }
                if (configReadyResolve) {
                    configReadyResolve()
                    configReadyResolve = null
                }
                if (!settled) {
                    settled = true
                    resolve()
                }
            }

            recognition.onresult = handleResult

            recognition.onerror = (event) => {
                const code = event.error || 'unknown'
                debug('WebSpeech: error event', code)
                if (FATAL_ERRORS.includes(code)) {
                    const err = new Error(`Web Speech error: ${code}`)
                    fail(err)
                    if (!settled) {
                        settled = true
                        reject(err)
                    }
                }
                // 'no-speech' and 'aborted' are benign; onend handles restart
            }

            recognition.onend = () => {
                isListening = false
                if (isPaused && !manualDisconnect) {
                    return // resume() starts the recognizer again
                }
                if (manualDisconnect || !recognition) {
                    isConnected.value = false
                    connectionState.value = ConnectionState.DISCONNECTED
                    finishResolve?.()
                    return
                }
                // Chrome ends continuous recognition after silence — restart.
                if (Date.now() - lastStartTime < RAPID_RESTART_WINDOW_MS) {
                    rapidRestarts++
                    if (rapidRestarts >= MAX_RAPID_RESTARTS) {
                        const err = new Error('Web Speech recognition keeps stopping')
                        fail(err)
                        if (!settled) {
                            settled = true
                            reject(err)
                        }
                        return
                    }
                } else {
                    rapidRestarts = 0
                }
                debug('WebSpeech: recognition ended, restarting')
                try {
                    startRecognition()
                } catch (e) {
                    fail(e)
                    if (!settled) {
                        settled = true
                        reject(e)
                    }
                }
            }

            try {
                startRecognition()
            } catch (e) {
                fail(e)
                if (!settled) {
                    settled = true
                    reject(e)
                }
            }
        })
    }

    /**
     * Stop listening while the session is paused. The recognizer owns the
     * microphone, so pausing the MediaRecorder alone would keep it listening.
     */
    function pause() {
        if (!recognition || isPaused) return
        isPaused = true
        try { recognition.stop() } catch (e) { /* already stopped */ }
    }

    function resume() {
        if (!recognition || !isPaused) return
        isPaused = false
        // Still winding down from pause(): onend restarts it
        if (isListening) return
        try {
            startRecognition()
        } catch (e) {
            fail(e)
        }
    }

    /**
     * Stop listening and resolve once the recognizer has delivered its last
     * result. Call disconnect() afterwards.
     */
    function finish() {
        manualDisconnect = true
        if (!recognition || !isListening) {
            return Promise.resolve()
        }
        return new Promise((resolve) => {
            finishResolve = resolve
            try {
                recognition.stop()
            } catch (e) {
                resolve()
            }
        })
    }

    function disconnect() {
        manualDisconnect = true
        isPaused = false
        isListening = false
        finishResolve = null
        if (recognition) {
            const rec = recognition
            recognition = null
            rec.onstart = rec.onresult = rec.onerror = rec.onend = null
            // abort(), not stop(): results are discarded, release the mic now
            try { rec.abort() } catch (e) { /* already stopped */ }
        }
        isConnected.value = false
        isConnecting.value = false
        connectionState.value = ConnectionState.DISCONNECTED
        sessionStartTime = null
        lastSegmentEnd = 0
        configReadyPromise = new Promise((r) => (configReadyResolve = r))
    }

    /**
     * No-op: SpeechRecognition consumes the microphone directly.
     * App.vue's MediaRecorder pipeline keeps running for storage/levels only.
     */
    function sendAudio(data) { // eslint-disable-line no-unused-vars
    }

    function clearSegments() {
        segments.value = []
    }

    function manualReconnect() {
        disconnect()
        return connect(callbacks || {})
    }

    if (getCurrentInstance()) {
        onBeforeUnmount(() => {
            disconnect()
            callbacks = {}
        })
    }

    return {
        isConnecting,
        isConnected,
        connectionState,
        reconnectAttempt,
        segments,
        transcriptionLag,
        connect,
        pause,
        resume,
        finish,
        disconnect,
        sendAudio,
        clearSegments,
        manualReconnect,
        configReady: getConfigReady,
        ConnectionState
    }
}
