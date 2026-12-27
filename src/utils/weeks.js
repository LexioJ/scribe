import { oneOf, WEEKDAYS } from './deadline.js'

/**
 * "Bis nächste Woche" says nothing to whoever reads the minutes a month later: "bis nächste Woche (KW 53)".
 *
 * Where somebody has named a day, deadline.js makes a date of it. Here nobody knows the day, so the words stay and only
 * get what makes them clear. That goes by the language of these words, not by the one of the interface: both stand in one
 * sentence. In English it is the Monday, because America counts its weeks in another way.
 */
const DAY = `(?: (?:${oneOf(WEEKDAYS)})(?:früh|morgen|vormittag|mittag|nachmittag|abend)?)?(?![\\p{L}\\p{N}])`
// "Over the next week" means the next seven days, whatever day it is
const WEEK = `(?<![\\p{L}\\p{N}])(?:(?:diese|(?:über)?nächste|kommende)[nr]? woche|this week|(?<!the )next week|week after next)${DAY}`
const LABEL = '(?:KW \\d{1,2}|week of (?:\\p{L}+\\.? \\d{1,2}|\\d{1,2}\\.? \\p{L}+))'

// A date behind it says more, and due.js finds it only in brackets of its own
const WEEKS = new RegExp(`${WEEK}(?! \\((?:bis|by) )( \\()?`, 'giu')
/** Whoever has written it like that knows which one it is */
const HAS_NUMBER = /(?<!\p{L})(?:KW|Kalenderwoche|calendar week|week (?:of|\d+))(?!\p{L})/iu
const OURS = new RegExp(`(?<=${WEEK}) \\(${LABEL}\\)|(?<=${WEEK}), ${LABEL}(?=[,)])|(?<=${WEEK} \\()${LABEL}, `, 'giu')

const weeksAhead = (words) => /^(?:diese|this)/i.test(words) ? 0 : /^über|after/i.test(words) ? 2 : 1

/** As calendars in Europe count (ISO 8601): the first week of a year is the one with its first Thursday */
function numberOf(monday) {
    const thursday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3)
    const day = (Date.UTC(thursday.getFullYear(), thursday.getMonth(), thursday.getDate()) - Date.UTC(thursday.getFullYear(), 0, 1)) / 86_400_000
    return Math.floor(day / 7) + 1
}

function labelFor(words, today) {
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7 + 7 * weeksAhead(words))
    if (/woche/i.test(words)) return `KW ${numberOf(monday)}`
    const { lang } = document.documentElement
    return `week of ${new Intl.DateTimeFormat(/^en/i.test(lang) ? lang : 'en', { day: 'numeric', month: 'short' }).format(monday)}`
}

function nameInLine(line, today, known) {
    if (HAS_NUMBER.test(line)) return line
    const named = new Set(known) // once is enough
    return line.replace(WEEKS, (found, bracket, start) => {
        const words = bracket ? found.slice(0, -bracket.length) : found
        if (named.has(weeksAhead(words))) return found
        named.add(weeksAhead(words))
        const label = labelFor(words, today)
        if (bracket) return `${words} (${label}, `
        const before = line.slice(0, start)
        if (before.lastIndexOf('(') <= before.lastIndexOf(')')) return `${words} (${label})`
        // "(wird nächste Woche, KW 53, geklärt)"
        return `${words}, ${label}${/^(?:[,)]|$)/.test(line.slice(start + found.length)) ? '' : ','}`
    })
}

/**
 * @param {string} text one or more lines
 * @param {Date|null} today when it was said, null if nobody knows
 * @param {string} before what stood there before: a number that somebody takes away, or has taken away, stays away
 */
export function nameWeeks(text, today, before = '') {
    if (!today) return text
    const isUnwanted = !HAS_NUMBER.test(before) || text === dropWeeks(before)
    const known = isUnwanted ? [...before.matchAll(WEEKS)].map(([words]) => weeksAhead(words)) : []
    return text.split('\n').map(line => nameInLine(line, today, known)).join('\n')
}

/** For comparing: the number says nothing about what it is about */
export const dropWeeks = (text) => text.replace(OURS, '')

/** The words of the conversation, without what nameWeeks() has added */
export const withoutWeeks = (text, today) => today && nameWeeks(dropWeeks(text), today) === text ? dropWeeks(text) : text
