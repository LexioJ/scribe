import { DAYS, MONTHS, oneOf, placeIn, SHORT_MONTHS } from './deadline.js'
import { joinNumbers, numberOf, plainNumbers, withDigits } from './phrase.js'
import { findDigits } from './spokenDigits.js'
import { findHours, findOpenMinutes, findTimes } from './spokenTimes.js'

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

/** Also short, as people write them. "12 may be too many" is no day. */
const MONTH = `(?!may (?:be|have|not|need|well|also|come|go|want|take|still|even)(?!\\p{L}))(?:${oneOf(MONTHS, SHORT_MONTHS)})(?!\\p{L})`
/** In German, nothing but a day stands in front: "im Februar 12 Personen" */
const ENGLISH_MONTH = `(?!may (?:be|have|not)(?!\\p{L}))(?:${oneOf('january', MONTHS.slice(1).map(names => names.split(' ').at(-1)), SHORT_MONTHS.map(names => names.split(' ').at(-1)), 'jan sep')})(?!\\p{L})`
const SUFFIX = '(?:st|nd|rd|th)(?!\\p{L})'
/** "March 15", "Mar. 15th" and "March the 15th", but neither "March 2027" nor "in March 15 people" */
const DAY_BEHIND = new RegExp(`(?<!\\p{L}|\\d\\.? )(${ENGLISH_MONTH})(?:(?<=[ \\W]\\p{L}{3,4})\\.)? (?:the )?(0?[1-9]|[12]\\d|3[01])(?:${SUFFIX})?(?!\\p{L}|\\d|[.:]\\d|,\\d{3}|%| ?[€%]| (?:people|personen|leute|kinder|euros?|uhr|pounds|dollars|percent|per cent)(?!\\p{L})| (?!is|was|has|works|starts|begins|ends|falls|suits|makes|gives|needs|clashes)\\p{Ll}{3,}s(?!\\p{L}))`, 'giu')
const UNITS = 'Euro|Uhr|Prozent|Cent|Meter|Kilometer|Stunden|Tage|Wochen|Monate|euros?|percent|per cent|hours|days|weeks|months|pounds?|dollars?|bucks|quid|cents|pence|million|billion|o[\'’]clock'
/** "5.000", "5 000", "5,000", "5'000", "35", "2.", "19:30", "$450", "3 p.m.", "12. März", "12th of March", but not "50er" */
const NUMBER = new RegExp(`(?<![\\d.,:])([$£€] ?)?(\\d{1,3}(?:[., '’]\\d{3})+|\\d+)(?!\\d|er(?!\\p{L}))([:.]\\d{2} ?(?:Uhr|[ap]\\.?m(?!\\p{L}))|:\\d{2}|(?:\\.|${SUFFIX})?(?: of)? ${MONTH}| (?:${UNITS})(?!\\p{L})| ?[ap]\\.?m(?!\\p{L})| ?[€%])?`, 'giu')
const DATE_UNIT = new RegExp(`(${MONTH})$`, 'iu')
const TIME_UNIT = /^(?:[:.](\d{2}))?(?: ?(?:Uhr|[ap]\.?m|o['’]clock))?$/i
/** "And the 14th", "to 14": other days of the same month */
const MORE_DAYS = new RegExp(`^(?:,| and| or| to| till?| until| through| ?[–-])(?: the)? ?(\\d{1,2})(?:${SUFFIX})?(?!\\d|[.:]\\d|,\\d{3}| ?[€%]|\\p{L})`, 'iu')
/** "9.", "9.1.", "9 Jänner", "9ten", "9th", but neither "9 Uhr" nor "9.000". Behind it the month, also for the first of several days: "10. und am 18. Februar" */
const DAY = new RegExp(`(?<![\\d.,:])(\\d{1,2})(?:\\.(?!\\d{3})|(?:te[nrs]?|st|nd|rd|th)(?!\\p{L})|(?= ${MONTH}))(?=(?:(?:,| und| oder| bis| and| or| to| till?| until| through)(?: am| zum| den| vom| the)? \\d{1,2}(?:\\.|${SUFFIX}))*(?: of)? (${MONTH})|(\\d{1,2})\\.|)`, 'giu')
const DAY_WORD = new RegExp(`(?<!\\p{L})(${oneOf(DAYS)})(?!\\p{L})`, 'giu')
/** The time in front of what somebody has said */
const TIME_RANGE = /\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)/g
/** Whoever sums up counts as well: "Es wurden drei Aufgaben verteilt" */
const COUNTING = 12
/** Words of a number and what it counts: "vier tausend fünf hundert Euro" */
const LONGEST_NUMBER = 6
const isYear = (value) => value >= 1900 && value <= 2100

const valueOf = (digits) => Number(digits.replace(/[., '’]/g, ''))
/** Also the small ones, which stay words otherwise: "halb sieben" */
const listWords = (text) => [...joinNumbers(text).matchAll(/\p{L}+/gu)].map(([word]) => numberOf(word)).filter(Boolean)
const monthOf = (name) => Math.max(placeIn(MONTHS, name), placeIn(SHORT_MONTHS, name))
const simplify = (text) => withDigits(joinNumbers(plainNumbers(text)))

/** @returns {Array<{written: string, index: number, value: number, unit: string, month: number|null, isAmount: boolean}>} the numbers in a text in digits, a day together with its month */
function readNumbers(text) {
    const found = []
    // First what stands behind its month, otherwise "March 12 May" would be one as well
    const rest = text.replace(DAY_BEHIND, (written, name, day, index) => {
        found.push({ written, index, value: Number(day), unit: ` ${name}`, month: monthOf(name), isAmount: false })
        return '#'.repeat(written.length)
    })
    for (const { 0: written, 1: sign, 2: digits, 3: unit = '', index } of rest.matchAll(NUMBER)) {
        const [, name] = unit.match(DATE_UNIT) ?? []
        found.push({ written, index, value: valueOf(digits), unit, month: name ? monthOf(name) : null, isAmount: Boolean(sign) })
    }
    return found.sort((a, b) => a.index - b.index)
}
const listNumbers = (text) => readNumbers(simplify(text))
/** @returns {Array<{day: number, month: number}>} days that were named with their month, however somebody says or writes them */
export const listDates = (text) => listNumbers(text).filter(({ month }) => month !== null).map(({ value, month }) => ({ day: value, month }))

/**
 * Days somebody has named, each with its months, or null for a day without a month. Where speech recognition has lost
 * a day ("am Jan um neun Uhr"), models make one up, from the time or from another date.
 */
function listDays(text) {
    const days = new Map()
    const add = (day, month) => days.set(day, (days.get(day) ?? new Set()).add(month))
    const written = simplify(text).replace(DAY_BEHIND, (all, name, day, index, whole) => {
        add(Number(day), monthOf(name))
        for (let at = index + all.length, more; (more = whole.slice(at).match(MORE_DAYS)); at += more[0].length) add(Number(more[1]), monthOf(name))
        return '#'.repeat(all.length)
    })
    for (const [, day, name, number] of written.matchAll(DAY)) add(Number(day), name ? monthOf(name) : number ? Number(number) - 1 : null)
    // "am neunten", but not "im ersten Stock" and "das erste kostet mehr"
    for (const { 0: word, index } of written.matchAll(DAY_WORD)) {
        const day = placeIn(DAYS, word)
        if (/^(?:first|second|third)$/i.test(word) ? !isEnglishDay(written, index, word) : /^ \p{Lu}/u.test(written.slice(index + word.length)) || (day < 4 && /er?$/i.test(word))) continue
        add(day, null)
    }
    return days
}

/** "By the second", but not "the second point" */
const isEnglishDay = (text, index, word) => /(?<!\p{L})(?:on|by|until|till?|from|before|after|since|about|to) the $/iu.test(text.slice(0, index))
    && /^(?: *$| *[.,;:!?]| (?:and|or|at|if|is|was|then|because|so|that|to|with|instead|till?|until|for|in|from)(?!\p{L}))/iu.test(text.slice(index + word.length))

/** Minutes between two times that could be the same one, wrongly written */
const CLOSE = 60
/** "Half eight" is 7:30 and 19:30. Null if nobody has named a time like this, so that it may have been said in a way that is not known here. */
function isTimeSaid(at, times) {
    if (times.has(at % 720)) return true
    const isClose = [...times].some(other => other % 60 === at % 60 || Math.abs(other - at % 720) <= CLOSE || Math.abs(other - at % 720) >= 720 - CLOSE)
    return isClose ? false : null
}

/** "Bis 18" is no time in words, it may go on with "Jänner" */
const IN_WORDS = /(?<!\p{L})(?:past|after|before|to|quarter|half|nach|vor|halb|\p{L}*viertel)(?!\p{L})/iu

/** What people say without the number itself */
const SAID_OTHERWISE = [
    [/(?<!\p{L})hundert(?!\p{L})|(?<!\p{L})hundred(?!\p{L})/iu, 100], [/(?<!\p{L})tausend(?!\p{L})|(?<!\p{L})thousand(?!\p{L})/iu, 1000], // "dann hundert"
    [/(?<!\p{L})(?:noon|midday|midnight|mittags?|mitternacht|(?<!a )dozen)(?!\p{L})/iu, 12], [/(?<!\p{L})(?:a dozen|dutzend)(?!\p{L})/iu, 12],
    [/(?<!\p{L})(?:a couple|fortnight)(?!\p{L})/iu, 2], [/(?<!\p{L})fortnight(?!\p{L})/iu, 14],
    [/half (?:an|a|the) hour|half[ -]hour|(?:halbe?n? ?|halb)stunde/iu, 30], [/quarter of an hour|viertelstunde/iu, 15], [/three[ -]quarters of an hour|dreiviertelstunde/iu, 45],
    [/hour and a half|one and a half hours|anderthalb|eineinhalb/iu, 90],
]

/** Every line of a draft is compared with the same conversation, and a long one takes a moment to read. In between come short passages. */
const read = new Map()
function numbersIn(source) {
    if (!read.has(source)) {
        if (read.size > 50) read.clear()
        const spoken = source.replace(TIME_RANGE, '')
        const others = SAID_OTHERWISE.filter(([words]) => words.test(spoken)).map(([, value]) => value)
        // "Fourteen fifty" is 1,450
        const pairs = findDigits(spoken, 2).filter(({ digits }) => digits.length <= 5).map(({ digits }) => Number(digits))
        read.set(source, { known: new Set([...listNumbers(spoken).map(({ value }) => value), ...listWords(spoken), ...others, ...pairs]), days: listDays(spoken), times: new Set(findTimes(spoken).map(({ minutes }) => minutes)), openMinutes: findOpenMinutes(spoken), hours: findHours(spoken) })
    }
    return read.get(source)
}

/**
 * @param {string} text of the AI
 * @param {string} source everything it has read
 * @returns {string[]} numbers nobody has said, with what they count: "50.000 Euro", "3. Februar", "March 12"
 */
export function findNewNumbers(text, source) {
    const { known, days, times, openMinutes, hours } = numbersIn(source)
    // "At twenty to ten" is 9:40, and nobody has said 20
    const inWords = findTimes(text).filter(({ minutes, text: written }) => IN_WORDS.test(written) && times.has(minutes))
    const rest = inWords.reduce((left, { text: written, index }) => left.slice(0, index) + '#'.repeat(written.length) + left.slice(index + written.length), text)
    const added = listNumbers(rest).filter(({ value, unit, month, isAmount }) => {
        if (month !== null) return !days.get(value)?.has(null) && !days.get(value)?.has(month)
        if (isAmount) return !known.has(value)
        const time = unit && unit.match(TIME_UNIT)
        // "Um zwei" is 14 Uhr, and "halb acht" may be 19:30
        const isSaid = time && Number(time[1] ?? 0) && !openMinutes.has(Number(time[1])) ? isTimeSaid(value * 60 + Number(time[1]), times) : null
        if (isSaid !== null) return !isSaid
        if (time && !Number(time[1] ?? 0)) return !hours.has(value % 12)
        if (time) return ![value, value + 1].some(hour => known.has(hour) || known.has((hour + 12) % 24))
        // "February 20th" has no unit behind the number
        return !known.has(value) && (unit ? true : value > COUNTING && !isYear(value) && !days.has(value))
    })
    return [...new Set(added.map(({ written }) => written))]
}

/**
 * Where such a number stands in the text: as a number of its own, so "450 Euro" is not found in "1450 Euro".
 *
 * @param {string} text
 * @param {string} number as findNewNumbers() returns it
 * @param {(text: string) => string} prepare what the text has gone through before it was given to findNewNumbers()
 * @returns {Array<{index: number, written: string}>} written: as it stands there, also in words ("zweihundert Euro")
 */
export function findNumber(text, number, prepare = (words) => words) {
    const inDigits = readNumbers(text).filter(({ written }) => written === number)
    if (inDigits.length) return inDigits.map(({ index, written }) => ({ index, written }))
    const words = [...text.matchAll(/\S+/g)]
    return words.flatMap(({ index }, i) => {
        for (let last = i; last < Math.min(words.length, i + LONGEST_NUMBER); last++) {
            const written = text.slice(index, words[last].index + words[last][0].length).replace(/[.,;:!?)]+$/, '')
            if (written.includes('\n')) break
            const [first] = listNumbers(prepare(written))
            if (first?.index === 0 && first.written === number) return [{ index, written }]
        }
        return []
    })
}

const MONEY = /^ ?(?:€|euros?|pounds?|dollars?|bucks|quid)$/i
/** @returns {Array<{type: 'date'|'time'|'amount', key: string, written: string, index: number}>} what a text names, as it stands there: "thirtieth of June", "halb acht", "$450" */
export function listValues(text) {
    const found = []
    const words = [...text.matchAll(/\S+/g)]
    for (let i = 0; i < words.length; i++) {
        for (let last = Math.min(words.length, i + LONGEST_NUMBER + 1); last-- > i;) {
            const whole = text.slice(words[i].index, words[last].index + words[last][0].length)
            const start = whole.match(/^[("“„]*/)[0].length
            const written = whole.slice(start).replace(/[.,;:!?)”“"]+$/, '')
            const simple = simplify(written)
            const [one, ...others] = readNumbers(simple)
            const type = !one || others.length || one.index || one.written.length !== simple.length ? '' : one.month !== null ? 'date' : one.isAmount || MONEY.test(one.unit) ? 'amount' : ''
            if (!type) continue
            found.push({ type, key: type === 'date' ? `${one.value}.${one.month}` : `${one.value}`, written, index: words[i].index + start })
            i = last
            break
        }
    }
    // Only now, otherwise "bis 8. Jänner" is at eight
    const rest = found.reduce((left, { written, index }) => left.slice(0, index) + '#'.repeat(written.length) + left.slice(index + written.length), text)
    return [...found, ...findTimes(rest).map(({ minutes, text: written, index }) => ({ type: 'time', key: `${minutes}`, written, index }))].sort((a, b) => a.index - b.index)
}

/** Whether a value may have been named there, also as "the 8th", "at eight" or in other words */
export function isValueIn({ type, key }, text) {
    if (type === 'time') return Number(key) % 60 ? findTimes(text).some(({ minutes }) => minutes === Number(key)) || findOpenMinutes(text).has(Number(key) % 60) : findHours(text).has(Number(key) / 60)
    if (type === 'amount') return numbersIn(text).known.has(Number(key))
    const [day, month] = key.split('.').map(Number)
    const months = listDays(text).get(day)
    return Boolean(months?.has(null) || months?.has(month))
}

/** How many of their words two lines have in common, 0 to 1 */
export function likeness(line, other) {
    const [a, b] = [line, other].map(text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []))
    return [...a].filter(word => b.has(word)).length / Math.max(a.size, b.size, 1)
}
/** The same line, although somebody has corrected something in it */
export const resembles = (line, other) => likeness(line, other) >= 1 / 2
