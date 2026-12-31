import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcAvatar: () => null, NcButton: (props, { slots, attrs }) => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) }
})
import NoteCard from '../../src/components/NoteCard.vue'
import { isMeantYear } from '../../src/utils/due.js'

let app, root, props, saved, cancelled
const text = () => root.querySelector('textarea')
const person = () => root.querySelector('[role=combobox]')
const due = () => root.querySelector('input[type=date]')
const save = () => root.querySelector('button[type=submit]')
const nameOf = (element) => element.labels?.[0]?.textContent.trim() || element.textContent.trim()
/** In the order of the page. querySelectorAll() of jsdom puts text fields last. */
const listStops = () => [...document.body.getElementsByTagName('*')].filter(element => element.matches('button, input, textarea') && !element.disabled && element.tabIndex >= 0 && (element.type !== 'radio' || element.checked))
/** A key as a browser handles it, where the focus is */
async function press(key, more = {}) {
    const target = document.activeElement
    const isFree = target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
    if (isFree && key === 'Tab') {
        const stops = listStops()
        stops[stops.indexOf(target) + (more.shiftKey ? -1 : 1)]?.focus()
    }
    if (isFree && key === 'Enter' && target.matches('button')) target.click()
    await nextTick()
    return isFree
}
/** Whoever presses something else means the next Enter, see countOnce() */
const letGo = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }))
const pass = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const fill = async (input, value) => { input.value = value; input.dispatchEvent(new Event('input')); await nextTick() }

async function mount(more = {}) {
    props = shallowReactive({ note: { kind: 'task', text: 'Räume buchen', person: 'Anna Berger', at: 5 }, isEditing: true, isNew: true, people: ['Anna Berger', 'Jonas Wolf'].map(name => ({ key: name, name, user: null })), alternatives: [{ text: 'Etwas anderes', at: 3 }], quote: 'Ich buche', ...more })
    app = createApp({ render: () => props.isGone ? h('button', 'Task') : h(NoteCard, { ...props, onSave: note => saved.push(note), onCancel: () => { cancelled++ } }) })
    app.mount(root)
    await nextTick()
    await nextTick()
}
beforeEach(() => {
    saved = []
    cancelled = 0
    root = document.body.appendChild(document.createElement('div'))
})
afterEach(async () => {
    app.unmount()
    root.remove()
    letGo()
    vi.unstubAllGlobals()
})

