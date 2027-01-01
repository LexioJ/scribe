import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, ref, shallowRef } from 'vue'

const state = vi.hoisted(() => ({ config: { language: 'de' }, hasAi: true }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => state[key] ?? fallback }))
vi.mock('@nextcloud/dialogs', () => ({ showConfirmation: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn(), showUndo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]), generateOcsUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna', displayName: 'Anna' }), getRequestToken: () => 'token' }))
const axios = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/vue', () => {
    const element = (tag) => defineComponent({ setup: (props, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map(slot => slot())) })
    return Object.fromEntries(['NcContent', 'NcAppContent', 'NcLoadingIcon', 'NcNoteCard', 'NcEmptyContent', 'NcPopover', 'NcAvatar', 'NcHotkeyList'].map(name => [name, element('div')]).concat([['NcKbd', element('kbd')], ['NcHotkey', defineComponent({ props: ['label'], setup: (props, { slots }) => () => h('li', [slots.hotkey(), ` ${props.label}`]) })], ['NcDialog', defineComponent({ props: ['name'], emits: ['closing'], setup: (props, { slots, emit }) => () => h('div', { role: 'dialog', onClosing: () => emit('closing') }, [h('h2', props.name), slots.default()]) })], ['NcButton', defineComponent({ setup: (props, { slots, attrs }) => () => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) })]]))
})
const stub = vi.hoisted(() => name => async () => ({ default: { name, render: () => null } }))
vi.mock('../../src/components/TranscriptList.vue', () => ({ default: { emits: ['open', 'new'], setup: (props, { emit }) => { fake.list = emit; return () => null } } }))
vi.mock('../../src/components/StartView.vue', stub('StartView'))
vi.mock('../../src/components/MinutesDialog.vue', stub('MinutesDialog'))
vi.mock('../../src/components/TranscriptOverview.vue', stub('TranscriptOverview'))
vi.mock('../../src/components/SectionPerson.vue', () => ({ default: { setup(props, { expose }) { expose({ isInUse: () => false, open() {}, openUnnamed() {} }); return () => null } } }))
vi.mock('../../src/components/PersonCard.vue', () => ({ default: { setup(props, { expose }) { expose({ isInUse: () => false, open() {}, openUnnamed() {} }); return () => null } } }))
vi.mock('../../src/components/CorrectionDialog.vue', stub('CorrectionDialog'))
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useSession.js', () => ({ useSession: (options) => Object.assign(fake.session, { options }) }))
vi.mock('../../src/composables/useTranscriptFiles.js', () => ({ useTranscriptFiles: () => ({ lookForSounds: async () => ({ sounds: fake.sounds ?? [], hasNone: !fake.sounds }), url: () => '/x.webm', files: fake.files = ref([]), isLoading: { value: false }, load: async () => { fake.files.value = fake.stored ?? [] } }) }))
vi.mock('../../src/composables/useImprovement.js', () => ({ useImprovement: (id, onReady, isWaiting) => { fake.onReady = onReady; fake.isWaiting = isWaiting; fake.improvementState = ref(null); return { state: fake.improvementState, isImport: ref(false), seconds: ref(null), hasNoVoice: ref(false), isOff: ref(false), isSentAnyway: ref(false), dismiss() {} } } }))

import { showError, showInfo, showSuccess, showUndo } from '@nextcloud/dialogs'
import App from '../../src/App.vue'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { addNote, readNotes, renamePerson } from '../../src/utils/notesDocument.js'
import { appendSection, listSections } from '../../src/utils/transcriptDocument.js'
import { createFakeTiptap } from './fakeTiptap.js'

let app, root, editor, session, resize
const isShown = (e) => { for (; e !== root; e = e.parentElement) if (!e || e.style.display === 'none') return false; return true }
const button = label => [...root.querySelectorAll('button')].find(b => isShown(b) && ([...b.childNodes].filter(({ nodeName }) => nodeName !== 'KBD').map(({ textContent }) => textContent).join('').replace(/\s+/g, ' ').trim() === label || b.getAttribute('aria-label') === label))
const click = async (label) => { expect(button(label), label).toBeTruthy(); button(label).click(); await nextTick(); await nextTick() }
const choose = async (label) => { [...root.querySelectorAll('.choice-bar label')].find(l => l.textContent.trim().startsWith(label)).querySelector('input').click(); await nextTick(); await nextTick() }
const isSeen = selector => isShown(root.querySelector(selector))
const setRoom = async (width, height = 800) => { resize.forEach(tell => tell([{ contentRect: { width, height } }])); await nextTick(); await nextTick() }
const type = async (value) => { const field = root.querySelector('.notes-panel textarea'); field.value = value; field.dispatchEvent(new Event('input')); await nextTick() }

