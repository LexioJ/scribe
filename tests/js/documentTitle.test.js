import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'
import { useDocumentTitle } from '../../src/composables/useDocumentTitle.js'
import { fullTitle, readTitle, saysTheSame, selectBelow, wouldReachTitle } from '../../src/utils/documentTitle.js'
import { findHits } from '../../src/utils/findInText.js'
import { createFakeTiptap } from './fakeTiptap.js'

const docOf = (html) => {
    const editor = createFakeTiptap()
    editor.commands.setContent(html)
    return editor.state.doc
}
const DAY = '<p><em>Scribe - 14.12.2026, 08:30:37 – 09:15:02 · Der Videocall fehlt</em></p><hr>'

describe('which heading is the title', () => {
    it('the first one, if it is the largest', () => {
        expect(readTitle(docOf(`<h1>Sommerfest</h1>${DAY}<h1>Sommerfest</h1>`))).toEqual({ title: 'Sommerfest', end: 12 })
    })
    it.each([
        ['a tidied dictation has none', '<h2>Offene Punkte</h2><p>x</p>'],
        ['somebody has written something above it', '<p>Entwurf</p><h1>Sommerfest</h1><p>x</p>'],
        ['somebody has taken it away', `${DAY}<p>x</p>`],
    ])('%s', (name, html) => expect(readTitle(docOf(html))).toBe(null))
    it('none, if nothing else is there: the cursor needs a place', () => {
        const { firstChild } = docOf('<h1>Sommerfest</h1>')
        expect(readTitle({ childCount: 1, child: () => firstChild })).toBe(null)
    })
})

describe('whether the field says the same', () => {
    it.each([
        ['Sommerfest', 'Sommerfest', true],
        ['Fest: Planung 11:00', 'Fest- Planung 11-00', true], // the name of the file
        ['Sommerfest', 'Sommerfest (2)', true], // there was one of that name
        ['Fest: Planung', 'Fest- Planung (2)', true],
        ['Sommerfest (2)', 'Sommerfest', false], // the field says less
        ['Fest- Planung', 'Fest: Planung', false],
        ['Fest: Planung', 'Fest: Planung (2)', true], // see fullTitle()
        ['Sommerfest', 'Winterfest', false],
        ['Sommerfest', 'sommerfest', false],
        ['Bericht', 'Bericht (2024)', false], // a year is no number of a file
        [`${'Planung '.repeat(24)}ohne Budget`, 'Planung '.repeat(24).slice(0, 180), false], // the end would stand nowhere
        ['Sommerfest.', 'Sommerfest', true],
        ['', '', false],
    ])('“%s” in the text, “%s” above it: %s', (written, shown, is) => expect(saysTheSame(written, shown)).toBe(is))
})

describe('the field has the signs a file name cannot have', () => {
    it.each([
        ['Was kostet das?', 'Was kostet das-', 'Was kostet das?'],
        ['Budget <5000', 'Budget -5000', 'Budget <5000'],
        ['Budget >5000', 'Budget -5000', 'Budget >5000'],
        ['Fest: Planung 11:00', 'Fest- Planung 11-00', 'Fest: Planung 11:00'],
        ['Ja/Nein', 'Ja-Nein', 'Ja/Nein'],
        ['Das "Fest"', 'Das -Fest-', 'Das "Fest"'],
        ['Fest: Planung', 'Fest- Planung (2)', 'Fest: Planung (2)'], // two files, and the number tells them apart
        ['Sommerfest', 'Sommerfest', 'Sommerfest'],
        ['Sommerfest', 'Sommerfest (2)', 'Sommerfest (2)'],
        ['Sommerfest', 'Winterfest', 'Winterfest'], // renamed in Files
        ['Was kostet das?', 'Was kostet das Fest', 'Was kostet das Fest'],
        ['Bericht: neu', 'Bericht- neu (2024)', 'Bericht- neu (2024)'], // a year is no number of a file
        [`${'Plan: '.repeat(40)}Ende`, 'Plan- '.repeat(30).trim(), 'Plan- '.repeat(30).trim()], // the name was cut: both are shown
        [undefined, 'Brief', 'Brief'], // a tidied dictation
        ['', 'Brief', 'Brief'],
        ['Was kostet das?', 'Was kostet das-\u00a0(2)', 'Was kostet das? (2)'], // a space that does not break
    ])('“%s” in the document, “%s” as a file: “%s”', (written, name, wanted) => {
        const shown = fullTitle(written, name)
        expect(shown).toBe(wanted)
        // Opened once more it stays, and the document says the same as before
        expect(fullTitle(written, shown)).toBe(shown)
        expect(saysTheSame(written ?? '', shown)).toBe(saysTheSame(written ?? '', name))
    })
})

