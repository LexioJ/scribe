import { ref, shallowRef } from 'vue'
import { debug, error, warn } from '../../utils/logger.js'

// MediaRecorder delivers its last piece asynchronously after stop()
const LAST_PIECE_GRACE_MS = 200
// A restarted server needs up to a minute for its models. After that others may take over.
const GIVE_UP_AFTER_MS = 60_000
// A server that is switched off or behind a firewall says nothing at all, and the browser waits for more than a minute. One that
// works accepts at once: it opens its port only when its models are loaded, and refuses until then (seen in 0.2.17 and 0.2.29).
const ANSWERS_WITHIN_MS = 10_000
const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 15_000
// About five minutes of sound and 5 MB; of a longer outage the beginning is lost
const MAX_PIECES = 3000
// After an outage the sound goes out in portions. If all comes at once, 0.2.17 loses a part.
const PORTION = 10
const PORTION_PAUSE_MS = 50
// Some servers accept a connection and drop it again, e.g. because their model fails.
// So it only counts once it has delivered text or lasted this long.
const PROVEN_AFTER_MS = 10_000
// It answers many times a second, also during silence. After this time without any answer the
// connection is dead; the browser itself may need minutes to notice.
const DEAD_AFTER_MS = 20_000
// The server stops telling how far behind it is once it has caught up
const LAG_IS_OLD_AFTER_MS = 3000

/** 1 → A, 2 → B, …, 26 → Z, 27 → AA */
function numberToLetters(num) {
    let result = ''
    while (num > 0) {
        const remainder = (num - 1) % 26
        result = String.fromCharCode(65 + remainder) + result
        num = Math.floor((num - 1) / 26)
    }
    return result
}

const bare = (text) => text.replace(/\s+/g, '')
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Everything said so far, in order. The speaker is null as long as the server does
 * not know it: such text stands in `buffer_diarization`. Newer versions (0.2.29)
 * show it only there, 0.2.17 also in lines of speaker 1, older ones in lines of speaker 0.
 *
 * @param {object} data a message of the server
 * @param {number} knownVoices from connections before this one: the server counts from 1 again
 * @returns {Array<{type: 'segment', text: string, speaker: string|null} | {type: 'silence'}>}
 */
function readSegments({ lines = [], buffer_diarization: withoutSpeaker }, knownVoices) {
    const segments = lines
        .filter(({ speaker, text }) => speaker === -2 || text?.trim())
        .map(({ speaker, text }) => speaker === -2
            ? { type: 'silence' }
            : { type: 'segment', text, speaker: speaker >= 1 ? numberToLetters(speaker + knownVoices) : null })

    let rest = bare(withoutSpeaker ?? '')
    const known = []
    for (const segment of segments.filter(({ type }) => type === 'segment').reverse()) {
        if (!rest || !rest.endsWith(bare(segment.text))) break
        rest = rest.slice(0, -bare(segment.text).length)
        known.push(segment)
    }
    if (rest) segments.push({ type: 'segment', text: withoutSpeaker, speaker: null })
    else known.forEach(segment => { segment.speaker = null })
    return segments
}

// Connection states
export const ConnectionState = {
    DISCONNECTED: 'disconnected',
    CONNECTING: 'connecting',
    CONNECTED: 'connected',
    RECONNECTING: 'reconnecting',
    FAILED: 'failed'
}

/**
 * WhisperLiveKit: a server of the organization, over WebSocket. Gets the sound as
 * WebM/Opus and tells voices apart.
 *
 * If the connection breaks, it comes back by itself. Sound the server has not
 * answered waits here and is sent again, so nothing is missing afterwards:
 *
 * - It never gives up while the recording runs. After a minute, and after every further
 *   one, it calls onConnectionLost. Then useTranscriptionEngine lets another engine take
 *   over, if the settings allow one. The adapter stays until the other one is ready.
 * - The sound is sent again behind the very first piece: WebM cannot be read without it.
 * - A connection only counts once it has delivered text or lasted some seconds, and it is
 *   dead after a while without any answer. See the constants above.
 * - A server that hangs up during a pause is no outage.
 * - The server counts voices from 1 again, so they get new letters.
 * - finish() resolves with false if something is missing.
 * - It is FAILED only if the server was not there from the beginning. Only then there is a limit for its answer, so that
 *   whatever comes next can begin. Later it is tried for as long as the recording runs.
 *
 * @param {string} wsUrl e.g. wss://whisper.example.org/asr
 * @param {object} options
 * @param {boolean} options.catchesUp false: leave out what was said during an outage.
 *   Its text would come late, and nobody could tell any more who said it.
 */
