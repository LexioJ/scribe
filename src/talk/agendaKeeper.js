import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { adoptAgenda, cleanTitle, holdView, keepAgenda, readAgenda, SAME_START_S, writeAgenda } from '../utils/agendaDocument.js'
import { debug } from '../utils/logger.js'
import { findAgenda, saveAgenda } from './callRecord.js'

const ASK_EVERY_S = 10
/** Somebody may switch the bot on during the call */
const LOOK_EVERY_S = 60
const TIMEOUT_MS = 5000
/** An item that began longer than that before the transcript has it in its line, otherwise its time would be too short */
const EARLY_S = 30
/** The bot tidies up when a call ends, maybe before Scribe has noticed the end. So what disappears has to be missing twice. */
const MISSING = 2

/**
 * What the agenda of a transcript looks like, from what the bot has answered so far. Nothing here knows a document.
 *
 * The bot only knows the last start of an item, and forgets it as soon as people go on without finishing the item. The first
 * start stays here.
 *
 * @param {Array<object>} remembered entries of the same transcript, before the page was loaded anew, see keepAgenda()
 */
export function createAgendaRules(remembered = []) {
    let entries = remembered.map(entry => ({ number: null, ...entry, title: null }))
    let present = entries.find(({ isPresent }) => isPresent)?.id ?? null
    let missesPresent = 0
    let misses = 0
    let isOver = false

    /**
     * @param {Array<object>} items see CallAgenda::show()
     * @param {number} elapsed seconds since the transcript began
     * @returns {boolean} false: something is missing for the first time, so nothing of this counts yet
     */
    function hear(items, elapsed) {
        isOver = false
        const ids = new Set(items.map(({ id }) => id))
        const gone = entries.filter(({ id }) => !ids.has(id))
        // Otherwise the lines would move there and back
        if (gone.some(({ isRemoved }) => !isRemoved) && ++misses < MISSING) return false
        misses = 0
        for (const entry of gone) entry.isRemoved = true

        const known = new Map(entries.map(entry => [entry.id, entry]))
        const listed = items.filter(({ id, isOver }) => !isOver || known.has(id)).map((item) => {
            const entry = known.get(item.id) ?? { id: item.id, at: null }
            const { number, isDone, startedAgo, doneAgo } = item
            const title = cleanTitle(item.title)
            const isBefore = isDone && entry.at === null && doneAgo !== null && doneAgo > elapsed
            const at = entry.at ?? (startedAgo === null || isBefore ? null : Math.max(0, Math.floor(elapsed - startedAgo)))
            const began = startedAgo === null ? null : elapsed - startedAgo
            if (began !== null && entry.at === null) entry.early = began < -EARLY_S ? Math.round(-began / 60) : 0
            // Taken up once more: nobody knows how long people have talked about something else, or about nothing, in between
            if ((entry.isDone && !isDone) || (began !== null && entry.at !== null && began - entry.at > SAME_START_S)) entry.isAgain = true
            const isMeasured = isDone && !entry.isAgain && startedAgo !== null && doneAgo !== null && startedAgo >= doneAgo
            entry.took = isMeasured ? Math.max(1, Math.floor((startedAgo - doneAgo) / 60)) : isDone && entry.isDone ? entry.took ?? null : null
            entry.planned = item.planned ?? entry.planned ?? null
            return Object.assign(entry, { number, title, at, isDone, isBefore: isBefore || (Boolean(entry.isBefore) && isDone), isRemoved: false })
        })
        entries = [...listed, ...gone]

        const running = items.filter(({ isDone, startedAgo }) => !isDone && startedAgo !== null).sort((a, b) => a.startedAgo - b.startedAgo)[0]
        const last = entries.find(({ id }) => id === present)
        if (running) present = running.id
        else if (last && !last.isDone && !last.isRemoved && ++missesPresent < MISSING) return true
        else present = null
        missesPresent = 0
        return true
    }

    const markOf = ({ id, planned, at, early, took, isAgain, isDone, isBefore, isRemoved }) => {
        if (isRemoved) return 'removed'
        // Whoever reads the document counts from the time in the line. Without a planned time nobody does.
        if (id === present && !isOver) return !planned ? 'now' : isAgain ? 'again' : early ? `early:${early}` : 'now'
        if (at !== null) return planned && took ? `took:${took}` : null
        if (isBefore) return 'before'
        return isDone ? 'done' : isOver ? 'notReached' : null
    }

    return {
        hear,
        /** The call is over: whatever nobody has talked about was not reached */
        end() { isOver = true },
        /** For writeAgenda(), which remembers in them what it has written */
        list() {
            entries = entries.filter(({ isRemoved, at, written, kept, isGone }) => !isRemoved || at !== null || ((written || kept) && !isGone))
            return entries.map(entry => Object.assign(entry, {
                number: entry.isRemoved ? null : entry.number,
                mark: markOf(entry),
                isPresent: entry.id === present,
                isWithdrawn: entry.isRemoved && entry.at === null,
            }))
        },
    }
}

