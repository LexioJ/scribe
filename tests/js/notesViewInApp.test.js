import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

describe('an entry that may no longer hold', () => {
    const ask = async (changed, said = 'Der Stadtpark ist da gesperrt. Dann machen wir das Fest doch im Schulhof.') => {
        live.setAi(true)
        appendSection(editor, { text: said, startTime: 900, endTime: 910 }, 'Paul')
        // Only with so much more text it is worth a request of its own, behind the usual one
        for (let at = 1000; at < 1060; at += 10) appendSection(editor, { text: 'Darüber haben wir lange gesprochen. '.repeat(40).trim(), startTime: at, endTime: at + 9 }, 'Paul')
        live.refresh()
        await nextTick()
        const usual = answer
        usual('### 1 Decisions\n-')
        await vi.waitFor(() => expect(answer).not.toBe(usual))
        answer(`### 1 Changed later\n${changed}`)
        await vi.waitFor(() => expect(live.changes.value).toHaveLength(1))
        await nextTick()
    }
    it('goes with one step if it was dropped, with the quote and a way back', async () => {
        await ask('1: dropped [00:15:00]')
        expect(text()).toContain('Please check: Later in the conversation, this was probably dropped.')
        expect(text()).toContain('Paul, 15:00: “Der Stadtpark ist da gesperrt.')
        root.querySelector('.changed__quote button').click()
        expect(events.at(-1)[0]).toBe(900)
        await click('Remove')
        await vi.waitFor(() => expect(text()).toContain('Removed: Das Fest ist im Stadtpark'))
        expect(readNotes(editor)).toEqual([])
        await click('Undo')
        await vi.waitFor(() => expect(readNotes(editor)).toHaveLength(1))
        await vi.waitFor(() => expect(text()).toContain('this was probably dropped'))
    })
    describe('if something else was settled', () => {
        const FORM = 'form.note'
        beforeEach(async () => {
            await ask('1: Das Fest ist im Schulhof [00:15:00]', 'Dann muss ich noch in den Schulhof. Die Kinder warten schon.')
        })
        it('the hint says it and leads there, and nothing is taken over without the form', () => {
            expect(text()).toContain('Later in the conversation, they may have said: Das Fest ist im Schulhof')
            expect(text()).not.toContain('Die Kinder warten schon')
        })
        it('the form begins with it, says what stands there until now and what was said there, and changes nothing before it is saved', async () => {
            await click('Change …')
            expect(textarea().value).toBe('Das Fest ist im Schulhof')
            expect(document.activeElement).toBe(textarea())
            expect(text()).toContain('Until now: Das Fest ist im Stadtpark')
            expect(text()).toContain('Paul, 15:00: “Dann muss ich noch in den Schulhof. Die Kinder warten schon.”')
            // Only the speech the AI means leads somewhere
            expect(root.querySelectorAll('.note__speeches button')).toHaveLength(1)
            expect(root.querySelector('.note__speeches').getAttribute('aria-label')).toBe('What was said before and after')
            // Whoever does not see the page hears what it was
            const described = textarea().getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id)?.textContent ?? '')
            expect(described.join(' ')).toContain('Until now: Das Fest ist im Stadtpark')
            expect(readNotes(editor)).toMatchObject([{ text: 'Das Fest ist im Stadtpark', at: 60 }])
            await submit()
            expect(readNotes(editor)).toMatchObject([{ text: 'Das Fest ist im Schulhof', at: 900 }])
            await vi.waitFor(() => expect(live.changes.value).toEqual([]))
            expect(document.activeElement.getAttribute('aria-label')).toBe('Change: Das Fest ist im Schulhof')
        })
        it('“Cancel” leads back to the hint', async () => {
            await click('Change …')
            await click('Cancel')
            expect(root.querySelector(FORM)).toBeNull()
            expect(readNotes(editor)).toMatchObject([{ text: 'Das Fest ist im Stadtpark' }])
            expect(document.activeElement.textContent.trim()).toBe('Change …')
        })
        it('what somebody has typed counts, also the old words: then the hint is settled', async () => {
            await click('Change …')
            await type('Das Fest ist im Stadtpark')
            await submit()
            expect(readNotes(editor)).toMatchObject([{ text: 'Das Fest ist im Stadtpark', at: 60 }])
            await vi.waitFor(() => expect(text()).not.toContain('Please check'))
        })
        it('comes back with all of it after somebody has looked elsewhere', async () => {
            await click('Change …')
            await type('Das Fest ist im Schulhof, bei Regen im Saal')
            const unsaved = view.value.unsaved()
            await click('Cancel')
            await view.value.resume(unsaved)
            await nextTick()
            expect(textarea().value).toBe('Das Fest ist im Schulhof, bei Regen im Saal')
            expect(text()).toContain('Until now: Das Fest ist im Stadtpark')
            expect(text()).toContain('Die Kinder warten schon')
        })
    })
    it('has no button and no quote if nothing proves it, only the way there', async () => {
        await ask('1: dropped [00:16:40]') // there they talk about something else
        expect(text()).toContain('Please check: Later in the conversation, this may have been dropped.')
        expect(text()).not.toContain('lange gesprochen')
        expect(button('Remove')).toBeUndefined()
        expect(button('Leave as it is')).toBeDefined()
        root.querySelector('.changed__quote button').click()
        expect(events.at(-1)[0]).toBe(1000)
    })
    it('stays without a word if it is right', async () => {
        await ask('1: Das Fest ist im Schulhof [00:15:00]')
        await click('Leave as it is')
        await vi.waitFor(() => expect(text()).not.toContain('Please check'))
        expect(readNotes(editor)).toMatchObject([{ text: 'Das Fest ist im Stadtpark' }])
        expect(document.activeElement.getAttribute('aria-label')).toBe('Change: Das Fest ist im Stadtpark')
    })
    it('cannot be replaced by whoever may only read', async () => {
        await ask('1: Das Fest ist im Schulhof [00:15:00]')
        props.isReadonly = true
        await nextTick()
        expect(button('Change …')).toBeUndefined()
    })
})

