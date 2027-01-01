import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bringUp, lookNoMore } from '../../src/utils/bringUp.js'

/** jsdom knows no layout: a page of 600 px with 1000 px in it, and in there a text of 500 px, 4000 px long. The heading lies at 2000 px. */
let outer, inner, heading, arrives, isCalm
const box = (top, height) => ({ top, bottom: top + height, height })
beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = '<main style="overflow-y: auto"><div style="overflow-y: auto"><h3>Budget</h3></div></main>'
    ;[outer, inner, heading] = ['main', 'div', 'h3'].map(name => document.querySelector(name))
    arrives = isCalm = false
    window.innerHeight = 600
    window.matchMedia = () => ({ matches: isCalm })
    const make = (element, height, all, top) => {
        let at = 0
        Object.defineProperties(element, { scrollHeight: { value: all }, clientHeight: { value: height }, scrollTop: { get: () => at, set: (y) => { at = y } } })
        element.getBoundingClientRect = () => box(top(), height)
        element.scrollTo = vi.fn(({ top: to, behavior }) => { at = arrives || behavior === 'auto' ? to : at + (to - at) / 4 })
    }
    make(outer, 600, 1000, () => 0)
    make(inner, 500, 4000, () => 400 - outer.scrollTop)
    heading.getBoundingClientRect = () => box(400 - outer.scrollTop + 2000 - inner.scrollTop, 30)
})
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = '' })
const share = () => (heading.getBoundingClientRect().top - Math.max(0, inner.getBoundingClientRect().top)) / (Math.min(600, inner.getBoundingClientRect().bottom) - Math.max(0, inner.getBoundingClientRect().top))
const isInUpperPart = () => heading.getBoundingClientRect().top >= 0 && share() >= 0 && share() < .5

it('brings the place to the upper part, wherever it lies', () => {
    arrives = true
    bringUp(heading, .2)
    expect([isInUpperPart(), inner.scrollTo.mock.lastCall[0].behavior]).toEqual([true, 'smooth'])
})
it('if the browser has given up on the way, it is there in the end', () => {
    bringUp(heading, .2)
    expect(isInUpperPart()).toBe(false)
    vi.advanceTimersByTime(1600)
    expect(isInUpperPart()).toBe(true)
})
it.each(['wheel', 'pointerdown', 'keydown'])('whoever does something meanwhile is left alone: %s', (name) => {
    bringUp(heading, .2)
    vi.advanceTimersByTime(200)
    window.dispatchEvent(new Event(name))
    const at = inner.scrollTop
    vi.advanceTimersByTime(2000)
    expect(inner.scrollTop).toBe(at)
})
it('only the last place counts', () => {
    bringUp(heading, .2)
    vi.advanceTimersByTime(1000)
    bringUp(heading, .3)
    const calls = inner.scrollTo.mock.calls.length
    vi.advanceTimersByTime(600)
    expect(inner.scrollTo.mock.calls).toHaveLength(calls)
})
it('the sound has gone on to the next section meanwhile: nobody is pulled back', () => {
    bringUp(heading, .2)
    vi.advanceTimersByTime(800)
    lookNoMore()
    inner.scrollTop = 1500
    vi.advanceTimersByTime(2000)
    expect(inner.scrollTop).toBe(1500)
})
it('only the text moves as long as there is room for it: title and buttons above it stay in sight', () => {
    isCalm = true
    bringUp(heading, .2)
    expect([outer.scrollTop, outer.scrollTo.mock.calls.length, isInUpperPart()]).toEqual([0, 0, true])
})
it('… and if hardly anything of the text is in sight, the page around it moves as well', () => {
    isCalm = true
    window.innerHeight = 500 // 100 px of it
    bringUp(heading, .2)
    expect(outer.scrollTop).toBeGreaterThan(0)
    expect(heading.getBoundingClientRect().top).toBeLessThan(300)
})
it.each([['the last words of the text, which end below the edge', 3950], ['its first ones, above the edge', 10]])('… and if the text alone cannot bring it into sight: %s', (_, at) => {
    isCalm = true
    heading.getBoundingClientRect = () => box(400 - outer.scrollTop + at - inner.scrollTop, 30)
    if (at < 100) outer.scrollTop = 400 // it has 100 px above the window
    if (at < 100) inner.getBoundingClientRect = () => box(300 - outer.scrollTop, 500)
    if (at < 100) heading.getBoundingClientRect = () => box(300 - outer.scrollTop + at - inner.scrollTop, 30)
    bringUp(heading, .2)
    expect(heading.getBoundingClientRect().top).toBeGreaterThanOrEqual(0)
    expect(heading.getBoundingClientRect().top).toBeLessThan(570)
})
it('with little room as well, never below the line that stays at the top of the text, and the page above it stays', () => {
    isCalm = true
    window.innerHeight = 570 // 170 px of the text, as on a laptop with an open timeline
    inner.style.scrollPaddingTop = '44px'
    bringUp(heading, .2)
    expect([outer.scrollTop, heading.getBoundingClientRect().top >= 444, heading.getBoundingClientRect().top < 490]).toEqual([0, true, true])
})
it('at once, where something is put beside it right afterwards', () => {
    bringUp(heading, .4, { isAtOnce: true })
    expect([isInUpperPart(), inner.scrollTo.mock.calls.map(([{ behavior }]) => behavior)]).toEqual([true, ['auto']])
    vi.advanceTimersByTime(3000)
    expect(inner.scrollTo).toHaveBeenCalledOnce()
})
it('never below what sticks at the top', () => {
    isCalm = true
    outer.style.scrollPaddingTop = '100px'
    bringUp(heading, 0)
    expect(heading.getBoundingClientRect().top).toBeGreaterThanOrEqual(100)
})
it('without movement for whoever wants none', () => {
    isCalm = true
    bringUp(heading, .2)
    expect([isInUpperPart(), inner.scrollTo.mock.calls.map(([{ behavior }]) => behavior)]).toEqual([true, ['auto']])
})
it('what somebody presses again stays where it is: then only the text inside moves, or nothing', () => {
    arrives = true
    const button = outer.appendChild(document.createElement('button'))
    bringUp(heading, .2, { keeps: button })
    expect([outer.scrollTop, inner.scrollTop > 0]).toEqual([0, true])
})
