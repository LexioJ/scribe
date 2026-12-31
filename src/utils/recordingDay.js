import { readDate } from './due.js'
import { readTranscript } from './minutes.js'

/** @returns {Date|null} the day of a transcript from the line below its title, for "by Wednesday"; null if nobody can tell */
export function dayOfTranscript(text) {
    const written = readDate(readTranscript(text).date)
    return written ? new Date(`${written}T00:00`) : null
}
