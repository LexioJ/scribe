import { afterAll, afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import CaptionView from '../../src/components/CaptionView.vue'

/** jsdom knows no layout: the test says how high everything is */
const watching = new Set()
const grow = () => watching.forEach(tell => tell())
class Sizes { constructor(tell) { this.tell = tell } observe() { watching.add(this.tell) } unobserve() {} disconnect() { watching.delete(this.tell) } }
beforeAll(() => { globalThis.ResizeObserver = Sizes })
afterAll(() => { delete globalThis.ResizeObserver })

it('shows no line for a full stop that came late', () => {
    const root = document.createElement('div')
    const segments = ['Über die neuen Räume', '.', 'Gibt es Fragen?'].map((text, startTime) => ({ text, startTime }))
    const app = createApp(CaptionView, { segments, liveText: 'Ja' })
    app.mount(root)
    expect([...root.querySelectorAll('.captions__text p')].map(p => p.textContent.trim())).toEqual(['Über die neuen Räume', 'Gibt es Fragen?', 'Ja'])
    app.unmount()
})

describe('what is standing in a line stays there', () => {
    let app, root, state
    /** What one sees: a new line is a passage */
    const seen = () => [...root.querySelectorAll('.captions__text span')].map(span => (span.classList.contains('captions__begins') ? '\n' : '') + span.textContent).filter(Boolean).join(' ').replaceAll(' \n', '\n')
    const show = async (texts, liveText, speaker = 'A') => { state.segments = texts.map((text, i) => ({ text: text.replace('B:', ''), startTime: i, speaker: text.startsWith('B:') ? 'B' : 'A' })); state.liveText = liveText; state.speaker = liveText ? speaker : null; await nextTick() }
    beforeEach(() => {
        vi.useFakeTimers()
        root = document.createElement('div')
        state = shallowReactive({ segments: [], liveText: '', speaker: null })
        app = createApp({ render: () => h(CaptionView, { ...state }) })
        app.mount(root)
    })
    afterEach(() => { app.unmount(); vi.useRealTimers() })

    it('a sentence that is finished while the next one stands there already tears nothing apart', async () => {
        await show([], 'Es regnet herein. Herr Berger')
        await show(['Es regnet herein.'], 'Herr Berger sagt')
        expect(seen()).toBe('Es regnet herein. Herr Berger sagt')
        await show(['Es regnet herein.', 'Herr Berger sagt es.'], 'Und')
        expect(seen()).toBe('Es regnet herein. Herr Berger sagt es. Und')
    })
    it('also if the browser has no text for a moment in between', async () => {
        await show([], 'Es regnet herein. Herr Berger')
        await show(['Es regnet herein.'], '')
        vi.advanceTimersByTime(10)
        await show(['Es regnet herein.'], 'Herr Berger')
        expect(seen()).toBe('Es regnet herein. Herr Berger')
    })
    it('after a pause a passage begins, and stays one', async () => {
        await show([], 'Es regnet herein.')
        await show(['Es regnet herein.'], '')
        vi.advanceTimersByTime(2000)
        await show(['Es regnet herein.'], 'Herr')
        expect(seen()).toBe('Es regnet herein.\nHerr')
        await show(['Es regnet herein.', 'Herr Berger kommt.'], 'Er')
        expect(seen()).toBe('Es regnet herein.\nHerr Berger kommt. Er')
    })
    it('also if Chrome goes on listening: nothing that stands there moves, whatever becomes of the full stop', async () => {
        await show([], 'Es regnet herein')
        vi.advanceTimersByTime(1600)
        await show([], 'Es regnet herein. Herr')
        expect(seen()).toBe('Es regnet herein.\nHerr')
        await show([], 'Es regnet herein, Herr Berger sagt')
        expect(seen()).toBe('Es regnet herein,\nHerr Berger sagt')
        await show(['Es regnet herein. Herr Berger sagt es.'], 'Und')
        expect(seen()).toBe('Es regnet herein.\nHerr Berger sagt es. Und')
    })
    it('a pause within a sentence begins nothing, and a full stop that comes later neither', async () => {
        await show([], 'Guten Morgen. Das kostet')
        vi.advanceTimersByTime(4000)
        await show(['Guten Morgen. Das kostet'], '')
        vi.advanceTimersByTime(4000)
        await show(['Guten Morgen. Das kostet'], '9000')
        expect(seen()).toBe('Guten Morgen. Das kostet 9000')
        await show(['Guten Morgen. Das kostet'], '9000 Euro. Ja')
        await show(['Guten Morgen. Das kostet'], '9000. Euro ja')
        expect(seen()).toBe('Guten Morgen. Das kostet 9000. Euro ja')
    })
    it('a long one ends with its sentence, but only where the next one was not standing there', async () => {
        const long = 'Wort '.repeat(59) + 'Ende'
        await show([], `${long} Herr Berger`)
        await show([`${long}.`], 'Herr Berger sagt etwas')
        expect(seen()).toBe(`${long}. Herr Berger sagt etwas`)
        await show([`${long}.`], 'Herr Berger sagt etwas. Und')
        expect(seen()).toBe(`${long}. Herr Berger sagt etwas.\nUnd`)
        // "Dr." ends nothing
        const doctor = `${long} Dr. Wallner`
        await show([`${long}.`, 'Herr Berger sagt etwas.'], doctor)
        expect(seen()).toBe(`${long}. Herr Berger sagt etwas.\n${doctor}`)
    })
    it('without any full stops one begins after a pause', async () => {
        await show(['es regnet herein'], '')
        vi.advanceTimersByTime(2000)
        await show(['es regnet herein'], 'Herr')
        expect(seen()).toBe('es regnet herein\nHerr')
    })
    it('if the finished text has fewer words, the same word begins it', async () => {
        await show([], 'Wir treffen uns um halb acht')
        vi.advanceTimersByTime(1600)
        await show([], 'Wir treffen uns um halb acht. Bitte pünktlich')
        await show(['Wir treffen uns um 7:30.'], 'Bitte pünktlich sein')
        expect(seen()).toBe('Wir treffen uns um 7:30. Bitte pünktlich sein'.replace(' Bitte', '\nBitte'))
    })
    it('also if nothing is running behind it, and in the pause after it', async () => {
        await show([], 'Wir treffen uns um halb acht')
        vi.advanceTimersByTime(1600)
        await show([], 'Wir treffen uns um halb acht. Bitte pünktlich sein')
        await show(['Wir treffen uns um 7:30. Bitte pünktlich sein.'], '')
        expect(seen()).toBe('Wir treffen uns um 7:30.\nBitte pünktlich sein.')
        vi.advanceTimersByTime(3000)
        await show(['Wir treffen uns um 7:30. Bitte pünktlich sein.'], 'Danke')
        expect(seen()).toBe('Wir treffen uns um 7:30.\nBitte pünktlich sein.\nDanke')
    })
    it.each([
        ['without full stops and pauses', 'wort', 200, 120],
        ['in a language without spaces', '今日は新しい部屋について話します。', 40, 8],
    ])('a passage has an end %s', async (_, word, count, most) => {
        for (let i = 1; i <= count; i++) { await show([], Array(i).fill(word).join(' ')); vi.advanceTimersByTime(200) }
        const lengths = seen().split('\n').map(line => line.split(' ').length)
        expect(lengths.length).toBeGreaterThan(1)
        expect(Math.max(...lengths)).toBeLessThanOrEqual(most)
    })
    it('sentences without any running text begin one after a pause', async () => {
        await show(['Es regnet herein.'], '')
        vi.advanceTimersByTime(10_000)
        await show(['Es regnet herein.', 'Herr Berger kommt.'], '')
        expect(seen()).toBe('Es regnet herein.\nHerr Berger kommt.')
    })
    it('as long as the server does not know who is speaking, nothing jumps down and up again', async () => {
        await show([], 'Es regnet herein.')
        await show(['Es regnet herein.'], 'Herr', null)
        expect(seen()).toBe('Es regnet herein. Herr')
        await show(['Es regnet herein.'], 'Herr Berger', 'A')
        expect(seen()).toBe('Es regnet herein. Herr Berger')
        await show(['Es regnet herein.', 'Herr Berger kommt.'], '')
        expect(seen()).toBe('Es regnet herein. Herr Berger kommt.')
    })
    it('the server notices only later that it is somebody else: what is standing there stays', async () => {
        await show(['Ja.'], 'Und was kommt von der')
        await show(['Ja.', 'Und was kommt'], 'von der Gemeinde', 'B')
        expect(seen()).not.toContain('\nvon')
        // … and the next sentence of that person begins a passage
        await show(['Ja.', 'Und was kommt'], 'von der Gemeinde? Voriges', 'B')
        expect(seen()).toBe('Ja. Und was kommt von der Gemeinde?\nVoriges')
        await show(['Ja.', 'Und was kommt', 'B:von der Gemeinde? Voriges Jahr war es mehr.'], 'Heuer', 'B')
        expect(seen()).toBe('Ja. Und was kommt von der Gemeinde?\nVoriges Jahr war es mehr. Heuer')
    })
    it('if the server takes that back, nothing begins', async () => {
        await show(['Ja.'], 'Und was kommt von der')
        await show(['Ja.'], 'Und was kommt von der Gemeinde?', 'B')
        await show(['Ja.'], 'Und was kommt von der Gemeinde? Voriges', 'A')
        expect(seen()).toBe('Ja. Und was kommt von der Gemeinde? Voriges')
    })
    it('what has begun below stays there if the server changes its mind about the person', async () => {
        await show([], 'Es regnet herein.')
        await show(['Es regnet herein.'], 'Herr Berger', 'B')
        await show(['Es regnet herein.'], 'Herr Berger kommt', 'A')
        expect(seen()).toBe('Es regnet herein.\nHerr Berger kommt')
        await show(['Es regnet herein.', 'Herr Berger kommt.'], '')
        expect(seen()).toBe('Es regnet herein.\nHerr Berger kommt.')
    })
    it('another person begins one', async () => {
        await show([], 'Es regnet herein.')
        await show(['Es regnet herein.'], 'Wirklich?', 'B')
        expect(seen()).toBe('Es regnet herein.\nWirklich?')
        await show(['Es regnet herein.', 'B:Wirklich?'], 'Ja', 'A')
        expect(seen()).toBe('Es regnet herein.\nWirklich?\nJa')
    })
})

describe('looking back while somebody goes on speaking', () => {
    let app, root, state, height, box
    const now = () => root.querySelector('.captions__now')
    let clock = 0
    /** After a pause, so that each one is a passage */
    const say = async (text) => { clock += 5000; state.segments = [...state.segments, { text, startTime: state.segments.length }]; height += 100; await nextTick(); grow(); await nextTick() }
    const scrollTo = async (top) => { box.scrollTop = top; box.dispatchEvent(new Event('scroll')); await nextTick() }
    beforeEach(async () => {
        vi.spyOn(Date, 'now').mockImplementation(() => clock)
        root = document.body.appendChild(document.createElement('div'))
        state = shallowReactive({ segments: [], liveText: '' })
        app = createApp({ render: () => h(CaptionView, { ...state }) })
        app.mount(root)
        box = root.querySelector('.captions__text')
        height = 300
        let top = 0
        Object.defineProperties(box, { clientHeight: { value: 300 }, scrollHeight: { get: () => height }, scrollTop: { get: () => top, set: (to) => { top = Math.max(0, Math.min(to, height - 300)) } } })
        await nextTick()
        for (let i = 1; i <= 20; i++) await say(`Satz ${i}.`)
    })
    afterEach(() => { app.unmount(); root.remove(); vi.restoreAllMocks() })

    it('everything that was said is still there, and the newest line is in sight', () => {
        expect(root.querySelectorAll('.captions__old')).toHaveLength(20)
        expect(box.scrollTop).toBe(height - 300)
        expect(now()).toBeNull()
    })

    it('nothing pulls them to the end, and they see that somebody goes on speaking', async () => {
        await scrollTo(400)
        await say('Noch etwas.')
        state.liveText = 'Und Sie, Frau Huber'
        await nextTick()
        expect(box.scrollTop).toBe(400)
        // Together with what came before: two words alone say nothing
        expect(now().querySelector('p').textContent).toBe('Noch etwas. Und Sie, Frau Huber')
        state.liveText = ''
        await nextTick()
        expect(now().textContent).toContain('Noch etwas.')
    })

    it('one click leads back to the end, and from then on it goes along again', async () => {
        await scrollTo(400)
        now().querySelector('button').click()
        await nextTick()
        await nextTick()
        expect(now()).toBeNull()
        expect(box.scrollTop).toBe(height - 300)
        expect(document.activeElement).toBe(box)
        await say('Noch etwas.')
        expect(box.scrollTop).toBe(height - 300)
    })

    it('so does whoever scrolls to the end', async () => {
        await scrollTo(400)
        await scrollTo(height)
        expect(now()).toBeNull()
    })

    describe('from passage to passage', () => {
        /** Every passage is 100 px high, except the last ones: they fit into the window together */
        const place = () => { box.getBoundingClientRect = () => ({ top: 0 }); root.querySelectorAll('[data-passage]').forEach((p, i) => { p.getBoundingClientRect = () => ({ top: 8 + i * 100 - box.scrollTop }) }) }
        const button = (label) => root.querySelector(`.captions__steps [aria-label="${label}"]`)
        const press = async (key, options = {}) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }); (options.target ?? document.body).dispatchEvent(event); box.dispatchEvent(new Event('scroll')); await nextTick(); return event }
        const found = () => root.querySelector('.captions__found')?.textContent ?? null
        beforeEach(place)

        it('the arrow key goes back one at a time, and shows which one it is', async () => {
            expect(box.scrollTop).toBe(2000)
            await press('ArrowLeft')
            expect([box.scrollTop, found()]).toEqual([1900, 'Satz 20.'])
            await press('ArrowLeft')
            expect([box.scrollTop, found()]).toEqual([1800, 'Satz 19.'])
            await press('ArrowRight')
            expect([box.scrollTop, found()]).toEqual([1900, 'Satz 20.'])
            expect(now()).not.toBeNull()
            // Behind the last one is the end, and it goes along again
            await press('ArrowRight')
            expect([box.scrollTop, found(), now()]).toEqual([2000, null, null])
        })

        it('so do the buttons, and at the beginning nothing happens', async () => {
            for (let i = 0; i < 25; i++) { button('One passage back').click(); box.dispatchEvent(new Event('scroll')); await nextTick() }
            expect([box.scrollTop, found()]).toEqual([0, 'Satz 1.'])
            button('One passage on').click()
            expect(box.scrollTop).toBe(100)
        })

        it('the buttons are only there if there is something to look back at, also when just the window has changed', async () => {
            const isAway = () => root.querySelector('.captions__steps').classList.contains('captions__steps--away')
            expect(isAway()).toBe(false)
            height = 300 // all of it fits
            grow()
            await nextTick()
            expect(isAway()).toBe(true)
            height = 900
            grow()
            await nextTick()
            expect(isAway()).toBe(false)
        })

        it('no other key is taken away, and none works in a field or a dialog', async () => {
            for (const options of [{ key: 'ArrowUp' }, { key: 'ArrowLeft', shiftKey: true }, { key: 'ArrowLeft', altKey: true }]) expect((await press(options.key, options)).defaultPrevented).toBe(false)
            const target = document.body.appendChild(document.createElement('input'))
            expect((await press('ArrowLeft', { target })).defaultPrevented).toBe(false)
            target.remove()
            const dialog = document.body.appendChild(document.createElement('div'))
            dialog.setAttribute('role', 'dialog')
            expect((await press('ArrowLeft')).defaultPrevented).toBe(false)
            dialog.remove()
            expect(box.scrollTop).toBe(2000)
        })

        it('whoever has switched the keys off in Nextcloud has none here, but the buttons', async () => {
            app.unmount()
            app = createApp({ render: () => h(CaptionView, { ...state }) })
            app.provide('scribeHasKeys', false)
            app.mount(root)
            await nextTick()
            expect(button('One passage back').title).toBe('One passage back')
            expect((await press('ArrowLeft')).defaultPrevented).toBe(false)
        })
    })

    it('a screen reader reads every finished piece once, and never the running text: it would begin anew with every word', async () => {
        state.liveText = 'Und jetzt kommt'
        await scrollTo(400)
        const read = [...root.querySelectorAll('[aria-live]')]
        expect(read).toHaveLength(1)
        expect(read[0].textContent).not.toContain('Und jetzt')
        expect(read[0].querySelectorAll('p')).toHaveLength(20)
        expect(now().querySelector('p').getAttribute('aria-hidden')).toBe('true')
        // The same elements as before: a new one would be read once more
        const [first] = read[0].children
        await say('Noch etwas.')
        expect(read[0].children[0]).toBe(first)
    })
})