describe('Tab goes text, person, date, buttons, and the same way back', () => {
    it.each([['a new task', {}], ['a suggestion', { isNew: false, isSuggestion: true, note: { id: 'x', kind: 'task', text: 'Räume buchen', person: 'Anna Berger', at: 5 } }], ['an entry', { isNew: false }]])('for %s', async (name, more) => {
        await mount(more)
        const seen = [nameOf(document.activeElement)]
        for (let i = 0; i < 4; i++) { await press('Tab'); seen.push(nameOf(document.activeElement)) }
        expect(seen).toEqual(['Task', 'Who', 'By when (optional)', more.note ? 'Accept' : 'Save', 'Cancel'])
        const back = []
        for (let i = 0; i < 4; i++) { await press('Tab', { shiftKey: true }); back.push(nameOf(document.activeElement)) }
        expect(back).toEqual(seen.slice(0, 4).reverse())
    })

    it('the kind is still there in front of the text, and other sentences behind the buttons', async () => {
        await mount()
        await press('Tab', { shiftKey: true })
        expect(document.activeElement.type).toBe('radio')
        cancelButton().focus()
        const seen = []
        for (let i = 0; i < 3; i++) { await press('Tab'); seen.push(nameOf(document.activeElement)) }
        expect(seen).toContain('Etwas anderes')
    })
    const cancelButton = () => [...root.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cancel')

    it('a date has several parts in the browser: Tab leaves all of them at once', async () => {
        await mount()
        due().focus()
        expect(await press('Tab')).toBe(false) // not left to the browser
        expect(document.activeElement).toBe(save())
        due().focus()
        expect(await press('Tab', { shiftKey: true })).toBe(false)
        expect(document.activeElement).toBe(person())
    })

    it('without any words nothing can be saved: then it goes on to “Cancel”', async () => {
        await mount()
        await fill(text(), '')
        due().focus()
        await press('Tab')
        expect(document.activeElement).toBe(cancelButton())
        await press('Tab', { shiftKey: true })
        expect(document.activeElement).toBe(due())
    })

    it.each(['decision', 'question', 'point'])('a %s has no such fields', async (kind) => {
        await mount({ note: { kind, text: 'So ist es', person: '', at: 5 } })
        expect([person(), due()]).toEqual([null, null])
        await press('Tab')
        expect(document.activeElement).toBe(save())
        await press('Tab', { shiftKey: true })
        expect(document.activeElement).toBe(text())
        await press('Enter')
        expect(saved).toHaveLength(1)
    })
})

describe('Enter saves', () => {
    it.each([['the text', text], ['the person', person], ['the date', due]])('from %s', async (name, field) => {
        await mount()
        field().focus()
        await nextTick()
        await press('Enter')
        expect(saved).toEqual([expect.objectContaining({ kind: 'task', text: 'Räume buchen', person: 'Anna Berger' })])
    })

    it('with the person who is highlighted, in one go', async () => {
        await mount()
        await press('Tab')
        await fill(person(), 'jo')
        await press('Enter')
        expect(saved.map(note => note.person)).toEqual(['Jonas Wolf'])
    })

    it('with what was typed in all three, one after the other', async () => {
        await mount({ note: { kind: 'task', text: '', person: '', at: null } })
        await fill(text(), 'Den Bus bestellen')
        await press('Tab')
        await fill(person(), 'Omar')
        await press('Tab')
        await fill(due(), '2027-01-15')
        await press('Enter')
        expect(saved).toEqual([expect.objectContaining({ person: 'Omar', text: expect.stringMatching(/^Den Bus bestellen \(by .*15.*2027\)$/) })])
    })

    it.each([{ isComposing: true }, { keyCode: 229 }])('not while a character is being composed: %o', async (state) => {
        await mount()
        for (const field of [text(), person()]) { field.focus(); await press('Enter', state) }
        expect(saved).toEqual([])
    })

    it('Shift+Enter in the text is a new line, as before', async () => {
        await mount()
        expect(await press('Enter', { shiftKey: true })).toBe(true)
        expect(saved).toEqual([])
    })

    it('a date that is only half there is not lost without a word', async () => {
        await mount()
        const report = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(() => {}) // the browser says what is wrong
        due().focus()
        await press('Enter')
        letGo()
        text().focus()
        await press('Enter')
        expect([report.mock.calls.length, saved]).toEqual([2, []])
        report.mockRestore()
    })
})

describe('a key held down', () => {
    it('saves once, and does not press what gets the focus afterwards', async () => {
        await mount()
        await press('Enter')
        props.isGone = true
        await nextTick()
        const next = root.querySelector('button')
        const pressed = vi.fn()
        next.addEventListener('click', pressed)
        next.focus()
        for (let i = 0; i < 3; i++) await press('Enter', { repeat: true })
        expect([saved.length, pressed.mock.calls.length]).toEqual([1, 0])
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }))
        await pass(410)
        await press('Enter')
        expect(pressed).toHaveBeenCalledOnce()
    })

    it('and so does one pressed twice, as people had to for a person before', async () => {
        await mount()
        person().focus()
        await press('Enter')
        props.isGone = true
        await nextTick()
        const pressed = vi.fn()
        root.querySelector('button').addEventListener('click', pressed)
        root.querySelector('button').focus()
        for (const ms of [60, 250, 250]) { // the third one comes later than 400 ms after the first
            window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }))
            await pass(ms)
            await press('Enter')
        }
        expect(pressed).not.toHaveBeenCalled()
        // Another key in between, and it is meant
        await press('Tab')
        root.querySelector('button').focus()
        await press('Enter')
        expect(pressed).toHaveBeenCalledOnce()
    })

    it('counts again at once if nothing was saved, for example without a connection: the form is still there', async () => {
        await mount()
        await press('Enter')
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }))
        await press('Enter')
        expect(saved).toHaveLength(2) // whoever shows the form decides, see save() in NotesView
    })

    it('that has opened the form does not save it', async () => {
        await mount()
        for (const field of [text(), person(), due(), save()]) { field.focus(); await nextTick(); await press('Enter', { repeat: true }) }
        expect(saved).toEqual([])
    })
})