describe('the cursor stays out of what nobody sees', () => {
    const END = 12
    /** As in ProseMirror: the static functions of a selection are those of its class */
    class Selection {
        constructor(anchor, head = anchor) { Object.assign(this, { anchor, head, from: Math.min(anchor, head), to: Math.max(anchor, head), empty: anchor === head }) }
        static near(pos) { return new Text(pos + 1) }
        static findFrom(pos, direction, isText) { return isText ? new Text(pos + 1) : null }
    }
    class Text extends Selection { static between(anchor, head) { return new Text(anchor, head) } }
    const doc = { resolve: pos => pos }
    const below = (selection) => { const found = selectBelow({ doc, selection }, END); return found && [found.anchor, found.head] }
    it.each([
        ['in the text: nothing to do', new Text(20), null],
        ['at its beginning', new Text(13), null],
        ['arrow up, or the first cursor of a document', new Text(3), [13, 13]],
        ['⌘A', new Selection(0, 500), [13, 500]],
        ['marked upwards, beyond the beginning', new Text(40, 2), [40, 13]],
        ['marked downwards from the title', new Text(2, 40), [13, 40]],
        ['only the title', new Text(1, 11), [13, 13]],
    ])('%s', (name, selection, wanted) => expect(below(selection)).toEqual(wanted))

    const at = (offset, { depth = 1, before = END, to } = {}) => ({ selection: { empty: to === undefined, $from: { depth, parentOffset: offset, before: () => before } } })
    const key = (name, more = {}) => ({ type: 'keydown', key: name, ...more })
    it.each([
        ['Backspace at the beginning', at(0), key('Backspace'), true],
        ['… with ⌥ or ⌘', at(0), key('Backspace', { metaKey: true }), true],
        ['Ctrl + H of a Mac', at(0), key('h', { ctrlKey: true }), true],
        ['on a phone', at(0), { type: 'beforeinput', inputType: 'deleteContentBackward' }, true],
        ['a letter', at(0), key('h'), false],
        ['Delete goes the other way', at(0), key('Delete'), false],
        ['behind the first letter', at(1), key('Backspace'), false],
        ['in the next paragraph', at(0, { before: 40 }), key('Backspace'), false],
        ['with something marked', at(0, { to: 20 }), key('Backspace'), false],
        ['undo', at(0), { type: 'beforeinput', inputType: 'historyUndo' }, false],
    ])('%s', (name, state, event, is) => expect(wouldReachTitle(state, END, event)).toBe(is))
})

it('the search does not lead to a title that is out of sight', () => {
    document.body.innerHTML = '<div><h1>Sommerfest</h1><p>Das Sommerfest im Juli</p></div>'
    const root = document.body.firstChild
    expect(findHits(root, 'sommerfest')).toHaveLength(2)
    root.firstChild.style.visibility = 'hidden'
    expect(findHits(root, 'sommerfest').map(({ paragraph }) => paragraph.localName)).toEqual(['p'])
})

describe('on the page', () => {
    let app, content, isActive, title, fileId, written, keepOut, isHidden
    const draw = async () => { content.firstChild.append('x'); await Promise.resolve() }
    beforeEach(async () => {
        content = document.createElement('div')
        content.innerHTML = '<div class="ProseMirror"></div>'
        ;[isActive, title, fileId] = [ref(false), ref('Sommerfest'), ref(7)]
        written = { title: 'Sommerfest', isInUse: false }
        keepOut = vi.fn(() => true)
        app = createApp({ setup() { ({ isHidden } = useDocumentTitle({ content: ref(content), isActive, title, fileId, getTitle: () => written, keepOut })); return () => null } })
        app.mount(document.createElement('div'))
        isActive.value = true
        await nextTick()
    })
    afterEach(() => app.unmount())
    const press = () => { const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }); content.firstChild.dispatchEvent(event); return event.defaultPrevented }

    it('is out of sight from the first moment, also as long as nobody knows', async () => {
        expect(isHidden.value).toBe(true)
        fileId.value = 8
        written = undefined
        await draw()
        expect(isHidden.value).toBe(true)
    })
    it('changed in Text, it is there before the browser draws the page again', async () => {
        written = { title: 'Winterfest' }
        await draw()
        expect(isHidden.value).toBe(false)
        written = { title: 'Sommerfest' }
        await draw()
        expect(isHidden.value).toBe(true)
    })
    it('another name in Files: it is there as well', async () => {
        title.value = 'Winterfest'
        await nextTick()
        expect(isHidden.value).toBe(false)
    })
    it('a new title in the field goes into the document at once, and nothing flickers', async () => {
        const seen = []
        title.value = 'Winterfest'
        written = { title: 'Winterfest' }
        await draw()
        seen.push(isHidden.value)
        await nextTick()
        seen.push(isHidden.value)
        expect(seen).toEqual([true, true])
    })
    it('does not go while somebody writes in it, but as soon as they are done', async () => {
        written = { title: 'Sommerfes', isInUse: true }
        await draw()
        written = { title: 'Sommerfest', isInUse: true }
        await draw()
        expect(isHidden.value).toBe(false)
        written.isInUse = false
        document.dispatchEvent(new Event('selectionchange'))
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(isHidden.value).toBe(true)
    })
    it('while the document is closed for a moment, everything stays', async () => {
        written = { title: 'Winterfest' }
        await draw()
        isActive.value = false
        written = undefined
        await nextTick()
        expect(isHidden.value).toBe(false)
    })
    it('a tidied dictation is shown as it is', async () => {
        written = null
        await draw()
        expect(isHidden.value).toBe(false)
    })
    it('stops the key before the editor gets it, and only as long as something is out of sight', async () => {
        expect(press()).toBe(true)
        document.dispatchEvent(new Event('selectionchange'))
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(keepOut).toHaveBeenLastCalledWith()
        written = { title: 'Winterfest' }
        await draw()
        keepOut.mockClear()
        expect(press()).toBe(false)
        expect(keepOut).not.toHaveBeenCalled()
    })
})
