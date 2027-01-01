import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { newKey } from './recordingKey.js'
import { warn } from './logger.js'
import { withIndex } from './webmIndex.js'

/** What the browser keeps of the sound, see useKeptRecording(): for the more accurate text, and the recording the user wants to have */
export const FOR_TEXT = 0
export const FOR_USER = 1

const url = (path = '', params = {}) => generateUrl(`/apps/scribe/api/recordings${path}`, params)

/** They are pieces of one file. Behind a gap nobody can read them. */
function listWhole(sounds, part) {
    const own = sounds.filter(sound => sound.part === part)
    const gap = own.findIndex(({ number }, i) => number !== i)
    return gap < 0 ? own : own.slice(0, gap)
}

const PAUSES_MS = [0, 1000, 3000]
/** With a bad connection some requests get lost. An answer of the server counts. */
async function insist(request) {
    for (const [i, pause] of PAUSES_MS.entries()) {
        if (pause) await new Promise(resolve => setTimeout(resolve, pause))
        try {
            return await request()
        } catch (err) {
            if (err.response || i === PAUSES_MS.length - 1) throw err
        }
    }
}

/**
 * Send the sound of an interrupted recording, for the more accurate text. What had arrived before the interruption belongs to a
 * recording that was never finished, and the server deletes that one by itself.
 *
 * It goes on where the last try has ended: with a bad connection, the sound of a long meeting would never arrive otherwise.
 *
 * @param {object} details as for finish() in useAudioUpload.js
 * @param {{sounds: Array, readSound: Function, key?: string, isAgreed?: boolean}} kept see takeUp(). key: the same for every try, see newKey().
 *   isAgreed: false if nobody knew at the beginning whether “Only on this device” was chosen
 * @param {{id: number, count: number}|null} begun what the last try has remembered
 * @param {(begun: {id: number, count: number}) => void} remember
 * @returns {Promise<boolean>} whether the server works on it now
 */
export async function bringSound(details, { sounds, readSound, key = newKey(), isAgreed = true }, begun = null, remember = () => {}) {
    const pieces = listWhole(sounds, FOR_TEXT)
    if (!pieces.length) return false
    // The answer may have been lost, and it works on it already
    const { data: known } = await insist(() => axios.get(url(), { params: { fileId: details.fileId } }))
    if (known) return true
    try {
        const id = begun?.id ?? (await axios.post(url(), { key, isLater: isAgreed })).data.id
        remember({ id, count: begun?.count ?? 0 })
        for (const piece of pieces.slice(begun?.count ?? 0)) {
            const sound = await readSound(piece)
            await insist(() => axios.put(url('/{id}/chunks/{number}', { id, number: piece.number }), sound, { headers: { 'Content-Type': 'application/octet-stream' } }))
            remember({ id, count: piece.number + 1 })
        }
        remember({ id, count: pieces.length, isFinished: true })
        await axios.post(url('/{id}/finish', { id }), { ...details, chunks: pieces.length })
        return true
    } catch (err) {
        const status = err.response?.status
        // The administrators have switched it off meanwhile. The text is stored, so nothing is missing.
        if (status === 409 && !begun) return false
        // Only the answer was lost: the more accurate text is there already, and the server has deleted the sound
        if (status === 404 && begun?.isFinished && details.isEdited) return true
        // The server has forgotten what had arrived, or misses something
        if (begun && [404, 409].includes(status)) return bringSound(details, { sounds, readSound, key, isAgreed }, null, remember)
        throw err
    }
}

/** The recording for the user. Without its last seconds, if the browser has crashed. @returns {Promise<object|null>} its file */
export async function bringRecording(title, { sounds, readSound }, files) {
    const pieces = listWhole(sounds, FOR_USER)
    if (!pieces.length) return null
    const whole = new Blob(await Promise.all(pieces.map(readSound)), { type: 'audio/webm;codecs=opus' })
    return files.createAudio(title, await withIndex(whole).catch(() => whole), () => {}, { isUnique: true })
}
