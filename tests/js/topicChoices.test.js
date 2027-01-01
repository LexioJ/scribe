import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))

import TopicField from '../../src/components/TopicField.vue'
import { readAgenda } from '../../src/utils/agendaDocument.js'
import { findPlaceAround } from '../../src/utils/placeList.js'
import { listBlocks } from '../../src/utils/transcriptDocument.js'
import { proposalOf, readChoices } from '../../src/utils/topics.js'
import { createFakeTiptap } from './fakeTiptap.js'

const HEADER = '<h1>Runde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
const list = (lines, tag = 'ul') => `<${tag}>${lines.map(line => `<li><p>${line}</p></li>`).join('')}</${tag}>`
const time = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
const said = (from) => `<p><strong>Anna</strong> <em>(${time(from)} - ${time(from + 60)})</em></p><p>Ja.</p>`
const open = (html) => { const editor = createFakeTiptap(); editor.commands.setContent(HEADER + html); return editor }
const agenda = (lines, rest = '', tag = 'ul', title = 'Agenda') => open(`<h2>${title}</h2>${list(lines, tag)}<h2>Transcript</h2>${rest}`)
const next = (...given) => proposalOf(readChoices(agenda(...given)))
const FIVE = ['1. Begrüßung', '2. Budget', '3. Sommerfest', '4. Personal', '5. Allfälliges']
const topics = (...titles) => titles.map((title, i) => `<h4>${title}</h4>${said(i * 60)}`).join('')