describe('how somebody reads best', () => {
    let app
    let root
    let kept
    const open = async () => {
        root = document.createElement('div')
        app = createApp(CaptionView, { segments: [] })
        app.mount(root)
        await nextTick()
    }
    const size = () => root.querySelector('.captions__text').style.fontSize
    const press = async (label) => { [...root.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.trim()) === label).click(); await nextTick() }
    beforeEach(() => {
        kept = new Map()
        vi.stubGlobal('localStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) })
    })
    afterEach(() => { app.unmount(); vi.unstubAllGlobals() })

    it('stays the same the next time', async () => {
        await open()
        expect(size()).toBe('40px')
        await press('Larger text')
        await press('Light background')
        app.unmount()
        await open()
        expect(size()).toBe('48px')
        expect(root.querySelector('.captions--light')).toBeTruthy()
    })

    it('begins a little smaller in a small window: otherwise three lines are all there is', async () => {
        vi.stubGlobal('innerHeight', 384)
        await open()
        expect(size()).toBe('32px')
    })

    it('also works where nothing can be kept, or something strange was', async () => {
        kept.set('scribe-captions', '{"size":"huge"}')
        await open()
        expect(size()).toBe('40px')
        app.unmount()
        vi.stubGlobal('localStorage', { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } })
        await open()
        await press('Larger text')
        expect(size()).toBe('48px')
    })
})

it('says that everything is being saved, and is not greyed out like something that cannot be used: people read it to be sure', async () => {
    const root = document.body.appendChild(document.createElement('div'))
    const state = shallowReactive({ isKept: false })
    const app = createApp({ render: () => h(CaptionView, { segments: [], ...state, onKeep: () => { state.isKept = true } }) })
    app.mount(root)
    const button = () => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === 'Keep text')
    expect(root.textContent).toContain('Not saved so far')
    button().focus()
    button().click()
    await nextTick()
    await nextTick()
    expect(button()).toBeUndefined()
    expect(root.textContent).not.toContain('Not saved so far')
    // The pressed button is gone: a screen reader reads this in its place, and Tab goes on from here
    expect(document.activeElement.textContent.trim()).toBe('Everything is being saved')
    expect(document.activeElement.tagName).toBe('P')
    app.unmount()
    root.remove()
})
