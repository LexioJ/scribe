import { onScopeDispose, ref, watch } from 'vue'

/** This close to the end still counts as being there (about three lines) */
const NEAR_PX = 80

/**
 * Keep the newest text in view while it grows.
 *
 * Whoever scrolls up or edits the text is left alone until they return to the
 * end themselves or call jumpToEnd().
 *
 * @param {object} options
 * @param {() => HTMLElement|null} options.getScroller the element that scrolls; may change with the window size
 * @param {import('vue').Ref<HTMLElement|null>} options.content its growing content
 * @param {import('vue').Ref<boolean>} options.isActive
 * @param {() => boolean} options.isPointedAt somebody is about to click something in the content
 */
export function useFollowEnd({ getScroller, content, isActive, isPointedAt = () => false }) {
    const isAway = ref(false)
    let follows = true
    let scroller = null

    const isAtEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= NEAR_PX

    function onScroll() {
        follows = isAtEnd()
        isAway.value = !follows
    }

    function onGrow() {
        attach()
        if (!scroller) return
        const isEditing = content.value.contains(document.activeElement)
        if (follows && !isEditing && !isPointedAt()) scroller.scrollTop = scroller.scrollHeight
        isAway.value = !isAtEnd()
    }

    function attach() {
        const current = getScroller()
        if (current === scroller) return
        scroller?.removeEventListener('scroll', onScroll)
        scroller = current
        scroller?.addEventListener('scroll', onScroll, { passive: true })
    }

    function jumpToEnd() {
        // Otherwise the cursor in the text would hold the view back again
        if (content.value.contains(document.activeElement)) document.activeElement.blur()
        follows = true
        onGrow()
    }

    const observer = new ResizeObserver(onGrow)
    function stop() {
        observer.disconnect()
        scroller?.removeEventListener('scroll', onScroll)
        scroller = null
        isAway.value = false
    }

    watch([isActive, content], ([active, element]) => {
        stop()
        if (!active || !element) return
        follows = true
        // Neighbours count too: the line with the live text grows below the content
        for (const part of element.parentElement.children) observer.observe(part)
    }, { immediate: true, flush: 'post' })
    onScopeDispose(stop)

    return { isAway, jumpToEnd }
}
