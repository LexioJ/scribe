import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from './logger.js'
import { OTHER_MS } from './startLimits.js'

/**
 * What the administrators and the user have chosen, as it is now: a page may be open for days. Asked with every start of a recording,
 * otherwise sound goes to a server that was replaced or switched off meanwhile. A recording that is running stays where it began, because
 * people have agreed to that.
 */
let asked = null
let askedAt = 0

/** With the click that starts a recording. @returns {Promise<object|null>} null if the server does not say */
export function askSettings() {
    askedAt = Date.now()
    asked = axios.get(generateUrl('/apps/scribe/api/settings')).then(({ data }) => data ?? null, (err) => {
        warn('Could not read the settings again', err)
        return null
    })
    return asked
}

/** For whatever needs them right now. A server that does not answer holds up nobody: null two seconds after the click, however many servers are tried one after the other. */
export function settingsNow() {
    let timer
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, askedAt + OTHER_MS - Date.now()), null) })
    return Promise.race([asked, limit]).finally(() => clearTimeout(timer))
}

/** For whatever does not wait, however late the answer comes. @returns {Promise<object|null>} */
export const settingsLater = async () => asked

/** A language pack may take half an hour between the click and the recording */
const FRESH_MS = 10_000
/** For the sound of a recording that begins now. @returns {Promise<object|null>} */
export const settingsForSound = async () => (Date.now() - askedAt < FRESH_MS ? await asked : null) ?? await askSettings()

/** What of it decides where speech goes. Without an answer it stays as this page knows it. */
export const placeOf = (known, now) => now ? { wsUrl: now.wsUrl ?? '', provider: now.provider ?? null, transcriptionMode: now.transcriptionMode ?? known.transcriptionMode } : known
