import { onScopeDispose, ref, watch } from 'vue'
import { saysTheSame } from '../utils/documentTitle.js'

const EVENTS = ['keydown', 'beforeinput', 'paste', 'cut']

/**
 * Whether the title in the document is out of sight, because the field above the text says the same. As soon as they differ, it is
 * there again: somebody has given the file another name in Files, or has changed the title in Text.
 *
 * @param {object} options
 * @param {import('vue').Ref<HTMLElement|null>} options.content the document
 * @param {import('vue').Ref<boolean>} options.isActive there is such a field, and the document is there
 * @param {import('vue').Ref<string>} options.title as it stands in the field
 * @param {import('vue').Ref<number|null>} options.fileId
 * @param {() => {title: string, isInUse: boolean}|null|undefined} options.getTitle null: it has none, undefined: not known yet
 * @param {(event?: Event) => boolean} options.keepOut takes the cursor out of the title. true: this key would change it all the same.
 */
export function useDocumentTitle({ content, isActive, title, fileId, getTitle, keepOut }) {
    /** Also as long as nobody knows: nearly every transcript begins with its title, and nothing shall appear for a moment only */
    const isHidden = ref(true)
    function look() {
        const found = isActive.value ? getTitle() : undefined
        if (found === undefined) return
        const is = found !== null && saysTheSame(found.title, title.value)
        // Somebody writes in there: it goes when they are done
        if (is && !isHidden.value && found.isInUse) return
        isHidden.value = is
    }
    /** Without a delay, so the browser never draws what is wrong */
    const observer = new MutationObserver(look)
    function guard(event) {
        if (!isHidden.value || !event.target.closest?.('.ProseMirror') || !keepOut(event)) return
        event.preventDefault()
        event.stopPropagation()
    }
    /** A moment later: the editor hears of it from the same event, in Firefox after us, and would put the cursor back into the title */
    let timer = null
    function onSelect() {
        clearTimeout(timer)
        timer = setTimeout(() => {
            if (isHidden.value) keepOut()
            else look()
        })
    }
    let element = null
    function leave() {
        observer.disconnect()
        clearTimeout(timer)
        document.removeEventListener('selectionchange', onSelect)
        for (const name of EVENTS) element?.removeEventListener(name, guard, true)
        element = null
    }
    watch(fileId, () => { isHidden.value = true }, { flush: 'sync' })
    // The document gets a new title in the same moment as the field, see rename() in useSession
    watch(title, look, { flush: 'post' })
    watch([isActive, content, fileId], ([is, now]) => {
        leave()
        if (!is || !now) return
        element = now
        look()
        observer.observe(now, { childList: true, characterData: true, subtree: true })
        document.addEventListener('selectionchange', onSelect)
        for (const name of EVENTS) now.addEventListener(name, guard, true)
    }, { immediate: true, flush: 'post' })
    onScopeDispose(leave)
    return { isHidden }
}
