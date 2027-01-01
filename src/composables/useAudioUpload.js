import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { newKey } from '../utils/recordingKey.js'
import { warn } from '../utils/logger.js'
import { isUpdating } from '../utils/updates.js'

const CHUNK_MS = 10_000
const FINISH_TIMEOUT_MS = 30_000
const ATTEMPTS = 4
/** If nothing else is left of a recording, it goes on until nothing has moved for so long */
const PATIENCE_MS = 120_000
const url = (path = '', params = {}) => generateUrl(`/apps/scribe/api/recordings${path}`, params)
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Send the sound of a running recording to the server in pieces, for the more
 * accurate transcript. The server deletes it afterwards.
 *
 * Problems never disturb the recording; finish() then returns false.
 *
 * @param {MediaStream} stream
 * @param {(number: number, sound: Blob) => void} onPiece for the copy in the browser, see useKeptRecording()
 * @param {() => Promise<boolean>} mayLeave whether the sound may go to a service, as it is chosen now. Until then nothing leaves this page.
 *   It fails as long as nobody knows, and is asked again with the next piece.
 */
export function startAudioUpload(stream, onPiece = () => {}, mayLeave = async () => true) {
    const recorder = new MediaRecorder(stream, {
        mimeType: 'audio/webm;codecs=opus',
        audioBitsPerSecond: 32_000, // plenty for speech, about 15 MB per hour
    })
    const chunks = []
    let sentCount = 0
    let sending = null
    let id = null
    let isCancelled = false
    let isAllowed = false
    let isStopped = false // by Scribe, not by the browser
    let hasEndedEarly = false
    let isUnclear = false
    // The length of the sound, without pauses. Rather too long: the server drops what the recognizer has made up behind it.
    let recordedMs = 0
    let recordsSince = performance.now()
    const holdClock = () => {
        if (recordsSince !== null) recordedMs += performance.now() - recordsSince
        recordsSince = null
    }

    const recorded = new Promise((resolve) => {
        recorder.onstop = () => {
            hasEndedEarly = !isStopped
            resolve()
        }
    })
    recorder.ondataavailable = ({ data }) => {
        if (!data.size || isCancelled) return
        onPiece(chunks.length, data)
        chunks.push(data)
        send().catch(() => {}) // the next piece or finish() tries again
    }
    recorder.start(CHUNK_MS)

    /** The answer to the first request may get lost again and again. With this the server knows that it is the same recording. */
    const key = newKey()

    /** Send what is waiting, one after the other */
    function send() {
        sending ??= (async () => {
            isAllowed ||= await mayLeave()
            if (!isAllowed) isCancelled = true
            if (isCancelled) return
            id ??= (await axios.post(url(), { key })).data.id
            while (sentCount < chunks.length && !isCancelled) {
                await axios.put(url('/{id}/chunks/{number}', { id, number: sentCount }), chunks[sentCount], {
                    headers: { 'Content-Type': 'application/octet-stream' },
                })
                chunks[sentCount++] = null // free the memory
            }
        })().catch(err => {
            warn('Could not send sound', err)
            throw err
        }).finally(() => { sending = null })
        return sending
    }

    /** Call this before the stream ends */
    function stop() {
        isStopped = true
        holdClock()
        try {
            if (recorder.state !== 'inactive') recorder.stop()
        } catch (err) {
            // The recording has to come to its end all the same, see finish()
            warn('Failed to stop the recorder of the upload', err)
        }
    }

    /**
     * @param {{fileId: number, turns: Array<{from: number, name: string}>, live: Array<{start: number, end: number, text: string}>, hasHeadings: boolean, isEdited: boolean, language: string}} details
     * @param {{isAllThereIs?: boolean}} options there is no live text, so the recording is lost if this fails
     * @returns {Promise<boolean>} whether the server works on it now
     */
    async function finish(details, { isAllThereIs = false } = {}) {
        stop()
        let movedAt = Date.now()
        let hasAll = false // only the end is missing
        let hasLostAnswer = false
        let isAsking = false // the server may be working on the end right now
        const isPatient = () => isAllThereIs && Date.now() - movedAt < PATIENCE_MS
        const work = (async () => {
            await recorded
            for (let attempt = 1; !isCancelled;) {
                try {
                    hasAll = false
                    do await send(); while (sentCount < chunks.length && !isCancelled)
                    if (isCancelled) return false
                    hasAll = true
                    isAsking = true
                    await axios.post(url('/{id}/finish', { id }), { ...details, chunks: chunks.length, duration: recordedMs / 1000 })
                    return true
                } catch (err) {
                    // The server works on it already, and only its answer about that was lost. Otherwise the sound would be deleted below.
                    if (hasLostAnswer && err.response?.status === 404) return true
                    // An error behind a proxy (such as 524) or in the middle of the work says as little
                    hasLostAnswer ||= hasAll && !isUpdating(err) && !(err.response?.status < 500)
                    isAsking = false
                    // An update takes some seconds. The time for all of this is limited anyway.
                    if (!isUpdating(err) && attempt++ >= ATTEMPTS && !isPatient()) throw err
                    await wait(1000 * Math.min(attempt, ATTEMPTS + 1))
                }
            }
            return false
        })()
        const isOver = async () => {
            if (!isAllThereIs) return wait(FINISH_TIMEOUT_MS)
            for (let count = sentCount; isPatient();) {
                await wait(1000)
                if (sentCount > count) movedAt = Date.now()
                count = sentCount
            }
        }
        const isStarted = await Promise.race([work, isOver().then(() => false)]).catch(() => false)
        // The server may work on it, and only its answers got lost: then nothing is deleted here. Whoever keeps a copy looks before it
        // is sent once more (bringSound), and what was never finished goes by itself (ReworkService).
        isUnclear = !isStarted && (hasLostAnswer || isAsking)
        if (isUnclear) {
            isCancelled = true
        } else if (!isStarted) {
            // Nobody waits for that: a server that does not answer would keep the recording from ending
            cancel()
        }
        return isStarted
    }

    async function cancel() {
        isCancelled = true
        stop()
        await sending?.catch(() => {})
        if (id === null) return
        await axios.delete(url('/{id}', { id })).catch(err => warn('Could not delete sound', err))
    }

    return {
        pause() {
            if (recorder.state !== 'recording') return
            recorder.pause()
            holdClock()
        },
        resume() {
            if (recorder.state !== 'paused') return
            recordsSince = performance.now()
            recorder.resume()
        },
        stop, finish, cancel,
        /** After finish(): whether the server may work on it although it has not said so */
        isUnclear: () => isUnclear,
        /** In seconds, once it is over */
        duration: () => recordedMs / 1000,
        /** The browser ends the recorder by itself if it fails, or if the microphone goes away. Then the rest is missing, and the server cannot know. */
        hasEndedEarly: () => hasEndedEarly,
    }
}
