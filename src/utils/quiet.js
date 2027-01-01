import { onScopeDispose, watch } from 'vue'

/**
 * What comes out of the loudspeaker would be recorded again. So nothing plays while Scribe records, in no window of this browser.
 */
const NAME = 'scribe-recording'
const channel = () => window.BroadcastChannel ? new BroadcastChannel(NAME) : null

/** A recording begins. @returns {() => void} it is over */
export function holdQuiet() {
    const own = channel()
    own?.postMessage('quiet')
    own?.close()
    let release = () => {}
    const over = new Promise((resolve) => { release = resolve })
    // It also ends when the tab is closed or crashes. Shared: two windows may record.
    navigator.locks?.request(NAME, { mode: 'shared' }, () => over).catch(() => {})
    return release
}

/** … as long as this is true, from the same moment on: the microphone opens right behind it. @param {import('vue').Ref<boolean>} isBusy */
export function quietWhile(isBusy) {
    let release = () => {}
    watch(isBusy, (is) => {
        release()
        release = is ? holdQuiet() : () => {}
    }, { immediate: true, flush: 'sync' })
    onScopeDispose(() => release())
}

/** Whether a window of this browser is recording */
export async function isAnyRecording() {
    const locks = await navigator.locks?.query().catch(() => null)
    return Boolean(locks?.held.some(({ name }) => name === NAME))
}

/** @param {() => void} hush a recording begins in another window @returns {() => void} */
export function onRecording(hush) {
    const own = channel()
    if (own) own.onmessage = () => hush()
    return () => own?.close()
}
