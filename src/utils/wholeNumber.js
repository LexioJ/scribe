import { MONTHS, oneOf, SHORT_MONTHS } from './deadline.js'
import { isNumberWord } from './spokenDigits.js'

/**
 * Whether a number stands in a text as a whole, or only a part of one: "76" in "0664 123 45 76", "2:15" in "12:15", "AT61" in an
 * IBAN, "14 Uhr" in "14 Uhr 30". It goes by what stands beside it and needs to know no kind of number: in case of doubt it is a part.
 */
const S = '[ \\t\\u00a0\\u202f\\u2009]'
/** Between two parts. "12, 14 and 16" are three numbers, "12. 3." and "0664 / 123" are one thing. */
const JOINT = `(?:${S}*[-–‑/.:+()'’_]+${S}*|,|${S}+)`
const TOKEN = '[\\p{L}\\d]*\\d[\\p{L}\\d]*'
/** "3 Euro 50", "14 Uhr 30", "5 foot 10" */
const UNIT = `(?:uhr|euros?|€|meter|m|pfund|kilo|kg|pounds?|£|dollars?|\\$|foot|feet|ft|hours?|stunden?|grad)`
const LEFT_OF_DIGIT = new RegExp(`(?:${TOKEN}(?:${S}*${UNIT})?${JOINT}|\\p{L}+[-–‑/_]|[\\p{L}\\d]+)$`, 'iu')
const RIGHT_OF_DIGIT = new RegExp(`^(?:(?:${JOINT})${TOKEN}|[-–‑_/]\\p{L}[\\p{L}\\d]*|[\\p{L}\\d]+)`, 'iu')
const LEFT_OF_WORD = new RegExp(`(?:${TOKEN}${S}+|\\p{L}+[-–‑]|[\\p{L}\\d]+)$`, 'iu')
const RIGHT_OF_WORD = new RegExp(`^(?:${S}+${TOKEN}|[-–‑]\\p{L}[\\p{L}\\d]*|[\\p{L}\\d]+)`, 'iu')
const WITH_MONTH = new RegExp(`(?<!\\p{L})(?:${oneOf(MONTHS, SHORT_MONTHS)})(?!\\p{L})`, 'iu')
/** "12. März 14 Uhr": with its month behind it, a day is complete */
const DAY_AND_MONTH = new RegExp(`^\\d.*(?<!\\p{L})(?:${oneOf(MONTHS, SHORT_MONTHS)})\\.?$`, 'iu')
/** "March 12, 2027": the day is a number of its own there */
const YEAR = new RegExp(`^${S}(?:19|20)\\d\\d(?!${JOINT}?\\d|\\p{L})`, 'u')
const AMOUNT_WORD = /^(?:hundred|thousand|million|hundert|tausend|komma|point|double|triple|doppel)$/i
/** In words. What stands there in digits, wholeSpan() has seen. */
const isNumeral = (word) => Boolean(word) && !/^\d/.test(word) && (AMOUNT_WORD.test(word) || isNumberWord(word))

/** Letters on each side that are looked at. In the whole text, long dictations would take seconds. */
const BESIDE = 60
const sidesOf = (text, from, to) => [text.slice(Math.max(0, from - BESIDE), from), text.slice(to, to + BESIDE)]

/** @returns {[number, number]} from and to of everything that belongs to the number standing there */
export function wholeSpan(text, from, to) {
    for (;;) {
        const part = text.slice(from, to)
        const [before, behind] = sidesOf(text, from, to)
        const left = before.match(/^\d/.test(part) ? LEFT_OF_DIGIT : LEFT_OF_WORD)?.[0].length ?? 0
        const isComplete = /^\s/.test(behind) && (DAY_AND_MONTH.test(part) || (WITH_MONTH.test(part) && YEAR.test(behind)))
        const right = isComplete ? 0 : behind.match(/\d$/.test(part) ? RIGHT_OF_DIGIT : RIGHT_OF_WORD)?.[0].length ?? 0
        if (!left && !right) return [from, to]
        from -= left
        to += right
    }
}

/** Whether nothing else belongs to what stands there, also not in words: "four hundred | and fifty" */
export function isWhole(text, from, to) {
    const [start, end] = wholeSpan(text, from, to)
    if (start !== from || end !== to) return false
    const [left, right] = sidesOf(text, from, to)
    const [before] = left.match(/[\p{L}\d]+(?=[ -]+(?:and |und )?$)/u) ?? []
    const [, behind] = right.match(/^[ -]+(?:(?:and|und) )?([\p{L}\d]+)/u) ?? []
    return !isNumeral(before) && !isNumeral(behind)
}

/** @returns {number[]} where these words stand in a text, also as a part of something */
export function placesOf(text, words) {
    const places = []
    for (let at = text.indexOf(words); words && at >= 0; at = text.indexOf(words, at + 1)) places.push(at)
    return places
}
/** Whether they stand there, and everywhere as a whole */
export const isWholeIn = (text, words) => {
    const places = placesOf(text, words)
    return places.length > 0 && places.every(at => isWhole(text, at, at + words.length))
}
