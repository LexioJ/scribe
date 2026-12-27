import { DAYS, MONTHS, oneOf, placeIn } from './deadline.js'
import { joinNumbers, numberOf, withDigits } from './phrase.js'

/**
 * What in a draft of the AI cannot come from the conversation. Small models get amounts and days wrong, and now and
 * then mix in words of another language. Rules, no AI. They find what has to be checked, not everything that is wrong.
 */

const SCRIPTS = ['Han', 'Hiragana', 'Katakana', 'Hangul', 'Cyrillic', 'Greek', 'Arabic', 'Hebrew', 'Thai', 'Devanagari'].map(name => new RegExp(`\\p{Script=${name}}`, 'u'))

/** @returns {string[]} words in letters that do not occur in the source, e.g. Chinese ones */
export function findForeignWords(text, source) {
    const foreign = SCRIPTS.filter(letters => letters.test(text) && !letters.test(source))
    return text.split(/\s+/).filter(word => foreign.some(letters => letters.test(word)))
}

const MONTH = `(?:${oneOf(MONTHS)})(?!\\p{L})`
/** "5.000", "5 000", "5,000", "5'000", "35", "2.", "19:30", but not "50er" */
const NUMBER = new RegExp(`(?<![\\d.,:])(\\d{1,3}(?:[., '’]\\d{3})+|\\d+)(?!\\d|er(?!\\p{L}))([:.]\\d{2} Uhr|:\\d{2}|\\.? ${MONTH}| (?:Euro|Uhr|Prozent|Cent|Meter|Kilometer|Stunden|Tage|Wochen|Monate|euros?|percent|hours|days|weeks|months)(?!\\p{L})| ?[€%])?`, 'giu')
const DATE_UNIT = new RegExp(`^\\.? (${MONTH})$`, 'iu')
const TIME_UNIT = /^(?:[:.](\d{2}))?(?: Uhr)?$/i
/** "9.", "9.1.", "9 Jänner", "9ten", "9th", but neither "9 Uhr" nor "9.000". Behind it the month, also for the first of several days: "10. und am 18. Februar" */
const DAY = new RegExp(`(?<![\\d.,:])(\\d{1,2})(?:\\.(?!\\d{3})|(?:te[nrs]?|st|nd|rd|th)(?!\\p{L})|(?= ${MONTH}))(?=(?:(?:,| und| oder| bis)(?: am| zum| den| vom)? \\d{1,2}\\.)* (${MONTH})|(\\d{1,2})\\.|)`, 'giu')
/** "March 15", but not "March 2027" */
const DAY_BEHIND = new RegExp(`(?<!\\p{L})(${MONTH}) (\\d{1,2})(?!\\d|[.:]\\d)`, 'giu')
const DAY_WORD = new RegExp(`(?<!\\p{L})(${oneOf(DAYS)})(?!\\p{L})`, 'giu')
/** The time in front of what somebody has said */
const TIME_RANGE = /\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)/g
/** Whoever sums up counts as well: "Es wurden drei Aufgaben verteilt" */
const COUNTING = 12
const isYear = (value) => value >= 1900 && value <= 2100

const valueOf = (digits) => Number(digits.replace(/[., '’]/g, ''))
/** Also the small ones, which stay words otherwise: "halb sieben" */
const listWords = (text) => [...joinNumbers(text).matchAll(/\p{L}+/gu)].map(([word]) => numberOf(word)).filter(Boolean)
const listNumbers = (text) => [...withDigits(joinNumbers(text)).matchAll(NUMBER)]
/**
 * Days somebody has named, each with its months, or null for a day without a month. Where speech recognition has lost
 * a day ("am Jan um neun Uhr"), models make one up, from the time or from another date.
 */
function listDays(text) {
    const written = withDigits(text)
    const days = new Map()
    const add = (day, month) => days.set(day, (days.get(day) ?? new Set()).add(month))
    for (const [, day, name, number] of written.matchAll(DAY)) add(Number(day), name ? placeIn(MONTHS, name) : number ? Number(number) - 1 : null)
    for (const [, name, day] of written.matchAll(DAY_BEHIND)) add(Number(day), placeIn(MONTHS, name))
    // "am neunten", but not "im ersten Stock" and "das erste kostet mehr"
    for (const { 0: word, index } of written.matchAll(DAY_WORD)) {
        const day = placeIn(DAYS, word)
        if (!/^ \p{Lu}/u.test(written.slice(index + word.length)) && (day > 3 || !/er?$/i.test(word))) add(day, null)
    }
    return days
}

/** Every line of a draft is compared with the same conversation, and a long one takes a moment to read. In between come short passages. */
const read = new Map()
function numbersIn(source) {
    if (!read.has(source)) {
        if (read.size > 50) read.clear()
        const spoken = source.replace(TIME_RANGE, '')
        // Alone, these are often no number, but they may be one: "dann hundert"
        const round = [[/(?<!\p{L})hundert(?!\p{L})/iu, 100], [/(?<!\p{L})tausend(?!\p{L})/iu, 1000]].filter(([word]) => word.test(spoken)).map(([, value]) => value)
        read.set(source, { known: new Set([...listNumbers(spoken).map(([, digits]) => valueOf(digits)), ...listWords(spoken), ...round]), days: listDays(spoken) })
    }
    return read.get(source)
}

/**
 * @param {string} text of the AI
 * @param {string} source everything it has read
 * @returns {string[]} numbers nobody has said, with what they count: "50.000 Euro", "3. Februar"
 */
export function findNewNumbers(text, source) {
    const { known, days } = numbersIn(source)
    const added = listNumbers(text).filter(([, digits, unit]) => {
        const value = valueOf(digits)
        const [, month] = unit?.match(DATE_UNIT) ?? []
        if (month) return !days.get(value)?.has(null) && !days.get(value)?.has(placeIn(MONTHS, month))
        const time = unit?.match(TIME_UNIT)
        // "Um zwei" is 14 Uhr, and "halb acht" may be 19:30
        if (time) return ![value, ...(Number(time[1] ?? 0) ? [value + 1] : [])].some(hour => known.has(hour) || known.has((hour + 12) % 24))
        // "February 20th" has no unit behind the number
        return !known.has(value) && (unit ? true : value > COUNTING && !isYear(value) && !days.has(value))
    })
    return [...new Set(added.map(([, digits, unit = '']) => `${digits}${unit}`))]
}

/** How many of their words two lines have in common, 0 to 1 */
export function likeness(line, other) {
    const [a, b] = [line, other].map(text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []))
    return [...a].filter(word => b.has(word)).length / Math.max(a.size, b.size, 1)
}
/** The same line, although somebody has corrected something in it */
export const resembles = (line, other) => likeness(line, other) >= 1 / 2
