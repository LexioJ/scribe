import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepPlace } from '../../src/talk/keepPlace.js'

const VIEW = 300 // height of what can be seen of the list
const ROW = 50
let root
let scroller
let stop
const gap = (name) => Number.parseFloat(scroller.style.getPropertyValue(`--gap-${name}`)) || 0
/** The page of this test: rows of the same height below each other, a form is four times as high */
const heightOf = (row) => row.matches('form') ? 4 * ROW : ROW
const contentHeight = () => gap('top') + [...scroller.children].reduce((sum, row) => sum + heightOf(row), 0) + gap('bottom')
const topOf = (row) => {
    let top = gap('top') - scroller.scrollTop
    for (let other = row.previousElementSibling; other; other = other.previousElementSibling) top += heightOf(other)
    return top
}
const row = (name) => Object.assign(document.createElement('li'), { id: name, textContent: name })
const add = (name, before = null) => { scroller.insertBefore(row(name), before && document.getElementById(before)); return settle() }
const remove = (name) => { document.getElementById(name).remove(); return settle() }
/** A MutationObserver tells it before the browser paints */
const settle = () => new Promise(resolve => setTimeout(resolve))
const openForm = async (before) => {
    const form = Object.assign(document.createElement('form'), { id: 'form' })
    form.append(document.createElement('textarea'))
    scroller.insertBefore(form, before ? document.getElementById(before) : null)
    form.firstChild.focus()
    await settle()
    return form
}
const point = async (name) => {
    document.elementFromPoint = () => document.getElementById(name)
    root.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 10, clientY: 10, bubbles: true }))
    await settle()
}

beforeEach(() => {
    root = document.body.appendChild(document.createElement('section'))
    scroller = root.appendChild(document.createElement('div'))
    scroller.style.overflowY = 'auto'
    let scrollTop = 0
    Object.defineProperties(scroller, {
        clientHeight: { get: () => VIEW },
        scrollHeight: { get: () => Math.max(VIEW, contentHeight()) },
        scrollTop: { get: () => Math.min(scrollTop, scroller.scrollHeight - VIEW), set: (value) => { scrollTop = Math.max(0, Math.min(value, scroller.scrollHeight - VIEW)) } },
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function() { return { top: this === scroller || this === root ? 0 : topOf(this.closest('li, form')) } })
    for (const name of ['a', 'b', 'c', 'd']) scroller.append(row(name))
    document.elementFromPoint = () => null
    stop = keepPlace(root)
})
afterEach(() => {
    stop()
    root.remove()
    vi.restoreAllMocks()
    vi.useRealTimers()
    delete document.elementFromPoint
})

describe('an open form', () => {
    it('stays where it is when something is added above it, although there was nothing to scroll', async () => {
        const form = await openForm('c')
        expect(topOf(form)).toBe(100)
        await add('new', 'a')
        await add('another', 'b')
        expect(topOf(form)).toBe(100)
    })

    it('… and when something above it is removed', async () => {
        const form = await openForm('c')
        await remove('a')
        expect(topOf(form)).toBe(100)
        // Something new takes that place, and nothing moves either
        await add('new', 'b')
        expect(topOf(form)).toBe(100)
        expect(gap('top')).toBe(0)
    })

    it('does not mind what comes below it, or where somebody has scrolled to', async () => {
        const form = await openForm('c')
        await add('new')
        expect(topOf(form)).toBe(100)
        scroller.scrollTop = 60
        const place = topOf(form)
        await add('another', 'a')
        expect(topOf(form)).toBe(place)
    })

    it('leaves nothing behind when it is closed', async () => {
        const form = await openForm('c')
        await remove('a')
        await add('new', 'b')
        await add('another', 'b')
        form.remove()
        await settle()
        expect([gap('top'), gap('bottom')]).toEqual([0, 0])
        expect(scroller.style.overflowAnchor).toBe('')
    })

    it('… also if the mouse is on something else by then', async () => {
        const form = await openForm('c')
        await remove('a')
        expect(gap('top')).toBe(50)
        document.elementFromPoint = () => document.getElementById('d')
        root.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true }))
        form.remove()
        await settle()
        expect([gap('top'), gap('bottom')]).toEqual([0, 0])
        // And now that is what stays in its place
        await add('new', 'b')
        expect(topOf(document.getElementById('d'))).toBe(100)
    })

    it('also counts while somebody chooses a person in a window of its own', async () => {
        const form = await openForm('c')
        const other = document.body.appendChild(document.createElement('input'))
        other.focus()
        await add('new', 'a')
        expect(topOf(form)).toBe(100)
        other.remove()
    })
})

