const bare = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** 1 for the same word, less for another hearing of it ("einiges", "einigen"), and against it if it is another one */
function likeness(one, other) {
    if (one === other) return 1
    const longer = Math.max(one.length, other.length)
    let row = Array.from({ length: other.length + 1 }, (_, i) => i)
    for (let i = 1; i <= one.length; i++) {
        const next = [i]
        for (let k = 1; k <= other.length; k++) next.push(Math.min(row[k] + 1, next[k - 1] + 1, row[k - 1] + (one[i - 1] === other[k - 1] ? 0 : 1)))
        row = next
    }
    const same = 1 - row[other.length] / longer
    return same >= 0.6 ? same : OTHER
}
const OTHER = -0.4
const LEFT_OUT = -0.4
/** Less is chance: "und das" stands in many places */
const ENOUGH = 1.5

/**
 * How many of the first words were written already. Two windows of Whisper have five seconds in common, and without times for
 * the words only the words themselves tell. It seldom hears them twice in the same way: "auch ein Gisofr" was "auch ein Liss vor".
 *
 * @param {string[]} written the last words that were written
 * @param {string[]} words of the next window
 * @param {number} most so many of them at most can lie in what both windows have heard
 * @returns {number}
 */
export function countHeardAgain(written, words, most = words.length) {
    const before = written.map(bare)
    const now = words.slice(0, most).map(bare)
    // The best way to lay the beginning of the new words over the end of the written ones
    let row = now.reduce((scores) => [...scores, scores.at(-1) + LEFT_OUT], [0])
    for (const word of before) {
        const next = [0]
        now.forEach((other, k) => next.push(Math.max(row[k] + likeness(word, other), row[k + 1] + LEFT_OUT, next[k] + LEFT_OUT)))
        row = next
    }
    const best = Math.max(...row)
    return best >= ENOUGH ? row.indexOf(best) : 0
}