async function mount() {
    app = createApp(App)
    app.mount(root)
    await nextTick()
}
/** Where somebody presses it: wherever the focus is */
/** … at: when, in milliseconds */
async function press(key, { at, ...options } = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })
    if (at !== undefined) Object.defineProperty(event, 'timeStamp', { value: at })
    document.activeElement.dispatchEvent(event)
    await vi.waitFor(async () => { await nextTick() })
    for (let i = 0; i < 6; i++) await nextTick()
    return event
}
const workspace = () => root.querySelector('.workspace')
const form = () => root.querySelector('form.note')
const kind = () => form()?.querySelector('.note__kind input:checked').closest('label').textContent.trim()
const submit = async () => { form().dispatchEvent(new Event('submit', { cancelable: true })); for (let i = 0; i < 4; i++) await nextTick() }
const written = () => readNotes(editor).map(note => note.text)
const listed = () => [...document.querySelectorAll('[role=dialog] li')].map(li => li.textContent.replace(/\s+/g, ' ').trim())
const person = (id, name) => ({ id, name, color: 'red', assignedUser: null })

beforeEach(async () => {
    vi.stubGlobal('localStorage', (() => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) } })())
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {}, length: 0 })
    resize = []
    vi.stubGlobal('ResizeObserver', class { constructor(tell) { resize.push(tell) } observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('CSS', undefined)
    navigator.sendBeacon = () => true
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Sommerfest</h1><p>Scribe - 14.12.2026, 08:30:37</p><hr>')
    appendSection(editor, { text: 'Wir beschließen, das Fest findet im Stadtpark statt.', startTime: 60, endTime: 70 }, 'Anna')
    appendSection(editor, { text: 'Paul bestellt das Zelt.', startTime: 80, endTime: 90 }, 'Eva')
    addNote(editor, { kind: 'decision', text: 'Das Fest ist im Stadtpark', person: '', at: 60 })
    const live = useLiveNotes({ inDocument: (change, ...args) => change(editor, ...args), runTask: () => new Promise(() => {}) })
    live.hasAi.value = true
    live.open(7)
    session = fake.session = {
        state: ref('recording'), problem: ref(null), purpose: ref('meeting'), title: ref('Sommerfest'), file: shallowRef({ fileId: 7, title: 'Sommerfest', path: '/x.md' }),
        audioFile: ref(null), audioFailed: ref(false), isBusy: ref(true), isTooQuiet: ref(false), hearing: ref(null), level: ref(0), isServerAway: ref(false), hasStopped: ref(false), goesOnWith: ref(null), lacksCall: ref(false), other: ref(null), isTextIncomplete: ref(false), isTextUnsaved: ref(false), hasOnlyText: ref(false), collectedText: ref(''), isTextAway: ref(false), isTitleComing: ref(false), isTextComing: ref(false), isWaitingForUser: ref(false), isDictation: ref(false),
        step: ref('idle'), time: ref('00:10'), speakers: ref([{ id: 'A', name: 'Anna', color: 'red', assignedUser: null }]), selectedSpeakerId: ref('A'), detectsSpeakers: ref(false), hasLostVoices: ref(false), liveText: ref(''), calmText: ref(''), isNewSentence: ref(false), liveSpeaker: ref(null), spokenSegments: ref([]), saidBy: ref({}),
        soundsUnderWay: ref(0), notesOf: computed(() => fake.session.file.value.fileId), notes: live, hasNotes: ref(true), expectsNotes: ref(false), isReadonly: ref(false), listPeople: () => [{ key: 'name:Anna', name: 'Anna', user: null }], readRest: vi.fn(), topic: ref(null), beginTopic: vi.fn(() => 760.4), addTopic: vi.fn(() => fake.takeBack), keepTopic: vi.fn(), unwrittenTopics: ref([]), look: { runs: new Map(), find: () => null, cancel: vi.fn() }, lookThrough: vi.fn(),
        getText: () => editor.getText(), isEditorReady: ref(true), getSections: () => listSections(editor), getTitle: () => undefined, keepOutOfTitle: () => false, getSectionElement: ({ start }) => root.querySelector(`[data-start="${start}"]`), getCurrentSection: () => -1, getCuts: () => [],
        getSelectedWord: () => '', countWord: () => 0, namePerson() {}, renameSpeaker() {}, addSpeaker: () => ({}), selectSpeaker() {}, replaceText: vi.fn(async change => change()), pause() {}, resume() {}, stop: async () => {}, close: async () => {}, open: async () => {},
    }
    root = document.body.appendChild(document.createElement('div'))
    await mount()
    root.querySelector('.workspace__editor').innerHTML = '<div class="ProseMirror"><p data-start="60">Anna (00:01:00 - 00:01:10)</p><p>Wir beschließen, das Fest findet im Stadtpark statt.</p><p data-start="80">Eva (00:01:20 - 00:01:30)</p><p>Paul bestellt das Zelt.</p></div>'
})
afterEach(() => {
    app.unmount()
    root.remove()
    vi.unstubAllGlobals()
})

