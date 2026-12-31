const KEY = 'scribe-call'
const AGENDA_KEY = 'scribe-call-agenda'

/**
 * Remembers the running transcript, so it can go on after the page was reloaded.
 * The start time Talk gives a call tells it apart from the next one.
 */
export function saveRecord({ userId, room, file, startedAt, language }) {
    try {
        localStorage.setItem(KEY, JSON.stringify({ userId, token: room.token, callStartTime: room.callStartTime, file, startedAt, language }))
    } catch {
        // Without storage there is no way to continue, nothing else is lost
    }
}

/** @returns {{file: object, startedAt: number, language: string}|null} */
export function findRecord(userId, room) {
    try {
        const record = JSON.parse(localStorage.getItem(KEY))
        const isSame = record?.userId === userId && record.token === room.token && record.callStartTime === room.callStartTime
        return isSame ? { file: record.file, startedAt: record.startedAt, language: record.language } : null
    } catch {
        return null
    }
}

export function forgetRecord() {
    try {
        localStorage.removeItem(KEY)
        localStorage.removeItem(AGENDA_KEY)
    } catch {
        // see saveRecord()
    }
}

/** Which lines of the agenda belong to Scribe, see keepAgenda(): numbers and times, never a title. Only for the latest transcript. */
export function saveAgenda(fileId, entries) {
    try {
        localStorage.setItem(AGENDA_KEY, JSON.stringify({ fileId, entries }))
    } catch {
        // Then the lines are recognized by their titles
    }
}

/** @returns {Array<object>|null} */
export function findAgenda(fileId) {
    try {
        const kept = JSON.parse(localStorage.getItem(AGENDA_KEY))
        return kept?.fileId === fileId && Array.isArray(kept.entries) ? kept.entries : null
    } catch {
        return null
    }
}
