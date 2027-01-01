import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { listHeardFrom } from '../utils/heardFrom.js'
import { listParagraphs, paintNow } from '../utils/showPassage.js'
import { coverOf, lookNoMore } from '../utils/bringUp.js'
import { scrollerOf } from '../utils/keepPlace.js'

/** The text changes with every letter somebody types */
const REFRESH_MS = 300
/** What is heard stands in the upper middle of the window. Every section moves there, otherwise a large screen stands still for a minute, and it looks as if nothing followed … */
const HIGH = .3
/** … unless it is about there already */
const TOP = .1
const NEAR = .35
/** In a long section the text also moves when the sound gets below this */
const LOW = .6
/** Room between the bar at the edge of the block and the text, and above and below it */
const BAR_PX = 12
const AROUND_PX = 4
/** Whoever has typed may not be done yet */
const TYPING_MS = 5000
/** Whoever has scrolled goes on reading along by coming back to the place, but not while they are still looking */
const CALM_MS = 3000
/** The browser tells four times a second where the sound is. A section that begins before that gets its mark in time. */
const SOON_S = .4
/** Scrolling takes a moment, and until then the place still seems to be out of sight */
const SCROLL_MS = 700
const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'])

/**
 * While the sound plays, the section that is heard is marked, and the text follows. Whoever scrolls, clicks into the text or writes
 * is left alone for some seconds, and until the place is in sight again, and as long as something is marked. It goes on at once if they start the sound anew, choose
 * another place in it or press goToNow(). A cursor that stands in the text changes nothing: nearly everybody has one there.
 *
 * @param {object} options
 * @param {ReturnType<import('./usePlayback.js').usePlayback>} options.playback
 * @param {import('vue').Ref<HTMLElement|null>} options.content the text
 * @param {import('vue').Ref<HTMLElement|null>} options.holder scrolls the text, and the block behind it lies in there
 * @param {import('vue').Ref<HTMLElement|null>} options.page whatever scrolls lies in it
 * @param {() => Array} options.getSections see listSections()
 * @param {(section: object) => HTMLElement|null} options.getElement its heading on the page
 */
