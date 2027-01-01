import { computed, ref, shallowRef } from 'vue'
import { runTextTask } from './useAiTask.js'
import { findAccount, withAccount } from '../utils/accounts.js'
import { forgetOldNotes, loadNotes, saveNotes } from '../utils/keptNotes.js'
import { createOwnNotes, createSharedNotes, EMPTY, NoAnswer } from '../talk/sharedNotes.js'
import { createAskedTopics } from '../talk/askedTopics.js'
import { createWhoWrites } from '../talk/whoWrites.js'
import { error, warn } from '../utils/logger.js'
import { askForChanges } from '../utils/changesElsewhere.js'
import { changeFor, followChanges, isSameChange, listChangeable, partSince, readChanged, renameChange, saysAll } from '../utils/changedLater.js'
import { buildChangedPrompt, buildNotesPrompt } from '../utils/minutes.js'
import { readFound, readFoundChanges } from '../utils/lookThrough.js'
import { certainLanguage } from '../utils/textLanguage.js'
import { listBlocks } from '../utils/transcriptDocument.js'
import { lineOf, cutPassages, findInChat, findLost, fitEntry, fitGroup, fitLater, hasSameWords, isPosted, isWrittenDown, newId, pairUp, readSuggestions, renameIn, similarity, updateSuggestions, windowFrom } from '../utils/notes.js'
import { askForNews, needsNews } from '../utils/othersWriting.js'
import { addNote, changeNote, findSignsIn, listPassages, readNotes, removeNote } from '../utils/notesDocument.js'
import { findMeant, latestSentence, listRecent, withoutHint } from '../utils/proposal.js'
import { holdNotes } from '../utils/fewNotes.js'
import { dayOfTranscript } from '../utils/recordingDay.js'

/** The AI is asked again after this time at the earliest … */
const PAUSE_MS = 5 * 60_000
/** … and if there is this much to read, about two minutes of speech */
const MIN_NEW_CHARS = 1500
/** … but after the end also if it is less: ten seconds of speech, more than a goodbye */
const MIN_REST_CHARS = 150
/** Typed words replace the version somebody else has accepted, once it is in this document */
const ARRIVAL_MS = 5000
/** A finished sentence is the last one for so long, although somebody else has begun to speak already */
const FRESH_MS = 2000
/** If the text is far behind, a new note gets the time at which people have pressed the button, less this */
const REACTION_S = 5
/** Nobody waits longer before a message goes out */
const CLAIM_MS = 10_000
/** What somebody else has done to a note arrives twice: in the document, and on the server */
const TOGETHER_MS = 30_000
/** Whoever has typed nothing in a line for so long has stopped. Until then their last words have arrived as well. */
const QUIET_MS = 5000
const LOOK_MS = 500

/**
 * An entry gets another kind, and somebody else has written in its line since.
 *
 * @param {object} first as it stood there
 * @param {object} now as it stands there with their words
 * @param {object} wanted what this user has saved
 * @returns {object|null} what they wanted, with the words of the other one. null: both have written something else
 */
function mergeWords(first, now, wanted) {
    if (lineOf(now) === lineOf(first)) return wanted
    if (lineOf(wanted) === lineOf(first)) {
        if (wanted.kind !== 'task') return { ...wanted, text: lineOf(now) }
        const name = `${wanted.person}: `
        return { ...wanted, text: now.text.startsWith(name) ? now.text.slice(name.length) : now.text }
    }
    return wanted.text.includes(first.text) ? { ...wanted, text: wanted.text.replace(first.text, () => now.text) } : null
}
/** If all speech stands below one name, it is a single passage for minutes. Shorter ones have better times. */
const MAX_NAMELESS = 500

/** Without storage nothing is remembered, everything else works */
function load(storage, key) {
    try {
        return JSON.parse(storage.getItem(key))
    } catch {
        return null
    }
}
function save(storage, key, value) {
    try {
        storage.setItem(key, JSON.stringify(value))
    } catch {
        // see load()
    }
}

/** The first blocks are enough: the title, and the line below it with the day */
const readDay = ({ state }) => state.doc.firstChild ? dayOfTranscript(listBlocks(state.doc).slice(0, 3).map(({ text }) => text).join('\n')) : null

const isSame = (a, b) => similarity(a, b) === 2
const lengthOf = (passages) => passages.reduce((sum, { text }) => sum + text.length, 0)
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/** A suggestion keeps its id, whatever words the AI finds for it. Notes in the document have none. */
const isIt = (other, note) => note.id === undefined ? isSame(other, note) : other.id === note.id
const versionsOf = (handled, note) => handled.find(group => group.some(version => isIt(version, note) || isSame(version, note)))

/** Versions of the same note. It does not come back as a suggestion. */
function settle(handled, ...versions) {
    const known = versionsOf(handled, versions[0])
    return [...handled.filter(group => group !== known), [...(known ?? []), ...versions]]
}

/** Whether somebody has changed something in the document. Dismissing a suggestion does not, it is alone in its group then. */
function hasNewVersions(before, now) {
    const isKnown = group => before.handled.some(other => other.length === group.length && other.every((version, i) => isSame(version, group[i])))
    const isDismissed = group => group.length === 1 && before.suggestions.some(other => isIt(other, group[0]))
    return now.handled.some(group => !isKnown(group) && !isDismissed(group))
}

const without = (suggestions, suggestion) => suggestions.filter(other => !isIt(other, suggestion))

/** Somebody else has accepted or dismissed it already */
const isTooLate = ({ suggestions, handled }, suggestion) => !suggestions.some(other => isIt(other, suggestion))
    && handled.some(group => group.some(version => isIt(version, suggestion)))

/**
 * Those that do not stand in the chat like this, and the older versions that do.
 *
 * @param {Array} list of these notes
 * @param {Array} all notes: the entry of a similar one is no older version
 */
function findUnsent({ sent }, list, all) {
    const entries = new Map(pairUp(sent, all, fitEntry).map(([entry, note]) => [note, entry]))
    const open = list.filter(note => !entries.has(note) || !isPosted(entries.get(note), note))
    return { open, older: open.flatMap(note => entries.get(note) ?? []) }
}

