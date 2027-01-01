import { getCurrentUser } from '@nextcloud/auth'
import { similarity } from './notes.js'

/** What useLiveNotes keeps in this browser tab about each transcript: all that does not belong into the document */
const PREFIX = 'scribe-notes-'
/** The server forgets after a day what others have posted. After that nobody knows what is still missing in the chat. */
const KEEP_MS = 20 * 3600_000

const read = (key) => JSON.parse(sessionStorage.getItem(key))
/** Whoever signs in afterwards in the same tab must not see what the AI has suggested to somebody else */
const isForeign = ({ userId }) => userId !== undefined && userId !== getCurrentUser()?.uid
const isOld = ({ openedAt }) => Date.now() - openedAt > KEEP_MS

/** @returns {object|null} what saveNotes() has stored about this transcript */
export function loadNotes(fileId) {
    try {
        const stored = read(PREFIX + fileId)
        return stored && isForeign(stored) ? null : stored
    } catch {
        return null
    }
}

/** Without storage nothing is remembered, everything else works */
export function saveNotes(fileId, notes) {
    try {
        sessionStorage.setItem(PREFIX + fileId, JSON.stringify({ ...notes, userId: getCurrentUser()?.uid, openedAt: loadNotes(fileId)?.openedAt ?? Date.now() }))
    } catch {
        // see above
    }
}

export function forgetNotes(fileId) {
    try {
        sessionStorage.removeItem(PREFIX + fileId)
    } catch {
        // see above
    }
}

/** Keep nothing longer than necessary */
export function forgetOldNotes() {
    try {
        const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i))
        keys.filter(key => key.startsWith(PREFIX) && [isOld, isForeign].some(is => is(read(key)))).forEach(key => sessionStorage.removeItem(key))
    } catch {
        // see above
    }
}

/**
 * The overview of a transcript, as this browser tab still knows it.
 *
 * @param {number} fileId
 * @param {boolean} isEmptyToo also if there is nothing left
 * @returns {{notes: Array, sent: Array, sharedId: number|null, suggestions: Array, hasRest: boolean, changed: Array}|null}
 *   sent: see findInChat(); sharedId: see createSharedNotes(); hasRest and changed: see useLiveNotes(). null if there is nothing left
 */
export function findKeptNotes(fileId, isEmptyToo = false) {
    const stored = loadNotes(fileId)
    if (!stored || isOld(stored)) return null
    const { notes = [], sent = [], sharedId = null, hasRest = false, changed = [] } = stored
    const suggestions = (stored.suggestions ?? []).filter(suggestion => !notes.some(note => similarity(note, suggestion) === 2))
    return isEmptyToo || notes.length || suggestions.length || hasRest ? { notes, sent, sharedId, suggestions, hasRest, changed } : null
}