export function useFollowSound({ playback, content, holder, page, getSections, getElement }) {
    const sections = shallowRef([])
    const isAway = ref(false)
    /** Behind the section that is heard, in the measures of the holder: { top, left, width, height, isMoving }. Nothing goes into the document for it. */
    const block = shallowRef(null)
    let follows = true
    let leftAt = 0
    let typedAt = -Infinity
    /** Somebody marks something, or has marked it: it would move away under the mouse, or before they copy it */
    let isPressed = false
    let isMarked = false
    let scrolledAt = 0
    /** The section that has got its place, see keyOf() */
    let settled = null

    const isActive = computed(() => playback.isUsed.value && playback.hasTimes.value)
    /** What somebody has just chosen, as long as the sound has not moved from there: { start, index, at }. Two sections may begin in the same second. */
    const chosen = shallowRef(null)
    // Not if they have gone elsewhere since, and the sound only passes this place once more: then it is marked as all others are
    const isChosen = () => chosen.value !== null && chosen.value.at === playback.begin.value && Math.abs(playback.position.value - chosen.value.at) < .05
    function findNow() {
        const position = playback.position.value
        if (isChosen()) {
            const { start, index } = chosen.value
            const found = sections.value[index]?.start === start ? sections.value[index] : sections.value.find(section => section.start === start)
            if (found) return found
        }
        const heard = heardFrom.value.findLastIndex(from => from <= position)
        return sections.value[Math.max(heard, findBegin())] ?? null
    }
    /** Whoever has gone to a section hears it from its beginning, so it is marked at once. @returns {number} -1: nobody has */
    function findBegin() {
        const begin = playback.begin.value
        if (begin === null) return -1
        const { start, index } = chosen.value ?? {}
        if (chosen.value?.at === begin && sections.value[index]?.start === start) return index
        const first = sections.value.findIndex(section => section.start === begin)
        // A place within a section, for example of a single sentence
        return first >= 0 ? first : sections.value.findLastIndex(section => section.start < begin)
    }
    const heardFrom = computed(() => listHeardFrom(sections.value, playback.seconds.value ?? undefined))
    const now = computed(() => isActive.value ? findNow() : null)
    /** Two sections may begin in the same second */
    function keyOf(section) {
        if (!section) return null
        const { start } = section
        return `${start}/${sections.value.indexOf(section) - sections.value.findIndex(other => other.start === start)}`
    }
    const nowKey = computed(() => keyOf(now.value))
    /**
     * There is one mark at a time. With a sound, whatever leads to a place moves the sound there, so the block is the mark, also as
     * long as nothing plays. Then it goes like the yellow one without a sound: with a click into the text, or as soon as somebody writes.
     */
    const isShown = ref(false)
    watch([playback.position, playback.isPlaying], () => { isShown.value = true }, { flush: 'sync' })
    function hide() {
        if (playback.isPlaying.value || !isShown.value) return
        isShown.value = false
        locate()
    }

    /**
     * The heading of what is heard. Kept, and only looked for anew together with the sections: their places are those of the text as it
     * was then, and one letter more above them leads into the middle of another paragraph.
     */
    let heading = null
    let located = null // the section it belongs to, see keyOf()
    function read() {
        sections.value = isActive.value ? getSections() : []
        locate()
    }
    function locate(isNext = false) {
        located = nowKey.value
        const found = now.value && isShown.value && (!isOver() || isChosen()) ? getElement(now.value) : null
        heading = found?.nodeType === Node.ELEMENT_NODE ? found : null
        paintNow(heading)
        placeBlock(isNext)
    }
    /** Nothing is heard any more */
    const isOver = () => !playback.isPlaying.value && playback.seconds.value !== null && playback.position.value > playback.seconds.value - .3
    let text = null
    /** Before the page is drawn, so it does not shake while somebody writes */
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => placeBlock())
    function placeBlock(isNext = false) {
        // Text has just drawn it anew: a moment later it is found again
        if (heading && !heading.isConnected) return
        if (text !== (heading?.parentElement ?? null)) {
            if (text) sizes?.unobserve(text)
            text = heading?.parentElement ?? null
            if (text) sizes?.observe(text)
        }
        if (!heading || !holder?.value || !heading.getClientRects().length) {
            block.value = null
            return
        }
        const own = holder.value.getBoundingClientRect()
        const { top, left, width } = heading.getBoundingClientRect()
        const { bottom } = listParagraphs(heading).at(-1).getBoundingClientRect()
        // Never beyond the edge: Text has only 8 px there, and everything could be scrolled sideways
        const from = Math.max(0, Math.round(left - own.left) - BAR_PX)
        const next = { top: Math.round(top - own.top + holder.value.scrollTop) - AROUND_PX, left: from, width: Math.min(Math.round(width) + 2 * BAR_PX, holder.value.clientWidth - from), height: Math.round(bottom - top) + 2 * AROUND_PX }
        const old = block.value
        if (old && ['top', 'left', 'width', 'height'].every(key => old[key] === next[key])) return
        block.value = { ...next, isMoving: isNext && old !== null }
    }
    let timer = null
    const observer = new MutationObserver(() => {
        timer ??= setTimeout(() => {
            timer = null
            read()
        }, REFRESH_MS)
    })
    watch([isActive, content], ([is, element]) => {
        observer.disconnect()
        clearTimeout(timer)
        timer = null
        read()
        if (is && element) observer.observe(element, { childList: true, characterData: true, subtree: true })
    }, { immediate: true, flush: 'post' })
    function goOn() {
        if (located === nowKey.value) return
        if (timer !== null) sections.value = getSections() // somebody is writing
        locate(true)
    }
    watch(nowKey, goOn, { flush: 'post' })
    let soon = null
    watch([playback.position, playback.isPlaying], ([position, isPlaying]) => {
        clearTimeout(soon)
        const next = isPlaying && isActive.value ? heardFrom.value.find(from => from > position) : undefined
        if (next - position < SOON_S) soon = setTimeout(playback.look, (next - position) / playback.rate.value * 1000 + 10)
    })
    watch(() => isActive.value && isOver(), () => locate(), { flush: 'post' })
    watch(isShown, (is) => { if (is) locate() }, { flush: 'post' })

    /** About where in the text the sound is: a section may be longer than the window */
    function findPlace() {
        goOn()
        if (!now.value || !heading?.isConnected || !heading.getClientRects().length) return null
        const { start, end } = now.value
        const { top } = heading.getBoundingClientRect()
        const { bottom } = listParagraphs(heading).at(-1).getBoundingClientRect()
        const share = Math.max(0, Math.min(1, (playback.position.value - start) / Math.max(1, end - start)))
        let scroller = scrollerOf(heading)
        while (scroller && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scrollerOf(scroller)
        if (!scroller) return null
        const box = scroller.getBoundingClientRect()
        const high = Math.max(0, box.top) + coverOf(scroller)
        const low = Math.min(window.innerHeight, box.bottom)
        return { y: top + share * (bottom - top), high, height: low - high, scroller }
    }

    /** Somebody works in a form that belongs to a place in the text, or scrolls with it. It would go away under them. */
    function isInForm(scroller) {
        const form = document.activeElement?.closest('form')
        return Boolean(form && (scroller.contains(form) || form.closest('.v-popper__popper')))
    }

    function follow() {
        const place = playback.isPlaying.value && !playback.part.value ? findPlace() : null
        if (!place) {
            isAway.value = false
            return
        }
        const { y, high, height, scroller } = place
        const isSeen = y >= high && y <= high + height
        const time = Date.now()
        const isHeld = isPressed || isMarked
        if (!follows && !isHeld && isSeen && time - leftAt > CALM_MS) follows = true
        if (!follows || isHeld || time - typedAt < TYPING_MS || isInForm(scroller)) {
            isAway.value = !isSeen
            return
        }
        isAway.value = false
        const share = (y - high) / height
        if (share >= TOP && share <= (settled === nowKey.value ? LOW : NEAR)) {
            settled = nowKey.value
            return
        }
        if (time - scrolledAt < SCROLL_MS) return
        settled = nowKey.value
        const target = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop + y - high - height * HIGH))
        // At the beginning and at the end there is no further
        if (Math.abs(target - scroller.scrollTop) < 2) return
        scrolledAt = time
        lookNoMore()
        const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
        scroller.scrollTo({ top: target, behavior: isCalm ? 'auto' : 'smooth' })
    }
    watch([playback.position, playback.isPlaying], follow, { flush: 'post' })

    /** Somebody looks for something else */
    function leave() {
        if (!playback.isPlaying.value) return
        follows = false
        leftAt = Date.now()
    }
    const isInText = ({ target }) => Boolean(content.value?.contains(target) && target.closest('[contenteditable="true"]'))
    /** "Play and stop" is taken before the text gets it, so it does not count */
    function onType(event) {
        if (!isInText(event) || SCROLL_KEYS.has(event.key) || ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Tab', 'Escape'].includes(event.key)) return
        typedAt = Date.now()
        leave()
        if (!event.ctrlKey && !event.metaKey) hide()
    }
    const onKey = ({ key }) => { if (SCROLL_KEYS.has(key) && !document.activeElement?.closest('input, select')) leave() }
    /** The scroll bar */
    const onPress = (event) => {
        const { target, clientX } = event
        // Most people click into a text without wanting to change it
        if (isInText(event)) {
            isPressed = event.button === 0
            leave()
        } else if (target.scrollHeight > target.clientHeight && clientX > target.getBoundingClientRect().left + target.clientLeft + target.clientWidth) leave()
    }
    function onRelease() {
        if (!isPressed) return
        isPressed = false
        leave()
    }
    /** Also with the keyboard, and where the text can only be read */
    function onMark() {
        const selection = document.getSelection()
        const is = Boolean(selection && !selection.isCollapsed && content.value?.contains(selection.anchorNode))
        if (is || isMarked) leave()
        isMarked = is
    }
    /** Before anything else hears of it: a click on the times in the text leads to a place. Not the second one of a double click. */
    const onClick = ({ target, detail }) => { if (detail < 2 && content.value?.contains(target)) hide() }
    // The button may be let go anywhere. The menu of the right button can swallow that.
    const RELEASES = ['pointerup', 'pointercancel', 'contextmenu']
    for (const name of RELEASES) window.addEventListener(name, onRelease, true)
    document.addEventListener('selectionchange', onMark)
    const EVENTS = [['wheel', leave], ['touchmove', leave], ['keydown', onKey], ['keydown', onType], ['input', onType], ['pointerdown', onPress]]
    watch(page, (element, before) => {
        for (const [name, listen] of EVENTS) {
            before?.removeEventListener(name, listen)
            element?.addEventListener(name, listen, { passive: true })
        }
        before?.removeEventListener('click', onClick, true)
        element?.addEventListener('click', onClick, true)
    }, { immediate: true })

    /** Somebody has chosen a place in the sound, or wants to be back there */
    function comeBack() {
        follows = true
        isPressed = isMarked = false
        scrolledAt = 0
        settled = null
        if (isShown.value) return
        isShown.value = true
        // A click on the times in the text takes it away and brings it back in the same moment, which no watcher notices
        nextTick(() => locate())
    }
    /** The sound has just been moved to a section. @param {number} index in getSections(), -1 if only its beginning is known */
    function choose(start, index = -1) {
        chosen.value = { start, index, at: playback.position.value }
        comeBack()
        // At the end of the sound there was no block, and the section may be the same as then
        nextTick(() => locate(true))
    }
    // Also with a key for media or on the headphones
    watch(playback.isPlaying, (is) => { if (is) comeBack() }, { flush: 'sync' })
    function goToNow() {
        typedAt = -Infinity
        comeBack()
        follow()
    }

    onScopeDispose(() => {
        observer.disconnect()
        sizes?.disconnect()
        clearTimeout(timer)
        clearTimeout(soon)
        paintNow(null)
        for (const name of RELEASES) window.removeEventListener(name, onRelease, true)
        document.removeEventListener('selectionchange', onMark)
        for (const [name, listen] of EVENTS) page.value?.removeEventListener(name, listen)
        page.value?.removeEventListener('click', onClick, true)
    })

    return { now, block, isAway, goToNow, comeBack, choose, leave, /** If something above the text has come or gone */ measure: () => placeBlock() }
}
