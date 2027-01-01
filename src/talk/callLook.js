import { effectScope } from 'vue'
import { useLookThrough } from '../composables/useLookThrough.js'
import { tellLooked } from '../utils/tellLooked.js'

/**
 * The AI looks through a finished transcript of a call, as in the app. It takes minutes, and people go to another conversation or
 * begin the next transcript meanwhile: so there is one for the whole page of Talk, and it belongs to none of them.
 */
let own = null
/** Who shows this transcript right now: fileId → what to do with the answers. Nobody: they wait in this browser tab. */
const shown = new Map()

export const callLook = () => own ??= effectScope(true).run(() => useLookThrough({
    async onEnd(fileId) {
        await shown.get(fileId)?.()
        // Somebody may have pressed "Cancel" at the last moment
        const run = own.find(fileId)
        if (run) tellLooked(run)
    },
}))

/** @param {() => Promise<void>} show @returns {() => void} not any more */
export function showLook(fileId, show) {
    shown.set(fileId, show)
    return () => { if (shown.get(fileId) === show) shown.delete(fileId) }
}