describe('the two keys for the sound', () => {
    const ctrl = { ctrlKey: true }
    const text = () => root.querySelector('.ProseMirror')
    const tip = () => root.querySelector('.player__tip')?.textContent.replace(/\s+/g, ' ').trim()
    const writes = async () => { text().tabIndex = 0; text().focus(); await nextTick(); await nextTick() }
    const again = async () => {
        app.unmount(); root.innerHTML = ''
        session.state.value = 'recording'
        await mount()
        session.state.value = 'done'
        root.querySelector('.workspace__editor').innerHTML = '<div class="ProseMirror" contenteditable="true"><p>Paul bestellt das Zelt.</p></div>'
        await vi.waitFor(() => expect(root.querySelector('.player')).toBeTruthy())
    }
    beforeEach(async () => {
        fake.sounds = [{ fileId: 9, path: 'Scribe/x.webm', kind: 0 }]
        session.isBusy.value = false
        await again()
    })
    afterEach(() => { fake.sounds = null; delete window.OCP })

    it('are taken in the text and in a field beside it, and nothing is written', async () => {
        await writes()
        const [play, back] = [await press('.', ctrl), await press(',', ctrl)]
        expect([play.defaultPrevented, back.defaultPrevented, document.activeElement === text()]).toEqual([true, true, true])
        // The letters rest there
        expect((await press('d')).defaultPrevented).toBe(false)
        document.activeElement.blur()
        await setRoom(1300)
        await press('d')
        await type('Das Zelt ist bestellt')
        expect([(await press(',', ctrl)).defaultPrevented, form().querySelector('textarea').value, document.activeElement.tagName]).toEqual([true, 'Das Zelt ist bestellt', 'TEXTAREA'])
    })
    it('not while Scribe records', async () => {
        session.state.value = 'recording'
        await nextTick()
        await writes()
        expect((await press('.', ctrl)).defaultPrevented).toBe(false)
    })
    it('the hint comes when somebody begins to write, stays until it is answered, and never comes again', async () => {
        expect(tip()).toBeUndefined()
        await writes()
        expect(tip()).toContain('While you write:')
        root.querySelector('.player input').focus()
        await nextTick()
        root.querySelector('.player__tip button').focus()
        await nextTick()
        root.querySelector('.player__tip button').click()
        await nextTick()
        expect([tip(), document.activeElement.className.includes('player__play')]).toEqual([undefined, true])
        await again(); await writes()
        expect(tip()).toBeUndefined()
    })
    it('whoever uses them does not need the hint', async () => {
        await writes()
        await press('.', ctrl)
        expect(tip()).toBeUndefined()
    })
    it('they stand on the buttons and among the shortcuts, also if nothing else has a key', async () => {
        expect([...root.querySelectorAll('.player .player__key')].map(e => e.textContent)).toEqual(['Ctrl .', 'Ctrl ,'])
        session.hasNotes.value = false
        await nextTick()
        await press('?')
        expect(listed().join('|')).toMatch(/Ctrl.*Play and stop\|Ctrl.*Back 5 seconds/)
    })
    it('switched off in Nextcloud: no keys, no signs, no hint', async () => {
        window.OCP = { Accessibility: { disableKeyboardShortcuts: () => true } }
        await again(); await writes()
        expect([(await press('.', ctrl)).defaultPrevented, root.querySelectorAll('.player__key').length, tip()]).toEqual([false, 0, undefined])
    })
})

describe('the four letters', () => {
    it.each([['d', 'Decision'], ['t', 'Task'], ['o', 'Open question'], ['n', 'Note']])('%s opens the form for “%s”, with the cursor in it', async (key, label) => {
        await setRoom(1300)
        const event = await press(key)
        expect([kind(), document.activeElement.tagName]).toEqual([label, 'TEXTAREA'])
        // Otherwise the letter would stand in the text
        expect(event.defaultPrevented).toBe(true)
        expect(written()).toHaveLength(1)
    })
    it.each([1300, 1000, 683, 420])('type, Enter, and the next key works (%i px)', async (width) => {
        await setRoom(width)
        workspace().focus()
        for (const text of ['Wir fahren nach Graz', 'Wir bleiben zwei Tage']) {
            await press('d')
            expect(isShown(form())).toBe(true)
            await type(text)
            await submit()
            expect(written()).toContain(text)
            // Here the space bar means the recording, and not the button
            expect(document.activeElement).toBe(workspace())
        }
    })
    it('Esc closes it, stores nothing, and the next key works', async () => {
        await setRoom(1300)
        await press('t')
        await type('Etwas')
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        for (let i = 0; i < 4; i++) await nextTick()
        expect([form(), written().length, document.activeElement]).toEqual([null, 1, workspace()])
        await press('n')
        expect(kind()).toBe('Note')
    })
    it('whoever is in the overview stays there', async () => {
        await setRoom(1300)
        button('Task').focus()
        await press('d')
        await type('Wir fahren nach Graz')
        await submit()
        expect(document.activeElement).toBe(button('Decision'))
    })
    it('while somebody types, a letter is a letter', async () => {
        await setRoom(1300)
        await press('d')
        expect((await press('t')).defaultPrevented).toBe(false)
        expect(kind()).toBe('Decision')
    })
    it('what somebody has typed stays if they are elsewhere on the page, and they get back to it', async () => {
        await setRoom(1000)
        await press('d')
        await type('Halb fertig')
        await choose('People')
        workspace().focus()
        for (const key of ['t', '+']) {
            await press(key)
            expect([kind(), document.activeElement.value, isShown(form())]).toEqual(['Decision', 'Halb fertig', true])
            workspace().focus()
        }
        expect(root.querySelector('.person-form')).toBeNull()
    })
    it('bring the overview back if somebody has hidden it', async () => {
        await setRoom(1300)
        await click('Hide the overview')
        await press('d')
        expect([isShown(form()), document.activeElement.tagName]).toEqual([true, 'TEXTAREA'])
    })
    it('also work in a pause and after the end, but not for whoever may only read', async () => {
        await setRoom(1300)
        session.state.value = 'paused'
        await press('n')
        expect(kind()).toBe('Note')
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        session.isBusy.value = false
        session.state.value = 'done'
        await nextTick()
        await press('t')
        expect(kind()).toBe('Task')
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await nextTick()
        session.isReadonly.value = true
        await nextTick()
        expect((await press('t')).defaultPrevented).toBe(false)
        expect(form()).toBeNull()
    })
    it('do nothing without an overview, as in a dictation, but the space bar does', async () => {
        session.hasNotes.value = false
        session.purpose.value = 'dictation'
        session.pause = vi.fn()
        session.selectSpeaker = vi.fn()
        await nextTick()
        for (const key of ['d', 't', 'o', 'n', '+', '-', '1']) expect([key, (await press(key)).defaultPrevented]).toEqual([key, false])
        await press(' ')
        expect([session.pause.mock.calls.length, session.selectSpeaker.mock.calls.length]).toEqual([1, 0])
    })
    it('stand at their buttons, for the eyes and for screen readers', async () => {
        await setRoom(1300)
        const buttons = [...root.querySelectorAll('[data-capture]')]
        expect(buttons.map(b => [b.getAttribute('aria-keyshortcuts'), b.querySelector('kbd').textContent, b.querySelector('kbd').getAttribute('aria-hidden')])).toEqual([['d', 'D', 'true'], ['t', 'T', 'true'], ['o', 'O', 'true'], ['n', 'N', 'true']])
    })
})

