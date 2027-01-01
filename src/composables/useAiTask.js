import { getRequestToken } from '@nextcloud/auth'
import axios from '@nextcloud/axios'
import { generateOcsUrl, generateUrl } from '@nextcloud/router'
import { waitForAnswer } from './useReachable.js'
import { isHeld } from '../utils/session.js'
import { warn } from '../utils/logger.js'
import { isUpdating } from '../utils/updates.js'

const POLL_MS = 3000
/** An update of Nextcloud, or a short maintenance */
const PATIENCE_MS = 120_000
/** Without any answer, two minutes as well, but counted: the clock goes on while the computer sleeps, and afterwards its network needs a moment */
const TRIES = 40
/** Without a connection a task cannot be deleted either. As long as the page is open, for an hour: then CleanUpAiTasks looks after it. */
const DELETE_AGAIN_MS = 15_000
const DELETE_TRIES = 240
const FINAL = ['STATUS_SUCCESSFUL', 'STATUS_FAILED', 'STATUS_CANCELLED']
const url = (path) => generateOcsUrl(`/taskprocessing/${path}`)

/**
 * Let the AI answer a text prompt. Which one it is, the administrators have chosen, see TextService. The only way to it:
 * whatever asks an AI goes through here, so that every task is deleted.
 *
 * Nextcloud runs such tasks in the background, about once a minute, so this
 * can take a while.
 *
 * @param {string} input
 * @param {{signal: AbortSignal}} options Aborting also deletes the task
 * @returns {Promise<string>}
 */
export async function runTextTask(input, { signal }) {
    // Without the signal: the server may have the task already, and only its answer tells which one has to be deleted
    const { data } = await patiently(() => axios.post(generateUrl('/apps/scribe/api/ai-tasks'), { input }), signal)
    let task = { id: data.id }
    // Nobody waits for the answer once the page is closed
    const leave = () => remove(task)
    window.addEventListener('pagehide', leave)
    try {
        while (!FINAL.includes(task.status)) {
            await wait(POLL_MS, signal)
            task = (await patiently(() => axios.get(url(`task/${task.id}`), { signal }), signal, isAway)).data.ocs.data.task
        }
    } finally {
        window.removeEventListener('pagehide', leave)
        remove(task)
    }
    const output = task.output?.output?.trim()
    if (task.status !== 'STATUS_SUCCESSFUL' || !output) throw new Error(`AI task ended with ${task.status}`)
    return output
}

/** No answer at all: the computer has slept, or the network has gone for a moment. To ask how far a task is does no harm twice, unlike to begin one. */
const isAway = (err) => isUpdating(err) || (!err.response && err.code !== 'ERR_CANCELED')

/** While Nextcloud is being updated, it has done nothing. So the same request can be sent again. */
async function patiently(ask, signal, mayAskAgain = isUpdating) {
    let tries = 0
    // A server that needs long to take a new task has been reached. Only once it has refused it, somebody waits for it to come back.
    let answered = mayAskAgain === isAway ? waitForAnswer(signal) : null
    try {
        for (const end = Date.now() + PATIENCE_MS; ;) {
            try {
                return await ask()
            } catch (err) {
                if (!mayAskAgain(err) || signal.aborted || (isUpdating(err) ? Date.now() > end : ++tries >= TRIES)) throw err
                answered ??= waitForAnswer(signal)
            }
            await wait(POLL_MS, signal)
        }
    } finally {
        answered?.()
    }
}

/**
 * Nextcloud would keep the task, and with it the whole transcript, for months. It may still be running.
 * A single request with `keepalive`: the browser delivers it even if the page is closed right after that.
 */
async function remove({ id }, triesLeft = DELETE_TRIES) {
    // Not in the name of somebody else, see session.js. CleanUpAiTasks finds it.
    if (isHeld.value) return
    try {
        const { ok, status } = await fetch(url(`task/${id}`), {
            method: 'DELETE',
            keepalive: true,
            headers: { 'OCS-APIRequest': 'true', requesttoken: getRequestToken() },
        })
        if (!ok) warn('Could not delete AI task', new Error(`Status ${status}`))
    } catch (err) {
        // The server has not been reached
        if (triesLeft > 1) setTimeout(() => remove({ id }, triesLeft - 1), DELETE_AGAIN_MS)
        else warn('Could not delete AI task', err)
    }
}

function wait(ms, signal) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted()
        const timer = setTimeout(resolve, ms)
        signal.addEventListener('abort', () => {
            clearTimeout(timer)
            reject(signal.reason)
        }, { once: true })
    })
}
