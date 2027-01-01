import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null }))
vi.mock('@nextcloud/axios', () => ({ default: {} }))
vi.mock('../../src/utils/platform.js', () => ({ platformName: () => 'My Cloud' }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcButton: (props, { slots, attrs }) => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) }
})

import { waitForAnswer } from '../../src/composables/useReachable.js'
import LookThrough from '../../src/components/LookThrough.vue'

const MIN = 60_000
let app, root, known, events
const reading = (more = {}) => ({ state: 'reading', done: 0, known: 0, total: 9, missing: 0, startedAt: Date.now(), answeredAt: Date.now(), count: null, ...more })
async function show(more = {}) {
    known = shallowReactive({ run: null, hasTitle: true, isTextComing: false, ...more })
    events = []
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(LookThrough, { ...known, onStart: () => { events.push('start'); known.run = reading() }, onCancel: () => { events.push('cancel'); known.run = null }, onShown: () => events.push('shown'), onShowHint: () => events.push('hint') }) })
    app.mount(root)
    await nextTick()
}
const text = () => root.textContent.replace(/\s+/g, ' ')
const button = name => [...root.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === name)
beforeEach(() => vi.useFakeTimers())
afterEach(() => { app.unmount(); root.remove(); vi.useRealTimers() })

it('says who gets the text before anybody presses', async () => {
    await show()
    expect(text()).toContain('The AI set up in My Cloud gets the whole text once')
    button('Look through the text').click()
    expect(events).toEqual(['start'])
})
it('waits for the more accurate text, and says why', async () => {
    await show({ isTextComing: true })
    expect([button('Look through the text').disabled, text().includes('as soon as the more accurate text is there')]).toEqual([true, true])
})
describe('while the AI is reading', () => {
    it('says how far it is, how long it takes, and that nobody has to wait here', async () => {
        await show({ run: reading() })
        expect(text()).toContain('0 of 8 parts are done')
        expect(text()).toContain('about 9 more minutes')
        expect(text()).toContain('you can go on with something else in Scribe')
        await vi.advanceTimersByTimeAsync(3 * MIN)
        known.run = { ...known.run, done: 3, answeredAt: Date.now() }
        await nextTick()
        expect(text()).toContain('3 of 8 parts are done')
        expect(text()).toContain('about 6 more minutes')
        await vi.advanceTimersByTimeAsync(5 * MIN)
        expect(text()).toContain('longer than usual')
    })
    it('and when it puts everything together', async () => {
        await show({ run: reading({ done: 8 }) })
        expect(text()).toContain('putting together what it has found')
    })
    it('says calmly that there is no connection, below the button so that it does not move, and Cancel works', async () => {
        await show({ run: reading() })
        const line = root.querySelector('.no-connection')
        expect([line.getAttribute('role'), line.textContent.trim(), button('Cancel').compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING]).toEqual(['status', '', 4])
        const isBack = waitForAnswer(new AbortController().signal)
        await vi.advanceTimersByTimeAsync(10_000)
        expect(line.textContent).toContain('My Cloud cannot be reached at the moment. Scribe goes on trying by itself.')
        button('Cancel').click()
        expect(events).toEqual(['cancel'])
        isBack()
        await nextTick()
        expect(text()).not.toContain('cannot be reached')
    })
    it('the second click of a double click does not end it at once', async () => {
        await show()
        button('Look through the text').click()
        await nextTick()
        button('Cancel').click()
        expect(events).toEqual(['start'])
        await vi.advanceTimersByTimeAsync(1000)
        button('Cancel').click()
        expect(events).toEqual(['start', 'cancel'])
    })
    it('the focus stays here without lying on a button, and goes on to the suggestions', async () => {
        await show()
        button('Look through the text').focus()
        button('Look through the text').click()
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(root.querySelector('section'))
        known.run = { ...known.run, state: 'done', count: 4 }
        await nextTick()
        await nextTick()
        expect(events).toEqual(['start', 'shown'])
    })
    it.each([
        ['no answer', { state: 'failed' }], ['nothing new', { state: 'done', count: 0 }], ['a part without an answer', { state: 'done', missing: 1, count: 0 }],
    ])('the focus is not lost with the button it was on: %s', async (_, end) => {
        await show({ run: reading() })
        button('Cancel').focus()
        known.run = { ...known.run, ...end }
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(root.querySelector('section'))
        expect(events).toEqual([])
    })
    it('whoever is somewhere else is not fetched', async () => {
        await show({ run: reading() })
        known.run = { ...known.run, state: 'done', count: 4 }
        await nextTick()
        await nextTick()
        expect([events, document.activeElement]).toEqual([[], document.body])
    })
})
it.each([
    [{ state: 'failed' }, 'The AI did not answer.', 'Try again'],
    [{ state: 'interrupted', done: 5 }, 'interrupted. 5 of 8 parts are done already', 'Go on reading'],
    [{ state: 'done', missing: 1, count: 3 }, 'no answer about one part', 'Try again'],
    [{ state: 'done', missing: 2, count: 3 }, 'no answer about 2 parts', 'Try again'],
    [{ state: 'done', count: 0 }, 'has found nothing new', 'Look through the text again'],
    [{ state: 'done', count: 3 }, '', 'Look through the text again'],
])('%j', async (run, words, name) => {
    await show({ run: reading(run) })
    expect(text()).toContain(words)
    button(name).click()
    expect(events).toEqual(['start'])
})
describe('something else was said later about what stands above', () => {
    const NOTHING = 'has found nothing new'
    it.each([[1, 'about one entry in the overview', 'Show the entry'], [3, 'about 3 entries in the overview', 'Show the next one']])('%i: it says so, and leads there', async (hintCount, words, name) => {
        await show({ run: reading({ state: 'done', count: 0, hints: hintCount }), hintCount })
        expect([text().includes(words), text().includes(NOTHING)]).toEqual([true, false])
        button(name).click()
        expect(events).toEqual(['hint'])
    })
    it('goes as soon as everything is decided, and does not claim afterwards that nothing was found', async () => {
        await show({ run: reading({ state: 'done', count: 0, hints: 1 }), hintCount: 1 })
        known.hintCount = 0
        await nextTick()
        expect([button('Show the entry'), text().includes('said later'), text().includes(NOTHING)]).toEqual([undefined, false, false])
    })
    it('not before the AI has looked through the text', async () => {
        await show({ run: null, hintCount: 1 })
        expect(text()).not.toContain('said later')
    })
})