describe('a key held down', () => {
    /** As the browser repeats it: to wherever the focus is by now */
    const hold = (key, code) => press(key, { code, repeat: true })
    const letGo = (key, code) => document.activeElement.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true }))
    it.each([['d', 'KeyD', 'TEXTAREA'], ['+', 'NumpadAdd', 'INPUT']])('%s does not type into the form it has just opened', async (key, code, tag) => {
        await setRoom(1300)
        workspace().focus()
        await press(key, { code, at: 1000 })
        const field = document.activeElement
        expect(field.tagName).toBe(tag)
        const heard = vi.fn()
        field.addEventListener('keydown', heard)
        for (let i = 0; i < 3; i++) expect((await hold(key, code)).defaultPrevented).toBe(true)
        expect([heard.mock.calls.length, document.activeElement === field]).toEqual([0, true])
        // A worn key bounces, faster than any finger
        letGo(key, code)
        expect([(await press(key, { code, at: 1030 })).defaultPrevented, (await hold(key, code)).defaultPrevented, heard.mock.calls.length]).toEqual([true, true, 0])
        // From now on it is a letter, held down or not
        letGo(key, code)
        expect((await press(key, { code, at: 1300 })).defaultPrevented).toBe(false)
        expect((await hold(key, code)).defaultPrevented).toBe(false)
    })
    it('another key is no part of it, and neither is the same one pressed anew, if nobody has heard that it was let go', async () => {
        await setRoom(1300)
        await press('d', { code: 'KeyD', at: 1000 })
        expect((await hold('x', 'KeyX')).defaultPrevented).toBe(false)
        // Whoever types at once loses nothing
        expect((await press('a', { code: 'KeyA' })).defaultPrevented).toBe(false)
        expect((await press('d', { code: 'KeyD', at: 1200 })).defaultPrevented).toBe(false)
        expect((await hold('d', 'KeyD')).defaultPrevented).toBe(false)
    })
    it.each([60, 115, 150])('whoever types a word with the same letter at once loses nothing: n, and “nur” after %i ms', async (ms) => {
        await setRoom(1300)
        workspace().focus()
        await press('n', { code: 'KeyN', at: 1000 })
        letGo('n', 'KeyN')
        const typed = []
        for (const [i, letter] of [...'nur'].entries()) {
            const event = await press(letter, { code: `Key${letter.toUpperCase()}`, at: 1000 + ms * (i + 1) })
            if (!event.defaultPrevented) typed.push(letter)
        }
        expect([kind(), typed.join('')]).toEqual(['Note', 'nur'])
    })
    it.each([[' ', 'Space'], ['-', 'NumpadSubtract']])('a hand that trembles presses “%s” twice or three times: it counts once, and later again', async (key, code) => {
        await setRoom(1300)
        const done = vi.fn(() => () => true)
        session.pause = session.resume = session.removeSpeaker = done
        session.speakers.value = [person('A', 'Anna'), person('B', 'Ben'), person('C', 'Eva')]
        workspace().focus()
        for (const [at, times] of [[1000, 1], [1040, 1], [1210, 1], [1380, 1], [1600, 2]]) {
            const event = await press(key, { code, at })
            letGo(key, code)
            expect([at, event.defaultPrevented, done.mock.calls.length]).toEqual([at, true, times])
        }
    })
    it('… and with + no second one stands in the field for the name, but a name is typed as fast as ever', async () => {
        await setRoom(1300)
        workspace().focus()
        await press('+', { code: 'NumpadAdd', at: 1000 })
        letGo('+', 'NumpadAdd')
        expect(document.activeElement.tagName).toBe('INPUT')
        expect((await press('+', { code: 'NumpadAdd', at: 1120 })).defaultPrevented).toBe(true)
        letGo('+', 'NumpadAdd')
        expect((await press('E', { code: 'KeyE', at: 1130 })).defaultPrevented).toBe(false)
        expect((await press('v', { code: 'KeyV', at: 1160 })).defaultPrevented).toBe(false)
    })
    it('another key in between is none of it: pause, and a note at once', async () => {
        await setRoom(1300)
        session.pause = vi.fn()
        workspace().focus()
        await press(' ', { code: 'Space', at: 1000 })
        await press('n', { code: 'KeyN', at: 1100 })
        expect([session.pause.mock.calls.length, kind()]).toEqual([1, 'Note'])
    })
    it('it opens nothing if it was pressed somewhere else', async () => {
        await setRoom(1300)
        workspace().focus()
        await hold('d', 'KeyD')
        expect(form()).toBeNull()
    })
})

