import { ref, shallowRef, onBeforeUnmount, getCurrentInstance } from 'vue'
import { debug, error, warn } from '../../utils/logger.js'
import { dropWrittenStart } from '../../utils/sections.js'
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

/** It starts within half a second, and ends as fast. Otherwise it never does, and says nothing about it. */
const START_MS = 5000
const END_MS = 5000
/** So long people have spoken without a single word from it. Measured with 55 minutes of sound: at most 2.7 s. */
const SILENT_MS = 8000
/** Music and typing are loud as well, and there is nothing to recognize: then it waits longer every time */
const LONGEST_SILENT_MS = 60_000

/** Chrome can do it since 151, but does not say for which languages. These two have been measured. */
const MARKED_LANGUAGES = /^(?:de|en)\b/i

/**
 * Adapter for the on-device Web Speech API (Chrome Desktop).
 *
 * Differences from the other adapters:
 * - SpeechRecognition captures the microphone itself; sendAudio() is a no-op.
 * - Interim results feed Stage 1 via onBuffer; final results become segments.
 * - Timestamps come from an app-side timer (API timestamps are unreliable).
 * - No diarization: speaker is always 'A' (same as Transformers.js).
 *
 * @param {{language?: string, track?: MediaStreamTrack, getTrack?: () => MediaStreamTrack|null}} config With a track, the
 *   browser recognizes that sound instead of the microphone. getTrack: it may come later, then begin() has to be called. Without
 *   one nothing is started, because that would open the microphone.
 * @param {boolean} [config.wantsMarks] full stops, commas and capitals, if the browser can set them
 */
