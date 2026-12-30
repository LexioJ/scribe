import { onScopeDispose, ref, watch } from 'vue'

/** The text never gets less than about 480 px. The overview needs 360 px beside it, and the people 260 px. */
const WIDE_PX = 1100
const MEDIUM_PX = 840
/** On an enlarged page, two or three people would fill the whole window */
const LOW_PX = 560

/**
 * How much fits beside each other. It goes by the room inside the page and not by the window: the list of transcripts
 * takes 300 px of it.
 *
 * @param {import('vue').Ref<HTMLElement|null>} element
 * @returns {{layout: import('vue').Ref<'wide'|'medium'|'narrow'>, isLow: import('vue').Ref<boolean>}} wide: people, text and overview; medium: the text and one of the
 *   others; narrow: only the text, with the people above it, or the overview. isLow: the people have no room there either
 */
export function useLayout(element) {
    const layout = ref('wide')
    const isLow = ref(false)
    const observer = new ResizeObserver(([{ contentRect: { width, height } }]) => {
        // Out of sight it has no size, and nobody sees a change
        if (!width) return
        isLow.value = height < LOW_PX
        layout.value = width >= WIDE_PX ? 'wide' : width >= MEDIUM_PX ? 'medium' : 'narrow'
    })
    watch(element, (now, before) => {
        if (before) observer.unobserve(before)
        if (now) observer.observe(now)
    }, { immediate: true, flush: 'post' })
    onScopeDispose(() => observer.disconnect())
    return { layout, isLow }
}