describe('the AI has looked through the finished text, and something else was said later about entries', () => {
    const look = () => live.addFound({ answers: [], entries: live.notes.value, checks: ['### 1 Changed later\n1: Das Fest ist im Schulhof [00:15:00]\n2: dropped [00:15:20]'] })
    const place = () => document.activeElement.closest('.note')?.textContent
    beforeEach(async () => {
        addNote(editor, { kind: 'decision', text: 'Es gibt eine Tombola', person: '', at: 60 })
        appendSection(editor, { text: 'Dann machen wir das Fest doch im Schulhof.', startTime: 900, endTime: 910 }, 'Paul')
        appendSection(editor, { text: 'Die Tombola lassen wir weg.', startTime: 920, endTime: 925 }, 'Anna')
        props.isOver = true
        live.look()
        live.hear()
        await nextTick()
    })
    it('counts those nobody knew before', async () => {
        expect(await look()).toMatchObject({ count: 0, hints: 2 })
        expect(await look()).toMatchObject({ hints: 0 })
    })
    it('leads from one to the next, and without a mouse to its button', async () => {
        await look()
        await nextTick()
        const places = []
        for (let i = 0; i < 3; i++) { view.value.showHint({ detail: 0 }); places.push(place()) }
        expect(places.map(words => words.includes('Tombola') ? 'raffle' : 'place')).toEqual(['place', 'raffle', 'place'])
    })
    it('with the mouse the focus stays where it is, and without any hint nothing happens', async () => {
        view.value.showHint({ detail: 0 })
        await look()
        await nextTick()
        view.value.showHint({ detail: 1 })
        expect(document.activeElement).toBe(document.body)
    })
})
