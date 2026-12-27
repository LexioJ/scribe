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

/**
 * @param {Array<{word: string, heard: string[]}>} words Later ones win
 * @returns {(text: string) => string}
 */
export function createCorrection(words = []) {
    const replacements = new Map()
    for (const { word, heard } of words) {
        // "connectx" is certainly ConnectX, but "essen" is not always the city
        const isDistinct = [...word].length >= 4 && /.\p{Lu}/u.test(word)
        for (const wrong of isDistinct ? [...heard, word] : heard) replacements.set(wrong.toLowerCase(), word)
    }
    if (!replacements.size) return correctMonth
    const pattern = createPattern(replacements.keys())
    return text => correctMonth(text).replace(pattern, match => replacements.get(match.replace(/\s+/g, ' ').toLowerCase()) ?? match)
}

/** "Czepanski, Schipanski" → two spellings */
export function splitHeard(text) {
    return [...new Set(text.split(/[,;\n]/).map(part => part.trim()).filter(Boolean))]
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

/**
 * Whether a correction is worth remembering without being asked: it is about a name or a term. "sehen" is right in other
 * places, and so is "Kollegen" if somebody makes "Kolleginnen" of it.
 */
export function isTerm(wrong, right) {
    if (!/\p{Lu}|\d/u.test(wrong) || wrong.split(/\s+/).length > 2) return false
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
