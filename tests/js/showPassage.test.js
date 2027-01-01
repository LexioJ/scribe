import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text, getLanguage: () => 'de' }))

import { clearMark, findRange, highlightPassage, markElement, markSection } from '../../src/utils/showPassage.js'

const HTML = `<p id="a"><strong>Anna</strong> <em>(00:01:00 - 00:01:10)</em></p><p>Guten Morgen. Wir <strong>beschließen</strong>, das Fest findet im Stadtpark statt.</p><p>Und zwar im Juli.</p>
<p id="b"><strong>Eva</strong> <em>(00:01:20 - 00:01:30)</em></p><p>Paul bestellt das Zelt.</p>`
let text, highlights
/** What is marked, as somebody reads it */
const marked = () => [...highlights.get('scribe-marker')?.ranges ?? []].map(String)
const heading = id => text.querySelector(`#${id}`)
const press = (key, options = {}) => text.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }))
const click = (detail = 1) => text.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
const settle = () => new Promise(resolve => setTimeout(resolve))

beforeEach(() => {
    highlights = new Map()
    vi.stubGlobal('CSS', { highlights })
    vi.stubGlobal('Highlight', class { constructor(...ranges) { this.ranges = ranges } })
    text = document.body.appendChild(document.createElement('div'))
    text.innerHTML = HTML
})
afterEach(() => {
    clearMark()
    text.remove()
    vi.unstubAllGlobals()
})

describe('what is marked', () => {
    it('a section: name, time and everything that was said there, and nothing of the next one', () => {
        markSection(heading('a'))
        expect(marked()).toEqual(['Anna (00:01:00 - 00:01:10)', 'Guten Morgen. Wir beschließen, das Fest findet im Stadtpark statt.', 'Und zwar im Juli.'])
        markSection(heading('b'))
        expect(marked()).toEqual(['Eva (00:01:20 - 00:01:30)', 'Paul bestellt das Zelt.'])
    })

    it('a heading that divides the transcript was said by nobody', () => {
        heading('b').insertAdjacentHTML('beforebegin', '<h3>Budget</h3><h4>Zelt</h4>')
        markSection(heading('a'))
        expect(marked()).toEqual(['Anna (00:01:00 - 00:01:10)', 'Guten Morgen. Wir beschließen, das Fest findet im Stadtpark statt.', 'Und zwar im Juli.'])
    })

    it('sentences are found across paragraphs and words in bold, whatever spaces stand between', () => {
        const paragraphs = [...text.querySelectorAll('p')].slice(1, 3)
        expect(String(findRange('Wir beschließen, das Fest findet im Stadtpark statt. Und zwar', paragraphs))).toBe('Wir beschließen, das Fest findet im Stadtpark statt.Und zwar')
        expect(findRange('Das hat niemand gesagt.', paragraphs)).toBeNull()
        expect(findRange('  ', paragraphs)).toBeNull()
    })

    it('with a sound, the sentence is not yellow: it stands in the block in a stronger blue, or not at all', () => {
        const section = { start: 60, end: 70, text: 'Guten Morgen. Wir beschließen, das Fest findet im Stadtpark statt. Und zwar im Juli.' }
        const names = () => ['scribe-marker', 'scribe-said'].map(name => [...highlights.get(name)?.ranges ?? []].map(String).join().replace(/\s/g, ''))
        const say = look => highlightPassage(heading('a'), { text: 'Das Fest ist im Stadtpark', at: 60 }, section, { look })
        const quote = say('said')
        expect(names()).toEqual(['', quote.replace(/\s/g, '')])
        expect(say('none')).toBe(quote)
        expect(names()).toEqual(['', ''])
        say('said')
        window.dispatchEvent(new MouseEvent('click', { detail: 1 }))
        expect(names()).toEqual(['', ''])
    })
    it('for an entry it is what was said about it, otherwise the whole section', () => {
        const section = { start: 60, end: 70, text: 'Guten Morgen. Wir beschließen, das Fest findet im Stadtpark statt. Und zwar im Juli.' }
        const quote = highlightPassage(heading('a'), { text: 'Das Fest ist im Stadtpark', at: 60 }, section)
        expect(quote).toContain('Stadtpark')
        expect(marked()).toHaveLength(1)
        expect(marked()[0].replace(/\s/g, '')).toBe(quote.replace(/\s/g, ''))
        highlightPassage(heading('a'), { text: 'Fest', at: 60 }, { ...section, text: 'So steht es nicht da.' })
        expect(marked()).toHaveLength(3)
    })

    it('the badge of somebody with an account stays as it is: the mark ran through its picture', () => {
        text.innerHTML = HTML.replace('<strong>Anna</strong>', '<span class="mention"><span class="mention"><i>A</i> Anna</span></span>').replace('das Fest', 'liebe <span class="mention">Eva</span>, das Fest')
        markSection(heading('a'))
        expect(marked()).toEqual([' (00:01:00 - 00:01:10)', 'Guten Morgen. Wir beschließen, liebe ', ', das Fest findet im Stadtpark statt.', 'Und zwar im Juli.'])
        // Only what is marked is cut, not the document
        expect(text.querySelectorAll('.mention')).toHaveLength(3)
    })

    it('nothing is written into the document', () => {
        markSection(heading('a'))
        expect(text.innerHTML).toBe(HTML)
    })
})

