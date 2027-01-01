import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from '../utils/logger.js'

/** Without news for 100 seconds the server takes a transcript for abandoned */
const ALIVE_MS = 30_000
const TIMEOUT_MS = 10_000
const ATTEMPTS = 3

/** Who works on the notes, beside whoever has started the transcript */
export const NOBODY = 'none'
export const MODERATORS = 'moderators'
export const EVERYBODY = 'all'

/** Otherwise the server may have done it, and only its answer got lost */
const isRefused = ({ response }) => response?.status >= 400 && response.status < 500

/**
 * Tells the server that this browser writes down a call, and who may work on the notes.
 *
 * @param {object} options
 * @param {string} options.token of the conversation
 * @param {number} options.fileId of the document
 * @param {() => number} options.elapsed seconds since the transcript began
 * @param {(id: number) => void} options.onAlive the server knows it as this one, for createSharedNotes()
 */
export function createAnnouncement({ token, fileId, elapsed, onAlive = () => {} }) {
    const url = generateUrl('/apps/scribe/api/talk/{token}/transcript', { token })
    let audience = NOBODY
    let queue = Promise.resolve()

    /** One after the other, otherwise an older request could be the last word */
    function tell(isFinished = false) {
        const told = queue.then(async () => (await axios.put(url, { fileId, elapsed: Math.floor(elapsed()), audience, isFinished }, { timeout: TIMEOUT_MS })).data)
        queue = told.catch(() => {})
        return told
    }

    const timer = setInterval(() => {
        tell().then(({ id }) => onAlive(id), err => warn('Others may not see that Scribe is writing', err))
    }, ALIVE_MS)

    return {
        /** Only that it runs. Once, because whatever is told next says it as well. */
        begin: () => tell(),
        /** @returns {Promise<{id: number, state: object|null}>} state: what the others have done, if nobody is invited any more */
        async open(wanted) {
            const before = audience
            audience = wanted
            for (let attempt = 1; ; attempt++) {
                try {
                    return await tell()
                } catch (err) {
                    if (attempt === ATTEMPTS || isRefused(err)) {
                        audience = before
                        throw err
                    }
                    await new Promise(resolve => setTimeout(resolve, 1000 * attempt))
                }
            }
        },
        async finish() {
            clearInterval(timer)
            await tell(true)
        },
        /** There is no transcript, because nobody said a word */
        async remove() {
            clearInterval(timer)
            await queue
            await axios.delete(url, { params: { fileId }, timeout: TIMEOUT_MS })
        },
        stop: () => clearInterval(timer),
    }
}
