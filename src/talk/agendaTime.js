/**
 * How the time stands against the plan, only from what the document says: everybody who works in the tab sees the same.
 */
import { isNow } from '../utils/agendaDocument.js'

/** @param {Array<object>} items see readAgenda() */
export const findPresent = (items) => items?.find(({ number, mark }) => number !== null && isNow(mark)) ?? null

/**
 * @param {{planned?: number, at: number|null, mark: string|null}} item the present one
 * @param {number} seconds since the transcript began
 * @returns {{planned: number, minutes: number|null, isOver: boolean}|null} null without a planned time. minutes: how long it has
 *   run, null if nobody can be sure: it was taken up once more, or somebody has removed its time.
 */
export function timeOf({ planned, at, mark }, seconds) {
    if (!planned) return null
    const early = Number(mark?.match(/^early:(\d+)/)?.[1] ?? 0)
    const minutes = mark === 'again' || at === null || seconds < at ? null : Math.floor((seconds - at) / 60) + early
    return { planned, minutes, isOver: minutes !== null && minutes > planned }
}

/** Minutes planned for what nobody has begun yet. null if that is not known for all of it. */
export function plannedFor(items) {
    const minutes = items.map(({ planned }) => planned ?? null)
    return !minutes.length || minutes.includes(null) ? null : minutes.reduce((sum, planned) => sum + planned, 0)
}
