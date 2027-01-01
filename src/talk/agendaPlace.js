/** So many items are in sight at the most, the rest scrolls */
export const ABOVE = 3
export const BELOW = 5
/** At the bottom of a small window nothing of what comes next would be in sight. Then the list gives up the line for so many. */
const LEAST = 3

/**
 * Where the open agenda lies, in lines, as seen from the line of the present item. Every value goes on evenly between two items, so
 * a movement from one to the next needs nothing but a place in between.
 *
 * @param {object} options
 * @param {number} options.at place of the present item in the list, or of what stands on the line without one
 * @param {number} options.count of items
 * @param {boolean} options.hasPresent without a present item nothing stands above the line
 * @param {number} options.above room above the line
 * @param {number} options.below room below it
 * @returns {{top: number, rows: number, scroll: number}} top: of the list, negative above the line; scroll: lines out of sight at its top
 */
export function placeAgenda({ at, count, hasPresent, above, below }) {
    const following = Math.min(Math.max(0, count - 1 - at), BELOW)
    const lift = Math.max(0, Math.min(following, LEAST, below + above) - below)
    const down = Math.min(following, below + lift)
    const up = hasPresent ? Math.max(0, Math.min(at, ABOVE, above - lift)) : 0
    return { top: 0 - up - lift, rows: up + 1 + down, scroll: at - up }
}