describe('which item of the agenda comes next', () => {
    it('the first one, the second one, and the fourth after three', () => {
        expect(next(FIVE)).toBe('Begrüßung')
        expect(next(FIVE, said(0))).toBe('Begrüßung')
        expect(next(FIVE, topics('Begrüßung'))).toBe('Budget')
        expect(next(FIVE, topics('Begrüßung', 'Budget', 'Sommerfest'))).toBe('Personal')
    })
    it('also if nobody has said anything below the last one yet', () => {
        expect(next(FIVE, `${topics('Begrüßung')}<h4>Budget</h4>`)).toBe('Sommerfest')
        expect(next(FIVE, '<h4>Begrüßung</h4>')).toBe('Budget')
    })
    it('behind the last one that is a topic, and only then what is missing above it', () => {
        expect(next(FIVE, topics('Sommerfest'))).toBe('Personal')
        expect(next(FIVE, topics('Budget', 'Allfälliges'))).toBe('Begrüßung')
        // They go back to the budget, and then on
        expect(next(FIVE, topics('Begrüßung', 'Budget', 'Sommerfest', 'Budget'))).toBe('Personal')
    })
    it('at a place in the text it goes by the topics above it', () => {
        const editor = agenda(FIVE, topics('Begrüßung', 'Sommerfest'))
        const pos = listBlocks(editor.state.doc).find(({ text }) => text === 'Sommerfest').pos
        expect([proposalOf(readChoices(editor, pos)), proposalOf(readChoices(editor))]).toEqual(['Budget', 'Personal'])
    })
    it('a topic of their own changes nothing, H3 counts like H4, H5 does not', () => {
        expect(next(FIVE, topics('Begrüßung', 'Pause'))).toBe('Budget')
        expect(next(FIVE, `<h3>Begrüßung</h3>${said(0)}<h5>Budget</h5>${said(60)}`)).toBe('Budget')
    })
    it.each([['2. Budget'], ['budget'], ['BUDGET '], ['Budget (10 min)'], ['2) Budget (5 Min.)']])('“%s” is the same topic', (title) => {
        expect(next(FIVE, topics('Begrüßung', title))).toBe('Sommerfest')
    })
    it('number, minutes, time and mark do not belong to the title, but minutes in the middle do', () => {
        const lines = ['1. Begrüßung (5 min) (00:00:00) – took 12 min', '2. Budget  2027 (10 min) (00:12:04) – now', '3. Pause (10 min) (15 min)', '4. Die (10 min) Regel – done']
        expect(readChoices(agenda(lines)).items.map(({ number, title }) => `${number}|${title}`)).toEqual(['1.|Begrüßung', '2.|Budget 2027', '3.|Pause (10 min)', '4.|Die (10 min) Regel'])
        expect(next(lines, topics('Begrüßung', 'Budget 2027', 'Pause (10 min)'))).toBe('Die (10 min) Regel')
    })
    it('what was not talked about here is not proposed, but it is in the list', () => {
        const lines = ['1. Begrüßung – before the transcript', '2. Budget (00:01:00) – done', '3. Personal – not reached']
        expect([next(lines), next(lines, topics('Budget')), readChoices(agenda(lines)).items.length]).toEqual(['Budget', '', 3])
    })
    it('two breaks are two items', () => {
        const lines = ['Budget', 'Pause', 'Personal', 'Pause']
        expect(next(lines, topics('Budget', 'Pause', 'Personal'))).toBe('Pause')
        expect(next(lines, topics('Budget', 'Pause', 'Personal', 'Pause'))).toBe('')
    })
    it('typed by hand: a numbered list, boxes, bullets with “1)” or without a number, and the other word above it', () => {
        expect(readChoices(agenda(['Begrüßung', 'Budget (10 Min.)'], '', 'ol')).items).toEqual([{ title: 'Begrüßung', number: '1.', isTopic: false }, { title: 'Budget', number: '2.', isTopic: false }])
        expect(readChoices(agenda(['1) Begrüßung', '2) Budget'])).items.map(({ title }) => title)).toEqual(['Begrüßung', 'Budget'])
        expect(next(['Begrüßung', 'Budget'], topics('Begrüßung'), 'ul', 'Tagesordnung')).toBe('Budget')
    })
    it('its heading may have any size, and a transcript called “Agenda” is none', () => {
        const typed = (level, rest = '') => readChoices(open(`<h${level}>Agenda</h${level}>${list(['Begrüßung', 'Budget'])}${rest}${said(0)}`)).items.length
        expect([1, 2, 3, 4].map(level => typed(level))).toEqual([2, 2, 2, 2])
        expect(typed(1, `<h2>Überblick</h2><h4>Notizen</h4>${list(['Milch'])}<h2>Mitschrift</h2>`)).toBe(2)
        expect(proposalOf(readChoices(open(`<h1>Agenda</h1><h2>Agenda</h2>${list(['Budget'])}<h2>Mitschrift</h2>${said(0)}`)))).toBe('Budget')
        expect(readChoices(open(`<h1>Agenda</h1><p>Scribe</p><h2>Überblick</h2><h4>Notizen</h4>${list(['Milch'])}<h2>Mitschrift</h2>${said(0)}`)).items).toEqual([])
    })
    it('an item that was indented, maybe by mistake, is in the list but not proposed', () => {
        const html = '<h2>Agenda</h2><ul><li><p>Kassa</p></li><li><p>Ausflug</p><ul><li><p>Termine</p></li></ul></li></ul><h2>Transcript</h2>'
        const { items, next: at } = readChoices(open(html + topics('Kassa', 'Ausflug')))
        expect([items.map(({ title, isTopic }) => [title, isTopic]), at]).toEqual([[['Kassa', true], ['Ausflug', true], ['Termine', false]], -1])
        expect(readChoices(open(html + topics('Termine'))).items[2].isTopic).toBe(true)
    })
    it('a day at the beginning of a title stays', () => {
        const days = ['Begrüßung', '20. Jänner: Fest', 'Personal']
        expect([next(days, topics('Begrüßung')), next(days, topics('Begrüßung'), 'ol')]).toEqual(['20. Jänner: Fest', '20. Jänner: Fest'])
        expect(next(['20. Jänner', '21. Jänner', 'Rest'], topics('21. Jänner'))).toBe('Rest')
        expect(next(['1. Mai-Ausflug', '2. Budget'], topics('Mai-Ausflug'))).toBe('Budget')
        expect(next(['Umsatz', '3. Quartal: Zahlen', 'Rest'], topics('Umsatz'))).toBe('3. Quartal: Zahlen')
    })
    it('an entry of the overview is no topic, and no item', () => {
        const editor = open(`<h2>Agenda</h2>${list(['Beschlüsse', 'Budget'])}<h2>Überblick</h2><h4>Beschlüsse</h4>${list(['Das Fest <em>(00:00:09)</em>'])}<h2>Mitschrift</h2>${said(0)}`)
        expect([readChoices(editor).items.length, proposalOf(readChoices(editor))]).toEqual([2, 'Beschlüsse'])
    })
    it('nothing without an agenda, without items in it, and if all of them are topics', () => {
        expect(readChoices(open(said(0)))).toEqual({ items: [], next: -1 })
        expect(readChoices(open(`<h2>Agenda</h2><p>Kommt noch</p><h2>Transcript</h2>${said(0)}`)).items).toEqual([])
        expect(next(['Budget'], topics('Budget'))).toBe('')
    })
    it('changes nothing in the document, and the calls in Talk read their agenda as before', () => {
        const editor = agenda(FIVE, topics('Budget'))
        const before = editor.state.doc
        readChoices(editor)
        expect(editor.state.doc).toBe(before)
        expect(readAgenda(agenda(FIVE, '', 'ol'))).toEqual([])
    })
})

