/**
 * The better recognition in the browser, for the app and for calls. The same functions as useClientSideTranscription(), which
 * goes on doing everything for whoever has not chosen this one.
 *
 * Whisper Base takes over as soon as this computer is too slow for it, for the rest of the recording: createRecognizerSwitch().
 */
import { ref, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { storeChoice } from '../utils/betterChoice.js'
import { toSegment } from '../utils/heardText.js'
import { debug, warn } from '../utils/logger.js'
import { createBetterRecognizer, createWhisperRecognizer } from '../utils/recognizers.js'
import { createRecognizerSwitch } from '../utils/recognizerSwitch.js'
import { tellNews } from '../utils/tell.js'
import { ConnectionState } from './useClientSideTranscription.js'

const MAX_SEGMENTS = 1000
const LEAD_S = 1 // Kept of skipped silence: somebody may have begun to speak in it

/** In a video call Scribe lies behind another tab, and a message would be gone before anybody comes back */
function tellWhenSeen(message) {
    if (!document.hidden) return tellNews(message)
    document.addEventListener('visibilitychange', () => tellNews(message), { once: true })
}

export function useBetterTranscription({ createBetter = createBetterRecognizer, createWhisper = createWhisperRecognizer } = {}) {
    const isConnecting = ref(false)
    const isConnected = ref(false)
    const connectionState = ref(ConnectionState.DISCONNECTED)
    const segments = shallowRef([])
    const transcriptionLag = ref(0)
    const reconnectAttempt = ref(0)

    let recognition = null

    function write(ready, { onSegment, onSegments }) {
        const heard = toSegment(ready)
        if (!heard) return
        const segment = { type: 'segment', ...heard, speaker: 'A' }
        segments.value = [...segments.value, segment].slice(-MAX_SEGMENTS)
        onSegment?.(segment)
        onSegments?.(segments.value)
    }

    function create(recognizers, options) {
        const own = createRecognizerSwitch({
            recognizers,
            onWords: ready => own === recognition && write(ready, options),
            onSwitch(why) {
                debug('Better recognition: Whisper Base goes on', why)
                tellWhenSeen(t('scribe', 'The recording goes on. Your computer is busy, so speech recognition is simpler from here on.'))
            },
            onLost(seconds) {
                warn('Better recognition: This computer is too slow', `${Math.round(seconds)} s are left out`)
                options.onDropped?.()
            },
            onEnd() {
                if (own !== recognition) return
                connectionState.value = ConnectionState.FAILED
                isConnected.value = false
                options.onConnectionLost?.()
            },
        })
        return own
    }

    /** What is said about it is only true if it is the one of this recording */
    async function start(recognizers, options) {
        const own = recognition = create(recognizers, options)
        try {
            await own.load()
        } catch (err) {
            own.dispose()
            throw err
        }
        // Somebody has cancelled it meanwhile
        if (own !== recognition) {
            own.dispose()
            throw new Error('Ended while it was loading')
        }
    }

    /** @param {object} options as for the other engines: language, onSegment, onSegments, onDropped, onConnectionLost */
    async function connect(options = {}) {
        const language = (options.language ?? '').toLowerCase().split(/[-_]/)[0]
        connectionState.value = ConnectionState.CONNECTING
        isConnecting.value = true
        const whisper = () => createWhisper(language)
        try {
            const isWanted = () => connectionState.value === ConnectionState.CONNECTING
            try {
                await start([createBetter(language, { onLost: () => recognition?.fail() }), whisper()], options)
            } catch (err) {
                if (!isWanted()) throw err
                warn('Better recognition: Not for this recording', err?.message)
                await start([whisper()], options)
                // Otherwise this computer would let people wait before every recording
                storeChoice({ is: 'late' }).catch(() => {})
                tellWhenSeen(t('scribe', 'The more accurate speech recognition could not begin in time. Recordings now use the simpler one, until you try again in your personal settings.'))
            }
            connectionState.value = ConnectionState.CONNECTED
            isConnected.value = true
        } catch (err) {
            if (connectionState.value === ConnectionState.CONNECTING) connectionState.value = ConnectionState.FAILED
            throw err
        } finally {
            isConnecting.value = false
        }
    }

    function sendAudio(samples) {
        if (isConnected.value && samples?.length) recognition.push(samples)
    }

    function disconnect() {
        connectionState.value = ConnectionState.DISCONNECTED
        isConnected.value = isConnecting.value = false
        recognition?.dispose()
        recognition = null
    }

    return {
        isConnecting,
        isConnected,
        connectionState,
        reconnectAttempt,
        segments,
        transcriptionLag,

        connect,
        /** @returns {Promise<boolean>} false if a part of the text is missing */
        finish: () => recognition?.finish() ?? Promise.resolve(true),
        writeHeld: () => recognition?.writeHeld(),
        disconnect,
        sendAudio,
        /** For callers who know when people speak. Nothing has to wait here, unlike with Whisper alone. */
        endWindow() {
            recognition?.endStretch()
            return true
        },
        skipSilence: (leadSeconds = LEAD_S) => recognition?.skipSilence(leadSeconds),
    }
}
