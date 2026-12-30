const KEY = 'scribe-call'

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
    } catch {
        // see saveRecord()
    }
}
