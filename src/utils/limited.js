/** Longer than any server may need: common web servers break off after a minute themselves */
export const ANSWER_MS = 60_000

/**
 * Do not wait for ever. The work itself goes on, so whatever comes later must do no harm.
 *
 * @template T
 * @param {Promise<T>|T} work
 * @returns {Promise<T>} rejects after that time
 */
export function limited(work, ms = ANSWER_MS) {
    let timer
    const end = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('No answer in time')), ms) })
    return Promise.race([work, end]).finally(() => clearTimeout(timer))
}
