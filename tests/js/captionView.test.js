import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import CaptionView from '../../src/components/CaptionView.vue'

it('shows no line for a full stop that came late', () => {
    const root = document.createElement('div')
    const segments = ['Über die neuen Räume', '.', 'Gibt es Fragen?'].map((text, startTime) => ({ text, startTime }))
    const app = createApp(CaptionView, { segments, liveText: 'Ja' })
    app.mount(root)
    expect([...root.querySelectorAll('.captions__text p')].map(p => p.textContent)).toEqual(['Über die neuen Räume', 'Gibt es Fragen?', 'Ja'])
    app.unmount()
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
