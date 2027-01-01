import { onScopeDispose, reactive } from 'vue'
import { runTextTask } from './useAiTask.js'
import { forgetNotes, loadNotes, saveNotes } from '../utils/keptNotes.js'
import { error } from '../utils/logger.js'
import { buildCheckPrompts, buildLastPrompt, buildPartPrompts } from '../utils/lookThrough.js'

/** The server takes 20 tasks of a person in two minutes, see AiTaskController, and mostly works on one after the other */
const AT_ONCE = 8
const BUSY_MS = 30_000
/** Nextcloud starts AI tasks about once a minute */
const MINUTE_MS = 60_000
/** As if so many parts had been read already, each in a minute: the first task may begin at once, and the next one only a minute later */
const USUAL = 3
/** Much longer than the parts before: then nobody knows how long it takes */
const SLOW = 2.5

const NONE = {}
/** Not the text itself: only to know whether a part is still the same */
function markOf(text) {
    let mark = 5381
    for (let i = 0; i < text.length; i++) mark = (mark * 33 ^ text.charCodeAt(i)) >>> 0
    return `${text.length} ${mark}`
}

/**
 * How long it will still take, from what it has taken so far.
 *
 * @param {{done: number, known: number, total: number, startedAt: number, answeredAt: number}} run
 *   known: parts that were answered before, they say nothing about the pace
 * @returns {number|null} minutes, null if it takes longer than usual and nobody knows
 */
export function minutesLeft({ done, known, total, startedAt, answeredAt }, now = Date.now()) {
    const read = done - known
    const pace = (answeredAt - startedAt + USUAL * MINUTE_MS) / (read + USUAL)
    const waited = now - answeredAt
    if (waited > SLOW * Math.max(pace, MINUTE_MS)) return null
    return Math.max(1, Math.ceil(((total - done) * pace - Math.min(waited, pace)) / MINUTE_MS))
}

/**
 * Lets the AI read a finished transcript, only when somebody has asked for it. That takes minutes, so it does not end when somebody
 * goes to another transcript meanwhile. What was answered stays in this browser tab, like suggestions, and a page that was loaded
 * anew goes on with the rest.
 *
 * States of a run: 'reading' → 'ready' (the answers wait until the transcript is open) → 'done', with `missing` parts that got no answer;
 * 'failed': no answer at all; 'interrupted': the page was closed; 'off': the administrators have switched the AI off.
 *
 * @param {object} options
 * @param {(fileId: number) => void} options.onEnd it is ready, or it has failed
 */
