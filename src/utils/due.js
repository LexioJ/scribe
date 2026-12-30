import { translate as t } from '@nextcloud/l10n'

/**
 * Until when something has to be done stands at the end of a task: "zwei Angebote
 * einholen (bis Mi., 30. Dez. 2026)". So the date is everywhere the task is, in the
 * document, the chat and the minutes, and everybody can change it there. The weekday
 * tells at a glance whether it is the day somebody has talked about.
 *
 * A date is a text like "2026-12-30", as input fields have it.
 */
const DUE = /^(.*\S)\s*\(\s*(?:bis|by)\s+([^()]+?)\s*\)\.?$/i
const WITH_WEEKDAY = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
const STYLES = [
    { day: 'numeric', month: 'short', year: 'numeric' },
    { day: 'numeric', month: 'long', year: 'numeric' },
    { day: 'numeric', month: 'numeric', year: 'numeric' },
]

const pad = (number) => String(number).padStart(2, '0')
export const toDue = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const formatter = (language, style) => new Intl.DateTimeFormat(language, style)
const plain = (text) => text.toLowerCase().replace(/[\s.,]+/g, ' ').trim()

/** Not the 31st of February */
function isDate(written) {
    const date = new Date(`${written}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(written)
}

/** Read a date by writing it: the one that looks like this in one of the languages. '' if there is none. */
export function readDate(written) {
    if (/^\d{4}-\d\d-\d\d$/.test(written)) return isDate(written) ? written : ''
    const numbers = written.match(/\d+/g) ?? []
    const year = numbers.find(number => number.length === 4)
    if (!year) return ''
    const languages = [document.documentElement.lang || undefined, 'de', 'de-AT', 'en', 'en-GB']
    const formats = [WITH_WEEKDAY, ...STYLES].flatMap(style => languages.map(language => formatter(language, style)))
    const days = numbers.filter(number => number !== year).map(Number)
    for (const format of formats) {
        for (const day of days) {
            for (let month = 0; month < 12; month++) {
                const date = new Date(year, month, day)
                if (date.getMonth() === month && plain(format.format(date)) === plain(written)) return toDue(date)
            }
        }
    }
    return ''
}

/** Browsers take 27 for the year 27 */
export const withWholeYear = (due) => due.replace(/^00(?=[1-9]\d-)/, '20')
/** Nobody has to do something in the year 7 or 127: somebody has not finished typing */
export const isMeantYear = (due) => due === '' || /^2\d{3}-/.test(withWholeYear(due))

/** Only what has to be done, wherever the date stands. Does not read it: notes are compared very often. */
export const withoutDue = (text) => text.replace(/\s*\(\s*(?:bis|by)\s[^()]*\)/gi, '')

/** @returns {{text: string, due: string}} due is '' if no date stands there */
export function splitDue(text) {
    const [, task, written] = text.match(DUE) ?? []
    // The weekday may be missing, or wrong if somebody has changed only the date
    const due = written ? readDate(written) || readDate(written.replace(/^\p{L}+\.?,?\s+/u, '')) : ''
    return due ? { text: task, due } : { text, due: '' }
}

export function withDue(text, due) {
    if (!due) return text
    const [year, month, day] = due.split('-').map(Number)
    const write = (style) => formatter(document.documentElement.lang || undefined, style).format(new Date(year, month - 1, day))
    const full = write(WITH_WEEKDAY)
    // Some languages put the weekday into brackets, and there are some around it already
    const date = /[()]/.test(full) ? write(STYLES[0]) : full
    return `${text} ${t('scribe', '(by {date})', { date }, undefined, { escape: false, sanitize: false })}`
}
