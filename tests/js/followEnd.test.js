import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useFollowEnd } from '../../src/composables/useFollowEnd.js'

let grow
let scope
let scroller
let content
let height
beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
        constructor(callback) { this.callback = callback }
        observe() { grow = (to) => { height = to; this.callback() } }
        disconnect() { grow = (to) => { height = to } }
    })
    scroller = document.body.appendChild(document.createElement('div'))
    content = scroller.appendChild(document.createElement('div'))
    content.innerHTML = '<input>'
    height = 500
    Object.defineProperty(scroller, 'clientHeight', { value: 500 })
    Object.defineProperty(scroller, 'scrollHeight', { get: () => height })
})
afterEach(() => { scope.stop(); scroller.remove(); vi.unstubAllGlobals() })

async function follow(isActive = ref(true), options = {}) {
    scope = effectScope()
    const result = scope.run(() => useFollowEnd({ getScroller: () => scroller, content: ref(content), isActive, ...options }))
    await nextTick()
    return result
}
const scrollTo = (top) => { scroller.scrollTop = top; scroller.dispatchEvent(new Event('scroll')) }

describe('follow the newest text', () => {
    it('scrolls along with growing text', async () => {
        const { isAway } = await follow()
        grow(1200)
        expect(scroller.scrollTop).toBe(1200)
        expect(isAway.value).toBe(false)
    })
    it('leaves someone alone who scrolled up, until they come back', async () => {
        const { isAway, jumpToEnd } = await follow()
        grow(1200)
        scrollTo(100)
        grow(1400)
        expect(scroller.scrollTop).toBe(100)
        expect(isAway.value).toBe(true)
        jumpToEnd()
        expect(scroller.scrollTop).toBe(1400)
        scrollTo(100)
        scrollTo(880) // close to the end again
        grow(1600)
        expect(scroller.scrollTop).toBe(1600)
    })
    it('in large letters, a small step up is enough, and a line that is new does not look like one', async () => {
        const { isAway } = await follow()
        grow(1200) // the scroll event comes later, and by then there is another line
        height = 1319
        scroller.dispatchEvent(new Event('scroll'))
        expect(isAway.value).toBe(false)
        grow(1319)
        expect(scroller.scrollTop).toBe(1319)
        scroller.scrollTop = 819
        scroller.dispatchEvent(new Event('scroll'))
        scrollTo(779) // one press of the arrow key
        grow(1400)
        expect(scroller.scrollTop).toBe(779)
        expect(isAway.value).toBe(true)
    })
    it('a text that has become shorter is at its end, nobody has scrolled up', async () => {
        const { isAway } = await follow()
        grow(1200)
        scrollTo(700)
        height = 1100
        scrollTo(600)
        expect(isAway.value).toBe(false)
        grow(1300)
        expect(scroller.scrollTop).toBe(1300)
    })
    it('does not move the text away from under the mouse while someone is about to click a name in it', async () => {
        let isPointed = true
        await follow(undefined, { isPointedAt: () => isPointed })
        grow(1200)
        expect(scroller.scrollTop).toBe(0)
        isPointed = false
        grow(1300)
        expect(scroller.scrollTop).toBe(1300)
    })
    it('does not move the text while someone edits it', async () => {
        const { jumpToEnd } = await follow()
        content.querySelector('input').focus()
        grow(1200)
        expect(scroller.scrollTop).toBe(0)
        jumpToEnd()
        grow(1300)
        expect(scroller.scrollTop).toBe(1300)
    })
    it('stays still after the recording', async () => {
        const isActive = ref(true)
        await follow(isActive)
        isActive.value = false
        await nextTick()
        grow(1200)
        expect(scroller.scrollTop).toBe(0)
    })
})