describe('people', () => {
    it('+ opens the form with the cursor in it, wherever the people are', async () => {
        for (const [width, height] of [[1300, 800], [1000, 800], [683, 330], [420, 700]]) {
            await setRoom(width, height)
            workspace().focus()
            await press('+')
            expect([width, document.activeElement.closest('.person-form') !== null, isShown(document.activeElement)]).toEqual([width, true, true])
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            for (let i = 0; i < 6; i++) await nextTick()
            expect(document.activeElement).toBe(workspace())
        }
    })
    it('a name that is not applied yet is not lost to a letter', async () => {
        await setRoom(1000)
        await press('+')
        document.activeElement.value = 'Ev'
        document.activeElement.dispatchEvent(new Event('input'))
        workspace().focus()
        await press('d')
        expect([form(), document.activeElement.value]).toEqual([null, 'Ev'])
    })
    it('− leads to a name that is not applied yet, otherwise it would go with the person', async () => {
        session.removeSpeaker = vi.fn(() => () => true)
        session.speakers.value = [person('A', 'Anna'), person('B', 'Person 2')]
        await setRoom(1300)
        await click('Change name of Person 2')
        const field = root.querySelector('.person-form input')
        field.value = 'Beatr'
        field.dispatchEvent(new Event('input'))
        workspace().focus()
        await press('-')
        expect([session.removeSpeaker.mock.calls.length, document.activeElement === field, field.value]).toEqual([0, true, 'Beatr'])
    })
    it('− removes the lowest one, with a way back and without a question', async () => {
        const takeBack = vi.fn(() => true)
        session.removeSpeaker = vi.fn(() => takeBack)
        session.speakers.value = [person('A', 'Anna'), person('B', 'Ben & Co')]
        await nextTick()
        await press('-')
        expect(session.removeSpeaker.mock.calls).toEqual([['B']])
        expect(showUndo.mock.calls.at(-1)[0]).toBe('“Ben & Co” is removed')
        showUndo.mock.calls.at(-1)[1]()
        expect(takeBack).toHaveBeenCalledOnce()
    })
    it('… and says why not if they have said something', async () => {
        session.removeSpeaker = () => null
        session.speakers.value = [person('A', 'Anna'), person('B', 'Ben')]
        await nextTick()
        showUndo.mockClear()
        await press('-')
        expect(showInfo.mock.calls.at(-1)[0]).toContain('“Ben” stays')
        expect(showUndo).not.toHaveBeenCalled()
    })
    it('a digit chooses somebody, but not in a pause and not if the server tells the voices apart', async () => {
        session.selectSpeaker = vi.fn()
        session.speakers.value = [person('A', 'Anna'), person('B', 'Ben')]
        await nextTick()
        await press('2')
        await press('3')
        session.detectsSpeakers.value = true
        await press('1')
        session.detectsSpeakers.value = false
        session.state.value = 'paused'
        await nextTick()
        await press('1')
        expect(session.selectSpeaker.mock.calls).toEqual([['B']])
    })
    it('holding a key down counts once', async () => {
        session.pause = vi.fn()
        await press(' ')
        const event = await press(' ', { repeat: true })
        expect([session.pause.mock.calls.length, event.defaultPrevented]).toEqual([1, true])
    })
})

describe('the way out of the text', () => {
    const later = () => new Promise(resolve => setTimeout(resolve, 20))
    const inText = () => { const text = root.querySelector('.ProseMirror'); text.setAttribute('contenteditable', 'true'); text.tabIndex = 0; text.focus(); return text }
    it('Esc, and the keys work again', async () => {
        await setRoom(1300)
        inText()
        expect((await press('d')).defaultPrevented).toBe(false)
        expect(form()).toBeNull()
        // As Text does with every Esc
        root.querySelector('.ProseMirror').addEventListener('keydown', (event) => { event.preventDefault(); event.stopPropagation() })
        await press('Escape')
        await later()
        expect(document.activeElement).toBe(workspace())
        await press('d')
        expect(kind()).toBe('Decision')
    })
    it.each([['stops it', true], ['passes it on, as Text 9.0.0', false]])('the first Esc closes a list of Text, whether that %s', async (what, stops) => {
        const text = inText()
        const list = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'suggestion-list' }))
        text.addEventListener('keydown', (event) => { list.remove(); if (stops) event.stopPropagation() }, { once: true })
        await press('Escape')
        await later()
        expect([list.isConnected, document.activeElement]).toEqual([false, text])
        await press('Escape')
        await later()
        expect(document.activeElement).toBe(workspace())
    })
})

