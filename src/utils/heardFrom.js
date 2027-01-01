/** The times in a transcript are cut to whole seconds: with "0:26", the voice begins between 26.0 and 27.0 */
const CUT_S = 1
/** So long "Yes." is marked, if somebody else speaks in the same second */
const SHORTEST_S = .5

/**
 * From when on each section is marked while the sound plays: as soon as it has certainly begun. What was just said may stay marked for
 * a moment, what nobody has said yet may not. Only a short one in front of somebody else comes earlier, otherwise it would be skipped.
 *
 * @param {Array<{start: number}>} sections in their order
 * @param {number} end of the sound: the last one has to be marked as well
 * @returns {number[]} seconds in the sound
 */
export function listHeardFrom(sections, end = Infinity) {
    let next = end
    return sections.map(({ start }) => start).reverse().map((start) => {
        next = Math.max(start, Math.min(start + CUT_S, next - SHORTEST_S))
        return next
    }).reverse()
}
