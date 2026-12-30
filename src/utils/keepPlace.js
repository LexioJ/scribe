/** So long after the last movement of the mouse somebody may be about to press something … */
const ABOUT_TO_PRESS_MS = 2500
/** … and so long if it rests on a button already */
const ON_BUTTON_MS = 10_000

/** The nearest part of the page around an element that scrolls */
export function scrollerOf(element) {
    let parent = element.parentElement
    while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) parent = parent.parentElement
    return parent
}

/**
 * Others and the AI add and remove entries at any time. Whatever somebody is working with stays in its place meanwhile:
 * the open form, or without one what the mouse is moving to. Otherwise the next click hits something else, in a test with
 * two people eight times in ten minutes. Where scrolling is not enough, empty space fills the gap until they are done.
 * And the second click of a double click presses nothing that has only just moved there.
 *
 * Whatever scrolls needs elements at its beginning and its end that are `--gap-top` and `--gap-bottom` high. Not padding:
 * that cannot shrink, so a large gap would push everything below out of sight.
 *
 * @param {HTMLElement} root the tab
 * @returns {() => void} stops it
 */
export function keepPlace(root) {
    let held = null // the form or whatever is under the mouse
    let scroller = null // the part that scrolls around it, or whose empty space is still there
    let place = 0 // where it stands in there …
    let scrolled = 0 // … and how far that has scrolled
    let mouse = null // where it is, as long as somebody may be about to press something
    let hovered = null
    let timer = null
    let pressed = null
    const gaps = { top: 0, bottom: 0 }
    let pushed = 0 // how far a list has scrolled that was at its beginning, only because of the mouse

    const placeOf = (element) => element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    const findEnd = () => scroller.scrollHeight - scroller.clientHeight

    function setGap(name, size) {
        gaps[name] = size
        size ? scroller.style.setProperty(`--gap-${name}`, `${size}px`) : scroller.style.removeProperty(`--gap-${name}`)
    }

    function findForm() {
        const forms = [...root.querySelectorAll('form')].filter(form => form.checkVisibility?.() ?? true)
        return forms.find(form => form.contains(document.activeElement)) ?? forms.at(-1)
    }

    function findHovered() {
        const found = mouse && document.elementFromPoint(mouse.clientX, mouse.clientY)?.closest('li, .note, button, a')
        // The bars at the top and the bottom do not scroll
        return found && root.contains(found) && !found.closest('header, footer') ? found : null
    }

    /** Take away the empty space at the end as far as nobody sees that */
    function dissolve() {
        const seen = scroller.scrollTop ? scroller.scrollTop + scroller.clientHeight - (scroller.scrollHeight - gaps.bottom) : 0
        if (seen < gaps.bottom) setGap('bottom', Math.max(0, seen))
        if (!gaps.bottom) scroller = null
    }

    /** @param {boolean} isQuiet nobody has done anything, so nothing may jump */
    function release(isQuiet) {
        if (scroller) {
            setGap('top', 0)
            // What is new above must not stay out of sight
            if (pushed && scroller.scrollTop === pushed) scroller.scrollTop = 0
            scroller.style.overflowAnchor = ''
            if (!isQuiet) setGap('bottom', 0)
            dissolve()
        }
        held = null
        pushed = 0
    }

    function choose() {
        const wasForm = held?.matches('form')
        if (!hovered?.isConnected) hovered = findHovered() // Something else has moved there
        const wanted = findForm() ?? hovered
        const around = wanted && scrollerOf(wanted)
        if (!around) {
            if (held) release(!wasForm)
            else if (scroller) dissolve()
            return
        }
        if (scroller && (around !== scroller || (wasForm && wanted !== held))) release(false)
        held = wanted
        scroller = around
        scroller.style.overflowAnchor = 'none' // The browser tries something similar, but not at the beginning of a list
        place = placeOf(held)
        scrolled = scroller.scrollTop
    }

    /** Runs after every change, before the browser paints it */
    function adjust() {
        if (held?.isConnected) {
            // A list that has become shorter has scrolled back by itself
            const isCut = scroller.scrollTop < scrolled && scroller.scrollTop >= findEnd() - 1
            const from = isCut ? scrolled : scroller.scrollTop
            let shift = placeOf(held) - place
            const spare = Math.min(Math.max(shift, 0), gaps.top)
            if (spare) setGap('top', gaps.top - spare)
            shift -= spare
            const wanted = from + shift
            if (Math.abs(wanted - scroller.scrollTop) >= 1) {
                if (wanted < 0) setGap('top', gaps.top - wanted)
                if (wanted > findEnd()) {
                    // A short list does not tell how much is missing: first too much, then exactly
                    setGap('bottom', gaps.bottom + scroller.clientHeight + wanted)
                    setGap('bottom', gaps.bottom - (findEnd() - wanted))
                }
                if (held === hovered && scroller.scrollTop === pushed) pushed = Math.max(0, wanted)
                scroller.scrollTop = Math.max(0, wanted)
            }
        }
        choose()
    }

    function aim({ pointerType, clientX, clientY }) {
        if (pointerType && pointerType !== 'mouse') return
        mouse = { clientX, clientY }
        hovered = findHovered()
        choose()
        clearTimeout(timer)
        timer = setTimeout(leave, hovered?.matches('button, a') ? ON_BUTTON_MS : ABOUT_TO_PRESS_MS)
    }

    function leave() {
        clearTimeout(timer)
        mouse = hovered = null
        choose()
    }

    function press(event) {
        const target = event.target.closest('button, a') ?? event.target
        if (event.detail > 1 && target !== pressed) {
            event.stopPropagation()
            event.preventDefault()
            return
        }
        pressed = target
        if (event.detail) aim(event) // otherwise it was the keyboard
    }

    function onScroll({ target }) {
        if (target !== scroller) return
        if (held) scrolled = scroller.scrollTop
        else dissolve()
    }

    const changes = new MutationObserver(adjust)
    changes.observe(root, { childList: true, subtree: true, characterData: true })
    // Another width breaks the lines anew. That is nobody else's doing.
    const size = window.ResizeObserver && new ResizeObserver(() => { if (held?.isConnected) place = placeOf(held) })
    size?.observe(root)
    root.addEventListener('pointermove', aim, { passive: true })
    root.addEventListener('pointerleave', leave)
    root.addEventListener('focusin', choose)
    root.addEventListener('click', press, true)
    root.addEventListener('scroll', onScroll, true)

    return function stop() {
        changes.disconnect()
        size?.disconnect()
        root.removeEventListener('pointermove', aim)
        root.removeEventListener('pointerleave', leave)
        root.removeEventListener('focusin', choose)
        root.removeEventListener('click', press, true)
        root.removeEventListener('scroll', onScroll, true)
        clearTimeout(timer)
        release(false)
    }
}