describe('the window', () => {
    it('opens with ? and lists only what works here and now', async () => {
        await setRoom(1300)
        session.speakers.value = [person('A', 'Anna'), person('B', 'Ben'), person('C', 'Eva')]
        await nextTick()
        await press('?', { shiftKey: true })
        expect(listed()).toEqual(['D Decision', 'T Task', 'O Open question', 'N Note', 'P New topic', 'Tab Go on to the person and the date of a task', 'Enter Save the entry', 'Esc Close the form without saving', '1 – 3 Choose who is speaking', '+ Add person', '− Remove the lowest person, as long as they have not said anything', 'Space bar Pause', '? Show the keyboard shortcuts'])
        // Nothing happens behind it
        await press('d')
        expect(form()).toBeNull()
        document.querySelector('[role=dialog]').dispatchEvent(new Event('closing'))
        await vi.waitFor(() => expect(document.activeElement).toBe(workspace()))
        expect(document.querySelector('[role=dialog]')).toBeNull()
    })
    it('knows a server that tells the voices apart, a pause and the end', async () => {
        await setRoom(1300)
        session.detectsSpeakers.value = true
        session.state.value = 'paused'
        await nextTick()
        await click('Keyboard shortcuts')
        expect(listed().join()).not.toContain('Choose who')
        expect(listed()).toContain('Space bar Continue')
        // After an entry was changed the focus is on its button, and there the space bar means that
        const aboutButtons = () => document.querySelector('[role=dialog]').textContent.includes('the space bar presses it instead')
        expect(aboutButtons()).toBe(true)
        session.isBusy.value = false
        session.state.value = 'done'
        await nextTick()
        expect(aboutButtons()).toBe(false)
        expect(listed()).toEqual(['D Decision', 'T Task', 'O Open question', 'N Note', 'Tab Go on to the person and the date of a task', 'Enter Save the entry', 'Esc Close the form without saving', '? Show the keyboard shortcuts'])
    })
})

describe('shortcuts are switched off in Nextcloud', () => {
    beforeEach(async () => {
        app.unmount()
        window.OCP = { Accessibility: { disableKeyboardShortcuts: () => true } }
        session.speakers.value = [person('A', 'Anna'), person('B', 'Ben')]
        await mount()
        await setRoom(1300)
    })
    afterEach(() => { delete window.OCP })
    it('no key does anything, also not those from before', async () => {
        session.pause = vi.fn()
        session.selectSpeaker = vi.fn()
        for (const key of ['d', 't', 'o', 'n', '+', '-', '?', '1', ' ']) expect([key, (await press(key)).defaultPrevented]).toEqual([key, false])
        expect([session.pause.mock.calls.length, session.selectSpeaker.mock.calls.length, form(), document.querySelector('[role=dialog]')]).toEqual([0, 0, null, null])
    })
    it('nothing on the page speaks of them, and the window says why there are none', async () => {
        expect(root.querySelector('kbd, [data-capture][aria-keyshortcuts]')).toBeNull()
        expect(root.querySelector('.people').textContent).not.toMatch(/Key 1|press/)
        await click('Keyboard shortcuts')
        const dialog = document.querySelector('[role=dialog]')
        expect(dialog.textContent).toContain('You have switched keyboard shortcuts off')
        expect([dialog.querySelector('li'), dialog.querySelector('a').getAttribute('target')]).toEqual([null, '_blank'])
    })
})

it('on a phone nothing is shown about keys', async () => {
    app.unmount()
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    await mount()
    expect(root.querySelector('kbd, [data-capture][aria-keyshortcuts], [data-keys]')).toBeNull()
})

