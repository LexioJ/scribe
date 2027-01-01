import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcButton: { props: ['disabled'], render() { return h('button', { disabled: this.disabled }, this.$slots.default?.()) } },
        NcEmptyContent: { props: ['name', 'description'], render() { return h('div', { class: 'empty' }, `${this.name}. ${this.description}`) } },
        NcNoteCard: { render() { return h('div', this.$slots.default?.()) } },
    }
})

import ResultHeader from '../../src/components/ResultHeader.vue'
import { silentText } from '../../src/utils/savedText.js'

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

it('the right signs of the title come with the document, but not over what somebody is typing', async () => {
    const props = open({ title: 'Was kostet das-' })
    document.body.append(root)
    const field = root.querySelector('#scribe-title')
    props.title = 'Was kostet das?'
    await nextTick()
    expect(field.value).toBe('Was kostet das?')
    field.focus()
    field.value = 'Das neue Da'
    field.dispatchEvent(new Event('input'))
    props.title = 'Was kostet das!'
    await nextTick()
    expect(field.value).toBe('Das neue Da')
    root.remove()
})

it('the button for the search becomes the field, in a place that is always there: nothing else changes', async () => {
    const props = open({ canShare: true, isSearching: false })
    const all = buttons().map(flat)
    expect(all.at(-1)).toBe('Search in the text')
    const place = root.querySelector('.result__search')
    props.isSearching = true
    await nextTick()
    expect(buttons().map(flat)).toEqual(all.slice(0, -1))
    expect([root.querySelector('.result__search'), place.children.length]).toEqual([place, 0])
})

it('not a word was recognized: it says so, what became of the sound, and what can be done', () => {
    const silent = silentText({ hasSound: true, hasMicrophone: true })
    open({ file: null, audioFile: { fileId: 8, path: '/Scribe/Team.webm' }, isNew: true, silent })
    expect(flat(root)).toContain('Not a word was recognized, so there is no text from speech. Only the sound recording is saved. If somebody was speaking, check which microphone is selected.')
    app.unmount()
    open({ file: null, silent: silentText({ hasSound: false, hasMicrophone: false }) })
    expect(flat(root.querySelector('.empty'))).toBe('Nothing was saved. Not a word was recognized, so there is no text from speech. The sound was not kept. Check whether the meeting can be heard on this computer.')
    app.unmount()
    // Loud enough: whoever has chosen the wrong language must not look for the fault in the microphone
    expect(silentText({ hasSound: true, hasMicrophone: true, hasHeardVoice: true })).toBe('Not a word was recognized, so there is no text from speech. Only the sound recording is saved. Check which language is selected, or try it once more.')
    open({ file: null })
    expect(flat(root.querySelector('.empty'))).toContain('or you chose not to keep the text')
})

it('no copy is left after the administrators sign out: it says until when, and what saves the text', async () => {
    const until = new Date(2026, 11, 31, 14, 30).getTime()
    const all = open({ isTextUnsaved: true, isKept: true })
    expect(flat(root)).toContain('It is kept on this device')
    all.storesUntil = until
    await nextTick()
    const time = new Date(until).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })
    expect(flat(root)).toContain('Scribe tries it until about')
    expect(flat(root).replace(/\s/g, ' ')).toMatch(new RegExp(`${time.slice(0, 1)}.*:30`))
    expect(flat(root)).toContain('“Copy text” saves the text.')
    expect(flat(root)).not.toContain('It is kept on this device')
})
