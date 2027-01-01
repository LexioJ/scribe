import { dropSounds } from './whisperWords.js'

/**
 * Collapse Whisper's classic repetition loop: on windows that are mostly
 * silence/near-silence, the model can get stuck regenerating the same phrase
 * over and over (e.g. the same sentence 16x in one window). Splits text into
 * sentence-ish units and drops any unit that's identical (case/whitespace
 * normalized) to the immediately preceding one — since every consecutive
 * repeat gets dropped as it's encountered, this collapses a repeated run of
 * any length down to a single occurrence, not just a fixed cap.
 * @param {string} text - Aggregated window text (already special-token-filtered)
 * @returns {string} Text with consecutive repeated sentences collapsed
 */
function collapseRepeatedPhrases(text) {
    const units = text.split(/(?<=[.!?"])\s+/).map(u => u.trim()).filter(Boolean)
    const result = []
    let prevNormalized = null

    for (const unit of units) {
        const normalized = unit.toLowerCase().replace(/\s+/g, ' ').trim()
        if (normalized === prevNormalized) {
            continue // Drop the repeat
        }
        prevNormalized = normalized
        result.push(unit)
    }

    return result.join(' ')
}

/**
 * If nothing real is left, there is no segment, rather than an empty or
 * garbage-only one. The speaker is assigned later. The words only help with
 * their times, and if nothing was filtered out of the text.
 */
export function toSegment(ready) {
    const text = (ready?.words ?? []).map(word => word.text).join(' ')
    const filteredText = collapseRepeatedPhrases(dropSounds(text))
    if (!filteredText) return null
    const areUseful = text === filteredText && ready.words.every(word => word.start !== null)
    return { text: filteredText, start: ready.start, end: ready.end, speaker: null, words: areUseful ? ready.words : null }
}
