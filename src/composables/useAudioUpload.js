import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from '../utils/logger.js'

const CHUNK_MS = 10_000
const FINISH_TIMEOUT_MS = 30_000
const ATTEMPTS = 4
const url = (path = '', params = {}) => generateUrl(`/apps/scribe/api/recordings${path}`, params)
const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Send the sound of a running recording to the server in pieces, for the more
 * accurate transcript. The server deletes it afterwards.
 *
 * Problems never disturb the recording; finish() then returns false.
 *
 * @param {MediaStream} stream
 */
export function startAudioUpload(stream) {
    const recorder = new MediaRecorder(stream, {
        mimeType: 'audio/webm;codecs=opus',
        audioBitsPerSecond: 32_000, // plenty for speech, about 15 MB per hour
    })
    const chunks = []
    let sentCount = 0
    let sending = null
    let id = null
    let isCancelled = false

    const recorded = new Promise(resolve => { recorder.onstop = resolve })
    recorder.ondataavailable = ({ data }) => {
        if (!data.size || isCancelled) return
        chunks.push(data)
        send().catch(() => {}) // the next piece or finish() tries again
    }
    recorder.start(CHUNK_MS)

    /** Send what is waiting, one after the other */
    function send() {
        sending ??= (async () => {
            id ??= (await axios.post(url())).data.id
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
        if (recorder.state !== 'inactive') recorder.stop()
    }

    /**
     * @param {{fileId: number, turns: Array<{from: number, name: string}>, live: Array<{start: number, end: number, text: string}>, hasHeadings: boolean, isEdited: boolean, language: string}} details
     * @returns {Promise<boolean>} whether the server works on it now
     */
    async function finish(details) {
        stop()
        const work = (async () => {
            await recorded
            for (let attempt = 1; !isCancelled; attempt++) {
                try {
                    do await send(); while (sentCount < chunks.length && !isCancelled)
                    if (isCancelled) return false
                    await axios.post(url('/{id}/finish', { id }), { ...details, chunks: chunks.length })
                    return true
                } catch (err) {
                    if (attempt === ATTEMPTS) throw err
                    await wait(1000 * attempt)
                }
            }
            return false
        })()
        const isStarted = await Promise.race([work, wait(FINISH_TIMEOUT_MS).then(() => false)]).catch(() => false)
        // Nobody waits for that: a server that does not answer would keep the recording from ending
        if (!isStarted) cancel()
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
        pause: () => recorder.state === 'recording' && recorder.pause(),
        resume: () => recorder.state === 'paused' && recorder.resume(),
        stop, finish, cancel,
    }
}
