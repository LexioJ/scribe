import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { debug } from '../utils/logger.js'
import { newId } from '../utils/notes.js'

/**
 * What belongs to the notes of a call, but not into the shared document:
 * suggestions of the AI, what is settled (groups of versions, see fitGroup()),
 * what stands in the chat, as it is now and as it was sent, marks of changes,
 * `changed`: entries that may no longer hold, see changedLater.js,
 * whether the text is far behind the voices, see createDelayWatch(), who is
 * writing something down right now, see createWhoWrites(), and new topics that do
 * not stand in the document yet, see createAskedTopics().
 *
 * Either only in this browser, or on the server for everybody who works on it.
 * Changes are functions from one state to the next. They may run several times, so
 * they must not do anything else. If such a function returns null, there is nothing
 * left to do. change() tells the state it was applied to in the end, or null.
 */
export const EMPTY = { suggestions: [], handled: [], sent: [], changes: [], changed: [], isLate: false, writing: [], topics: [] }

const LOOK_MS = 3000
/** Nobody sees the page: every tenth look is enough … */
const HIDDEN_LOOKS = 10
/** … but whoever writes the call is often in another tab, and the others wait for the topics they have asked for */
const HIDDEN_LOOKS_OF_OWNER = 3
const TIMEOUT_MS = 10_000
const FIRST_RETRY_MS = 1000
const MAX_RETRY_MS = 8000
/** So many marks are enough to recognize a change whose answer got lost */
const MAX_CHANGES = 50

/** … or one that tells nothing. Maybe the server has done what it was asked for. */
export class NoAnswer extends Error {}

/** Only for this browser */
export function createOwnNotes({ state = EMPTY, onState }) {
    return {
        current: () => state,
        async change(apply) {
            const base = state
            const next = apply(base)
            if (!next) return null
            state = next
            onState(state)
            return base
        },
        async sync() {},
        async idle() {},
        stop() {},
    }
}

/**
 * For several people. A change counts once the server has it: if somebody else was
 * faster, it is applied to the newer state again. On the screen it shows at once.
 *
 * @param {object} options
 * @param {number} options.id see CallNotesController
 * @param {object} options.state until the server tells more
 * @param {boolean} options.isOwner this user lets others take part: bring along the state, and never give up
 * @param {(state: object) => void} options.onState
 * @param {(isRunning: boolean) => void} options.onRunning whether the call is still written down
 * @param {(isWaiting: boolean) => void} options.onWaiting a change does not reach the server, and is tried again
 * @param {(before: object, now: object) => void} options.onNews somebody else has changed something
 * @param {() => void} options.onGone this user may not take part any more
 */
export function createSharedNotes({
    id, state = EMPTY, isOwner = false, onState, onRunning = () => {}, onWaiting = () => {}, onNews = () => {}, onGone = () => {},
}) {
    const url = generateUrl('/apps/scribe/api/call-notes/{id}', { id })
    let version = 0
    let isEmpty = false // the server knows nothing yet, or nothing any more
    let pending = [] // changes on their way
    let queue = Promise.resolve()
    let isLooking = false
    let isWaiting = false
    let looks = 0
    let isOver = false

    const show = () => onState(pending.reduce((shown, { apply }) => apply(shown) ?? shown, state))

    /** One request after the other, so that they are all based on the latest version */
    function inOrder(work) {
        const result = queue.then(work)
        queue = result.catch(() => {})
        return result
    }

    function setWaiting(is) {
        if (is === isWaiting) return
        isWaiting = is
        onWaiting(is)
    }

    async function request(method, ...args) {
        const options = { ...args.pop(), timeout: TIMEOUT_MS }
        try {
            const response = await axios[method](url, ...args, options)
            setWaiting(false)
            return response
        } catch (err) {
            const status = err.response?.status ?? 0
            const isRefused = status >= 400 && status < 500 && status !== 429 && !(status === 404 && isOwner)
            if (!isRefused) throw new NoAnswer('The server does not answer', { cause: err })
            if (status === 404 && !isOver) {
                stop()
                onGone()
            }
            throw err
        }
    }

    function take(data) {
        version = data.version
        if ('isRunning' in data) onRunning(data.isRunning)
        if (!('state' in data)) return // nothing new
        const before = state
        isEmpty = data.state === null
        if (!isEmpty) state = { ...EMPTY, ...data.state }
        else if (!isOwner) state = EMPTY
        if (isOver) return
        show()
        onNews(before, state)
    }

    async function look() {
        const { data } = await request('get', { params: { version } })
        take(data)
    }

    /** @returns {Promise<boolean>} false if somebody was faster; then the newer state is known */
    async function put(next) {
        // Nothing stands there for a moment after everybody was invited again. Whoever helps would be the first to write then, and
        // the one who has invited them would take over their empty state: all suggestions were gone.
        if (isEmpty && !isOwner) throw new NoAnswer('The notes are not there yet')
        const { status, data } = await request('put', { version, state: next }, { validateStatus: code => code === 200 || code === 409 })
        take(data)
        if (status === 200) {
            state = next
            isEmpty = false
        }
        return status === 200
    }

    /** Counts exactly once, also if the server has done it and only its answer got lost: every change leaves a mark */
    async function save(apply) {
        const mark = newId()
        let base = null
        for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, MAX_RETRY_MS)) {
            try {
                if (base) {
                    await look()
                    if (state.changes.includes(mark)) return base
                }
                for (;;) {
                    base = state
                    const next = apply(base)
                    if (!next) return null
                    if (await put({ ...next, changes: [...base.changes, mark].slice(-MAX_CHANGES) })) return base
                    // It may have been our own request of before that was faster: a proxy gives up waiting, and the server does it all the same
                    if (state.changes.includes(mark)) return base
                }
            } catch (err) {
                if (!(err instanceof NoAnswer) || isOver) throw err
                setWaiting(true)
                await new Promise(resolve => setTimeout(resolve, wait))
            }
        }
    }

    function change(apply) {
        const own = { apply }
        pending.push(own)
        show()
        return inOrder(() => save(apply)).finally(() => {
            pending = pending.filter(other => other !== own)
            show()
        })
    }

    async function sync() {
        if (isLooking || isOver) return
        isLooking = true
        await inOrder(async () => {
            await look()
            if (isOwner && isEmpty) await save(latest => isEmpty ? latest : null)
        }).catch(err => debug('No news about the notes', err))
        isLooking = false
    }

    const timer = setInterval(() => {
        looks++
        if (!document.hidden || looks % (isOwner ? HIDDEN_LOOKS_OF_OWNER : HIDDEN_LOOKS) === 0) sync()
    }, LOOK_MS)
    sync()

    function stop() {
        isOver = true
        clearInterval(timer)
    }

    return {
        current: () => state,
        change,
        sync,
        /** Resolves when nothing is on its way any more */
        idle: () => queue,
        stop,
    }
}