describe('how long', () => {
    beforeEach(() => markSection(heading('a')))

    it('there is no time after which it goes: people look for the place first, and then they read', () => {
        vi.useFakeTimers()
        markSection(heading('a'))
        vi.advanceTimersByTime(10 * 60_000)
        vi.useRealTimers()
        expect(marked()).toHaveLength(3)
    })

    it.each(['ArrowDown', 'PageDown', 'End', 'Tab', 'Shift', 'Meta'])('whoever only looks around keeps it: %s', (key) => {
        press(key)
        expect(marked()).toHaveLength(3)
    })

    it('copying and zooming are no change either', () => {
        press('c', { metaKey: true })
        press('+', { ctrlKey: true })
        text.dispatchEvent(new Event('scroll', { bubbles: true }))
        expect(marked()).toHaveLength(3)
    })

    it.each(['a', 'Escape', 'Enter', 'Backspace'])('it goes with the next key that does something: %s', (key) => {
        press(key)
        expect(marked()).toEqual([])
    })

    it('with the next click, but not with the second one of a double click', () => {
        click(2)
        expect(marked()).toHaveLength(3)
        click()
        expect(marked()).toEqual([])
    })

    it('and with whatever else types, for example a phone', () => {
        text.dispatchEvent(new Event('beforeinput', { bubbles: true }))
        expect(marked()).toEqual([])
    })

    it('while a form is open for it, neither keys nor clicks take it away', () => {
        markSection(heading('a'), { isHeld: true })
        press('a')
        click()
        expect(marked()).toHaveLength(3)
        clearMark()
        expect(marked()).toEqual([])
    })
})

describe('when the text changes meanwhile', () => {
    it('a section that goes on growing is marked up to its end', async () => {
        markSection(heading('b'))
        heading('b').nextElementSibling.firstChild.data = 'Paul bestellt das Zelt. Bis Freitag.'
        heading('b').nextElementSibling.insertAdjacentHTML('afterend', '<p>Noch etwas.</p>')
        await settle()
        expect(marked()).toEqual(['Eva (00:01:20 - 00:01:30)', 'Paul bestellt das Zelt. Bis Freitag.', 'Noch etwas.'])
    })

    it('a sentence stays marked when the page draws it anew, and is not marked any more when somebody has changed it', async () => {
        highlightPassage(heading('b'), { text: 'Paul bestellt das Zelt', at: 80 }, { start: 80, end: 90, text: 'Paul bestellt das Zelt.' })
        const paragraph = heading('b').nextElementSibling
        paragraph.innerHTML = 'Ja. <strong>Paul</strong> bestellt das Zelt.'
        await settle()
        expect(marked()).toEqual(['Paul bestellt das Zelt.'])
        paragraph.textContent = 'Eva bestellt das Zelt.'
        await settle()
        expect(marked()).toEqual([])
    })

    it('nothing is left of it once the section is gone', async () => {
        markSection(heading('b'))
        heading('b').remove()
        await settle()
        expect(marked()).toEqual([])
    })
})

describe('without the Highlight API (Firefox before 140), and for fields', () => {
    let animations
    beforeEach(() => {
        vi.stubGlobal('CSS', {})
        animations = []
        Element.prototype.animate = function(frames, options) {
            const animation = { element: this, frames, options, cancel: vi.fn() }
            animations.push(animation)
            return animation
        }
    })
    afterEach(() => { delete Element.prototype.animate })

    it('whole paragraphs have the same color, just as long', () => {
        markSection(heading('a'))
        // The times are grey otherwise, and hard to read on the mark
        expect(animations.map(({ element }) => element.textContent)).toEqual(['Anna (00:01:00 - 00:01:10)', '(00:01:00 - 00:01:10)', 'Guten Morgen. Wir beschließen, das Fest findet im Stadtpark statt.', 'Und zwar im Juli.'])
        expect(animations[0]).toMatchObject({ options: { fill: 'forwards' }, frames: [{ backgroundColor: 'var(--scribe-marker)' }, { backgroundColor: 'var(--scribe-marker)' }] })
        expect(text.innerHTML).toBe(HTML)
        press('ArrowDown')
        expect(animations.some(({ cancel }) => cancel.mock.calls.length)).toBe(false)
        press('a')
        expect(animations.every(({ cancel }) => cancel.mock.calls.length === 1)).toBe(true)
    })

    it('of an entry only the paragraphs with its sentences', () => {
        highlightPassage(heading('a'), { text: 'im Juli', at: 60 }, { start: 60, end: 70, text: 'Und zwar im Juli.' })
        expect(animations.map(({ element }) => element.textContent)).toEqual(['Und zwar im Juli.'])
    })

    it('a field with a line that has to be checked, also with the Highlight API', () => {
        vi.stubGlobal('CSS', { highlights })
        const field = text.appendChild(document.createElement('textarea'))
        markElement(field)
        expect(animations.map(({ element }) => element)).toEqual([field])
    })

    it('and a browser that can do neither just goes there', () => {
        delete Element.prototype.animate
        expect(() => markSection(heading('a'))).not.toThrow()
    })
})
