/**
 * Day and time in the line below the title of a transcript. In the language the user has chosen, as everywhere else on the
 * page: without it they come in the format of the browser, "28.12.2026, 18:40:12" for an American. The minutes read them
 * again, see readTranscript() and readDate(), which know both.
 */
const language = () => document.documentElement.lang || undefined

export const momentOf = (date) => date.toLocaleString(language())
export const dayOf = (date) => date.toLocaleDateString(language())
/** In a sentence: "31. Dezember um 09:12" */
export const shortMomentOf = (date) => date.toLocaleString(language(), { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
export const shortDayOf = (date) => date.toLocaleDateString(language(), { day: 'numeric', month: 'long' })
/** Without seconds: "about 14:30" */
export const clockOf = (date) => date.toLocaleTimeString(language(), { hour: 'numeric', minute: '2-digit' })
export const timeOf = (date) => date.toLocaleTimeString(language())

/** Whether this line names the day, also in the format of the browser: older transcripts have that one */
export const isOnDay = (line, date) => [dayOf(date), date.toLocaleDateString()].some(day => line.includes(day))

/** Behind the moment something may stand that everybody has to know about this recording. No date has such a sign in it. */
const REMARK = ' · '
export const withRemark = (moment, remark) => remark ? `${moment}${REMARK}${remark}` : moment
/** @returns {[string, string]} moment and remark, '' without one */
export function splitRemark(line) {
    const at = line.indexOf(REMARK)
    return at < 0 ? [line, ''] : [line.slice(0, at), line.slice(at + REMARK.length)]
}
