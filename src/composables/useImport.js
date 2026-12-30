import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from '../utils/logger.js'
import { dayOf, momentOf } from '../utils/moment.js'

/** Below common upload limits of web servers */
const CHUNK_BYTES = 3_500_000
const url = (path = '', params = {}) => generateUrl(`/apps/scribe/api/recordings${path}`, params)

/** Header as written by useTextEditor, in Markdown. The server fills in the text below it. */
export function transcriptHeader(title, moment) {
    const escaped = title.replace(/[\\`*_[\]<>#]/g, '\\$&')
    return `# ${escaped}\n\n*Scribe - ${moment}*\n\n---\n\n`
}

/**
 * When a recording was made. Programs often write it into the name, such as
 * "Call_20260113_1415.webm". The time of the last change is the end of the
 * recording or when it was copied, so only its date is used.
 */
export function readMoment({ name, lastModified }) {
    const match = name.match(/(?<!\d)(20\d\d)([-_.]?)(\d\d)\2(\d\d)(?:[-_ T]+(?:(?:at|um) )?(\d\d)[-_.:h]?(\d\d)(?:[-_.:]?\d\d)?(?!\d))?/)
    if (match) {
        const [year, month, day] = [match[1], match[3], match[4]].map(Number)
        const [hour, minute] = [match[5] ?? 0, match[6] ?? 0].map(Number)
        // 20261399 is no date
        const date = new Date(year, month - 1, day, hour, minute)
        if (date.getMonth() === month - 1 && date.getDate() === day && hour < 24 && minute < 60) {
            // Zoom writes "GMT20260113-131500"
            const isUtc = /GMT$/.test(name.slice(0, match.index))
            const moment = isUtc ? new Date(Date.UTC(year, month - 1, day, hour, minute)) : date
            return match[5] ? momentOf(moment) : dayOf(moment)
        }
    }
    return dayOf(new Date(lastModified))
}

/**
 * Turn a recording made elsewhere into a transcript. The work is done by the
 * same service that improves transcripts.
 *
 * @param {ReturnType<import('./useTranscriptFiles.js').useTranscriptFiles>} files
 */
export function useImport(files) {
    /**
     * @param {object} options
     * @param {File|{fileId: number, name: string, lastModified: number}} options.source from this device, or already in Nextcloud
     * @param {boolean} options.hasHeadings false for a dictation
     * @param {string} options.language
     * @param {(percent: number) => void} options.onProgress
     * @param {AbortSignal} options.signal
     * @returns {Promise<object>} the new transcript, still without text
     */
    async function importRecording({ source, hasHeadings, language, onProgress, signal }) {
        const { data: { id } } = await axios.post(url(), null, { signal })
        let file = null
        try {
            let chunks = 0
            if (source.fileId) {
                await axios.post(url('/{id}/copy', { id }), { fileId: source.fileId }, { signal })
            } else {
                const count = Math.ceil(source.size / CHUNK_BYTES)
                for (; chunks < count; chunks++) {
                    const part = source.slice(chunks * CHUNK_BYTES, (chunks + 1) * CHUNK_BYTES)
                    await axios.put(url('/{id}/chunks/{number}', { id, number: chunks }), part, {
                        headers: { 'Content-Type': 'application/octet-stream' },
                        signal,
                    })
                    onProgress(Math.round((chunks + 1) / count * 100))
                }
            }
            const title = source.name.replace(/\.[^.]+$/, '')
            file = await files.create(title, transcriptHeader(title, readMoment(source)))
            await axios.post(url('/{id}/finish', { id }), {
                fileId: file.fileId,
                chunks,
                turns: [],
                live: [],
                hasHeadings,
                isEdited: false,
                language: language.slice(0, 2),
                source: source.name,
            }, { signal })
            return file
        } catch (err) {
            await axios.delete(url('/{id}', { id })).catch(error => warn('Could not delete sound', error))
            if (file) await files.remove(file).catch(error => warn('Could not delete empty transcript', error))
            throw err
        }
    }

    return { importRecording }
}
