/**
 * Whether somebody has chosen the better recognition (BETTER_MODEL) in this browser. It belongs to the computer and not to the
 * account, because the next computer may be too slow. It lies beside the files, so both go together if the browser tidies up.
 */
import { BETTER_MODEL, WHISPER_MODEL } from './browserModels.js'
import { isModelCached } from './modelCache.js'

const CACHE_NAME = 'scribe-better-recognition'
const KEY = '/scribe/better-recognition' // of no real page

/**
 * @returns {Promise<{is: 'on'|'too-slow'|'late'}|null>} too-slow: in the trial. late: it was on, but could not begin in time before
 *   a recording. null: nobody has tried it, or it was switched off
 */
export async function readChoice() {
    if (typeof caches === 'undefined') return null
    try {
        const found = await (await caches.open(CACHE_NAME)).match(KEY)
        return found ? await found.json() : null
    } catch {
        return null
    }
}

/** @param {{is: 'on'|'too-slow'|'late'}|null} choice */
export async function storeChoice(choice) {
    const cache = await caches.open(CACHE_NAME)
    if (choice) await cache.put(KEY, new Response(JSON.stringify(choice)))
    else await cache.delete(KEY)
}

export const knowsLanguage = (language) => BETTER_MODEL.languages.includes((language ?? '').toLowerCase().split(/[-_]/)[0])

/**
 * Whether the next recording can use it. Whisper Base has to be there as well: it takes over if the computer gets too slow, and
 * nobody can wait for a download then.
 */
export async function isBetterReady(language) {
    if (!knowsLanguage(language) || (await readChoice())?.is !== 'on') return false
    const areThere = await Promise.all([BETTER_MODEL, WHISPER_MODEL].map(model => isModelCached(model).catch(() => false)))
    return areThere.every(Boolean)
}