/**
 * What was decided and who does what, collected during a call or a recording.
 *
 * What somebody has accepted stands in the shared document and nowhere else.
 * Suggestions of the AI only exist in this browser until then, or on the server if
 * others work on the notes as well, see createSharedNotes().
 *
 * @param {object} options
 * @param {(change: Function, ...args: any[]) => any} options.inDocument calls the function
 *   with the editor of the shared document; undefined if there is none
 * @param {() => string[]} options.listNames everybody in the call
 * @param {() => Array<{name: string, user: {id: string}|null}>} options.listPeople … with their accounts
 * @param {(passages: Array) => boolean} options.knowsSpeakers whether the names in the text are right. In the app, often all
 *   speech stands below the name of the user. Then nobody is proposed for a task, instead of the wrong person.
 * @param {() => number} options.delay seconds the text is behind the voice, if somebody knows
 * @param {() => Array} options.listRunning what people are saying right now, as passages with `isOver`; whoever has begun first comes first
 * @param {() => number} options.now seconds since the transcript began
 * @param {string} options.ownName what others read while this user is writing something down
 * @param {string} options.aiKey under which the browser remembers whether the suggestions are switched on. It has to name the user:
 *   others may use the same browser, and nobody says yes for them. Nextcloud only clears it if somebody signs out there.
 * @param {() => void} options.onNews after the end somebody else has changed something in the document
 */
