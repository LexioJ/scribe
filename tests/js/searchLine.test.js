import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcButton: { props: ['disabled'], render() { return h('button', { type: 'button', disabled: this.disabled }, this.$slots.default?.()) } } }
})

import SearchLine from '../../src/components/SearchLine.vue'
import { announcement } from '../../src/utils/announce.js'

let app, content, text, line, going, closed, away
const heading = (name, from, to) => `<p><strong>${name}</strong> <em>(00:0${from}:00 - 00:0${to}:00)</em></p>`
const highlights = new Map()
const pale = () => highlights.get('scribe-found')?.ranges.length ?? 0
const strong = () => { const [range] = highlights.get('scribe-found-now')?.ranges ?? []; return range && range.startContainer.parentElement.textContent }
const field = () => line.querySelector('input')
const place = () => [line.querySelector('.search__count')?.textContent, line.querySelector('.search__place').textContent].filter(Boolean).join(' · ')
const flush = async () => { await vi.advanceTimersByTimeAsync(0); await nextTick() }
async function type(words) {
    field().value = words
    field().dispatchEvent(new Event('input'))
    await flush()
}
async function press(key, options = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    field().dispatchEvent(event)
    // As a browser does it
    if (key === 'Enter' && !event.defaultPrevented) line.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
    await flush()
}
async function open(startsWith = '') {
    app = createApp({ render: () => h(SearchLine, { content, getText: () => away ? null : text, startsWith, onGo: where => going.push(where), onClose: range => closed.push(range && String(range)) }) })
    app.mount(line)
    await flush()
    await vi.advanceTimersByTimeAsync(1) // Vue ignores events from the moment in which it has begun to listen
}
beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('CSS', { highlights })
    vi.stubGlobal('Highlight', class { constructor(...ranges) { this.ranges = ranges } })
    highlights.clear()
    announcement.value = ''
    going = []
    closed = []
    away = false
    document.body.innerHTML = '<div id="line"></div><div id="content"><div class="ProseMirror"></div></div>'
    line = document.querySelector('#line')
    content = document.querySelector('#content')
    text = content.firstChild
    text.innerHTML = `<ul><li><p>Strom ablesen</p></li></ul>${heading('Peter Wolf', 1, 2)}<p>Der Strom kostet zu viel. Und das Zelt?</p>${heading('Hanna', 3, 4)}<p>Welcher Strom?</p>`
})
afterEach(() => {
    app?.unmount()
    app = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it('counts, says who and when, and marks all of them, the current one more strongly', async () => {
    await open()
    expect(document.activeElement).toBe(field())
    expect(place()).toBe('')
    await type('strom')
    expect(place()).toBe('1 of 3')
    expect([pale(), strong()]).toEqual([3, 'Strom ablesen'])
    await press('Enter')
    expect(place()).toBe('2 of 3 · Peter Wolf, 00:01:00')
    expect(announcement.value).toBe('2 of 3, Peter Wolf, 00:01:00: Der Strom kostet zu viel.')
    await press('Enter')
    await press('Enter')
    expect(place()).toBe('1 of 3')
    await press('Enter', { shiftKey: true })
    expect(place()).toBe('3 of 3 · Hanna, 00:03:00')
    expect(going).toEqual([{ start: 60, isStep: true }, { start: 180, isStep: true }, { start: null, isStep: true }, { start: 180, isStep: true }])
})

it('says it only once somebody has stopped typing', async () => {
    await open()
    for (const words of ['Z', 'Ze', 'Zel', 'Zelt']) {
        await type(words)
        await vi.advanceTimersByTimeAsync(200)
    }
    expect(announcement.value).toBe('')
    await vi.advanceTimersByTimeAsync(700)
    expect(announcement.value).toBe('1 of 1, Peter Wolf, 00:01:00: Und das Zelt?')
    expect(going).toEqual([{ start: 60, isStep: false }])
})

it('says that there is nothing, and forgets it with an empty field', async () => {
    await open()
    await type('Dach')
    expect(place()).toBe('Not found')
    expect([...line.querySelectorAll('button')].map(({ disabled }) => disabled)).toEqual([true, true, false])
    await press('Enter')
    expect(announcement.value).toBe('Not found')
    await type(' ')
    expect([place(), pale()]).toEqual(['', 0])
})

it('Enter that chooses a character is no step', async () => {
    await open('strom')
    await press('Enter', { isComposing: true, shiftKey: true })
    await press('Escape', { isComposing: true })
    expect(closed).toEqual([])
})

it('counts anew when others change the text, stays at its hit, and says nothing', async () => {
    await open('strom')
    await press('Enter')
    announcement.value = ''
    going = []
    text.querySelector('li p').textContent = 'Strom, Strom und Strom'
    await vi.advanceTimersByTimeAsync(400)
    expect(place()).toBe('4 of 5 · Peter Wolf, 00:01:00')
    expect([announcement.value, going]).toEqual(['', []])
    // The document is closed for a moment, for a new title
    away = true
    content.append('x')
    await vi.advanceTimersByTimeAsync(400)
    expect(place()).toBe('4 of 5 · Peter Wolf, 00:01:00')
})

it('closes with Esc and hands over the hit; nothing stays marked', async () => {
    await open('zelt')
    expect(place()).toBe('1 of 1 · Peter Wolf, 00:01:00')
    await press('Escape')
    expect(closed).toEqual(['Zelt'])
    app.unmount()
    app = null
    expect(highlights.size).toBe(0)
    expect(text.innerHTML).not.toContain('mark')
    await vi.advanceTimersByTimeAsync(1000)
    expect(going).toEqual([])
})

it('the second click of a double click on its button does not press what has appeared below the mouse', async () => {
    await open('Strom')
    const close = line.querySelectorAll('button')[2]
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 2 })
    close.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true) // the cursor stays in the field
    close.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }))
    await flush()
    expect(closed).toEqual([])
    await vi.advanceTimersByTimeAsync(700)
    close.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }))
    await flush()
    expect(closed).toHaveLength(1)
})
it('without the Highlight API it is the paragraph of the current hit', async () => {
    vi.stubGlobal('Highlight', undefined)
    const running = new Set()
    Element.prototype.animate = function() { running.add(this); return { cancel: () => running.delete(this) } }
    await open('zelt')
    expect([...running]).toEqual([text.children[2]])
    app.unmount()
    app = null
    expect(running.size).toBe(0)
    delete Element.prototype.animate
})
it('a hit below the line that stays at the top of the text is not in sight: it is brought there', async () => {
    content.style.cssText = 'overflow-y: auto; scroll-padding-top: 44px'
    let at = 500
    Object.defineProperties(content, { scrollHeight: { value: 3000 }, clientHeight: { value: 400 }, scrollTop: { get: () => at, set: (y) => { at = y } } })
    content.getBoundingClientRect = () => ({ top: 100, bottom: 500 })
    const before = Range.prototype.getBoundingClientRect
    Range.prototype.getBoundingClientRect = () => ({ top: 620 - at, bottom: 640 - at }) // 20 px below the edge
    try {
        await open()
        await type('strom')
        await vi.advanceTimersByTimeAsync(50)
        expect(620 - at).toBeGreaterThanOrEqual(144)
        expect(640 - at).toBeLessThan(440)
    } finally { Range.prototype.getBoundingClientRect = before }
})