describe('a new topic', () => {
    const field = () => [...root.querySelectorAll('.topic input')].find(isShown)
    const enter = async (title) => { field().value = title; field().dispatchEvent(new Event('input')); await nextTick() }
    const save = async () => { field().closest('form').dispatchEvent(new Event('submit', { cancelable: true })); for (let i = 0; i < 6; i++) await nextTick() }
    const escape = async () => { document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); for (let i = 0; i < 6; i++) await nextTick() }
    beforeEach(() => { Element.prototype.checkVisibility = function () { return isShown(this) }; fake.takeBack = vi.fn(() => true); showUndo.mockClear() })
    afterEach(() => { delete Element.prototype.checkVisibility })

    it.each([1300, 1000, 683, 420])('p, its title, Enter: stored with the second of the key, and the next key works (%i px)', async (width) => {
        await setRoom(width)
        workspace().focus()
        expect((await press('p', { code: 'KeyP' })).defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(field())
        expect(root.querySelector('label.kinds__topic').textContent.trim()).toBe('New topic from 12:40')
        await enter(' Sommerfest ')
        await save()
        expect(session.addTopic.mock.calls).toEqual([[' Sommerfest ', 760.4]])
        expect([field(), document.activeElement]).toEqual([undefined, workspace()])
        expect(showUndo.mock.calls.at(-1)[0]).toBe('Topic “Sommerfest” from 12:40')
        showUndo.mock.calls.at(-1)[1]()
        expect(fake.takeBack).toHaveBeenCalledOnce()
        await press('d')
        expect(kind()).toBe('Decision')
    })
    it('with the button, and the focus comes back to it', async () => {
        await setRoom(1300)
        await click('New topic')
        expect(document.activeElement).toBe(field())
        // The four buttons only hide, so nothing has another height
        expect([...root.querySelectorAll('[data-capture]')].every(b => b.closest('.kinds__away'))).toBe(true)
        await escape()
        expect([field(), session.addTopic.mock.calls.length, document.activeElement]).toEqual([undefined, 0, button('New topic')])
    })
    describe('one sentence earlier', () => {
        const step = (which) => [...root.querySelectorAll(`[data-step="${which}"]`)].find(isShown)
        const press2 = async (which) => { step(which).click(); for (let i = 0; i < 8; i++) await nextTick() }
        const begin = async () => { await setRoom(1300); await press('p'); await enter('Fest'); session.topic.value = 'Fest'; await save() }
        beforeEach(() => { session.moveTopic = vi.fn(async (topic, direction) => ({ canGoBack: direction === 'earlier', begins: 60, quote: 'Kommen wir zum Fest.', takeBack: null })) })

        it('stands beside the topic right after it was begun, and each click is another one', async () => {
            await setRoom(1300)
            expect(step('earlier')).toBeUndefined()
            await begin()
            expect([step('later'), step('earlier').textContent.trim()]).toEqual([undefined, 'One sentence earlier'])
            step('earlier').focus()
            const same = step('earlier')
            await press2('earlier')
            await press2('earlier')
            // The same element with the focus: Enter is the next sentence
            expect([document.activeElement, session.moveTopic.mock.calls]).toEqual([same, [[{ own: 'Fest' }, 'earlier'], [{ own: 'Fest' }, 'earlier']]])
            expect(showUndo.mock.calls.at(-1)[0]).toBe('Topic “Fest” now begins with: Kommen wir zum Fest.')
            showUndo.mock.calls.at(-1)[1]()
            expect(session.moveTopic.mock.calls.at(-1)[1]).toBe('later')
        })
        it('back to where it was: the button goes, and the focus does not get lost', async () => {
            await begin()
            await press2('earlier')
            step('later').focus()
            await press2('later')
            expect([step('later'), document.activeElement]).toEqual([undefined, step('earlier')])
        })
        it('at the topic before it says so, and keeps the focus', async () => {
            await begin()
            session.moveTopic.mockResolvedValue('limit')
            step('earlier').focus()
            await press2('earlier')
            expect(showError.mock.calls.at(-1)[0]).toBe('The topic cannot be moved any further.')
            expect([step('earlier').getAttribute('aria-disabled'), document.activeElement]).toEqual(['true', step('earlier')])
        })
        it('goes after a minute, but not away from under the focus, and with the next topic, another title or the end', async () => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
            try {
                await begin()
                step('earlier').focus()
                vi.advanceTimersByTime(61_000)
                await nextTick()
                expect(step('earlier')).toBeTruthy()
                workspace().focus()
                vi.advanceTimersByTime(61_000)
                await nextTick()
                expect(step('earlier')).toBeUndefined()
            } finally { vi.useRealTimers() }
            for (const end of [() => press('p'), () => { session.topic.value = 'Sommerfest 2' }, () => { session.state.value = 'finishing' }]) {
                session.state.value = 'recording'
                await nextTick()
                await begin()
                expect(step('earlier')).toBeTruthy()
                await end()
                await nextTick()
                await nextTick()
                expect(step('earlier')).toBeUndefined()
                await escape()
            }
        })
        it('without a document there is nothing to move', async () => {
            session.hasOnlyText.value = true
            await begin()
            expect(step('earlier')).toBeUndefined()
        })
    })
    it('Enter without a title stores nothing', async () => {
        await setRoom(1300)
        await press('p')
        await save()
        expect([field(), session.addTopic.mock.calls.length]).toEqual([undefined, 0])
    })
    it('in its field every key is a letter, and a key held down does not type into it', async () => {
        await setRoom(1300)
        workspace().focus()
        await press('p', { code: 'KeyP', at: 1000 })
        expect((await press('p', { code: 'KeyP', repeat: true })).defaultPrevented).toBe(true)
        document.activeElement.dispatchEvent(new KeyboardEvent('keyup', { key: 'p', code: 'KeyP', bubbles: true }))
        for (const [key, code, at] of [['P', 'KeyP', 1200], ['a', 'KeyA', 1300], ['d', 'KeyD', 1400], [' ', 'Space', 1500]]) expect((await press(key, { code, at })).defaultPrevented).toBe(false)
        expect(form()).toBeNull()
        expect(session.beginTopic).toHaveBeenCalledOnce()
    })
    it('what was typed stays, whatever else is pressed, and in the other view as well', async () => {
        await setRoom(420)
        await press('p')
        await enter('Halb')
        workspace().focus()
        for (const key of ['d', 'p', '+']) {
            await press(key)
            expect([key, document.activeElement === field(), field().value, form()]).toEqual([key, true, 'Halb', null])
            workspace().focus()
        }
        await choose('Overview')
        expect(field().value).toBe('Halb')
        expect(session.beginTopic).toHaveBeenCalledOnce()
    })
    it('takes the place of a form nobody has typed in, but not of one with words', async () => {
        await setRoom(1300)
        await press('d')
        workspace().focus()
        await press('p')
        expect([form(), document.activeElement === field()]).toEqual([null, true])
        await escape()
        await press('d')
        await type('Wir fahren nach Graz')
        workspace().focus()
        await press('p')
        expect([document.activeElement.value, field()]).toEqual(['Wir fahren nach Graz', undefined])
    })
    it('an empty one gives way to an entry', async () => {
        await setRoom(1300)
        await press('p')
        workspace().focus()
        await press('d')
        expect([kind(), field()]).toEqual(['Decision', undefined])
    })
    it('brings the overview back if somebody has hidden it', async () => {
        await setRoom(1300)
        await click('Hide the overview')
        await press('p')
        expect(document.activeElement).toBe(field())
    })
    it('the line above the buttons says what the topic is, and a screen reader still gets the name of the four', async () => {
        await setRoom(1300)
        session.topic.value = 'Sommerfest'
        await nextTick()
        expect(root.querySelector('p.kinds__topic').textContent).toBe('Topic: Sommerfest')
        expect(root.querySelector('.kinds__label p').className).toBe('hidden-visually')
        const button = root.querySelector('[data-topic]')
        expect([button.getAttribute('aria-keyshortcuts'), button.querySelector('kbd').textContent]).toEqual(['p', 'P'])
    })
    it('it could not be written: what was typed stays, and somebody is told', async () => {
        await setRoom(1300)
        fake.takeBack = null
        await press('p')
        await enter('Fest')
        await save()
        expect(showError).toHaveBeenCalledWith('This did not work just now. Nothing was changed.')
        expect(field().value).toBe('Fest')
    })
    it('the recording is finished while somebody types it: it is kept', async () => {
        await setRoom(1300)
        await click('New topic')
        await enter('Allfälliges')
        fake.stop = session.stop = vi.fn(async () => { session.isBusy.value = false; session.state.value = 'done' })
        await click('Finish')
        expect(session.keepTopic.mock.calls).toEqual([['Allfälliges', 760.4]])
        expect(fake.stop.mock.invocationCallOrder[0]).toBeGreaterThan(session.keepTopic.mock.invocationCallOrder[0])
        expect(field()).toBeUndefined()
    })
    it('works in a pause, and not after the end: then the timeline is the place', async () => {
        await setRoom(1300)
        session.state.value = 'paused'
        await press('p')
        expect(field()).toBeTruthy()
        await escape()
        session.isBusy.value = false
        session.state.value = 'done'
        await nextTick()
        expect(button('New topic')).toBeUndefined()
        expect((await press('p')).defaultPrevented).toBe(false)
    })
    describe('with an agenda', () => {
        const ITEMS = ['Budget', 'Sommerfest', 'Personal'].map((title, i) => ({ title, number: `${i + 1}.`, isTopic: false }))
        let at
        beforeEach(async () => { at = 0; session.getTopicChoices = vi.fn(() => ({ items: ITEMS, next: at })); await setRoom(1300) })

        it('the next item stands there, with the key and with the button, and the one after it the next time', async () => {
            await press('p')
            expect([field().value, field().selectionEnd, root.querySelectorAll('[role=option]').length]).toEqual(['Budget', 6, 3])
            await save()
            at = 1
            await click('New topic')
            expect(field().value).toBe('Sommerfest')
            await save()
            expect(session.addTopic.mock.calls.map(([title]) => title)).toEqual(['Budget', 'Sommerfest'])
        })
        it('untouched it is nothing that was typed: an entry takes its place, and the end keeps nothing', async () => {
            await press('p')
            workspace().focus()
            await nextTick()
            await press('d')
            expect([kind(), field()]).toEqual(['Decision', undefined])
            await escape()
            await press('p')
            fake.stop = session.stop = vi.fn(async () => { session.isBusy.value = false; session.state.value = 'done' })
            await click('Finish')
            expect([session.stop.mock.calls.length, session.keepTopic.mock.calls]).toEqual([1, []])
        })
        it('one that was chosen stays like a title that was typed', async () => {
            await press('p')
            root.querySelectorAll('[role=option]')[2].click()
            await nextTick()
            workspace().focus()
            await nextTick()
            await press('d')
            expect([form(), field().value]).toEqual([null, 'Personal'])
            fake.stop = session.stop = vi.fn(async () => { session.isBusy.value = false; session.state.value = 'done' })
            await click('Finish')
            expect(session.keepTopic.mock.calls).toEqual([['Personal', 760.4]])
        })
    })
    it('not in a dictation', async () => {
        session.hasNotes.value = false
        session.purpose.value = 'dictation'
        await nextTick()
        expect([(await press('p')).defaultPrevented, button('New topic')]).toEqual([false, undefined])
    })
})
