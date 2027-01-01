import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, reactive, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn(), showUndo: vi.fn() }))
vi.mock('@nextcloud/vue', async () => { const { h } = await import('vue'); return { NcLoadingIcon: () => h('i') } })
vi.mock('@nextcloud/axios', () => ({ default: { get: vi.fn() } }))

import AgendaLine from '../../src/components/AgendaLine.vue'
import { placeAgenda } from '../../src/talk/agendaPlace.js'

describe('where the open agenda lies', () => {
    const place = (at, count, more = {}) => placeAgenda({ at, count, hasPresent: true, above: 20, below: 20, ...more })
    /** The line on which an item stands: 0 is that of the agenda line */
    const lineOf = (i, { top, scroll }) => top + i - scroll

    it('the present item is on the line, wherever it is, and three above and five below are in sight', () => {
        for (let count = 1; count <= 20; count++) {
            for (let at = 0; at < count; at++) {
                const found = place(at, count)
                expect(lineOf(at, found)).toBe(0)
                expect(found).toEqual({ top: 0 - Math.min(at, 3), rows: Math.min(at, 3) + 1 + Math.min(count - 1 - at, 5), scroll: Math.max(0, at - 3) })
            }
        }
    })
    it('without a present item it begins on the line', () => {
        expect(place(0, 4, { hasPresent: false })).toEqual({ top: 0, rows: 4, scroll: 0 })
        expect(place(4, 10, { hasPresent: false })).toEqual({ top: 0, rows: 6, scroll: 4 })
    })
    it('never leaves the page, and something of what comes next is always in sight', () => {
        for (const hasPresent of [true, false]) {
            for (const above of [0, 1.5, 4, 9]) {
                for (const below of [0, 0.4, 2, 9]) {
                    for (let at = 0; at < 12; at++) {
                        const { top, rows } = place(at, 12, { above, below, hasPresent })
                        expect(-top).toBeLessThanOrEqual(above + 1e-9)
                        expect(top + rows).toBeLessThanOrEqual(1 + below + 1e-9)
                        if (at < 11 && above + below >= 1) expect(lineOf(at + 1, place(at, 12, { above, below, hasPresent })) + 1).toBeLessThanOrEqual(top + rows + 1e-9)
                    }
                }
            }
        }
    })
    it('goes on evenly in between, so that a movement never jumps', () => {
        for (const room of [{}, { below: 0, above: 6 }]) {
            let before = place(0, 12, room)
            for (let at = 0.1; at <= 11; at += 0.1) {
                const now = place(at, 12, room)
                for (const key of ['top', 'rows', 'scroll']) expect(Math.abs(now[key] - before[key])).toBeLessThan(0.21)
                before = now
            }
        }
    })
})

