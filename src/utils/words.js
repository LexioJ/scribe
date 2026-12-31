/**
 * Names and technical terms with their right spelling, and what speech
 * recognition writes instead. lib/Service/WordList.php does the same for the
 * more accurate text; change both.
 */
import { DAYS, MONTHS, oneOf, SHORT_MONTHS, WEEKDAYS } from './deadline.js'
import { numberOf } from './phrase.js'

/** Whole words only, whatever the case, and any space between them */
function createPattern(spellings) {
    const patterns = [...spellings]
        .sort((a, b) => b.length - a.length)
        .map(spelling => escape(spelling).replace(/\s+/g, '\\s+'))
    return new RegExp(`(?<![\\p{L}\\p{N}])(?:${patterns.join('|')})(?![\\p{L}\\p{N}])`, 'giu')
}

const escape = text => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')

/**
 * In Austria the first month is called "Jänner". Speech recognition hardly knows it and writes "20. Nähner", and a
 * deadline is what people least want to guess. Behind a day it cannot be anything else.
 */
const DAY = '(?:\\d{1,2}\\.|(?:ers|zwei|drit|vier|fünf|sechs|sieb|sieben|ach|neun|elf|zwölf|\\p{L}*zehn)ten|\\p{L}*(?:zwanzig|dreißig)sten|ende|anfang|mitte)'
const JAENNER = new RegExp(`(?<![\\p{L}\\p{N}])(${DAY}\\s+)(?:nähner|jähner|jäner|janer|jänger|jänne|jenner)(?![\\p{L}\\p{N}])`, 'giu')
const correctMonth = text => text.replace(JAENNER, '$1Jänner')

/** "connectx" is certainly ConnectX, but "essen" is not always the city */
export const hasOwnCapitals = word => [...word].length >= 4 && /.\p{Lu}/u.test(word)

/**
 * @param {Array<{word: string, heard: string[]}>} words Later ones win
 * @returns {(text: string) => string}
 */
export function createCorrection(words = []) {
    const replacements = new Map()
    for (const { word, heard } of words) {
        for (const wrong of hasOwnCapitals(word) ? [...heard, word] : heard) replacements.set(wrong.toLowerCase(), word)
    }
    if (!replacements.size) return correctMonth
    const pattern = createPattern(replacements.keys())
    return text => correctMonth(text).replace(pattern, match => replacements.get(match.replace(/\s+/g, ' ').toLowerCase()) ?? match)
}

/**
 * The same with a list that may be a newer one the next time.
 *
 * @param {() => Array<{word: string, heard: string[]}>} getWords
 */
export function followWords(getWords) {
    let words = null
    let correct = null
    return (text) => {
        if (words !== getWords()) correct = createCorrection(words = getWords())
        return correct(text)
    }
}

/**
 * Places in a text where a wrong word should be replaced.
 *
 * @returns {Array<{from: number, to: number}>}
 */
export function findWord(text, wrong, right) {
    if (!wrong.trim()) return []
    return [...text.matchAll(createPattern([wrong.trim()]))]
        .filter(([match]) => match !== right)
        .map(({ 0: match, index }) => ({ from: index, to: index + match.length }))
}

/** What stands beside a number, or in place of one: "9. März", "14 Uhr", "Freitag", "2 PM" */
const BESIDE_NUMBERS = new RegExp(`(?<!\\p{L})(?:${oneOf(MONTHS, SHORT_MONTHS, WEEKDAYS, DAYS)}|euros?|cent|dollars?|pounds?|franken|prozent|percent|uhr|a\\.?m\\.?|p\\.?m\\.?|o['’]clock|halb|viertel|dreiviertel|half|quarter|past|nach|vor|to|st|nd|rd|th|h|min|minuten?|minutes?|stunden?|hours?|tage?|days?|wochen?|weeks?|monate?|months?|jahre?|years?|(?:kilo|zenti|milli)?meter|k?m|cm|mm|kilo(?:gramm)?s?|k?g|liter|l|quadratmeter|stück|hundert|tausend|hundred|thousand|millionen?|million)(?!\\p{L})`, 'giu')
/** A time, a date, an amount or any other mere number, also in words. The next recording has others. */
function isNumber(text) {
    const rest = text.replace(BESIDE_NUMBERS, ' ').match(/[\p{L}\p{N}]+/gu) ?? []
    return rest.every(word => /^\d+$/.test(word) || numberOf(word) !== null)
}
const lettersOf = (text) => text.toLowerCase().replace(/[^\p{L}]/gu, '')
const digitsOf = (text) => text.replace(/\D/g, '')

/**
 * Whether a correction is worth remembering without being asked: it is about a name or a term. "sehen" is right in other
 * places, and so is "Kollegen" if somebody makes "Kolleginnen" of it. A wrong time was wrong once: somebody who had made
 * 14:15 of 15:15 would have got it in every later recording. The same goes for "Raum 12", but not for "B12" that was "B 12".
 */
export function isTerm(wrong, right) {
    if (!/\p{Lu}|\d/u.test(wrong) || wrong.split(/\s+/).length > 2) return false
    if (isNumber(wrong) || (lettersOf(wrong) === lettersOf(right) && digitsOf(wrong) !== digitsOf(right))) return false
    let same = 0
    while (same < wrong.length && wrong[same] === right[same]) same++
    return same <= Math.min(wrong.length, right.length) * 0.6
}

/** The word around a position in a text, '' between words */
export function wordAt(text, position) {
    const before = text.slice(0, position).match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*-?$/u)?.[0] ?? ''
    const after = text.slice(position).match(/^-?[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/u)?.[0] ?? ''
    return `${before}${after}`.replace(/^-|-$/g, '')
}
