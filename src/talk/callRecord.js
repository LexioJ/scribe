const KEY = 'scribe-call'

/**
 * Remembers the running transcript, so it can go on after the page was reloaded.
 * The start time Talk gives a call tells it apart from the next one.
 */
export function saveRecord({ userId, room, file, startedAt }) {
    try {
        localStorage.setItem(KEY, JSON.stringify({ userId, token: room.token, callStartTime: room.callStartTime, file, startedAt }))
    } catch {
        // Without storage there is no way to continue, nothing else is lost
    }
}

/** @returns {{file: object, startedAt: number}|null} */
export function findRecord(userId, room) {
    try {
        const record = JSON.parse(localStorage.getItem(KEY))
        const isSame = record?.userId === userId && record.token === room.token && record.callStartTime === room.callStartTime
        return isSame ? { file: record.file, startedAt: record.startedAt } : null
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