describe('a click on the line shows the whole agenda', () => {
    const item = (number, title, mark = null, at = null, planned) => ({ number, title, at, mark, ...(planned && { planned }) })
    let app, root, props, askBot, bot
    const bar = () => root.querySelector('.agenda')
    const look = () => root.querySelector('.agenda-look')
    const rows = () => [...look().querySelectorAll('li')].map(row => row.textContent.replace(/\s+/g, ' ').trim())
    const settle = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); await nextTick() }
    const pointer = (type, target, more = {}) => target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { pointerType: 'mouse', buttons: 0, ...more }))
    const click = async (target, pointerType = 'mouse') => {
        if (pointerType) pointer('pointerdown', target, { pointerType })
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: pointerType ? 1 : 0 }))
        await settle()
    }
    const key = (name, more = {}) => {
        const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more })
        document.activeElement.dispatchEvent(event)
        return event
    }
    async function mount(items, lead = null) {
        props = shallowReactive({ items, seconds: 400 })
        app = createApp({ setup() { provide('scribeAskAgenda', askBot); if (lead) provide('scribeAgendaLead', lead) }, render: () => h('div', [h(AgendaLine, { ...props }), h('button', { id: 'else' })]) })
        app.mount(root)
        await settle()
    }
    beforeEach(() => {
        vi.useFakeTimers()
        root = document.createElement('div')
        document.body.append(root)
        bot = [{ number: 1, title: 'Welcome', isDone: true, startedAgo: 400 }, { number: 2, title: 'Budget', isDone: false, startedAgo: null }]
        askBot = vi.fn(async () => bot)
    })
    afterEach(() => { app.unmount(); root.remove(); vi.useRealTimers() })
    const AGENDA = [item(1, 'Welcome', null, 0, 5), item(2, 'Budget', null, 100, 5), item(3, 'Hiring', 'now', 340, 10), item(4, 'Party', null, null, 20), item(null, 'Coffee'), item(null, 'Printer', 'removed', 3)]

    it('says what is known: done, the time of the present one, the minutes planned for the others', async () => {
        await mount(AGENDA)
        expect([bar().getAttribute('aria-expanded'), look()]).toEqual(['false', null])
        await click(bar())
        expect(bar().getAttribute('aria-expanded')).toBe('true')
        // The second one was only left: nothing says that it is done
        expect(rows()).toEqual(['1. Welcome done', '2. Budget', '3. Hiring 1 of 10 min', '4. Party 20 min', 'Coffee'])
        expect(look().querySelector('[aria-current]').textContent).toContain('Hiring')
        expect(look().querySelectorAll('button, a, input, [tabindex="0"]')).toHaveLength(0)
    })
    it.each([['without the bot', async () => null], ['if it does not answer', async () => { throw new Error('500') }]])('%s it only marks what the document says', async (name, answer) => {
        askBot.mockImplementation(answer)
        await mount([item(1, 'Welcome', 'took:4', 0, 5), item(2, 'Budget', 'done'), item(3, 'Hiring', null, 100), item(4, 'Party')])
        await click(bar())
        expect(rows()).toEqual(['1. Welcome done', '2. Budget done', '3. Hiring', '4. Party'])
    })
    it('a title with signs of HTML is only text', async () => {
        await mount([item(1, '<b>Budget</b> & more', 'now', 5)])
        await click(bar())
        expect(rows()).toEqual(['1. <b>Budget</b> & more'])
    })
    it('the next click closes it, on the list as well as elsewhere, but not the second one of a double click', async () => {
        await mount(AGENDA)
        await click(bar())
        await click(look().querySelector('li'))
        expect(look()).not.toBeNull()
        await settle(400)
        await click(look().querySelector('li'))
        expect(look()).toBeNull()
        await click(bar())
        await click(root.querySelector('#else'))
        expect(look()).toBeNull()
    })
    it('the mouse closes it when it leaves, not when it only crosses the edge, and never while a button is down', async () => {
        await mount(AGENDA)
        await click(bar())
        pointer('pointermove', root.querySelector('#else'))
        await settle(150)
        pointer('pointermove', look())
        await settle(1000)
        expect(look()).not.toBeNull()
        pointer('pointermove', root.querySelector('#else'), { buttons: 1 })
        await settle(1000)
        expect(look()).not.toBeNull()
        pointer('pointerout', look()) // out of the window
        await settle(300)
        expect(look()).toBeNull()
    })
    it.each([['a key or a screen reader', null], ['a finger', 'touch']])('opened by %s, the mouse does not close it', async (name, type) => {
        await mount(AGENDA)
        await click(bar(), type)
        pointer('pointermove', root.querySelector('#else'))
        await settle(1000)
        expect(look()).not.toBeNull()
        await click(bar(), type)
        expect(look()).toBeNull()
    })
    it('Esc closes it and nobody else gets to know, the focus stays; afterwards Esc belongs to the page', async () => {
        await mount(AGENDA)
        bar().focus()
        await click(bar(), null)
        const heard = vi.fn()
        window.addEventListener('keydown', heard)
        expect(key('Escape').defaultPrevented).toBe(true)
        await settle()
        expect([look(), document.activeElement === bar(), heard.mock.calls.length]).toEqual([null, true, 0])
        expect(key('Escape').defaultPrevented).toBe(false)
        window.removeEventListener('keydown', heard)
        expect(heard).toHaveBeenCalledTimes(1)
    })
    it('Enter held down does not open and close it again and again, and arrows scroll', async () => {
        await mount(AGENDA)
        bar().focus()
        expect([key('Enter').defaultPrevented, key('Enter', { repeat: true }).defaultPrevented]).toEqual([false, true])
        expect(key('ArrowDown').defaultPrevented).toBe(false)
        await click(bar(), null)
        expect([key('ArrowDown').defaultPrevented, key('m').defaultPrevented]).toEqual([true, false])
    })
    it('Tab goes on and closes it, another window does not', async () => {
        await mount(AGENDA)
        bar().focus()
        await click(bar(), null)
        bar().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
        await settle()
        expect(look()).not.toBeNull()
        root.querySelector('#else').focus()
        await settle()
        expect(look()).toBeNull()
    })
    it('the bot goes on meanwhile: it stays open, and the mark moves', async () => {
        await mount(AGENDA)
        await click(bar())
        bot = [...bot, { number: 3, title: 'Hiring', isDone: true, startedAgo: 60 }]
        props.items = [item(1, 'Welcome', null, 0, 5), item(2, 'Budget', null, 100, 5), item(3, 'Hiring', null, 340, 10), item(4, 'Party', 'now', 400, 20)]
        await settle(600)
        expect(rows()).toEqual(['1. Welcome done', '2. Budget', '3. Hiring done', '4. Party 0 of 20 min'])
        expect(look().querySelector('[aria-current]').textContent).toContain('Party')
        props.items = []
        await settle()
        expect(look()).toBeNull()
    })
    it('opening the list of moderators closes it, and the other way round', async () => {
        const lead = reactive({ isBusy: false, hasBot: true, finish: vi.fn(), goTo: vi.fn(), findRunning: () => null, ask: async () => [{ id: 1, number: 1, title: 'Welcome', isDone: false }] })
        await mount(AGENDA, lead)
        await click(bar(), null)
        root.querySelector('.agenda-list__button').click() // without any pointer
        await settle()
        expect([look(), root.querySelector('.agenda-list') !== null]).toEqual([null, true])
        await settle(400)
        await click(bar())
        expect([look() !== null, root.querySelector('.agenda-list')]).toEqual([true, null])
        await click(root.querySelector('.agenda__done'))
        expect([look(), lead.finish.mock.calls.length]).toEqual([null, 1])
    })
})
