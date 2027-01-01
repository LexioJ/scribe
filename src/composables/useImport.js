import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { limited } from '../utils/limited.js'
import { translate as t } from '@nextcloud/l10n'
import { warn } from '../utils/logger.js'
import { dayOf, momentOf } from '../utils/moment.js'
import { PARAGRAPHS, cutLong, groupSections, splitSentences } from '../utils/sections.js'
import { isNumbered, titleOf } from '../utils/subtitles.js'
import { writeMarkdown } from '../utils/transcriptText.js'
import { validateSpeakerName } from '../utils/validation.js'

/** Below common upload limits of web servers */
const CHUNK_BYTES = 3_500_000
const LINK_MS = 5000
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
export const readMoment = ({ name, lastModified }) => momentInName(name) ?? dayOf(new Date(lastModified))

/** @returns {string|null} null if the name says nothing */
function momentInName(name) {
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
    return null
}

/** Some programs join everything one person says. Its sentences are cut apart again, otherwise ten minutes would be one section. */
const LONG_TEXT = 300
const cutSentences = (segment) => {
    const sentences = segment.text.length > LONG_TEXT ? splitSentences(segment.text) : [segment.text]
    const length = sentences.reduce((sum, { length }) => sum + length, 0)
    let at = segment.startTime
    return sentences.map((text, i) => {
        const startTime = at
        at += (segment.endTime - segment.startTime) * text.length / length
        return { ...segment, text, startTime, endTime: at, startsSection: i === 0 && segment.startsSection }
    })
}

/**
 * The sections of a transcript, by the same rules as while recording.
 *
 * @param {import('../utils/subtitles.js').Subtitles} subtitles
 * @param {boolean} hasHeadings false for a text without names and times
 * @param {(text: string) => string} correct puts in the own words
 * @returns {Array<{name: string|null, userId: null, startTime: number, endTime: number, text: string}>}
 */
export function toSections({ segments, names, hasTimes }, hasHeadings, correct = text => text) {
    const people = new Map()
    for (const [i, name] of names.entries()) {
        const { valid, sanitized } = validateSpeakerName(name)
        people.set(name, valid && !isNumbered(name) ? sanitized : t('scribe', 'Person {number}', { number: i + 1 }))
    }
    const nameOf = (speaker) => people.get(speaker) ?? t('scribe', 'Person {number}', { number: 1 })
    const sections = []
    for (const segment of segments) {
        // Without times, only what the file has cut apart begins a paragraph
        const whole = { ...segment, speaker: hasHeadings ? segment.speaker : null, startsSection: hasTimes ? hasHeadings && segment.startsSection : true }
        for (const sentence of cutSentences(whole)) {
            const pieces = [sentence]
            while (pieces.length) {
                const piece = pieces.shift()
                const [first, ...rest] = cutLong(sections.at(-1), piece, hasHeadings ? {} : PARAGRAPHS)
                pieces.unshift(...rest)
                sections.push(...groupSections([...sections.splice(-1), first]))
            }
        }
    }
    return sections.map(({ speaker, text, startTime, endTime }) => ({ name: hasHeadings ? nameOf(speaker) : null, userId: null, startTime, endTime, text: correct(text) }))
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
            // From this device it is only a copy, and Scribe deletes that. Before it is shown: people listen while the text is on its way.
            if (source.fileId) await limited(files.linkSound(file.fileId, source.fileId, 'import'), LINK_MS).catch(error => warn('Could not remember where a transcript comes from', error))
            return file
        } catch (err) {
            await axios.delete(url('/{id}', { id })).catch(error => warn('Could not delete sound', error))
            if (file) await files.remove(file).catch(error => warn('Could not delete empty transcript', error))
            throw err
        }
    }

    /**
     * A transcript from what another program has written. Nothing leaves the browser for that, except to Files.
     *
     * @param {object} options
     * @param {{name: string, lastModified: number}} options.source the file with the text
     * @param {import('../utils/subtitles.js').Subtitles} options.subtitles what stands in it
     * @param {boolean} options.hasHeadings false for a text without names and times
     * @param {File|{fileId: number, name: string}|null} options.sound the recording it belongs to, if somebody has it
     * @param {(text: string) => string} options.correct puts in the own words
     * @param {(percent: number) => void} options.onProgress
     * @param {AbortSignal} options.signal
     * @returns {Promise<object>} the new transcript. `lacksSound` if the recording could not be stored beside it
     */
    async function importText({ source, subtitles, hasHeadings, sound = null, correct, onProgress, signal }) {
        const title = titleOf(source.name)
        // The text was written later than the recording was made, sometimes days
        const moment = momentInName(source.name) ?? readMoment(sound ?? source)
        const file = await files.create(title, writeMarkdown({ title, moment, sections: toSections(subtitles, hasHeadings, correct) }))
        if (!sound) return file
        try {
            const { fileId } = sound.fileId ? sound : await files.createAudio(file.title ?? title, sound, ({ loaded, total }) => onProgress(Math.round(loaded / (total || sound.size) * 100)), {
                extension: sound.name.match(/\.([a-z\d]{1,5})$/i)?.[1].toLowerCase() ?? 'webm',
                type: sound.type || 'application/octet-stream',
                signal,
            })
            await files.linkSound(file.fileId, fileId, 'import')
        } catch (err) {
            // Whoever cancels wants neither of both. Otherwise the text is worth more than the sound.
            if (signal?.aborted) {
                await files.remove(file).catch(error => warn('Could not delete a transcript nobody wanted', error))
                throw err
            }
            warn('Could not store the sound beside a transcript', err)
            return { ...file, lacksSound: true }
        }
        return file
    }

    return { importRecording, importText }
}