describe('the date', () => {
    const FIREFOX = 'Mozilla/5.0 (Macintosh; rv:162.0) Gecko/20100101 Firefox/162.0'
    async function mountIn(userAgent) {
        vi.stubGlobal('navigator', { userAgent })
        await mount()
        due().showPicker = vi.fn()
        const matches = due().matches.bind(due())
        let isOpen = false
        due().matches = (selector) => selector === ':open' ? isOpen : matches(selector)
        return (is) => { isOpen = is }
    }

    it('opens its calendar in Firefox, where typing goes on all the same', async () => {
        await mountIn(FIREFOX)
        person().focus()
        await press('Tab')
        expect(document.activeElement).toBe(due())
        expect(due().showPicker).toHaveBeenCalledOnce()
    })

    it('not in Chrome: there the open calendar swallows digits, Tab and Enter', async () => {
        await mountIn('Mozilla/5.0 AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36')
        person().focus()
        await press('Tab')
        expect(due().showPicker).not.toHaveBeenCalled()
    })

    it('not with the mouse: the browser opens it itself, and a second time would close it', async () => {
        await mountIn(FIREFOX)
        window.dispatchEvent(new Event('pointerdown'))
        due().focus()
        expect(due().showPicker).not.toHaveBeenCalled()
    })

    it('is simply a field if the browser refuses', async () => {
        await mountIn(FIREFOX)
        due().showPicker.mockImplementation(() => { throw new DOMException('', 'NotAllowedError') })
        person().focus()
        await press('Tab')
        expect(document.activeElement).toBe(due())
    })

    it('Escape closes the calendar first, and only then the form', async () => {
        const setOpen = await mountIn(FIREFOX)
        due().focus()
        setOpen(true)
        await press('Escape')
        expect(cancelled).toBe(0)
        setOpen(false)
        await press('Escape')
        expect(cancelled).toBe(1)
    })

    it.each(['0007-01-15', '0127-01-15', '1027-01-15', '20277-01-15'])('%s cannot be meant: it is not saved, and the browser says why', async (day) => {
        await mount()
        due().focus()
        // jsdom knows no year with five digits
        if (day.length > 10) return expect(isMeantYear(day)).toBe(false)
        await fill(due(), day)
        await press('Enter')
        expect([saved, due().validationMessage, due().value]).toEqual([[], 'The year is not complete.', day])
        letGo()
        text().focus()
        await press('Enter')
        save().click()
        expect(saved).toEqual([])
        letGo()
        await fill(due(), '2027-01-15')
        due().focus()
        await press('Enter')
        expect(saved[0].text).toMatch(/2027/)
    })

    it.each([['0026-01-15', /2026/], ['0007-01-15', null]])('Firefox only tells a year that is not finished when the field is left: %s', async (day, written) => {
        await mountIn(FIREFOX)
        await fill(due(), '2027-01-15')
        due().focus()
        due().addEventListener('blur', () => { due().value = day; due().dispatchEvent(new Event('input')) }, { capture: true, once: true })
        await press('Enter')
        if (written) expect(saved[0].text).toMatch(written)
        else expect([saved, due().validationMessage]).toEqual([[], 'The year is not complete.'])
        // Whoever goes through suggestions is still in this one
        expect(root.querySelector('form').contains(document.activeElement)).toBe(true)
    })

    it('Firefox: if nothing could be saved, the focus is back in the date and not on “Save”', async () => {
        await mountIn(FIREFOX)
        due().focus()
        due().showPicker.mockClear()
        await press('Enter')
        await nextTick()
        expect(document.activeElement).toBe(due())
        expect(due().showPicker).not.toHaveBeenCalled()
    })

    it('an old date that stands there already stays, and hinders nobody', async () => {
        await mount({ isNew: false, note: { kind: 'task', text: 'Räume buchen (bis 15. Jan. 1998)', person: '', at: 5 } })
        expect(due().value).toBe('1998-01-15')
        await press('Enter')
        expect(saved[0].text).toBe('Räume buchen (bis 15. Jan. 1998)')
    })

    it('27 is 2027: browsers take it for the year 27', async () => {
        await mount()
        due().focus()
        await fill(due(), '0027-01-15')
        await press('Enter')
        expect(saved[0].text).toMatch(/2027/)
        await press('Tab')
        expect(due().value).toBe('2027-01-15')
    })
})
