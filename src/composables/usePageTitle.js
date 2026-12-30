import { onScopeDispose, watch } from 'vue'

/**
 * Say something in the title of the page, for whoever has gone to another tab of the browser.
 *
 * @param {() => string|null} getText null: the title as it was
 */
export function usePageTitle(getText) {
    let own = null
    let before = ''
    function show(text) {
        // Somebody else may have changed it meanwhile
        if (own !== null && document.title === own) document.title = before
        own = null
        if (!text) return
        before = document.title
        document.title = own = `${text} – ${before}`
    }
    watch(getText, show)
    onScopeDispose(() => show(null))
}
