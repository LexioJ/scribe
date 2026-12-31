import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ platformName: 'Cloud' }) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna', displayName: 'Anna' }) }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))
vi.mock('@nextcloud/vue', async () => {
    const { defineComponent, h } = await import('vue')
    const element = tag => defineComponent({ setup: (props, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map(slot => slot())) })
    const NcButton = defineComponent({ setup: (props, { slots, attrs }) => () => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) })
    return { NcAvatar: element('i'), NcButton, NcLoadingIcon: element('i'), NcNoteCard: element('div'), NcPopover: element('div') }
})

import { createFakeTiptap } from './fakeTiptap.js'
import NotesView from '../../src/components/NotesView.vue'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { addNote, readNotes } from '../../src/utils/notesDocument.js'
import { appendSection } from '../../src/utils/transcriptDocument.js'

let app, root, editor, live, props, view, answer
const events = []
const text = () => root.textContent.replace(/\s+/g, ' ')
const button = label => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const click = async (label) => { expect(button(label), label).toBeTruthy(); button(label).click(); await nextTick(); await nextTick() }
const textarea = () => root.querySelector('textarea')
const type = async (value) => { textarea().value = value; textarea().dispatchEvent(new Event('input')); await nextTick() }
const submit = async () => { root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true })); await nextTick(); await nextTick() }

beforeEach(async () => {
    const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } }
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Sommerfest</h1><hr>')
    appendSection(editor, { text: 'Wir beschließen, das Fest findet im Stadtpark statt.', startTime: 60, endTime: 70 }, 'Anna')
    addNote(editor, { kind: 'decision', text: 'Das Fest ist im Stadtpark', person: '', at: 60 })
    live = useLiveNotes({ inDocument: (change, ...args) => change(editor, ...args), runTask: () => new Promise((resolve) => { answer = resolve }) })
    live.hasAi.value = true
    live.open(7)
    events.length = 0
    view = ref(null)
    props = shallowReactive({ live, inApp: true, isOver: false, isReadonly: false, day: new Date(2026, 11, 14), people: [] })
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(NotesView, { ...props, ref: view, onGoto: (...args) => events.push(args) }, { below: () => h('p', 'below the list') }) })
    app.mount(root)
    await nextTick()
})
afterEach(() => {
    app.unmount()
    root.remove()
    vi.unstubAllGlobals()
})

it('there is no chat, no call and nobody else', async () => {
    expect(text()).not.toMatch(/chat|call|shared|Others/)
    expect(button('Post in the chat: Das Fest ist im Stadtpark')).toBeUndefined()
    await click('Change: Das Fest ist im Stadtpark')
    await click('Remove')
    expect(readNotes(editor)).toEqual([])
    root.querySelector('.notes__removed button').remove()
    expect(text()).not.toMatch(/chat|call|shared|Others/)
})

it('leads to the place with the words, because the times are not exact after the more accurate text', async () => {
    root.querySelector('.note__time').click()
    expect(events).toEqual([[60, expect.objectContaining({ text: 'Das Fest ist im Stadtpark' })]])
})

it('after the end, a button opens an empty form: nobody means the last sentence any more', async () => {
    props.isOver = true
    await nextTick()
    expect(text()).toContain('Is something missing?')
    await click('Decision')
    expect(textarea().value).toBe('')
    expect(root.querySelector('.note__others')).toBeNull()
    await type('Beginn um 14 Uhr')
    await submit()
    expect(readNotes(editor)).toContainEqual({ kind: 'decision', text: 'Beginn um 14 Uhr', person: '', at: null })
})

it('… and suggestions stand below the list, but one with an open form stays where somebody is typing', async () => {
    live.refresh()
    answer('### 1 Decisions\nHelfer bekommen ein Essen [00:01:00]\nMusik gibt es beim Fest bis zehn [00:01:00]')
    await new Promise(resolve => setTimeout(resolve))
    await nextTick()
    root.querySelector('.notes__new')?.click()
    await nextTick()
    await click('Change: Helfer bekommen ein Essen')
    await type('Alle Helfer bekommen ein Essen')
    const field = textarea()
    props.isOver = true
    await nextTick()
    expect(textarea()).toBe(field)
    expect(field.value).toBe('Alle Helfer bekommen ein Essen')
    expect(text()).not.toContain('Musik')
    expect(text()).toContain('below the list')
    expect(view.value.editedId).toBe(live.suggestions.value.find(({ text }) => text.includes('Helfer')).id)
    await submit()
    expect(readNotes(editor).map(({ text }) => text)).toContain('Alle Helfer bekommen ein Essen')
})

it('says why nothing is proposed while the text is late', async () => {
    props.warning = 'The text is late'
    await nextTick()
    expect(text()).toContain('The text is late')
})

it('whoever may only read it finds no buttons that do nothing', async () => {
    props.isOver = props.isReadonly = true
    await nextTick()
    expect(text()).toContain('Das Fest ist im Stadtpark')
    expect(button('Change: Das Fest ist im Stadtpark')).toBeUndefined()
    expect(button('Decision')).toBeUndefined()
})

it('what somebody was typing is there again when they come back to this transcript', async () => {
    await click('Change: Das Fest ist im Stadtpark')
    await type('Das Fest ist im Schulhof')
    const unsaved = view.value.unsaved()
    await click('Cancel')
    await view.value.resume(unsaved)
    await nextTick()
    expect(textarea().value).toBe('Das Fest ist im Schulhof')
    await submit()
    expect(readNotes(editor).map(({ text }) => text)).toEqual(['Das Fest ist im Schulhof'])
})

it('"by Wednesday" counts from the day of the recording', async () => {
    props.isOver = true
    await nextTick()
    await click('Task')
    await type('Zelt bestellen bis Mittwoch')
    await submit()
    expect(readNotes(editor).at(-1).text).toMatch(/16/)
})