/**
 * Keeps the agenda in the document of a transcript up to date, as long as the Agenda Bot listens in the conversation. Without
 * it, nothing is written at all. Only the browser that writes down the call does this. A problem here never disturbs the transcript.
 *
 * @param {object} options
 * @param {string} options.token of the conversation
 * @param {number} options.fileId of the document
 * @param {(change: Function, ...args: any[]) => any} options.inDocument see useTextEditor()
 * @param {() => number} options.elapsed seconds since the transcript began
 * @param {() => boolean} options.isActive whether the call is running
 */
export function createAgendaKeeper({ token, fileId, inDocument, elapsed, isActive }) {
    const remembered = findAgenda(fileId)
    const rules = createAgendaRules(remembered ?? [])
    let seconds = 0
    let every = ASK_EVERY_S
    let isAsking = false
    let hasHeard = false
    let language // of the bot somebody has chosen, for the heading
    let isEnded = false
    let shown = remembered ? null : '' // as last written, to leave the document alone if nothing has changed
    let isAdopted = false
    let alone = null // the document with nothing but our agenda in it

    const htmlOf = () => inDocument(editor => editor.getHTML?.() ?? null)
    const describe = (entries) => JSON.stringify(entries.map(({ id, number, title, planned, at, mark, isWithdrawn }) => [id, number, title, planned, at, mark, isWithdrawn]))

    function write() {
        // After a reload, only the bot tells whether somebody has corrected a title meanwhile. At the end there is nothing to wait for.
        if (!hasHeard && !(remembered && isEnded)) return
        let entries = rules.list()
        const wanted = describe(entries)
        if (wanted === shown || (!entries.length && !shown)) return
        // While its connection is lost, Text takes no changes. Then it is tried again a second later.
        if (!inDocument(({ isEditable }) => isEditable)) return
        const hasWritten = inDocument((editor) => {
            if (!isAdopted) {
                adoptAgenda(editor, entries)
                entries = rules.list() // It may have learned something about their starts
            }
            isAdopted = true
            holdView(editor, () => writeAgenda(editor, entries, language))
            return true
        })
        if (!hasWritten) return
        shown = wanted
        saveAgenda(fileId, keepAgenda(entries))
    }

    async function ask() {
        isAsking = true
        try {
            const before = elapsed()
            const { data } = await axios.get(generateUrl('/apps/scribe/api/talk/{token}/agenda', { token }), { timeout: TIMEOUT_MS })
            every = data.isActive ? ASK_EVERY_S : LOOK_EVERY_S
            // The bot empties the agenda at the end of a call
            if (!data.isActive || !Array.isArray(data.items) || isEnded || !isActive()) return
            language = data.language
            if (rules.hear(data.items, before)) hasHeard = true
        } catch (err) {
            debug('Could not ask for the agenda', err)
        } finally {
            isAsking = false
        }
    }

    /** @param {boolean} isUntouched see useTextEditor(): nobody has said or written anything */
    function change(isUntouched) {
        const isAlone = isUntouched || (alone !== null && htmlOf() === alone)
        const before = shown
        write()
        if (shown !== before) alone = isAlone ? htmlOf() : null
    }

    return {
        /** Call this every second. The first time it asks at once. */
        tick(isUntouched) {
            if (isEnded) return
            if (seconds++ % every === 0 && !isAsking) ask().then(() => { if (!isEnded) change(isUntouched()) })
            else change(isUntouched())
        },
        /** After the last words */
        finish(isUntouched) {
            if (isEnded) return
            isEnded = true
            rules.end()
            change(isUntouched())
        },
        /** Whether nothing stands in the document but what Scribe has written there itself */
        isAlone: () => alone !== null && htmlOf() === alone,
        read: () => inDocument(readAgenda) ?? null,
    }
}
