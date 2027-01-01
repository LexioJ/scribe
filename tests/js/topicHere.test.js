import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn(), showUndo: vi.fn() }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcButton: (props, { slots, attrs }) => h('button', { type: 'button', ...attrs }, slots.default()), NcPopover: (props, { slots }) => h('div', { class: 'popover' }, [slots.trigger(), slots.default()]) }
})
import { showError, showInfo, showUndo } from '@nextcloud/dialogs'
import TopicHere from '../../src/components/TopicHere.vue'
import { besideLine } from '../../src/utils/besideLine.js'

const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height })

describe('where the button stands', () => {
    const column = box(300, 100, 700, 600)
    const size = { width: 110, height: 26 }
    const line = box(400, 300, 1, 20)
    const at = (more) => { const { left, top } = besideLine({ line, texts: [box(360, 300, 200, 20)], marked: [], column, size, pointer: null, ...more }); return [left, top] }
    it('in the line, at the right edge, if that ends before it', () => expect(at()).toEqual([886, 297]))
    it('above it, if the line is full', () => expect(at({ texts: [box(360, 300, 590, 20)] })).toEqual([886, 270]))
    it('below what is marked, if there is no room above', () => expect(at({ column: box(300, 290, 700, 400), texts: [box(360, 300, 590, 20)], marked: [box(400, 300, 550, 20), box(360, 320, 300, 20)] })).toEqual([886, 344]))
    it('never under the mouse, and never over what is marked', () => {
        expect(at({ pointer: { x: 900, y: 310 } })).toEqual([886, 270])
        expect(at({ texts: [box(360, 300, 590, 20)], marked: [box(360, 300, 590, 20)], pointer: { x: 940, y: 285 } })).toEqual([886, 324])
    })
    it('with a long heading below it, where only a name stands, and otherwise above', () => {
        const heading = { texts: [box(360, 300, 590, 20), box(360, 320, 300, 20)] }, name = box(360, 350, 200, 20)
        expect(at({ ...heading, around: [name] })).toEqual([576, 344])
        expect(at({ ...heading, around: [box(360, 350, 600, 20)] })).toEqual([886, 274])
        expect(at({ ...heading, texts: [box(360, 300, 200, 20)], around: [name] })).toEqual([576, 297])
    })
    it('what belongs to a heading stands close behind its last word, also in a wide window, and not under the mouse', () => {
        const wide = { column: box(300, 100, 2000, 600), texts: [box(360, 300, 200, 20)], around: [] }
        expect(at(wide)).toEqual([576, 297])
        expect(at({ ...wide, pointer: { x: 600, y: 310 } })).toEqual([610, 297])
        // Everything else stays at the edge
        expect(at({ ...wide, around: null })).toEqual([2186, 297])
    })
    it('in a narrow column it does not begin before the edge', () => expect(at({ column: box(0, 0, 100, 600) })[0]).toBe(4))
})

