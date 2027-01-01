import { scrollerOf } from './keepPlace.js'

/** Longer than any browser takes to scroll */
const LONGEST_MS = 1500
/** Further away than this it has not arrived */
const NEAR_PX = 40
/** So much of the text in sight is enough: then only the text moves, and title, buttons and player above it stay where they are */
const ENOUGH_PX = 110
/** … if the place itself is in sight, with a line or two of what was said there */
const ROOM_PX = 80
const TOUCHES = ['wheel', 'touchmove', 'pointerdown', 'keydown']
const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
let ending = null
/** How much of it is covered at its beginning: the player sticks there, and the search. See `scroll-padding` in App.vue. */
export const coverOf = scroller => parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0
/** The sound leads on by itself now */
export const lookNoMore = () => ending?.()

/**
 * A place somebody has chosen comes to the upper part of what scrolls, so that what follows is in sight as well. The user found one
 * at the very bottom edge: the browser gives up a calm movement as soon as something else moves on the page. So it is looked once
 * whether it has arrived, unless somebody has touched anything meanwhile.
 *
 * @param {HTMLElement} element
 * @param {number} share where it shall stand, from 0 at the top to 1
 * @param {object} options
 * @param {boolean} options.isAtOnce something is put beside it right afterwards
 * @param {HTMLElement|null} options.keeps what stays where it is, because somebody is about to press it again
 */
export function bringUp(element, share, { isAtOnce = false, keeps = null } = {}) {
    ending?.()
    const scrollers = []
    for (let scroller = scrollerOf(element); scroller; scroller = scrollerOf(scroller)) if (scroller.scrollHeight > scroller.clientHeight + 1 && !(keeps && scroller.contains(keeps))) scrollers.push(scroller)
    if (!scrollers.length) return
    /** Where everything has to scroll to, from the inside out: each moves what lies in it */
    function measure() {
        let y = element.getBoundingClientRect().top
        let hasRoom = false
        return scrollers.map((scroller) => {
            if (hasRoom) return { scroller, top: scroller.scrollTop }
            const box = scroller.getBoundingClientRect()
            const high = Math.max(0, box.top) + coverOf(scroller)
            const height = Math.min(window.innerHeight, box.bottom) - high
            const wanted = high + height * share
            const top = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, scroller.scrollTop + y - wanted))
            y -= top - scroller.scrollTop
            // The end of the text cannot come up any further, and with an open timeline it may lie below the edge of the window
            hasRoom = height >= ENOUGH_PX && y >= high - NEAR_PX && y <= high + height - ROOM_PX
            return { scroller, top }
        })
    }
    const go = behavior => measure().forEach(({ scroller, top }) => { if (Math.abs(top - scroller.scrollTop) > 1) scroller.scrollTo({ top, behavior }) })
    const isJump = isAtOnce || isCalm()
    go(isJump ? 'auto' : 'smooth')
    if (isJump) return

    const stop = () => {
        clearTimeout(timer)
        for (const name of TOUCHES) window.removeEventListener(name, stop, true)
        ending = null
    }
    const timer = setTimeout(() => {
        stop()
        if (element.isConnected && measure().some(({ scroller, top }) => Math.abs(top - scroller.scrollTop) > NEAR_PX)) go('auto')
    }, LONGEST_MS)
    ending = stop
    // The click that has led here is over by then
    setTimeout(() => { if (ending === stop) for (const name of TOUCHES) window.addEventListener(name, stop, { capture: true, passive: true }) })
}
