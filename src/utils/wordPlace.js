import { findWord } from './words.js'

/** A section up to this length is heard as a whole */
const SHORT_S = 20
/** Otherwise so much before and behind the word. Its time is only a guess: nobody speaks evenly. */
const AROUND_S = 7

/**
 * Where a word was said, to hear it before it is corrected.
 *
 * @param {Array<{start: number, end: number, text: string}>} sections
 * @param {string} word
 * @param {number} marked index of the section in which somebody has marked it, -1 without
 * @returns {{from: number, to: number}|null} null if nobody can know which place is meant
 */
export function findWordPlace(sections, word, marked = -1) {
    const places = sections.flatMap((section, index) => findWord(section.text, word, '').map(({ from }) => ({ section, index, share: from / section.text.length })))
    const inMarked = places.filter(({ index }) => index === marked)
    const [place, another] = inMarked.length ? inMarked : places
    if (!place) return null
    const { start, end } = place.section
    if (end - start <= SHORT_S && (inMarked.length || !another)) return { from: start, to: end }
    // Twice in a long section: only the section is known, not which of both somebody has marked
    if (another) return null
    const at = start + place.share * (end - start)
    return { from: Math.max(start, at - AROUND_S), to: Math.min(end, at + AROUND_S) }
}
