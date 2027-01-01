import { readDate } from './due.js'
import { splitRemark } from './moment.js'

/** The sound is sent after the end, and a long one takes its time */
const SENT_AFTER_MS = 15 * 60_000
/** The end is written by the clock of the computer, the sound by that of the server */
const CLOCKS_MS = 60_000

/** "12/30/2026, 9:00:10 AM" @returns {{day: string, time: number}|null} day: '' without one, time: milliseconds since midnight */
function readTime(text) {
    const [all, hours, minutes, seconds = 0, half] = text.match(/(\d{1,2}):(\d\d)(?::(\d\d))?(?:\s*([ap])\.?\s?m)?/i) ?? []
    if (!all) return null
    const hour = half ? Number(hours) % 12 + (/p/i.test(half) ? 12 : 0) : Number(hours)
    return { day: readDate(text.slice(0, text.indexOf(all)).replace(/[\s,]+$/, '')), time: ((hour * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 }
}

/** When a recording ended, as it stands below the title @returns {number|null} */
function readEnd(content) {
    const line = content.split('\n').slice(0, 5).map(text => text.match(/^\s*[*_]?Scribe - (.+?)[*_]?\s*$/)?.[1]).find(Boolean)
    const [start, end] = splitRemark((line ?? '').replaceAll('\\', ''))[0].split(' – ').map(readTime)
    if (!start?.day || !end) return null
    const [year, month, date] = (end.day || start.day).split('-').map(Number)
    const isNextDay = !end.day && end.time < start.time
    return new Date(year, month - 1, date + (isNextDay ? 1 : 0)).getTime() + end.time
}

/**
 * Which sound comes from this recording: the one that was stored when it ended. Before Scribe 1.5 nothing told which one
 * belongs to a transcript, and the same name proves nothing: with a new title the old sound stayed behind, and the next
 * recording of the same quarter of an hour got that name for its text, but "… (2)" for its sound. In case of doubt none.
 *
 * @template {{modified: number}} T
 * @param {string} content the transcript in Markdown
 * @param {T[]} sounds with that name or a number behind it; modified: when it was stored, in seconds
 * @returns {T|null}
 */
export function findSoundOf(content, sounds) {
    const ended = readEnd(content)
    if (ended === null) return null
    const fitting = sounds.filter(({ modified }) => modified * 1000 >= ended - CLOCKS_MS && modified * 1000 <= ended + SENT_AFTER_MS)
    return fitting.length === 1 ? fitting[0] : null
}