describe('the field for the title of a topic', () => {
    const ITEMS = ['Begrüßung', 'Budget', 'Budget 2027', 'Personal'].map((title, i) => ({ title, number: `${i + 1}.`, isTopic: i === 0 }))
    let app, root, form, outer
    const input = () => root.querySelector('input')
    const options = () => [...root.querySelectorAll('[role=option]')].map(({ textContent }) => textContent.replace(/\s+/g, ' ').trim())
    const active = () => root.querySelector('[aria-selected=true]')?.textContent.replace(/\s+/g, ' ').trim()
    const settle = async () => { await nextTick(); await new Promise(resolve => setTimeout(resolve, 20)); await nextTick() }
    const press = async (key, more = {}, at = 1e9) => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
        Object.defineProperty(event, 'timeStamp', { value: at })
        input().dispatchEvent(event)
        await settle()
        return event
    }
    const type = async (words) => { input().value = words; input().dispatchEvent(new Event('input')); await settle() }
    async function mount(choices, title = proposalOf(choices ?? { items: [] })) {
        form = reactive({ title, isProposed: true, isReadonly: false })
        outer = vi.fn()
        root = document.body.appendChild(document.createElement('div'))
        root.addEventListener('keydown', outer)
        app = createApp({ render: () => h('form', [h(TopicField, { id: 'x', modelValue: form.title, 'onUpdate:modelValue': (value) => { form.title = value }, isProposed: form.isProposed, 'onUpdate:isProposed': (is) => { form.isProposed = is }, isReadonly: form.isReadonly, choices })]) })
        app.mount(root)
        input().focus()
        await settle()
    }
    beforeEach(() => mount({ items: ITEMS, next: 1 }))
    afterEach(() => { app.unmount(); root.remove() })

    it('has the proposal in it, all of it marked, and highlighted in the open list', () => {
        expect([input().value, input().selectionStart, input().selectionEnd, active(), form.isProposed]).toEqual(['Budget', 0, 6, '2. Budget', true])
        expect(options()).toEqual(['1. Begrüßung is a topic already', '2. Budget', '3. Budget 2027', '4. Personal'])
        expect([input().getAttribute('role'), input().getAttribute('aria-expanded'), input().getAttribute('aria-activedescendant')]).toEqual(['combobox', 'true', 'x-item-1'])
        expect(document.getElementById(input().getAttribute('aria-describedby')).textContent).toContain('From the agenda')
    })
    it('Enter is left to the form, but not if it only opened it: held down, or pressed twice', async () => {
        expect((await press('Enter')).defaultPrevented).toBe(false)
        expect((await press('Enter', { repeat: true })).defaultPrevented).toBe(true)
        expect((await press('Enter', {}, 0)).defaultPrevented).toBe(true)
    })
    it('what was typed stays what it is, also if an item begins with it', async () => {
        await type('Budget')
        expect([form.title, active(), options(), form.isProposed]).toEqual(['Budget', undefined, ['2. Budget', '3. Budget 2027'], false])
        await type('Budg')
        expect([form.title, active()]).toEqual(['Budg', undefined])
        await type('Etwas anderes')
        expect([form.title, options(), input().getAttribute('aria-expanded')]).toEqual(['Etwas anderes', [], 'false'])
        await type('')
        expect([form.title, options().length]).toEqual(['', 4])
    })
    it('the same form in another place: what was typed there is neither marked nor lost here', async () => {
        form.title = 'Bud'
        form.isProposed = false
        input().blur()
        await settle()
        input().setSelectionRange(3, 3)
        input().focus()
        await settle()
        expect([active(), options(), input().selectionStart]).toEqual([undefined, ['2. Budget', '3. Budget 2027'], 3])
        await press('ArrowDown')
        await press('ArrowUp')
        expect(form.title).toBe('Bud')
    })
    it('… also if it is called exactly like an item, and Esc closes only the list there as well', async () => {
        form.title = 'Budget 2027'
        form.isProposed = false
        input().blur()
        await settle()
        input().setSelectionRange(11, 11)
        input().focus()
        await settle()
        expect([active(), input().selectionStart]).toEqual([undefined, 11])
        outer.mockClear()
        await press('Escape')
        expect([options(), outer.mock.calls.length, form.title]).toEqual([[], 0, 'Budget 2027'])
    })
    it('the arrows put an item into the field, and above the first one stands what was typed', async () => {
        await press('ArrowDown')
        expect([form.title, active(), input().selectionEnd, form.isProposed]).toEqual(['Budget 2027', '3. Budget 2027', 11, false])
        await press('ArrowDown')
        await press('ArrowDown')
        expect(form.title).toBe('Personal')
        for (let i = 0; i < 5; i++) await press('ArrowUp')
        expect(form.title).toBe('Begrüßung')
        await type('bud')
        await press('ArrowDown')
        expect(form.title).toBe('Budget')
        await press('ArrowUp')
        expect([form.title, active()]).toEqual(['bud', undefined])
    })
    it('a click takes an item and closes the list, and the title can still be changed', async () => {
        root.querySelectorAll('[role=option]')[3].click()
        await settle()
        expect([form.title, options(), form.isProposed]).toEqual(['Personal', [], false])
        await type('Personal und Urlaub')
        expect(form.title).toBe('Personal und Urlaub')
    })
    it('whoever chooses the proposal itself has decided', async () => {
        root.querySelectorAll('[role=option]')[1].click()
        await settle()
        expect([form.title, form.isProposed]).toEqual(['Budget', false])
    })
    it('Esc with nothing but the proposal means the form', async () => {
        await press('Escape')
        expect(outer).toHaveBeenCalledOnce()
    })
    it('otherwise Esc closes the list first, and only then the form; an arrow brings it back', async () => {
        await type('Bu')
        await press('ArrowDown')
        outer.mockClear()
        const up = vi.fn()
        root.addEventListener('keyup', up)
        const letGo = () => input().dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
        await press('Escape')
        letGo() // the popover around the form closes with this one
        expect(up).not.toHaveBeenCalled()
        expect([options(), outer.mock.calls.length, form.title]).toEqual([[], 0, 'Budget'])
        await press('Escape')
        letGo()
        expect([outer.mock.calls.length, up.mock.calls.length]).toEqual([1, 1])
        await press('ArrowDown')
        expect([options().length, form.title]).toEqual([2, 'Budget'])
    })
    it('nothing opens while it is being saved, and the keys of a character that is being composed are left alone', async () => {
        await press('ArrowDown', { isComposing: true })
        expect(form.title).toBe('Budget')
        form.isReadonly = true
        await settle()
        expect(options()).toEqual([])
    })
    it('if all of them are topics nothing is proposed, but people can come back to one', async () => {
        app.unmount()
        root.remove()
        await mount({ items: ITEMS.map(item => ({ ...item, isTopic: true })), next: -1 })
        expect([input().value, active(), options().length]).toEqual(['', undefined, 4])
        await press('ArrowDown')
        expect(form.title).toBe('Begrüßung')
    })
    it('without an agenda it is the plain field it was before', async () => {
        app.unmount()
        root.remove()
        await mount(undefined, '')
        expect(root.querySelector('form').innerHTML.replace(/<!--.*?-->| data-v-\w+=""| value=""/gs, '')).toBe('<input id="x" type="text" maxlength="200" autocomplete="off">')
        expect((await press('Enter', { repeat: true })).defaultPrevented).toBe(false)
        await type('Zelt')
        await press('ArrowDown')
        expect([form.title, form.isProposed, options()]).toEqual(['Zelt', false, []])
    })
})

