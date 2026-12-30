import { afterEach, beforeEach, expect, it } from 'vitest'
import { focusOn } from '../../src/utils/focus.js'

let scrolled
beforeEach(() => {
    scrolled = []
    Element.prototype.scrollIntoView = function (options) { scrolled.push([this.className || this.tagName, options.block]) }
    document.body.innerHTML = '<div class="note"><p>Eight euros</p><button>Accept</button></div>'
})
afterEach(() => { delete Element.prototype.scrollIntoView })
const act = type => document.body.dispatchEvent(new Event(type, { bubbles: true }))

it('whoever works without a mouse sees what has the focus, with the entry it belongs to', () => {
    act('keydown')
    focusOn(document.querySelector('button'))
    expect(document.activeElement.textContent).toBe('Accept')
    expect(scrolled).toEqual([['note', 'nearest'], ['BUTTON', 'nearest']])
})
it('with the mouse nothing moves, until a key is pressed again', () => {
    act('pointerdown')
    focusOn(document.querySelector('button'))
    expect(document.activeElement.textContent).toBe('Accept')
    expect(scrolled).toEqual([])
    act('keydown')
    focusOn(document.querySelector('button'))
    expect(scrolled).toHaveLength(2)
})
it('nothing to focus does no harm', () => expect(() => focusOn(undefined)).not.toThrow())
