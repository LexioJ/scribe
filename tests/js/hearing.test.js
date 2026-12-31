import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, effectScope, h, nextTick, reactive, ref, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = tag => (props, { slots, attrs }) => h(tag, attrs, Object.values(slots).map(slot => slot()))
    return { NcButton: element('button'), NcLoadingIcon: element('i'), NcNoteCard: element('div') }
})

import RecordingBar from '../../src/components/RecordingBar.vue'
import { useHearing } from '../../src/composables/useHearing.js'

let scope
let level
let words
let isActive
let hearing
beforeEach(() => {
    vi.useFakeTimers()
    level = ref(0)
    words = ref('')
    isActive = ref(true)
    scope = effectScope()
    hearing = scope.run(() => useHearing({ level, words, isActive }))
})
afterEach(() => { scope.stop(); vi.useRealTimers() })
const speak = async (seconds) => { for (let i = 0; i < seconds * 2; i++) { level.value = 0.2; await nextTick(); level.value = 0.01; await vi.advanceTimersByTimeAsync(500) } }

it('tells whoever hears nothing whether nobody speaks or the text is only late', async () => {
    expect(hearing.value).toBeNull()
    await speak(4)
    expect(hearing.value).toBe('soon')
    words.value = 'Guten Tag'
    await vi.advanceTimersByTimeAsync(500)
    expect(hearing.value).toBeNull()
    // Short pauses are part of speaking
    await vi.advanceTimersByTimeAsync(1500)
    expect(hearing.value).toBeNull()
    await vi.advanceTimersByTimeAsync(3000)
    expect(hearing.value).toBe('quiet')
    await speak(1)
    expect(hearing.value).not.toBe('quiet')
})

it('says nothing during a pause, and nothing old after it', async () => {
    await vi.advanceTimersByTimeAsync(5000)
    expect(hearing.value).toBe('quiet')
    isActive.value = false
    await nextTick()
    expect(hearing.value).toBeNull()
    await vi.advanceTimersByTimeAsync(60_000)
    isActive.value = true
    await vi.advanceTimersByTimeAsync(1000)
    expect(hearing.value).toBeNull()
})

it('stands beside the clock, but no screen reader has to say it every few seconds', async () => {
    const root = document.createElement('div')
    const props = shallowReactive({ state: 'recording', time: '00:12', hearing: 'quiet' })
    const app = createApp({ render: () => h(RecordingBar, props) })
    app.mount(root)
    expect(root.textContent).toContain('It is quiet right now')
    const said = root.querySelector('[role=status]').cloneNode(true)
    said.querySelectorAll('[aria-hidden]').forEach(element => element.remove())
    expect(said.textContent.trim()).toBe('Listening')
    // In its place, so that nothing moves
    expect([...root.querySelectorAll('.hidden-visually')].map(element => element.textContent.trim())).toEqual(['Listening'])
    props.hearing = 'soon'
    await nextTick()
    expect(root.textContent).toContain('The text is coming …')
    props.state = 'paused'
    await nextTick()
    expect(root.textContent).not.toContain('The text is coming …')
    expect(root.querySelector('.hidden-visually')).toBeNull()
    app.unmount()
})

it('on a busy computer the bar says first what becomes of the words, and more important things win', async () => {
    const root = document.createElement('div')
    const props = reactive({ state: 'recording', isOverloaded: true, hasOnlyText: true })
    const app = createApp({ render: () => h(RecordingBar, props) })
    app.mount(root)
    expect(root.querySelector('.bar__warning strong').textContent).toBe('Some words may be missing.')
    props.isServerAway = true
    await nextTick()
    expect(root.querySelector('.bar__warning strong').textContent).toBe('The recording goes on, the text may come later.')
    app.unmount()
})