describe('where its list stands', () => {
    const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height })
    const hits = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    const boxOf = ({ left, top, bottom, width, height: high }, page) => box(left, top ?? page - bottom - high, width, high)
    it.each([
        ['below the timeline, the buttons beside it', { field: box(300, 300, 360, 34), form: box(300, 280, 700, 54), buttons: [box(668, 300, 80, 34), box(756, 300, 80, 34)], width: 1400, height: 800 }, 'top', 336],
        ['at the bottom of the page during a recording', { field: box(300, 740, 360, 34), form: box(300, 712, 700, 62), buttons: [box(668, 740, 80, 34)], width: 1400, height: 800 }, 'bottom', 90],
        ['beside the form in the text, because above it stand the words people have clicked', { field: box(412, 340, 356, 34), form: box(400, 300, 380, 130), buttons: [box(412, 384, 80, 34)], isBeside: true, width: 1400, height: 800 }, 'left', 782],
        ['in a small window', { field: box(20, 300, 400, 34), form: box(10, 272, 660, 62), buttons: [box(430, 300, 80, 34)], width: 683, height: 384 }, 'bottom', 114],
        ['in a small window, in the text', { field: box(152, 130, 356, 34), form: box(140, 90, 380, 130), buttons: [box(152, 174, 80, 34)], isBeside: true, width: 683, height: 384 }, 'top', 222],
    ])('%s: never over the field, its name and the buttons, and within the page', (name, boxes, edge, at) => {
        for (const need of [60, 180, 700]) {
            const place = findPlaceAround({ isBeside: false, need, ...boxes })
            const found = boxOf(place, boxes.height)
            for (const own of [boxes.field, ...boxes.buttons, box(boxes.form.left, boxes.form.top, 200, boxes.field.top - boxes.form.top)]) expect(hits(found, own)).toBe(false)
            expect([found.left >= 8, found.top >= 8, found.right <= boxes.width - 8, found.bottom <= boxes.height - 8]).toEqual([true, true, true, true])
            expect(found.bottom - found.top).toBeGreaterThanOrEqual(Math.min(need, 80))
        }
        expect(findPlaceAround({ isBeside: false, need: 260, ...boxes })[edge]).toBe(at)
    })
})