describe('without a form', () => {
    it('what the mouse is moving to stays under it', async () => {
        await point('c')
        await remove('a')
        expect(topOf(document.getElementById('c'))).toBe(100)
        await point('b')
        await add('new', 'b')
        expect(topOf(document.getElementById('b'))).toBe(50)
    })

    it('but not for long: what is new must not stay out of sight', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        const wait = (ms) => vi.advanceTimersByTimeAsync(ms)
        document.elementFromPoint = () => document.getElementById('c')
        root.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true }))
        scroller.insertBefore(row('new'), scroller.firstChild)
        await wait(10)
        expect(topOf(document.getElementById('c'))).toBe(100)
        await wait(4000)
        expect(scroller.scrollTop).toBe(0)
        expect(gap('bottom')).toBe(0)
        expect(topOf(document.getElementById('new'))).toBe(0)
    })

    /** As in a real page: whatever is at this height now */
    const pointAt = async (y) => {
        document.elementFromPoint = () => [...scroller.children].find(row => topOf(row) <= y && y < topOf(row) + heightOf(row)) ?? null
        root.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', clientX: 10, clientY: y, bubbles: true }))
        await settle()
    }

    it('… and so does what takes its place after a click: people go through a list without moving the mouse', async () => {
        await pointAt(75)
        await remove('b')
        expect(topOf(document.getElementById('c'))).toBe(50)
        await add('new', 'a')
        expect(topOf(document.getElementById('c'))).toBe(50)
    })

    it('on a button they may think a little longer', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        document.getElementById('c').append(document.createElement('button'))
        document.elementFromPoint = () => scroller.querySelector('button')
        root.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true }))
        await vi.advanceTimersByTimeAsync(8000)
        scroller.insertBefore(row('new'), scroller.firstChild)
        await vi.advanceTimersByTimeAsync(10)
        expect(topOf(document.getElementById('c'))).toBe(100)
        await vi.advanceTimersByTimeAsync(4000)
        expect(topOf(document.getElementById('c'))).toBe(150)
    })

    it('at the end of a long list nothing jumps when somebody has made up their mind either', async () => {
        for (const name of ['e', 'f', 'g', 'h']) scroller.append(row(name)) // 400 in 300
        scroller.scrollTop = 100
        await point('g')
        expect(topOf(document.getElementById('g'))).toBe(200)
        await remove('a')
        await remove('h')
        expect(topOf(document.getElementById('g'))).toBe(200)
        root.dispatchEvent(new PointerEvent('pointerleave'))
        expect(topOf(document.getElementById('g'))).toBe(200)
        // The empty space at the end goes as soon as nobody sees it any more, or when something new needs it
        await add('new')
        expect(topOf(document.getElementById('g'))).toBe(200)
        expect(gap('bottom')).toBeLessThan(50)
        scroller.scrollTop = 0
        scroller.dispatchEvent(new Event('scroll'))
        expect(gap('bottom')).toBe(0)
    })

    it('leaves the bars at the top and the bottom alone: they have their place, and an empty space would push them out of sight', async () => {
        const bar = scroller.appendChild(document.createElement('footer'))
        bar.append(row('button'))
        await settle()
        await point('button')
        expect(scroller.style.overflowAnchor).toBe('')
    })

    it('nothing is held if nobody is there, or if they use a finger', async () => {
        await add('new', 'a')
        expect(topOf(document.getElementById('c'))).toBe(150)
        document.elementFromPoint = () => document.getElementById('c')
        root.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', bubbles: true }))
        await add('another', 'a')
        expect(topOf(document.getElementById('c'))).toBe(200)
        expect(scroller.scrollTop).toBe(0)
    })
})

describe('a double click', () => {
    const click = (target, detail) => target.dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }))
    let pressed
    beforeEach(() => {
        pressed = []
        for (const name of ['b', 'c']) {
            const button = document.getElementById(name).appendChild(document.createElement('button'))
            button.addEventListener('click', () => pressed.push(name))
        }
    })
    const button = (name) => document.getElementById(name).querySelector('button')

    it('presses only once what is there, not what has moved there meanwhile', async () => {
        click(button('b'), 1)
        await remove('b')
        click(button('c'), 2)
        expect(pressed).toEqual(['b'])
        // A click of its own counts
        click(button('c'), 1)
        expect(pressed).toEqual(['b', 'c'])
    })

    it('is nothing special where nothing has moved', () => {
        click(button('b'), 1)
        click(button('b'), 2)
        expect(pressed).toEqual(['b', 'b'])
    })
})

it('ends with the tab', async () => {
    const form = await openForm('c')
    stop()
    await add('new', 'a')
    expect(topOf(form)).toBe(150)
})