export function useLookThrough({ onEnd, runTask = runTextTask }) {
    /** By the ID of the file: { title, state, done, known, total, missing, startedAt, answeredAt, count, hints, isOff } */
    const runs = reactive(new Map())
    /** … what nobody has to see: { controller, answers: { mark: answer }, last, renames, replaced }. replaced: see addFound() in useLiveNotes */
    const inside = new Map()
    // All transcripts together: whoever else wants something of the AI has to wait behind these
    let free = AT_ONCE
    const queue = []
    async function inTurn(work) {
        if (free > 0) free--
        else await new Promise(resolve => queue.push(resolve))
        try {
            return await work()
        } finally {
            if (queue.length) queue.shift()()
            else free++
        }
    }
    const keyOf = (fileId) => `look-${fileId}`

    function remember(fileId) {
        const { state, title, done, total, missing } = runs.get(fileId)
        const { answers, last, renames, replaced, entries, checked } = inside.get(fileId)
        saveNotes(keyOf(fileId), { state, title, done, total, missing, answers, last, renames, replaced, entries, checked })
    }

    /** @returns {object|null} null: nobody has asked for it */
    function find(fileId) {
        if (runs.has(fileId)) return runs.get(fileId)
        const { answers = {}, last = null, renames = [], replaced = [], entries = [], checked = [], userId, openedAt, ...run } = loadNotes(keyOf(fileId)) ?? {}
        if (!run.state) return null
        inside.set(fileId, { answers, last, renames, replaced, entries, checked })
        runs.set(fileId, { ...run, state: run.state === 'reading' ? 'interrupted' : run.state })
        return runs.get(fileId)
    }

    /**
     * @param {number} fileId
     * @param {object} transcript
     * @param {string} transcript.title
     * @param {Array} transcript.passages as cutPassages() gives them
     * @param {'German'|'English'|null} transcript.language of the conversation
     * @param {Array} transcript.entries what people have written down
     */
    async function start(fileId, { title, passages, language, entries: now = [] }) {
        const before = find(fileId)
        if (before?.state === 'reading' || !passages.length) return
        // After a complete try everything is asked anew, otherwise only the rest
        const known = before?.state === 'done' && !before.missing ? NONE : inside.get(fileId)?.answers ?? NONE
        // Then about the same entries as before: an entry somebody has added meanwhile must not make all answers worthless
        const entries = known === NONE ? now : inside.get(fileId).entries
        const parts = buildPartPrompts(passages, language)
        const prompts = [...parts, ...buildCheckPrompts(passages, language, entries)]
        const marks = prompts.map(markOf)
        const controller = new AbortController()
        const own = { controller, entries, checked: marks.slice(parts.length), answers: Object.fromEntries(marks.filter(mark => mark in known).map(mark => [mark, known[mark]])), last: null, renames: [], replaced: before && known !== NONE ? inside.get(fileId).replaced : [] }
        inside.set(fileId, own)
        const done = () => marks.filter(mark => mark in own.answers).length
        runs.set(fileId, { title, state: 'reading', done: done(), known: done(), total: prompts.length + (parts.length > 1 ? 1 : 0), missing: 0, startedAt: Date.now(), answeredAt: Date.now(), count: null })
        const run = runs.get(fileId)
        remember(fileId)
        const { signal } = controller
        let isOff = false
        const doneBefore = run.done
        const ask = async (prompt) => {
            try {
                return await inTurn(() => signal.aborted || isOff ? null : patiently(prompt, signal))
            } catch (err) {
                if (signal.aborted) return null
                if (err.response?.status === 409) isOff = true
                error('The AI did not answer about a part of the transcript', err)
                return null
            }
        }
        const read = async (i) => {
            const answer = await ask(prompts[i])
            if (answer === null || signal.aborted) return
            own.answers[marks[i]] = answer
            Object.assign(run, { done: done(), answeredAt: Date.now() })
            remember(fileId)
        }
        // Whatever got no answer is asked once more: a long time gives many occasions for that
        for (let attempt = 0; attempt < 2 && !isOff && !signal.aborted; attempt++) await Promise.all(prompts.map((_, i) => i).filter(i => !(marks[i] in own.answers)).map(read))
        if (signal.aborted) return
        const answers = marks.slice(0, parts.length).map(mark => own.answers[mark]).filter(answer => answer !== undefined)
        run.missing = prompts.length - done()
        // What has just been found is shown all the same. Whoever presses again gets to know why there is no more.
        run.isOff = isOff
        if (!answers.length || (isOff && run.done === doneBefore)) {
            run.state = isOff ? 'off' : 'failed'
            if (isOff) forgetNotes(keyOf(fileId))
            else remember(fileId)
            onEnd(fileId)
            return
        }
        if (answers.length > 1 && !isOff) own.last = await ask(buildLastPrompt(answers, language))
        if (signal.aborted) return
        run.state = 'ready'
        remember(fileId)
        onEnd(fileId)
    }

    /** Too many tasks in a short time: none was made, so it can be asked again */
    async function patiently(prompt, signal) {
        for (;;) {
            try {
                return await runTask(prompt, { signal })
            } catch (err) {
                if (err.response?.status !== 429) throw err
            }
            await new Promise((resolve) => {
                const timer = setTimeout(resolve, BUSY_MS)
                signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
            })
            signal.throwIfAborted()
        }
    }

    /** @returns {{answers: string[], checks: string[], entries: Array, last: string|null, renames: Array, replaced: string[]}|null} what readFound() and readFoundChanges() need, null if nothing waits */
    function take(fileId) {
        if (find(fileId)?.state !== 'ready') return null
        const { answers, last, renames, replaced, entries, checked } = inside.get(fileId)
        const listed = isCheck => Object.entries(answers).filter(([mark]) => checked.includes(mark) === isCheck).map(([, answer]) => answer)
        return { answers: listed(false), checks: listed(true), last, renames: [...renames], replaced, entries }
    }

    /** Its suggestions are there. @param {{count: number, ids: string[], hints: number}} found see addFound() in useLiveNotes */
    function finish(fileId, { count, ids, hints = 0 }) {
        const run = runs.get(fileId)
        Object.assign(run, { state: 'done', count, hints })
        // Only what is needed to ask for the rest
        Object.assign(inside.get(fileId), { last: null, renames: [], replaced: run.missing ? ids : [], ...(!run.missing && { answers: {} }) })
        remember(fileId)
    }

    /** Also deletes its tasks, see runTextTask() */
    function cancel(fileId) {
        inside.get(fileId)?.controller?.abort(new Error('Not needed any more'))
        inside.delete(fileId)
        runs.delete(fileId)
        forgetNotes(keyOf(fileId))
    }

    /** A voice has got its name while the AI was reading. @returns {() => void} takes it back */
    function rename(fileId, from, to) {
        const own = inside.get(fileId)
        if (!['reading', 'ready'].includes(runs.get(fileId)?.state)) return () => {}
        const renaming = { from, to }
        own.renames.push(renaming)
        remember(fileId)
        return () => {
            own.renames = own.renames.filter(other => other !== renaming)
            if (inside.get(fileId) === own) remember(fileId)
        }
    }

    onScopeDispose(() => { for (const { controller } of inside.values()) controller?.abort(new Error('Not needed any more')) })

    return { runs, find, start, take, finish, cancel, rename }
}