export function useWhisperLiveKitAdapter(wsUrl, { catchesUp = true } = {}) {
    const isConnecting = ref(false)
    const isConnected = ref(false)
    const connectionState = ref(ConnectionState.DISCONNECTED)
    const reconnectAttempt = ref(0)
    const segments = shallowRef([])
    const transcriptionLag = ref(0)

    let callbacks = {}
    let socket = null
    let isOver = false // from now on the connection may end
    let onFinished = null
    let unconfirmed = '' // words the server is not sure of yet
    let lagTimer = null

    let firstPiece = null // only this one tells the server the format of the sound
    let pieces = [] // sound the server has not answered yet
    let sentCount = 0 // of these
    let isSending = false
    let sentAt = 0 // the latest portion
    let goOn = () => {} // with the next one
    let hasLostSound = false

    let returning = null // while the server is away: settles when it is back
    let retryTimer = null
    let isProven = false // this connection, see PROVEN_AFTER_MS
    let provenTimer = null
    let hasSpoken = false // the server, on this connection
    let unansweredSince = null
    let lostAt = null // since when there was no proven connection
    let toldAt = 0

    let tellsVoices = false
    let voiceCount = 0 // the highest number so far
    let knownVoices = 0 // from connections before this one

    let pausedAt = null
    let pausedSeconds = 0
    let onResume = null
    const pausedTime = () => pausedSeconds + (pausedAt ? (Date.now() - pausedAt) / 1000 : 0)

    function setUnconfirmed(text) {
        if (text === unconfirmed) return
        unconfirmed = text
        callbacks.onBuffer?.({ text })
    }

    /** The server says nothing more: the words it was not sure of count as well */
    function takeUnconfirmed() {
        if (!unconfirmed) return
        const rest = { type: 'segment', text: unconfirmed, speaker: null }
        setUnconfirmed('')
        callbacks.onSegments?.([...segments.value, rest])
    }

    function receive(data) {
        unansweredSince = null
        if (data.type === 'ready_to_stop') {
            takeUnconfirmed()
            onFinished?.()
            return
        }
        if (data.status === 'error') error('WhisperLiveKit reports an error', data.error)
        else if (data.status) {
            // The server measures by the clock and does not know of pauses
            transcriptionLag.value = Math.max(0, (data.remaining_time_transcription ?? 0) - pausedTime())
            clearTimeout(lagTimer)
            lagTimer = setTimeout(() => { transcriptionLag.value = 0 }, LAG_IS_OLD_AFTER_MS)

            const voices = (data.lines ?? []).map(({ speaker }) => speaker)
            tellsVoices ||= data.remaining_time_diarization > 0 || Boolean(data.buffer_diarization) || voices.some(voice => voice > 1)
            voiceCount = Math.max(voiceCount, ...voices.map(voice => voice + knownVoices))

            setUnconfirmed(data.buffer_transcription ?? '')
            segments.value = readSegments(data, knownVoices)
            hasSpoken = segments.value.some(({ type }) => type === 'segment')
            if (hasSpoken) prove()
            if (isProven) {
                // It has heard everything up to here
                pieces.splice(0, sentCount)
                sentCount = 0
            }
            callbacks.onSegments?.(segments.value)
        }
    }

    function prove() {
        clearTimeout(provenTimer)
        isProven = true
        lostAt = null
        connectionState.value = ConnectionState.CONNECTED
    }

    /**
     * One attempt; rejects if the server does not answer
     *
     * @param {number|null} withinMs null: as long as the browser waits
     */
    function open(withinMs = null) {
        return new Promise((resolve, reject) => {
            let wasOpen = false
            const own = socket = new WebSocket(wsUrl)
            const limit = withinMs === null ? null : setTimeout(() => {
                // Whatever comes now is too late
                own.onopen = own.onmessage = own.onclose = null
                own.close()
                reject(new Error(`No answer from ${wsUrl}`))
            }, withinMs)
            socket.onopen = () => {
                clearTimeout(limit)
                wasOpen = true
                isProven = false
                provenTimer = setTimeout(prove, PROVEN_AFTER_MS)
                // The server starts from scratch
                pausedSeconds = 0
                pausedAt &&= Date.now()
                knownVoices = tellsVoices ? voiceCount : 0
                sentCount = 0
                hasSpoken = false
                unansweredSince = null
                isConnected.value = true
                if (lostAt === null) connectionState.value = ConnectionState.CONNECTED
                resolve()
            }
            socket.onmessage = ({ data }) => receive(JSON.parse(data))
            socket.onclose = () => {
                clearTimeout(limit)
                clearTimeout(provenTimer)
                isConnected.value = false
                reject(new Error(`No connection to ${wsUrl}`))
                if (isOver) connectionState.value = ConnectionState.DISCONNECTED
                else if (wasOpen) returning = comeBack()
            }
        })
    }

    /** Networks can drop a connection without telling */
    function hangUp() {
        const { onclose } = socket
        socket.onmessage = socket.onclose = null
        socket.close()
        onclose()
    }

    /** The server was restarted, or the network was gone for a moment */
    async function comeBack() {
        warn('WhisperLiveKit is gone, trying to get it back')
        takeUnconfirmed()
        connectionState.value = ConnectionState.RECONNECTING
        if (lostAt === null) lostAt = toldAt = Date.now()
        let wait = FIRST_RETRY_MS
        let isBack = false
        while (!isBack) {
            if (pausedAt) {
                // Some servers hang up when they hear nothing for a minute. That is no outage.
                await new Promise(resolve => { onResume = resolve })
                lostAt = null
                wait = 0
            }
            await new Promise(resolve => { retryTimer = setTimeout(resolve, wait) })
            wait = Math.min(Math.max(wait * 1.5, FIRST_RETRY_MS), MAX_RETRY_MS)
            if (!isOver && lostAt !== null && Date.now() - toldAt > GIVE_UP_AFTER_MS) {
                toldAt = Date.now()
                callbacks.onConnectionLost?.()
            }
            if (isOver) return
            reconnectAttempt.value++
            isBack = await open().then(() => true, () => false)
            if (isOver) return
            if (!isBack && lostAt === null) lostAt = toldAt = Date.now()
        }
        debug('WhisperLiveKit is back')
        returning = null
        callbacks.onReconnected?.()
        if (!catchesUp) pieces = []
        // WebM cannot be read without its beginning
        if (firstPiece && pieces[0] !== firstPiece) socket.send(firstPiece)
        send()
    }

    /** Usually one piece right away, after an outage many in portions */
    async function send() {
        if (isSending) return
        isSending = true
        while (isConnected.value && sentCount < pieces.length) {
            const portion = pieces.slice(sentCount, sentCount + PORTION)
            sentCount += portion.length
            portion.forEach(piece => socket.send(piece))
            sentAt = Date.now()
            unansweredSince ??= Date.now()
            // In a page nobody sees, timers take a second, later a minute, and the text would never catch up. New sound still arrives.
            if (sentCount < pieces.length) await Promise.race([sleep(PORTION_PAUSE_MS), new Promise(resolve => { goOn = resolve })])
        }
        isSending = false
    }

    function sendAudio(piece) {
        if (isOver) return
        if (isConnected.value && hasSpoken && unansweredSince && Date.now() - unansweredSince > DEAD_AFTER_MS) hangUp()
        firstPiece ??= piece
        pieces.push(piece)
        if (pieces.length > MAX_PIECES) {
            pieces.shift()
            if (sentCount) sentCount--
            else hasLostSound = true
        }
        if (Date.now() - sentAt >= PORTION_PAUSE_MS) goOn()
        send()
    }

    /**
     * @param {object} options
     * @param {(segments: Array) => void} options.onSegments everything said so far, see readSegments()
     * @param {(unconfirmed: {text: string}) => void} options.onBuffer words that may still change, '' when there are none
     * @param {() => void} options.onReconnected the server knows nothing of the text before
     * @param {() => void} options.onConnectionLost the server is gone for a minute, and again after
     *   every further minute; it is still tried
     */
    async function connect(options = {}) {
        callbacks = options
        isOver = false
        isConnecting.value = true
        connectionState.value = ConnectionState.CONNECTING
        try {
            await open(ANSWERS_WITHIN_MS)
        } catch (err) {
            connectionState.value = ConnectionState.FAILED
            throw err
        } finally {
            isConnecting.value = false
        }
    }

    function pause() {
        pausedAt = Date.now()
    }

    function resume() {
        pausedSeconds = pausedTime()
        pausedAt = null
        unansweredSince = null
        onResume?.()
    }

    /**
     * Signal end of audio and resolve when the server has sent its remaining
     * results ('ready_to_stop') or the socket is gone.
     *
     * @returns {Promise<boolean>} false if something is missing
     */
    async function finish() {
        await sleep(LAST_PIECE_GRACE_MS)
        if (!isConnected.value && !pieces.length) return !hasLostSound
        if (pausedAt) resume() // It may be away since then
        // What was said last may still wait here
        while (!isOver && (!isConnected.value || sentCount < pieces.length)) {
            if (!returning && !isConnected.value) return false
            await (returning ?? sleep(PORTION_PAUSE_MS))
        }
        if (isOver) return false
        isOver = true
        return new Promise((resolve) => {
            onFinished = () => resolve(!hasLostSound)
            socket.addEventListener('close', () => {
                takeUnconfirmed()
                resolve(false)
            }, { once: true })
            socket.send(new Blob([]))
        })
    }

    function disconnect() {
        isOver = true
        onFinished = null
        returning = null
        firstPiece = null
        pieces = []
        sentCount = 0
        clearTimeout(retryTimer)
        clearTimeout(lagTimer)
        clearTimeout(provenTimer)
        socket?.close()
        socket = null
        isConnected.value = false
        isConnecting.value = false
        connectionState.value = ConnectionState.DISCONNECTED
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
        clearSegments: () => { segments.value = [] },
    }
}
