import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcButton: { props: ['disabled'], render() { return h('button', { disabled: this.disabled }, this.$slots.default?.()) } },
        NcEmptyContent: { render: () => h('div') },
        NcNoteCard: { render() { return h('div', this.$slots.default?.()) } },
    }
})

import ResultHeader from '../../src/components/ResultHeader.vue'

let app, root
const open = (props) => {
    const all = reactive({ title: 'Team', folder: '/Scribe', file: { fileId: 7, path: '/Scribe/Team.md' }, isDictation: false, hasPeople: true, ...props })
    root = document.createElement('div')
    app = createApp({ render: () => h(ResultHeader, all) })
    app.mount(root)
    return all
}
const flat = element => element.textContent.replace(/\s+/g, ' ').trim()
const buttons = () => [...root.querySelectorAll('.result__actions button')]
const wait = () => root.querySelector('.result__wait') && flat(root.querySelector('.result__wait'))
afterEach(() => app.unmount())

it('says at the grey buttons which ones they are, and until when', async () => {
    const props = open({ canCorrect: false })
    expect(buttons().filter(({ disabled }) => disabled).map(flat)).toEqual(['Correct a word', 'Check names'])
    expect(wait()).toBe('Available again as soon as Scribe is done with the text: “Correct a word” and “Check names”.')
    // Its place stays, so that nothing below moves
    props.canCorrect = true
    await nextTick()
    expect(root.querySelector('.result__wait').classList).toContain('result__later')
    app.unmount()
    open({})
    expect(wait()).toBeNull()
})

it.each([[{ isDictation: true, hasPeople: false, hasAi: true }], [{ isDictation: true, hasPeople: false }], [{ hasPeople: false }], [{}]])('names exactly those that are grey: %o', (props) => {
    open({ ...props, canCorrect: false })
    const grey = buttons().filter(({ disabled }) => disabled).map(button => flat(button).replace(/ ?\(with AI\)$/, ''))
    expect(wait().match(/“[^”]+”/g)).toEqual(grey.map(name => `“${name}”`))
})

it('while a transcript opens, every button has its place already: nothing moves when it is there', async () => {
    const props = open({ isDictation: null, hasPeople: false })
    const before = buttons().map(flat)
    const hidden = () => buttons().filter(button => button.classList.contains('result__later')).map(flat)
    expect(hidden()).toEqual(['Create minutes', 'Check names'])
    Object.assign(props, { isDictation: false, hasPeople: true })
    await nextTick()
    expect(buttons().map(flat)).toEqual(before)
    expect(hidden()).toEqual([])
})