export function useLiveNotes({ inDocument, listNames = () => [], listPeople = () => [], knowsSpeakers = () => true, listRunning = () => [], now = () => 0, delay = () => 0, ownName = '', aiKey, onNews = () => {}, runTask = runTextTask }) {
    const notes = shallowRef([])
    const suggested = shallowRef([])
    /** Without what somebody has just written into the document */
    const untouched = computed(() => suggested.value.filter(suggestion => !notes.value.some(note => isSame(note, suggestion))))
    /** IDs of the notes that were held back, see holdNotes(), and that this user wanted to see */
    const opened = shallowRef(new Set())
    const isInSight = ({ id, isHeld }) => !isHeld || opened.value.has(id)
    const suggestions = computed(() => untouched.value.filter(isInSight))
    const heldCount = computed(() => untouched.value.length - suggestions.value.length)
    /** @returns {string[]} their IDs. Only here: the list of the others does not grow without a click of theirs. */
    function showHeld() {
        const ids = untouched.value.filter(note => !isInSight(note)).map(({ id }) => id)
        opened.value = new Set([...opened.value, ...ids])
        return ids
    }
    /** What went into the chat, see fitEntry() */
    const sent = shallowRef([])
    const inChat = computed(() => findInChat(notes.value, sent.value))
    const unsent = computed(() => notes.value.filter(note => !inChat.value.has(note)))
    /** What somebody else has removed last: it must not vanish without a word */
    const lost = shallowRef(null)
    /** What stood in the chat about notes that were removed: { note, entry }, see fitEntry(). They may come back. */
    let taken = []
    const hasAi = ref(false) // set by whoever has asked the server
    /** 'off' | 'waiting' | 'working' | 'failed' | 'unreadable': the document could not be opened after the end */
    const aiState = ref('off')
    const answeredAt = shallowRef(null)
    const hasFailed = ref(false) // The last change was not possible
    const isWaiting = ref(false) // The server does not answer; changes are caught up
    const isRunning = ref(true) // Somebody still writes down the call
    /** After the end: the suggestions are switched on, but the AI has not read what was said last */
    const hasRest = ref(false)
    /** The text is far behind the voices */
    const isLate = ref(false)

    /** Entries that may no longer hold, because people have settled something else since: { note, now, person, at, quote, isLeft }. It is never changed by itself. */
    const changed = shallowRef([])
    const isThere = ({ id, ...note }) => id === undefined ? notes.value.some(other => isSame(other, note)) : suggested.value.some(other => other.id === id)
    const changes = computed(() => changed.value.filter(({ note, isLeft }) => !isLeft && isThere(note)))
    /** … those of what stands in the document, without the suggestions */
    const entryChanges = computed(() => changes.value.filter(({ note }) => note.id === undefined))
    /** @returns {object|null} what they have settled later about an entry or a suggestion, as long as nobody has decided what becomes of it */
    const changeOf = (note) => changeFor(changes.value, note)

    let store = createOwnNotes({ onState: () => {} })
    let sharedId = null
    let isHelping = false // Somebody else writes down the call
    let onGone = () => {}
    let sentBefore = { list: [], at: 0 } // what stood in the chat until somebody took something away
    let fileId = null
    let isOpen = false
    let isEncrypted = false
    let handled = [] // groups of versions of what was accepted, changed or dismissed; never suggested again
    let ownHandled = [] // of these, what nobody else gets to know: it was settled before they were invited
    let since = 0 // the AI reads from here on
    let isBehind = false // there is more to read right away
    let askedAt = 0
    let readLength = 0 // of the text when the AI was asked
    let answeredLength = 0 // … and when it was asked for the last answer
    let answeredUntil = 0 // when the last passage ended that the AI has answered about
    let controller = null
    let comparing = null // the same for compare()
    let comparedUntil = 0 // … and until when it has read
    let asking = Promise.resolve(false)
    const spoken = shallowRef(null) // what was said, for the time after the end: then the document is closed. null: nobody has read it
    let spokenOn = null // the day it was said; null if the document does not tell
    let size = 0 // of the document
    /** Voices that have got a name since the document was opened: { from, to, before }, with the suggestions by ID as they were */
    let renames = []
    let grownAt = 0
    const topics = createAskedTopics({ change: async apply => sharedId === null ? null : store.change(apply) })
    const whoWrites = createWhoWrites({ name: ownName, change: async apply => sharedId === null ? null : store.change(apply) })

    /**
     * @param {number} id of the shared document
     * @param {object} options
     * @param {boolean} options.isEncrypted the call is end-to-end encrypted: ask before every use of the AI
     * @param {number|null} options.sharedId others work on the notes as well, see createSharedNotes()
     * @param {boolean} options.isHelping they belong to somebody else
     * @param {() => void} options.onGone that person does not want help any more
     */
    function open(id, options = {}) {
        stopAsking() // about another transcript
        isHelping = options.isHelping ?? false
        onGone = options.onGone ?? (() => {})
        forgetOldNotes()
        const stored = isHelping ? null : loadNotes(id)
        fileId = id
        isOpen = true
        isEncrypted = options.isEncrypted ?? false
        isRunning.value = true
        since = stored?.since ?? 0
        isBehind = stored?.isBehind ?? false
        askedAt = stored?.askedAt ?? 0
        readLength = stored?.readLength ?? 0
        answeredLength = stored?.answeredLength ?? 0
        answeredUntil = stored?.answeredUntil ?? 0
        comparedUntil = stored?.comparedUntil ?? 0
        hasRest.value = stored?.hasRest ?? false
        spoken.value = null
        spokenOn = null
        answeredAt.value = stored?.answeredAt ? new Date(stored.answeredAt) : null
        aiState.value = !isHelping && load(localStorage, aiKey) && !isEncrypted ? 'waiting' : 'off'
        ownHandled = []
        renames = []
        size = readSize()
        grownAt = 0
        notes.value = stored?.notes ?? [] // until the document tells
        keep(stored ? { ...EMPTY, suggestions: stored.suggestions, handled: stored.handled, sent: stored.sent, changed: stored.changed ?? [] } : EMPTY, options.sharedId ?? null)
        look()
        lost.value = null // that was before
        taken = []
        // The minutes of a call open in a new tab
        if (!stored && !isHelping && notes.value.length) {
            askForChanges(id).then((found) => {
                if (fileId === id && found.length) store.change(state => ({ ...state, changed: followChanges(state.changed, found) }))
            })
        }
    }

    /** Only in this browser, or with an id on the server for everybody who works on the notes */
    function keep(state, id) {
        store.stop()
        sharedId = id
        hasFailed.value = false
        isWaiting.value = false
        store = id === null
            ? createOwnNotes({ state, onState: show })
            : createSharedNotes({
                id,
                state,
                isOwner: !isHelping,
                onState: show,
                // Whoever writes it down knows best
                onRunning: (is) => { isRunning.value = is || !isHelping },
                onWaiting: (is) => { isWaiting.value = is },
                onNews: (before, now) => { if (!isOpen && hasNewVersions(before, now)) onNews() },
                onGone: () => onGone(),
            })
        show(store.current())
    }

    function show(state) {
        suggested.value = state.suggestions
        if (state.sent.length < sent.value.length) sentBefore = { list: sent.value, at: Date.now() }
        sent.value = state.sent
        handled = state.handled
        changed.value = state.changed ?? []
        isLate.value = state.isLate ?? false
        whoWrites.show(state.writing)
        topics.show(state.topics)
        remember()
    }

    function remember() {
        if (isHelping) return
        saveNotes(fileId, {
            sharedId, notes: notes.value, suggestions: suggested.value, sent: sent.value, handled: [...ownHandled, ...handled], changed: changed.value, since, isBehind, askedAt, readLength, answeredLength, answeredUntil, comparedUntil, answeredAt: answeredAt.value, hasRest: hasRest.value,
        })
    }

    /** Others may have changed something. @param {boolean} isOwn this browser has just done it */
    function look(isOwn = false) {
        lookForPeople()
        const found = inDocument(readNotes) ?? notes.value
        if (JSON.stringify(found) === JSON.stringify(notes.value)) return
        // If nobody else works on it, it was the same person, in the text
        const gone = isOwn || sharedId === null ? null : findLost(notes.value, found)
        if (gone) {
            lost.value = gone
            // The server may have told first that it does not count as sent any more
            rememberChat(gone, Date.now() - sentBefore.at < TOGETHER_MS ? sentBefore.list : [])
        }
        notes.value = found
        remember()
        store.sync() // Maybe a suggestion was accepted
    }

    /** Call this every second */
    function tick() {
        whoWrites.show()
        if (!isOpen) return
        look()
        const before = size
        size = readSize()
        if (size > before) grownAt = Date.now()
        if (!hasAi.value || !['waiting', 'failed'].includes(aiState.value) || controller) return
        const isTime = isBehind || Date.now() - askedAt >= PAUSE_MS
        if (isTime && (isBehind || lengthOf(inDocument(listPassages) ?? []) - readLength >= MIN_NEW_CHARS)) asking = ask()
    }

    const nameless = (passages) => passages.map(passage => ({ ...passage, name: '' }))
    const cut = (passages) => knowsSpeakers(passages) ? cutPassages(passages) : cutPassages(nameless(passages), MAX_NAMELESS)
    const readPassages = () => cut(inDocument(listPassages) ?? [])
    const readRunning = () => {
        const running = listRunning()
        return !running.length || knowsSpeakers(inDocument(listPassages) ?? []) ? running : nameless(running)
    }
    const readSize = () => inDocument(({ state }) => state.doc.content.size) ?? 0
    /**
     * The finished text of a sentence comes a second or two after the voice. Until then it is in the running text.
     * Whoever still speaks may have begun the next sentence only just now.
     */
    function findRunning() {
        const isFresh = Date.now() - grownAt < FRESH_MS
        const heard = readRunning()
            .map(passage => ({ ...latestSentence([passage]), end: passage.end, isOver: passage.isOver }))
            .filter(({ text }) => text)
        const [latest] = heard.filter(({ isOver }) => isOver).sort((a, b) => b.end - a.end)
        return latest ?? (isFresh ? undefined : heard[0])
    }

    /** @returns {Promise<boolean>} whether there was an answer, or nothing to ask about */
    async function ask() {
        const all = isOpen ? readPassages() : spoken.value
        if (!all || (isOpen && !all.length)) return false
        const { text, passages, next } = windowFrom(all, since)
        if (!passages.length) { // Others have removed that part of the transcript
            isBehind = false
            if (aiState.value === 'working') aiState.value = 'waiting'
            return true
        }
        // "By Wednesday" counts from the day it was said. Somebody may read an old transcript, or the rest after midnight.
        const day = isOpen ? inDocument(readDay) ?? new Date() : spokenOn
        const own = controller = new AbortController()
        askedAt = Date.now()
        readLength = lengthOf(all)
        aiState.value = 'working'
        try {
            const answer = await runTask(buildNotesPrompt(text, certainLanguage(all.map(passage => passage.text).join('\n'))), { signal: own.signal })
            if (own.signal.aborted) return false
            await store.change(takeAnswer(readSuggestions(answer, passages, listNames(), day), passages, day))
            if (own.signal.aborted) return false
            isBehind = next !== null
            since = next ?? since
            answeredLength = readLength
            answeredUntil = passages.at(-1).end
            answeredAt.value = new Date()
            aiState.value = 'waiting'
            remember()
            if (!isBehind) compare()
            return true
        } catch (err) {
            if (own.signal.aborted) return false
            error('The AI did not answer', err)
            aiState.value = 'failed'
            return false
        } finally {
            if (controller === own) controller = null
        }
    }

    /**
     * Whether what stands there still holds after what was said since the last time, see changedLater.js. Behind the usual request, so
     * nobody waits longer for suggestions, and never more often than every second one. Nobody has asked for it, so a failure is no
     * news: the next request reads the same once more.
     */
    async function compare() {
        const all = isOpen ? readPassages() : spoken.value ?? []
        const entries = listChangeable(notes.value, all, untouched.value)
        // Nothing changes before it is settled, and a goodbye changes nothing
        const first = Math.min(...entries.map(({ at }) => at))
        const isWorthIt = lengthOf(all.filter(({ start, end }) => start > first && end > comparedUntil)) >= MIN_REST_CHARS
        const part = isWorthIt ? partSince(all, Math.max(comparedUntil, first - 1)) : null
        if (comparing || !part || (isOpen && !part.isLong)) return
        const own = comparing = new AbortController()
        try {
            const answer = await runTask(buildChangedPrompt(part.text, certainLanguage(all.map(({ text }) => text).join('\n')), entries), { signal: own.signal })
            if (own.signal.aborted) return
            const later = readChanged(answer, part.passages, entries, { people: listNames() }).map(renamedChange)
            comparedUntil = part.until
            if (later.length) await store.change(state => ({ ...state, changed: followChanges(state.changed, later) }))
            remember()
        } catch (err) {
            if (!own.signal.aborted) warn('The AI did not say whether the entries still hold', err)
            return
        } finally {
            if (comparing === own) comparing = null
        }
        // A long text needs several
        if (!isOpen) await compare()
    }

    /**
     * During the call a newer answer replaces what nobody has touched. After the end people go through
     * the suggestions: nothing disappears any more, and only what was said since the last answer is new.
     */
    function takeAnswer(found, passages, day) {
        // Somebody may have gone on speaking in the last passage it has read. Then it ends later now.
        const isNew = ({ at }) => passages.some(({ start, end }) => start === at && end > answeredUntil)
        const added = (isOpen ? found : found.filter(isNew)).map(note => renamed({ ...note, id: newId() }))
        const range = isOpen ? { from: passages[0].start, to: passages.at(-1).end } : { from: Infinity, to: -Infinity }
        return state => ({
            ...state,
            suggestions: update(state, { found: added, range, passages, today: day }),
        })
    }

    function update({ suggestions: before, handled: groups }, options) {
        const settled = settledIn([...ownHandled, ...groups])
        return holdNotes(before, updateSuggestions({ suggestions: before, ...settled, ...options }), [...settled.handled, ...settled.written])
    }

    /**
     * After the end: what the AI has found in the whole transcript, see useLookThrough(). Everything that is there stays, and what
     * was accepted, changed or dismissed does not come back.
     *
     * @param {object} read see readFound()
     * @param {string[]} read.replaced IDs of suggestions from a try before that had no answer about some parts. What nobody has
     *   touched of them gives way, otherwise both versions of what was changed later stand there.
     * @returns {Promise<{count: number, ids: string[], hints: number}>} how many of the suggestions are new, the IDs of all that were
     *   found, and about how many entries something else was said later that nobody knew before
     */
    async function addFound({ replaced = [], ...read }) {
        const passages = spoken.value ?? []
        const found = readFound(read, passages, listNames(), spokenOn).map(note => renamed({ ...note, id: newId() }))
        const later = readFoundChanges(read, passages, listNames()).map(renamedChange)
        const before = suggested.value.filter(isInSight).map(({ id }) => id)
        const known = entryChanges.value
        await store.change((state) => {
            const [older, kept] = [true, false].map(is => state.suggestions.filter(({ id }) => replaced.includes(id) === is))
            const now = updateSuggestions({ suggestions: kept, found, ...settledIn([...ownHandled, ...state.handled]), range: { from: Infinity, to: -Infinity }, passages, today: spokenOn })
            // The same one stays the same element of the page: somebody may be about to accept it
            const ids = new Map(pairUp(older, now.filter(note => !kept.includes(note))).map(([{ id }, note]) => [note, id]))
            // It has chosen the most important ones of the whole text, so none of them is held back
            const chosen = new Set(pairUp(found, now.filter(({ isHeld }) => isHeld)).map(([, note]) => note))
            return { ...state, changed: followChanges(state.changed, later), suggestions: now.map(({ isHeld, ...note }, i) => ({ ...note, id: ids.get(now[i]) ?? note.id, ...(isHeld && !chosen.has(now[i]) && { isHeld }) })) }
        })
        const added = suggestions.value.filter(({ id }) => !before.includes(id) || replaced.includes(id)).map(({ id }) => id)
        return { count: added.filter(id => !before.includes(id)).length, ids: added, hints: entryChanges.value.filter(change => !known.includes(change)).length }
    }

    /**
     * After the end: what was said since the last answer. A long text needs several questions.
     *
     * @param {Promise<boolean>} answered by the first one, if it was asked before the end
     */
    async function readRest(answered = ask()) {
        hasRest.value = true
        remember()
        if (!spoken.value) aiState.value = 'unreadable'
        let isAnswered = await answered
        while (isAnswered && isBehind) isAnswered = await ask()
        if (!isAnswered) return // failed, or not needed any more
        hasRest.value = false
        remember()
    }

    /** Keep what was said as long as the document is open */
    function hear() {
        const passages = inDocument(listPassages)
        if (!passages) return
        spoken.value = cut(passages)
        spokenOn = inDocument(readDay)
    }

    function stopAsking() {
        for (const own of [controller, comparing]) own?.abort(new Error('Not needed any more'))
        controller = comparing = null
    }

    /** The choice counts for all calls of this user in this browser, except for encrypted ones */
    function setAi(isOn) {
        if (!isEncrypted) save(localStorage, aiKey, isOn)
        stopAsking()
        aiState.value = isOn ? 'waiting' : 'off'
        tick()
    }

    /** Text does not take changes then, e.g. because the connection is lost */
    const isEditable = () => Boolean(inDocument(editor => editor.isEditable))
    function checkEditable() {
        if (!isEditable()) throw new Error('The document cannot be edited')
    }

    /**
     * @param {object} note that goes now
     * @param {Array} before what stood in the chat a moment ago
     */
    function rememberChat(note, before = []) {
        const entries = [sent.value, before].flatMap(list => pairUp(list, notes.value, fitEntry))
        const [entry] = entries.find(([, other]) => other === note) ?? []
        taken = [...taken.filter(other => !isSame(other.note, note)), ...(entry ? [{ note, entry }] : [])]
    }

    function add(note) {
        look()
        inDocument(addNote, linked(note))
        look(true)
    }

    /** What people have answered if two have the same name: note → account, null: it stays a name. Until the page is closed. */
    const answers = shallowRef(new Map())
    const keyOf = (note) => note.id ?? `${note.at} ${lineOf(note)}`
    /** Changes with everybody who comes, see accountFor() */
    const present = shallowRef([])
    /** @param {Array} now after the end nobody else may know them */
    function lookForPeople(now = listPeople()) {
        if (!now.length) return
        if (JSON.stringify(now) !== JSON.stringify(present.value)) present.value = now
    }

    /** The account of whoever has a task. The AI does not know it, and nobody guesses, see accounts.js. */
    function linked(note, suggestion = note) {
        if (note.kind !== 'task' || !note.person) return withAccount(note, null)
        // Another name than the one people have been asked about
        const answer = suggestion.person === note.person ? answers.value.get(keyOf(suggestion)) : undefined
        return withAccount(note, note.userId ?? answer ?? findAccount(note.person, present.value).userId)
    }

    /** @returns {{userId: string|null, choices: Array<{name: string, userId: string}>}} choices: whom people have to choose from */
    function accountFor(note) {
        if (note.kind !== 'task' || !note.person) return { userId: null, choices: [] }
        const known = note.userId ?? answers.value.get(keyOf(note))
        if (known !== undefined) return { userId: known, choices: [] }
        const found = findAccount(note.person, present.value)
        // What stands in the document is as it stands there
        return note.id === undefined ? { ...found, userId: null } : found
    }

    /** @param {string|null} userId null: nobody has to be chosen, the name is enough */
    async function chooseAccount(note, userId) {
        if (note.id === undefined && userId !== null) return changeNow(note, { ...note, userId })
        answers.value = new Map(answers.value).set(keyOf(note), userId)
    }

    /** What is settled, for updateSuggestions(). It stands in the document, also if nobody has suggested it, or it is out of the way. */
    function settledIn(groups) {
        const pairs = new Map(pairUp(groups, notes.value, fitGroup))
        const paired = new Set(pairs.values())
        const others = notes.value.filter(note => !paired.has(note))
        return {
            handled: groups.filter(versions => !pairs.has(versions)),
            written: [...[...pairs].map(([versions, note]) => [...versions, note]), ...others.map(note => [note])],
        }
    }

    /** As it is called now. A form may have been open, or the AI have been reading, when its person got a name. */
    function renamed(note) {
        return renames.filter(({ from }) => !listNames().includes(from)).reduce((now, { from, to, before }) => {
            const next = renameIn(now, from, to)
            if (next !== now && now.id !== undefined && !before.has(now.id)) before.set(now.id, now)
            return next
        }, note)
    }

    const renamedChange = (change) => renames.filter(({ from }) => !listNames().includes(from)).reduce((now, { from, to }) => renameChange(now, from, to), change)

    /**
     * A voice has got its name. The document has it already, here follows what stands only in this browser.
     *
     * @returns {() => void} takes it back
     */
    function rename(from, to) {
        const own = { from, to, before: new Map() }
        store.change((state) => {
            for (const note of state.suggestions) if (renameIn(note, from, to) !== note) own.before.set(note.id, note)
            return { ...state, suggestions: state.suggestions.map(note => renameIn(note, from, to)), changed: (state.changed ?? []).map(change => renameChange(change, from, to)) }
        })
        renames = [...renames, own]
        look(true)
        return () => {
            renames = renames.filter(other => other !== own)
            store.change(state => ({ ...state, suggestions: state.suggestions.map(note => own.before.get(note.id) ?? note), changed: (state.changed ?? []).map(change => renameChange(change, to, from)) }))
            look(true)
        }
    }

    /** undefined if somebody has changed or removed it meanwhile */
    const findNote = (note) => notes.value.find(other => isSame(other, note))
    /** … but not if they have only put it under another heading */
    const findMoved = (note) => findNote(note) ?? notes.value.find(other => other.kind !== note.kind && hasSameWords(note, other))

    /**
     * Change what is known about a note, and what stands in the chat about it.
     *
     * @param {object|undefined} current the note as it stands in the document now
     */
    function follow(current, versions, changeEntry) {
        const all = notes.value
        return (state) => {
            const entry = pairUp(state.sent, all, fitEntry).find(([, other]) => other === current)?.[0]
            return { ...state, handled: settle(state.handled, ...versions), sent: state.sent.flatMap(other => other === entry ? changeEntry(other) : [other]) }
        }
    }

    /** The entry that waits until somebody else has stopped writing in its line: { note, kind, hasStayed }, see whenQuiet() */
    const waitingFor = shallowRef(null)
    const moves = new Set()
    /** Until when they wait at most: during a recording as long as it takes, see settled() */
    let deadline = Infinity
    /** When somebody has last done something in this line; whoever only has the cursor there may just be reading, so that counts once */
    const lastSign = (note, begun) => {
        const signs = inDocument(findSignsIn, note)
        return Math.max(signs?.typedAt ?? -Infinity, signs?.hasCursor ? begun : -Infinity)
    }
    const isBusy = (note, begun) => Date.now() - lastSign(note, begun) < QUIET_MS

    /**
     * Under another heading a line is written anew, and what somebody else is typing in it in that moment would be lost. So it asks
     * for what is new, waits until they have stopped, and goes there by itself.
     *
     * @param {object} first the note as it stands in the document
     * @param {object} wanted
     * @returns {Promise<{current: object|undefined, changed: object|null}>} both with what the others have made of it meanwhile. Without
     *   current it is an entry of its own: both have written something else, or somebody has removed the old one. null: there is nothing
     *   left to write. If they go on for too long, it keeps its kind.
     */
    async function whenQuiet(first, wanted) {
        const begun = Date.now()
        let current = first
        let hasStayed = false
        // By the list before: with every word of theirs it is less like the one it was in the beginning
        const goAlong = (list) => { current = pairUp(list, notes.value, fitLater).find(([other]) => other === current)?.[1] ?? findMoved(current) }
        if (inDocument(needsNews)) {
            const list = notes.value
            await inDocument(askForNews)
            checkEditable()
            look()
            goAlong(list)
        }
        const merge = () => mergeWords(renamed(first), current, renamed(wanted))
        while (current && isBusy(current, begun) && merge()) {
            if (Date.now() >= deadline) {
                hasStayed = true
                break
            }
            waitingFor.value = { note: current, kind: wanted.kind }
            const list = notes.value
            await sleep(LOOK_MS)
            checkEditable()
            look()
            goAlong(list)
        }
        const merged = current && merge()
        // Whoever has removed it has seen it, but not what this user has just typed
        if (!merged) return { current: undefined, changed: current || lineOf(wanted) !== lineOf(first) ? renamed(wanted) : null }
        if (!hasStayed) return { current, changed: merged }
        const changed = { ...merged, kind: current.kind }
        waitingFor.value = { note: changed, kind: wanted.kind, hasStayed }
        return { current, changed }
    }

    /**
     * If somebody else was faster, both versions stay. But if they have only put it under another
     * heading, the later choice counts: the same words do not stand there twice.
     */
    async function changeNow(before, wanted) {
        checkEditable()
        look()
        lookForPeople()
        // Another name is another account, unless somebody has chosen one
        const isOther = wanted.person !== before.person && wanted.userId === before.userId
        const [note, typed] = [renamed(before), linked(renamed(isOther ? withAccount(wanted, null) : wanted))]
        let [current, changed] = [findMoved(note), typed]
        waitingFor.value = null
        // Otherwise at once: the document may be closed right after this
        if (current && current.kind !== typed.kind && (isBusy(current, Date.now()) || inDocument(needsNews))) {
            const move = whenQuiet(current, typed)
            moves.add(move)
            try {
                ({ current, changed } = await move)
            } finally {
                moves.delete(move)
                if (!waitingFor.value?.hasStayed) waitingFor.value = null
            }
            if (!changed) return
        }
        const apply = follow(current, [note, changed], entry => [{ ...entry, now: changed }])
        if (current ? !inDocument(changeNote, current, changed) : !findNote(changed)) inDocument(addNote, changed)
        look(true)
        await store.change(apply)
    }

    /**
     * Somebody has read what was settled later, and has saved the entry in its form. What people have typed always counts, whoever was
     * faster. It stands there once, also if the AI has suggested it or somebody has accepted it already. If they have left the entry as it
     * was, it is right.
     */
    async function correct(note, wanted) {
        if (lineOf(note) === lineOf(wanted) && note.kind === wanted.kind) return leaveAsIs(note)
        const isTwin = other => !isIt(other, note) && isSameChange(other, wanted)
        const twins = suggested.value.filter(isTwin)
        // Whoever has typed more than what stands there already keeps it: then theirs takes the place of the other one as well
        const others = notes.value.filter(isTwin)
        if (others.some(other => saysAll(other.text, wanted.text))) await remove(note)
        else {
            for (const other of others) await remove(other)
            await changeNow(note, wanted)
        }
        await store.change(state => ({
            ...state,
            suggestions: twins.reduce(without, state.suggestions),
            handled: twins.reduce((all, twin) => settle(all, twin, wanted), state.handled),
            changed: (state.changed ?? []).filter(change => !isIt(change.note, note)),
        }))
    }

    /** Somebody has read the hint, and the entry is right as it stands there */
    const leaveAsIs = (note) => store.change((state) => {
        const isMeant = change => isIt(change.note, note)
        return state.changed?.some(isMeant) ? { ...state, changed: state.changed.map(change => isMeant(change) ? { ...change, isLeft: true } : change) } : null
    })

    async function remove(before) {
        checkEditable()
        look()
        const note = renamed(before)
        const current = findMoved(note)
        const apply = follow(current, [note], () => [])
        if (current) {
            rememberChat(current)
            inDocument(removeNote, current)
        }
        look(true)
        await store.change(apply)
    }

    /** It was removed by mistake. What stood in the chat still does. */
    async function bringBack(before) {
        checkEditable()
        const note = renamed(before)
        add(note)
        const known = taken.find(other => isSame(other.note, note))
        taken = taken.filter(other => other !== known)
        await store.change(state => ({ ...state, handled: settle(state.handled, note), sent: known ? [...state.sent, known.entry] : state.sent }))
    }

    async function accept(suggestion, wanted = suggestion) {
        checkEditable()
        look()
        const changed = linked(renamed(wanted), renamed(suggestion))
        // First into the document: if the call ends now, it is not lost
        const isWritten = !findNote(changed) // that of somebody else may be there already
        if (isWritten) add(changed)
        const isTyped = wanted !== suggestion
        let isFirst
        try {
            isFirst = await store.change(state => isTooLate(state, suggestion) ? null : {
                ...state,
                suggestions: without(state.suggestions, suggestion),
                handled: settle(state.handled, suggestion, changed),
            })
        } catch (err) {
            // Refused. What somebody has typed stays in any case. So does the line of whoever has left meanwhile, or does not work on it
            // any more (404): the server may have done it, and others have seen the line. Then the suggestion is settled for them, and
            // without the line the entry would be gone altogether.
            const mayCount = err instanceof NoAnswer || err.response?.status === 404
            if (isWritten && !isTyped && !mayCount) takeBack(changed)
            throw err
        }
        if (isFirst || !isWritten) return
        // Two people often correct the same mistake with the same words
        const isDifferent = isTyped && !acceptedVersions(suggestion).some(version => isSame(version, changed))
        if (isDifferent) await replaceAccepted(suggestion, changed)
        else await giveWay(suggestion, changed)
    }

    function takeBack(note) {
        inDocument(removeNote, note)
        look(true)
    }

    /** All versions somebody has accepted. A group of one was dismissed. */
    const acceptedVersions = (suggestion) => (versionsOf(handled, suggestion) ?? []).slice(1)

    /** Whoever was faster has not seen what was typed here: it takes the place of their version */
    async function replaceAccepted(suggestion, typed) {
        const wasDismissed = acceptedVersions(suggestion).length === 0
        const other = wasDismissed ? null : await arrival(() => notes.value.find(note => !isSame(note, typed) && acceptedVersions(suggestion).some(version => isSame(version, note))))
        const apply = follow(findNote(other ?? typed), [suggestion, typed], entry => [{ ...entry, now: typed }])
        // Only if there is something in its place: somebody may have changed what was typed
        if (other && findNote(typed)) takeBack(other)
        await store.change(apply)
    }

    /** Somebody was faster. The own line only goes if theirs is there: they may rely on this one. */
    async function giveWay(suggestion, own) {
        const count = (note) => notes.value.filter(other => isSame(other, note)).length
        const isThere = (version) => count(version) > (isSame(version, own) ? 1 : 0)
        const wasDismissed = acceptedVersions(suggestion).length === 0
        if (wasDismissed || await arrival(() => acceptedVersions(suggestion).some(isThere))) takeBack(own)
    }

    /** @returns {'accepted'|'dismissed'|null} what others have done with a suggestion while somebody has a form open for it */
    const settledAs = (suggestion) => {
        const isSettled = isTooLate({ suggestions: suggested.value, handled }, suggestion)
        return isSettled ? (acceptedVersions(suggestion).length ? 'accepted' : 'dismissed') : null
    }

    /** What others write needs a moment to arrive in this document */
    async function arrival(find) {
        for (let waited = 0; ; waited += 250) {
            look()
            const found = find()
            if (found || waited >= ARRIVAL_MS) return found
            await sleep(250)
        }
    }

    /** IDs of what was dismissed here → IDs of those that stood behind it, all until the page is closed */
    const behind = new Map()
    /** One or several, in a single change */
    function dismiss(...list) {
        const ids = suggested.value.map(({ id }) => id)
        for (const { id } of list) behind.set(id, ids.slice(ids.indexOf(id) + 1))
        return store.change((state) => {
            const open = list.filter(suggestion => !isTooLate(state, suggestion))
            return open.length ? open.reduce((now, suggestion) => ({
                ...now,
                suggestions: without(now.suggestions, suggestion),
                handled: settle(now.handled, suggestion),
            }), state) : null
        })
    }

    /** It was dismissed by mistake. Not if somebody has accepted it, or it has come back, meanwhile. */
    function undismiss(...list) {
        // Before others were invited
        ownHandled = ownHandled.filter(group => group.length > 1 || !list.some(suggestion => versionsOf([group], suggestion)))
        return store.change((state) => {
            const isDismissed = suggestion => !state.suggestions.some(other => isIt(other, suggestion)) && (versionsOf(state.handled, suggestion)?.length ?? 1) === 1
            const lost = list.filter(isDismissed)
            return lost.length ? {
                ...state,
                // Each in its old place, from the last one on: the others stood behind it
                suggestions: lost.toReversed().reduce((all, suggestion) => {
                    const next = all.findIndex(({ id }) => behind.get(suggestion.id)?.includes(id))
                    return all.toSpliced(next < 0 ? all.length : next, 0, renamed(suggestion))
                }, state.suggestions),
                handled: state.handled.filter(group => !lost.some(suggestion => versionsOf([group], suggestion))),
            } : null
        })
    }

    /**
     * These go into the chat now. They count as sent before they are, so that nobody else
     * sends them as well.
     *
     * @returns {Promise<{notes: Array, giveBack: () => Promise}>} what nobody has sent yet; giveBack() if it did not work
     */
    async function claim(list) {
        look()
        const all = notes.value
        const wanted = all.filter(note => list.some(other => isSame(other, note)))
        const claiming = store.change((state) => {
            const { open, older } = findUnsent(state, wanted, all)
            return open.length
                ? { ...state, sent: [...state.sent.filter(entry => !older.includes(entry)), ...open.map(note => ({ now: note, then: note }))] }
                : null
        })
        /** @param {Function} isMeant which of them; without it all */
        const release = (base, isMeant = () => true) => {
            const { open } = findUnsent(base, wanted, all)
            const { older } = findUnsent(base, open.filter(isMeant), all)
            const released = store.change(state => ({
                ...state,
                // As it was sent: somebody may have changed the note since then
                sent: [...state.sent.filter(({ then }) => !open.some(note => isMeant(note) && isSame(then, note))), ...older],
            }))
            // It has never been there
            return released.finally(() => { sentBefore = { list: [], at: 0 } })
        }
        const base = await Promise.race([claiming, sleep(CLAIM_MS).then(() => undefined)])
        if (base === undefined) {
            // The server may still get it. Then nobody must believe that it stands in the chat.
            claiming.then(late => late && release(late)).catch(() => {})
            throw new Error('The server does not answer')
        }
        if (!base) return { notes: [], giveBack: async () => {} }
        // Somebody may have changed or removed it meanwhile
        look()
        const { open } = findUnsent(base, wanted, all)
        const isGone = (note) => !findNote(note)
        if (open.some(isGone)) release(base, isGone).catch(err => warn('Could not give back what is gone', err))
        return { notes: open.filter(note => !isGone(note)), giveBack: guarded(() => release(base)) }
    }

    /** What people press never throws. They get to see if it was not possible. @returns whether it was */
    const guarded = (work) => async (...args) => {
        try {
            await work(...args)
            hasFailed.value = false
        } catch (err) {
            warn('A change of the notes was not possible', err)
            hasFailed.value = true
        }
        return !hasFailed.value
    }

    /**
     * The call is over. What was accepted can still go into the chat, and what was suggested can still be accepted.
     *
     * @param {object} options
     * @param {boolean} options.readsRest the AI reads what was said since its last answer, if it is switched on
     * @param {boolean} options.isLeaving … but nobody would see its answer: offer it at the next visit
     */
    function close({ readsRest = false, isLeaving = false } = {}) {
        if (!isOpen) return
        look()
        hear()
        isOpen = false
        const total = lengthOf(spoken.value ?? [])
        const isOn = readsRest && hasAi.value && aiState.value !== 'off'
        // The question on its way is enough if little was said since then
        if (isOn && !isLeaving && controller && total - readLength < MIN_REST_CHARS) return readRest(asking)
        stopAsking()
        if (aiState.value === 'working') aiState.value = 'waiting'
        const hasMore = isOn && (isBehind || total - answeredLength >= MIN_REST_CHARS)
        if (hasMore && !isLeaving) readRest()
        else if (isOn && !isLeaving) compare() // everything is read, but maybe not compared
        else if (readsRest) {
            hasRest.value = hasMore
            remember()
        }
    }

    return {
        notes, lost, suggestions, heldCount, showHeld, unsent, hasAi, aiState, answeredAt, hasFailed, isWaiting, isRunning, hasRest, isLate,
        open,
        tick,
        /** After the end others may go on editing */
        look,
        setAi,
        refresh: () => { if (!controller) asking = ask() },
        hear,
        /** Once more, if there was no answer or if nobody has waited for it. After the end, see hear() */
        readRest: () => { if (!controller) readRest() },
        skipRest() {
            stopAsking()
            aiState.value = 'waiting'
            hasRest.value = false
            remember()
        },
        /** From now on others work on the notes as well */
        shareAs(id) {
            if (id === sharedId) return
            const { handled: before, ...state } = store.current()
            ownHandled = [...ownHandled, ...before]
            keep({ ...state, handled: [] }, id)
        },
        /**
         * … and now they do not any more.
         *
         * @param {object|null} last what the others have done until then, if the server has told
         */
        keepToMyself(last = null) {
            if (sharedId === null && !last) return
            const state = last ?? store.current()
            const before = sharedId === null ? store.current().handled : ownHandled
            ownHandled = []
            keep({ ...state, handled: [...before, ...state.handled], writing: [] }, null)
        },
        /** Who else has a form open right now: { by, kind, person } */
        others: whoWrites.others,
        tellWriting: whoWrites.tell,
        /** See createAskedTopics() */
        topics,
        /** What others have asked for until now, also if nobody would look for some seconds */
        refreshTopics: async () => { await store.sync(); await store.idle() },
        /** Resolves when no change is on its way any more */
        idle: () => store.idle(),
        /** Whoever writes down the call knows it, see createDelayWatch() */
        setLate(is) {
            if (is !== isLate.value) store.change(state => ({ ...state, isLate: is })).catch(err => warn('Others may not know that the text is behind', err))
        },
        /**
         * What somebody probably wants to write down by hand: the last sentence that sounds like it, otherwise the last one.
         * Nothing if the text is far behind: then every sentence is about something else, and so are its person and its time.
         */
        latest(kind) {
            if (isLate.value) return { kind, text: '', person: '', at: Math.max(0, Math.round(now()) - REACTION_S) }
            // Decisions and tasks can be heard before their end. But the next question may have begun only just now, and half a sentence is no fact.
            const running = readRunning().filter(({ isOver }) => isOver || ['decision', 'task'].includes(kind))
            // Whoever has just written down one sentence means another one with the next click
            const isSettled = found => isWrittenDown({ kind, ...found }, notes.value)
            const meant = findMeant(kind, [...readPassages(), ...running], listNames(), new Date(), isSettled)
            const last = withoutHint(kind, findRunning() ?? latestSentence(readPassages()))
            const { text, at } = meant ?? (last.text && isSettled(last) ? { text: '', at: last.at } : last)
            // Whoever has said just anything is probably not the one who does it
            return { kind, text, person: kind === 'task' ? meant?.person ?? '' : '', at, due: meant?.due }
        },
        /** … and what else was said shortly before, in case that is not it. Nothing if the text is far behind, see latest(). */
        recent: (kind) => isLate.value ? [] : listRecent(kind, [...readPassages(), ...readRunning().filter(({ isOver }) => isOver)], listNames()),
        delay,
        /** Whether latest() has its finished text. If the text is behind, something newer may have been said since. */
        isSettled: () => !findRunning() && Date.now() - grownAt + delay() * 1000 < FRESH_MS,
        readPassages,
        /** … and what people are saying right now. Also after the end */
        readWords: () => isOpen ? [...readPassages(), ...readRunning()] : spoken.value ?? [],
        add: guarded(async (wanted) => {
            checkEditable()
            lookForPeople()
            const note = linked(renamed(wanted))
            add(note)
            // Only news for those who have left the call already: they do not have the document open
            if (sharedId !== null) store.change(state => ({ ...state, handled: settle(state.handled, note) })).catch(err => warn('Others may not see the new note at once', err))
        }),
        rename,
        addFound,
        /** … and what it is asked about; nothing as long as nobody has read the document */
        listSpoken: () => isOpen ? [] : spoken.value ?? [],
        accountFor,
        chooseAccount: guarded(chooseAccount),
        /** People may have come since then, and after the end nothing else looks for them */
        lookForPeople,
        change: guarded(changeNow),
        waitingFor,
        /** Before the document is closed: resolves when no entry waits for somebody else any more. @param {number} ms so long at most */
        async settled(ms) {
            if (!moves.size) return
            deadline = Date.now() + ms
            try {
                await Promise.allSettled([...moves])
            } finally {
                deadline = Infinity
            }
        },
        changes,
        entryChanges,
        changeOf,
        correct: guarded(correct),
        leaveAsIs: guarded(leaveAsIs),
        remove: guarded(remove),
        bringBack: guarded(bringBack),
        /** Ask before a form goes: whatever is typed there would be lost. If not, people get to see that it did not work. */
        canWrite: () => {
            hasFailed.value = !isEditable()
            return !hasFailed.value
        },
        /** Of several people the first one counts */
        accept: guarded(accept),
        dismiss: guarded(dismiss),
        undismiss: guarded(undismiss),
        settledAs,
        /** @returns {'sent'|'outdated'|null} outdated: other words than in the chat; null: not there */
        chatState: note => inChat.value.get(note) ?? null,
        claim,
        close,
        /** Somebody else looks after these notes from now on. What is on its way still gets there. */
        retire() {
            stopAsking() // hasRest tells about it
            const own = store
            own.idle().then(() => own.stop())
        },
        dispose() {
            whoWrites.tell(null)
            close()
            stopAsking() // hasRest tells the next visit about it
            store.stop()
        },
    }
}
