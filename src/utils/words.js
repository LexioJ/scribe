/**
 * Names and technical terms with their right spelling, and what speech
 * recognition writes instead. lib/Service/WordList.php does the same for the
 * more accurate text; change both.
 */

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

/** The word around a position in a text, '' between words */
export function wordAt(text, position) {
    const before = text.slice(0, position).match(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*-?$/u)?.[0] ?? ''
    const after = text.slice(position).match(/^-?[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/u)?.[0] ?? ''
    return `${before}${after}`.replace(/^-|-$/g, '')
}
