import { onBeforeUnmount } from 'vue'

/** The dialogs of Scribe that can be open on the page of Talk. Talk hears no key behind a dialog, and with ours that is our doing. */
let count = 0
export const hasOwnDialog = () => count > 0
/** @returns {() => void} it is closed */
export function openOwnDialog() {
    count++
    return () => { count-- }
}
export const useOwnDialog = () => onBeforeUnmount(openOwnDialog())