describe('a topic where the cursor is', () => {
    let app, root, text, props, place, topics, answer, here, choices, topic, toTopic, toSpoken
    const PLACE = { section: { pos: 9, start: 30 }, isBegin: false, words: 'kommen wir zum Zelt' }
    const button = label => [...document.querySelectorAll('.topic-here button')].find(b => b.textContent.trim() === label)
    const settle = async (ms = 400) => { await vi.advanceTimersByTimeAsync(ms); await nextTick() }
    const point = (type, target, more = {}) => target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: 5, clientY: 5, ...more }))
    const click = async (target = text) => { point('pointerdown', target); point('pointerup', target); await settle() }
    const key = async (type, name) => { text.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true })); await settle() }
    beforeEach(async () => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        root = document.body.appendChild(document.createElement('div'))
        text = document.body.appendChild(Object.assign(document.createElement('div'), { tabIndex: 0 }))
        place = PLACE
        topics = []
        choices = undefined
        topic = null
        toTopic = vi.fn()
        toSpoken = vi.fn()
        answer = { start: 42, takeBack: vi.fn(() => true) }
        props = reactive({ document: text, holder: root, canBegin: true, isThere: null, timeline: null })
        const own = { getPlace: () => place, getRect: () => ({ top: 1, bottom: 2, left: 3 }), getTopics: () => topics, addTopic: vi.fn(async () => answer), focusText: vi.fn(() => text.focus()), onPlace: (is) => { props.isThere = is } }
        Object.assign(props, { addTopic: own.addTopic, focusText: own.focusText })
        here = ref(null)
        app = createApp({ render: () => h(TopicHere, { ref: here, document: props.document, holder: props.holder, canBegin: props.canBegin, timeline: props.timeline ?? null, getTopic: () => topic, toTopic, toSpoken, getChoices: pos => choices?.(pos) ?? { items: [], next: -1 }, ...own }) })
        app.mount(root)
        await nextTick()
        text.focus()
    })
    afterEach(() => { app.unmount(); root.remove(); text.remove(); vi.useRealTimers() })
    const type = async (words) => { const input = document.querySelector('.topic-here__form input'); input.value = words; input.dispatchEvent(new Event('input', { bubbles: true })); await nextTick() }
    const submit = async () => { document.querySelector('.topic-here__form').dispatchEvent(new Event('submit', { cancelable: true })); await settle() }

    it('the button comes with a click into the text or the arrow keys, and goes as soon as somebody writes', async () => {
        expect(button('New topic')).toBeUndefined()
        await click()
        expect([Boolean(button('New topic')), props.isThere]).toEqual([true, true])
        await key('keydown', 'a')
        expect(button('New topic')).toBeUndefined()
        await key('keyup', 'a')
        expect(button('New topic')).toBeUndefined()
        await key('keyup', 'ArrowDown')
        expect(button('New topic')).toBeDefined()
        text.dispatchEvent(new Event('input', { bubbles: true }))
        await nextTick()
        expect(button('New topic')).toBeUndefined()
    })
    it('whoever marks words may let go beside the text', async () => {
        point('pointerdown', text)
        point('pointerup', document.body)
        await settle()
        expect(button('New topic')).toBeDefined()
        await click(document.body)
        expect(button('New topic')).toBeUndefined()
    })
    it('not where no topic can begin, where one begins already, or if nothing can be changed', async () => {
        place = null
        await click()
        expect([button('New topic'), props.isThere, here.value.open()]).toEqual([undefined, false, false])
        place = { ...PLACE, isBegin: true }
        topics = [{ section: 9 }]
        await click()
        expect(button('New topic')).toBeUndefined()
        topics = []
        await click()
        expect(button('New topic')).toBeDefined()
        props.canBegin = false
        await settle()
        expect([button('New topic'), props.isThere]).toEqual([undefined, false])
    })
    it('the form says before which words, Enter saves, and the cursor is back in the text', async () => {
        await click()
        button('New topic').click()
        await settle()
        expect([document.querySelector('.topic-here__form label').textContent, button('New topic')]).toEqual(['New topic before “kommen wir zum Zelt”', undefined])
        await submit() // nothing typed yet
        expect(props.addTopic).not.toHaveBeenCalled()
        await type('Zelt ')
        await submit()
        expect(props.addTopic.mock.calls).toEqual([[PLACE, 'Zelt']])
        expect([document.querySelector('.topic-here__form'), document.activeElement === text, showUndo.mock.lastCall[0]]).toEqual([null, true, 'Topic “Zelt” begins at 00:00:42'])
        showUndo.mock.lastCall[1]()
        expect(answer.takeBack).toHaveBeenCalledOnce()
    })
    it('with an agenda the next item stands there, for this place, and one Enter saves it', async () => {
        place = { ...PLACE, pos: 12 }
        choices = vi.fn(() => ({ items: [{ title: 'Budget', number: '1.', isTopic: true }, { title: 'Zelt', number: '2.', isTopic: false }], next: 1 }))
        here.value.open()
        await settle()
        expect([choices.mock.calls, document.querySelector('.topic-here__form input').value]).toEqual([[[12]], 'Zelt'])
        await submit()
        expect(props.addTopic.mock.calls).toEqual([[place, 'Zelt']])
    })
    describe('in the heading of a topic', () => {
        const FEST = { own: 'Fest', title: 'Fest', start: 30, end: 90, pos: 7 }
        let timeline, way
        beforeEach(async () => {
            place = null
            topic = FEST
            timeline = reactive({ isFromText: false, showsActions: false, focusActions: vi.fn(() => timeline.showsActions), chosenTopic: null, canEditTopics: true, canMove: true, reach: { earlier: true, later: false }, chooseInText: vi.fn((chosen, wayBack) => { timeline.chosenTopic = chosen; timeline.isFromText = Boolean(chosen); way = wayBack ?? way }), renameChosen: vi.fn(() => true), removeChosen: vi.fn(() => { timeline.chosenTopic = null; return true }), stepTopic: vi.fn(async () => {}) })
            props.timeline = timeline
            await nextTick()
        })
        const tools = () => document.querySelector('.topic-here__tools')
        const press = (name, target = text) => { const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }); target.dispatchEvent(event); return event }

        it('there is the same as below the timeline, where it is chosen as well, and no new topic', async () => {
            await click()
            expect([...tools().querySelectorAll('button')].map(b => b.textContent.trim())).toEqual(['Rename', 'Remove', 'One sentence earlier', 'One sentence later'])
            expect([tools().getAttribute('aria-label'), button('New topic'), timeline.chosenTopic.own, props.isThere]).toEqual(['Topic “Fest”', undefined, 'Fest', true])
            expect([button('One sentence later').getAttribute('aria-disabled'), button('One sentence later').title]).toEqual(['true', expect.stringContaining('No further')])
            text.dispatchEvent(new Event('input', { bubbles: true }))
            await nextTick()
            expect([tools(), timeline.chosenTopic]).toEqual([null, null])
            await click()
            topic = null
            await key('keyup', 'ArrowDown')
            expect([tools(), timeline.chosenTopic]).toEqual([null, null])
        })
        it('with the open timeline in sight nothing stands there twice, and it changes at once', async () => {
            timeline.showsActions = true
            await click()
            expect([tools(), timeline.chosenTopic.own]).toEqual([null, 'Fest'])
            timeline.showsActions = false
            await settle()
            expect([Boolean(tools()), timeline.chosenTopic.own]).toEqual([true, 'Fest'])
            timeline.showsActions = true
            await settle()
            expect([tools(), timeline.chosenTopic.own]).toEqual([null, 'Fest'])
            // Another one was chosen in the timeline itself: that is not ours
            timeline.isFromText = false
            timeline.showsActions = false
            await settle()
            expect(tools()).toBe(null)
        })
        it('whoever is on a button beside the heading does not lose it when the timeline comes into sight', async () => {
            press('ArrowDown')
            await key('keyup', 'ArrowDown')
            press('Tab')
            expect(document.activeElement).toBe(button('Rename'))
            button('Remove').focus()
            const there = document.body.appendChild(document.createElement('button'))
            timeline.focusActions.mockImplementation(() => { there.focus(); return true })
            timeline.showsActions = true
            await settle()
            expect([timeline.focusActions.mock.lastCall, tools(), document.activeElement === there, timeline.chosenTopic?.own]).toEqual([[1], null, true, 'Fest'])
            there.remove()
        })
        it('a step that brings the timeline into sight leaves the buttons under the mouse, until that is gone', async () => {
            await click()
            timeline.stepTopic = vi.fn(async () => { timeline.showsActions = true })
            let isOver = true
            tools().matches = () => isOver
            button('One sentence earlier').click()
            await settle()
            expect(tools()).not.toBe(null)
            isOver = false
            tools().dispatchEvent(new MouseEvent('mouseleave'))
            await settle()
            expect([tools(), timeline.chosenTopic.own]).toEqual([null, 'Fest'])
        })
        it('without a mouse: Tab, or Esc and the letter, leads to the buttons of the timeline, and from there back or on', async () => {
            timeline.showsActions = true
            press('ArrowDown')
            await key('keyup', 'ArrowDown')
            expect(document.querySelector('[role="status"]').textContent).toContain('Press Tab')
            expect([press('Tab').defaultPrevented, timeline.focusActions.mock.calls.length]).toEqual([true, 1])
            text.blur()
            way.resume()
            await settle()
            expect([document.activeElement === text, timeline.chosenTopic.own]).toEqual([true, 'Fest'])
            press('Escape')
            text.blur()
            expect(here.value.open()).toBe(true)
            await settle()
            expect(timeline.focusActions.mock.calls.length).toBe(2)
            way.back()
            expect([document.activeElement === text, timeline.chosenTopic]).toEqual([true, null])
            // On: to what follows the text, otherwise Tab would lead round and round
            const next = document.body.appendChild(Object.assign(document.createElement('button'), { textContent: 'next' }))
            way.goOn()
            expect(document.activeElement).toBe(next)
            next.remove()
        })
        it('not while a better text is on its way, or where there is no timeline', async () => {
            timeline.canEditTopics = false
            await click()
            expect(tools()).toBe(null)
            props.timeline = null
            await click()
            expect(tools()).toBe(null)
        })
        it('without a mouse: Tab leads from the heading to the buttons, a screen reader is told, and Esc leads back', async () => {
            press('ArrowDown')
            await key('keyup', 'ArrowDown')
            expect(document.querySelector('[role="status"]').textContent).toContain('Press Tab')
            expect(press('Tab').defaultPrevented).toBe(true)
            expect(document.activeElement).toBe(button('Rename'))
            press('Escape', document.activeElement)
            await nextTick()
            expect([tools(), document.activeElement === text, timeline.chosenTopic]).toEqual([null, true, null])
            // Elsewhere Tab is that of the text
            topic = null
            await key('keyup', 'ArrowDown')
            expect(press('Tab').defaultPrevented).toBe(false)
        })
        it('or Esc out of the text and then the letter for a new topic', async () => {
            await key('keyup', 'ArrowDown')
            press('Escape')
            text.blur()
            expect(here.value.open()).toBe(true)
            await settle()
            expect(document.activeElement).toBe(button('Rename'))
        })
        it('another name in a form with the present one, and the cursor is back in the heading', async () => {
            await click()
            button('Rename').click()
            await settle()
            expect([document.querySelector('.topic-here__form label').textContent, document.querySelector('.topic-here__form input').value]).toEqual(['Name of the topic', 'Fest'])
            await type('Sommerfest')
            await submit()
            expect([timeline.renameChosen.mock.calls, document.activeElement === text, Boolean(tools())]).toEqual([[['Sommerfest']], true, true])
        })
        it('a step: the same button keeps the focus, and the cursor goes along', async () => {
            await click()
            const earlier = button('One sentence earlier')
            earlier.focus()
            earlier.click()
            earlier.click() // the first one is not done yet
            await settle()
            expect([timeline.stepTopic.mock.calls, toTopic.mock.calls.length, button('One sentence earlier') === earlier, document.activeElement === earlier]).toEqual([[['earlier']], 1, true, true])
        })
        it('removed: the cursor goes to what was said there', async () => {
            await click()
            button('Remove').click()
            await settle()
            expect([timeline.removeChosen.mock.calls.length, toSpoken.mock.calls.length, tools(), document.activeElement === text]).toEqual([1, 1, null, true])
        })
    })
    it('Esc goes back to the cursor', async () => {
        expect(here.value.open()).toBe(true)
        await settle()
        document.querySelector('.topic-here__form input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await settle()
        expect([document.querySelector('.topic-here__form'), props.focusText.mock.calls.length]).toEqual([null, 1])
    })
    it('if somebody is writing there, what was typed stays', async () => {
        here.value.open()
        await settle()
        await type('Zelt')
        answer = 'busy'
        await submit()
        expect([document.querySelector('.topic-here__form input').value, showError.mock.lastCall[0]]).toEqual(['Zelt', 'Somebody is writing there right now. Please try again in a moment.'])
    })
    it('while others have it open the form says why it begins with the passage; and if they have only just come, before the next Enter', async () => {
        await click()
        button('New topic').click()
        await settle()
        expect(document.querySelector('.topic-here__why')).toBe(null)
        answer = 'shared'
        place = { ...PLACE, isBegin: true, isPassage: true, cursor: { pos: 9, at: 4 }, words: 'Also, kommen wir zum Zelt' }
        await type('Zelt')
        await submit()
        expect([showError.mock.calls.length, document.querySelector('.topic-here__why').textContent.includes('open elsewhere'), document.querySelector('.topic-here__form label').textContent, document.querySelector('.topic-here__form input').value]).toEqual([1, true, 'New topic before “Also, kommen wir zum Zelt”', 'Zelt'])
        answer = { start: 30, takeBack: vi.fn(() => true) }
        await submit()
        expect(props.addTopic.mock.lastCall[0]).toMatchObject({ isPassage: true })
        expect(document.querySelector('.topic-here__form')).toBe(null)
    })
    it('with others, where a topic begins already: a word instead of a second heading', async () => {
        place = { ...PLACE, isBegin: true, isPassage: true, cursor: { pos: 9, at: 4 } }
        topics = [{ section: 9 }]
        await click()
        button('New topic').click()
        await settle()
        expect([document.querySelector('.topic-here__form'), showInfo.mock.calls.map(([text]) => text)]).toEqual([null, [expect.stringMatching(/begins at 00:00:30 already.*open elsewhere/)]])
    })
    it('while it waits for others, a second Enter does nothing', async () => {
        here.value.open()
        await settle()
        await type('Zelt')
        let done
        props.addTopic.mockImplementation(() => new Promise((resolve) => { done = resolve }))
        await submit()
        await submit()
        expect([props.addTopic.mock.calls.length, button('Saving …')?.textContent.trim()]).toEqual([1, 'Saving …'])
        done(answer)
        await settle()
        expect(document.querySelector('.topic-here__form')).toBeNull()
    })
})
