import { NOBODY } from './announcement.js'

const KEY = 'scribe-audience'
const MAX_CONVERSATIONS = 100

function load() {
    try {
        return JSON.parse(localStorage.getItem(KEY)) ?? {}
    } catch {
        return {}
    }
}

/** Who worked on the notes in this conversation the last time */
export const findAudience = (token) => load()[token] ?? NOBODY

export function saveAudience(token, audience) {
    const { [token]: before, ...others } = load()
    const chosen = audience === NOBODY ? [] : [[token, audience]]
    try {
        localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(others), ...chosen].slice(-MAX_CONVERSATIONS))))
    } catch {
        // Without storage the choice has to be made again
    }
}
