/**
 * The minutes of a call open in a new tab, and what was settled later than it stands in an entry (see changedLater.js) is only known in
 * the tab of the call: it stays in the storage of that tab, like suggestions. So the new one asks, and whoever knows it answers.
 * Nothing is stored for that, and nothing leaves the browser.
 */
import { getCurrentUser } from '@nextcloud/auth'
import { loadNotes } from './keptNotes.js'

const NAME = 'scribe-changes'
const ANSWER_MS = 1000
const channel = () => typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(NAME)
const me = () => getCurrentUser()?.uid ?? null

/** @returns {() => void} stops answering */
export function offerChanges() {
    const own = channel()
    if (!own) return () => {}
    own.onmessage = ({ data }) => {
        if (data?.asks === undefined || data.userId !== me()) return
        const changed = loadNotes(data.asks)?.changed ?? []
        if (changed.length) own.postMessage({ about: data.asks, userId: me(), changed })
    }
    return () => own.close()
}

/** @returns {Promise<Array>} what another tab knows about this transcript, [] if none does */
export function askForChanges(fileId) {
    const own = channel()
    if (!own) return Promise.resolve([])
    return new Promise((resolve) => {
        const end = (changed) => {
            clearTimeout(timer)
            own.close()
            resolve(changed)
        }
        const timer = setTimeout(end, ANSWER_MS, [])
        own.onmessage = ({ data }) => { if (data?.about === fileId && data.userId === me()) end(data.changed) }
        own.postMessage({ asks: fileId, userId: me() })
    })
}
