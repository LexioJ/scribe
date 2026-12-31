import { onScopeDispose, ref, watch } from 'vue'

/** This close to the end still counts as being there (about three lines) */
const NEAR_PX = 80

/**
 * Keep the newest text in view while it grows.
 *
 * Whoever scrolls up or edits the text is left alone until they return to the
 * end themselves or call jumpToEnd(). Only the direction tells that: in large
 * letters, a single new line is further from the end than NEAR_PX.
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
    let last = 0 // where it stood

    const toEnd = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    const isAtEnd = () => toEnd() <= NEAR_PX

    function onScroll() {
        const isUp = scroller.scrollTop < last
        last = scroller.scrollTop
        // A text that has become shorter scrolls back by itself, and then it is at its end
        if (isUp && toEnd() > 1) follows = false
        else if (isAtEnd()) follows = true
        isAway.value = !follows
    }

    function onGrow() {
        attach()
        if (!scroller) return
        const isEditing = content.value.contains(document.activeElement)
        if (follows && !isEditing && !isPointedAt()) scroller.scrollTop = scroller.scrollHeight
        last = scroller.scrollTop
        isAway.value = !follows || !isAtEnd()
    }

    function attach() {
        const current = getScroller()
        if (current === scroller) return
        scroller?.removeEventListener('scroll', onScroll)
        scroller = current
        last = scroller?.scrollTop ?? 0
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