export function useWebSpeechAdapter(config = {}) {
    const language = mapToBcp47(config.language || 'en')
    // By the name alone: a track that is missing by mistake must never become the microphone
    const isMicrophone = !('track' in config || 'getTrack' in config)
    const findTrack = () => config.track ?? config.getTrack?.() ?? null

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
    let setsMarks = false
    /** The running text no final result has covered yet */
    let unfinished = ''
    let callbacks = {}
    /** Makes a recognizer. A new one helps if the old one is stuck. */
    let create = null
    let giveUp = () => {}
    let startTimer = null
    let hasStarted = false
    let isSecondTry = false
    let loudMs = 0
    let silentLimit = SILENT_MS
    let configReadyResolve = null
    let configReadyPromise = new Promise((r) => (configReadyResolve = r))

    function getConfigReady() {
        return configReadyPromise
    }

    function elapsedSeconds() {
        return sessionStartTime ? (Date.now() - sessionStartTime) / 1000 : 0
    }

    /** @param {boolean} [isSentence] what was said behind it is still to come, see keepUnfinished() */
    function addSegment(text, isSentence = false) {
        const end = elapsedSeconds()
        const segment = {
            type: 'segment',
            text,
            start: lastSegmentEnd,
            end,
            speaker: 'A', // no diarization; manual assignment in App.vue
            ...(isSentence && { isSentence })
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

    /**
     * Only about half of Chrome's question marks are right. It hears all people as one, so the answer slips into the question:
     * "Wie viel Geld haben wir 12.840 Euro?" A full stop does less harm there, and questions are recognized by their words.
     */
    const withoutQuestionMarks = (text) => setsMarks ? text.replace(/\?/g, '.') : text

    /**
     * With marks, a final result ends with a sentence. Whatever was said behind it comes once more with the next running text,
     * but not if the recognizer is stopped: then up to 40 words would be gone, however long somebody waits. They stay in the
     * running text, and whoever writes it down gets them.
     */
    function keepUnfinished(final, interim) {
        if (interim || !final || !setsMarks) unfinished = interim
        else unfinished = dropWrittenStart(final, unfinished) ?? ''
        // Before a pause everything has been written down already
        if (isPaused) unfinished = interim
        return unfinished
    }

    function handleResult(event) {
        loudMs = 0
        silentLimit = SILENT_MS
        let interim = ''
        const finals = []
        for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i]
            const transcript = result[0]?.transcript || ''
            if (result.isFinal) {
                const text = withoutQuestionMarks(stripNoiseAnnotations(transcript))
                if (text) {
                    finals.push(text)
                    addSegment(text, setsMarks)
                }
            } else {
                interim += transcript
            }
        }
        // Stage 1 caption via buffer updates
        const running = keepUnfinished(finals.join(' '), withoutQuestionMarks(stripNoiseAnnotations(interim)))
        callbacks.onBuffer?.({ text: running, speaker: 'A', isProcessing: false })
    }

    /** Nothing it still says counts */
    function letGo() {
        clearTimeout(startTimer)
        if (!recognition) return
        const rec = recognition
        recognition = null
        rec.onstart = rec.onresult = rec.onerror = rec.onend = null
        try { rec.abort() } catch (e) { /* already stopped */ }
    }

    function fail(reason) {
        const wasConnected = isConnected.value
        isConnecting.value = false
        isConnected.value = false
        connectionState.value = ConnectionState.FAILED
        letGo()
        error('WebSpeech: failed', reason)
        if (wasConnected) {
            if (!manualDisconnect && !isPaused) writeUnfinished()
            callbacks.onConnectionLost?.()
        }
    }

    /** Sharing has ended. There is nothing more to hear, and nothing is wrong. */
    const isOver = () => !isMicrophone && findTrack()?.readyState === 'ended'

    function startRecognition() {
        const track = findTrack()
        if (!isMicrophone && !track) throw new Error('There is no sound to recognize')
        lastStartTime = Date.now()
        isListening = true
        recognition.start(...(isMicrophone ? [] : [track]))
        clearTimeout(startTimer)
        // The very first time, the browser may ask for the microphone, and that takes as long as it takes
        if (hasStarted || !isMicrophone) startTimer = setTimeout(onNoStart, START_MS)
    }

    /** Whatever listens next will not say this again */
    function writeUnfinished() {
        if (!unfinished) return
        addSegment(unfinished)
        unfinished = ''
        callbacks.onBuffer?.({ text: '', speaker: 'A', isProcessing: false })
    }

    function onNoStart() {
        if (isPaused || manualDisconnect || isOver()) return
        if (isSecondTry) return giveUp(new Error('Web Speech recognition does not start'))
        isSecondTry = true
        beginAnew('It does not start')
    }

    /** It is stuck and does not say so: no start, or no word although somebody speaks. The rest of the recording would have no text. */
    function beginAnew(why) {
        warn('WebSpeech: A new recognizer takes over', why)
        letGo()
        writeUnfinished()
        try {
            recognition = create()
            startRecognition()
        } catch (e) {
            giveUp(e)
        }
    }

    /** @param {number} ms in which somebody was loud enough to be recognized */
    function noteSound(ms) {
        if (!recognition || !hasStarted || isPaused || manualDisconnect || isOver()) return
        loudMs += ms
        if (loudMs < silentLimit) return
        loudMs = 0
        silentLimit = Math.min(2 * silentLimit, LONGEST_SILENT_MS)
        beginAnew('Nothing comes although it is loud')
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

            if ('track' in config && !config.track) {
                connectionState.value = ConnectionState.FAILED
                reject(new Error('There is no sound to recognize'))
                return
            }

            isConnecting.value = true
            connectionState.value = ConnectionState.CONNECTING

            unfinished = ''
            hasStarted = isSecondTry = false
            loudMs = 0
            silentLimit = SILENT_MS

            let settled = false
            giveUp = (reason) => {
                fail(reason)
                if (settled) return
                settled = true
                reject(reason)
            }
            const settle = () => {
                isConnecting.value = false
                isConnected.value = true
                connectionState.value = ConnectionState.CONNECTED
                if (configReadyResolve) {
                    configReadyResolve()
                    configReadyResolve = null
                }
                if (!settled) {
                    settled = true
                    resolve()
                }
            }

            create = () => {
                const rec = new Ctor()
                rec.lang = language
                rec.continuous = true
                rec.interimResults = true
                rec.processLocally = true // NEVER allow silent cloud fallback
                setsMarks = Boolean(config.wantsMarks) && 'unspokenPunctuation' in rec && MARKED_LANGUAGES.test(language)
                if (setsMarks) rec.unspokenPunctuation = true
                rec.onstart = () => {
                    clearTimeout(startTimer)
                    hasStarted = true
                    isSecondTry = false
                    if (!sessionStartTime) {
                        sessionStartTime = Date.now()
                    }
                    settle()
                }

                rec.onresult = handleResult

                rec.onerror = (event) => {
                    const code = event.error || 'unknown'
                    debug('WebSpeech: error event', code)
                    if (FATAL_ERRORS.includes(code)) {
                        giveUp(new Error(`Web Speech error: ${code}`))
                    }
                    // 'no-speech' and 'aborted' are benign; onend handles restart
                }

                rec.onend = () => {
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
                    if (isOver()) return
                    // Chrome ends continuous recognition after silence — restart.
                    if (Date.now() - lastStartTime < RAPID_RESTART_WINDOW_MS) {
                        rapidRestarts++
                        if (rapidRestarts >= MAX_RAPID_RESTARTS) {
                            giveUp(new Error('Web Speech recognition keeps stopping'))
                            return
                        }
                    } else {
                        rapidRestarts = 0
                    }
                    debug('WebSpeech: recognition ended, restarting')
                    writeUnfinished()
                    try {
                        startRecognition()
                    } catch (e) {
                        giveUp(e)
                    }
                }
                return rec
            }
            recognition = create()

            // The sound comes later, see begin()
            if (!isMicrophone && !findTrack()) return settle()
            try {
                startRecognition()
            } catch (e) {
                giveUp(e)
            }
        })
    }

    /** The sound is there now. For the microphone there is nothing to do. */
    function begin() {
        if (isMicrophone || !recognition || isListening || isPaused) return
        try {
            startRecognition()
        } catch (e) {
            fail(e)
        }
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
        if (isListening || isOver()) return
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
        clearTimeout(startTimer)
        let timer
        return new Promise((resolve) => {
            finishResolve = resolve
            // What it has not finished still stands in the running text
            timer = setTimeout(resolve, END_MS)
            try {
                recognition.stop()
            } catch (e) {
                resolve()
            }
        }).finally(() => clearTimeout(timer))
    }

    function disconnect() {
        manualDisconnect = true
        isPaused = false
        isListening = false
        finishResolve = null
        // abort(), not stop(): results are discarded, release the mic now
        letGo()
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
        begin,
        pause,
        resume,
        finish,
        disconnect,
        noteSound,
        sendAudio,
        manualReconnect,
        configReady: getConfigReady,
        ConnectionState
    }
}
