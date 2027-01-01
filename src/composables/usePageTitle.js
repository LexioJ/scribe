import { onScopeDispose, watch } from 'vue'

/**
 * Say something in the title of the page, for whoever has gone to another tab of the browser.
 *
 * @param {() => string|null} getText null: the title as it was
 * @param {{isAlone?: boolean}} options without the title as it was behind it: the window of an installed app has its name anyway
 */
export function usePageTitle(getText, { isAlone = false } = {}) {
    let own = null
    let before = ''
    function show(text) {
        // Somebody else may have changed it meanwhile
        if (own !== null && document.title === own) document.title = before
        own = null
        if (!text) return
        before = document.title
        document.title = own = isAlone ? text : `${text} – ${before}`
    }
    watch(getText, show)
    onScopeDispose(() => show(null))
}
