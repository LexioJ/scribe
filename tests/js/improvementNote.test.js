import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const plain = tag => (props, { slots }) => h(tag, slots.default?.())
    return { NcButton: plain('button'), NcNoteCard: plain('div') }
})
vi.mock('../../src/utils/platform.js', () => ({ platformName: () => 'Nextcloud' }))
import ImprovementNote from '../../src/components/ImprovementNote.vue'

let app
afterEach(() => app.unmount())
function read(props) {
    const root = document.createElement('div')
    app = createApp({ render: () => h(ImprovementNote, { state: 'working', ...props }) })
    app.mount(root)
    return root.textContent.replace(/\s+/g, ' ').trim()
}
const MINUTES = 60

it.each([
    [null, 'After a long recording, this can take half an hour or longer.'], // begun before an update
    [5 * MINUTES, 'This can take a few minutes.'],
    [45 * MINUTES, 'This can take a quarter of an hour or longer.'],
    [125 * MINUTES, 'This can take half an hour or longer.'], // it was 39.5 minutes
    [240 * MINUTES, 'This can take an hour or longer.'],
])('after %s seconds of sound it says: %s', (seconds, words) => {
    const text = read({ seconds })
    expect(text).toContain(words)
    expect(text.match(/this (takes|can take)/gi)).toHaveLength(1)
    // Servers differ, nobody can keep a promise
    expect(text).not.toContain('takes')
    expect(text).toContain('You can close this page, Nextcloud will notify you.')
})
it('promises nothing for an import either', () => {
    expect(read({ isImport: true })).toContain('This can take a third of its length or longer.')
})
it('says which text the minutes are based on until then', () => {
    expect(read({})).toContain('Until then, minutes are based on the present text.')
})
it('a dictation has no voices to tell apart, and no minutes', () => {
    expect(read({ isDictation: true, seconds: 5 * MINUTES })).toBe('Scribe is writing a more accurate version from the sound. This can take a few minutes. You can close this page, Nextcloud will notify you.')
})
