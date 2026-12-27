/** Somebody has found out how to read best, and that is so the next time as well */
const KEY = 'scribe-captions'
export const SMALLEST = 24
export const LARGEST = 88

/** @returns {{size: number, isLight: boolean}} size in pixels */
export function readCaptionLook() {
    let kept = null
    try {
        kept = JSON.parse(localStorage.getItem(KEY))
    } catch {
        // Then it only counts for now
    }
    // In a small or enlarged window, three lines would be all there is
    const usual = window.innerHeight < 500 ? 32 : 40
    return { size: kept?.size >= SMALLEST && kept.size <= LARGEST ? kept.size : usual, isLight: kept?.isLight === true }
}

export function keepCaptionLook(look) {
    try {
        localStorage.setItem(KEY, JSON.stringify(look))
    } catch {
        // see above
    }
}

/** The transcripts somebody has read along: they read them in the same large letters later on. The latest ones are enough. */
const READ_KEY = 'scribe-read-along'
const MOST = 100

function listReadAlong() {
    try {
        const kept = JSON.parse(localStorage.getItem(READ_KEY))
        return Array.isArray(kept) ? kept : []
    } catch {
        return []
    }
}

export function rememberReadAlong(fileId) {
    try {
        localStorage.setItem(READ_KEY, JSON.stringify([...listReadAlong().filter(id => id !== fileId), fileId].slice(-MOST)))
    } catch {
        // see above
    }
}

export const wasReadAlong = (fileId) => listReadAlong().includes(fileId)
