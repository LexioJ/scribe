import { onScopeDispose, watch } from 'vue'

/** Not that of quiet.js: that one is held from before the recording until everything is written */
const LOCK = 'scribe-badge'

/**
 * A dot at the icon of the installed app while it records. Browsers show it nowhere else, and it stays after a crash. So the next
 * window takes it away, unless another one is recording: the lock tells that, and ends with its window.
 *
 * @param {() => boolean} isRecording
 */
export function useRecordingBadge(isRecording) {
    if (!navigator.setAppBadge) return
    let giveBack = null

    const isElsewhere = async () => (await navigator.locks?.query().catch(() => null))?.held?.some(({ name }) => name === LOCK) ?? false
    async function clear() {
        if (!await isElsewhere() && !isRecording()) navigator.clearAppBadge().catch(() => {})
    }
    function show() {
        navigator.setAppBadge().catch(() => {})
        // Shared: two windows may record at the same time
        navigator.locks?.request(LOCK, { mode: 'shared' }, () => new Promise(resolve => {
            if (isRecording()) giveBack = resolve
            else resolve()
        })).then(clear, () => {})
    }
    function hide() {
        // The lock is free a moment later, see above
        if (giveBack) giveBack()
        else clear()
        giveBack = null
    }

    const stop = watch(isRecording, is => is ? show() : hide(), { immediate: true, flush: 'sync' })
    onScopeDispose(() => {
        stop()
        giveBack?.()
    })
}
