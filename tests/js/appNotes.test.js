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
    const element = tag => defineComponent({ setup: (props, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map(slot => slot())) })
    return Object.fromEntries(['NcContent', 'NcAppContent', 'NcLoadingIcon', 'NcNoteCard', 'NcEmptyContent', 'NcPopover', 'NcAvatar'].map(name => [name, element('div')]).concat([['NcButton', defineComponent({ setup: (props, { slots, attrs }) => () => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) })]]))
})
const stub = vi.hoisted(() => name => async () => ({ default: { name, render: () => null } }))
vi.mock('../../src/components/TranscriptList.vue', () => ({ default: { emits: ['open', 'new'], setup: (props, { emit }) => { fake.list = emit; return () => null } } }))
vi.mock('../../src/components/StartView.vue', () => ({ default: { emits: ['start'], setup: (props, { emit }) => { fake.start = options => emit('start', options); return () => null } } }))
vi.mock('../../src/components/MinutesDialog.vue', stub('MinutesDialog'))
vi.mock('../../src/components/TranscriptOverview.vue', stub('TranscriptOverview'))
vi.mock('../../src/components/ConsentModal.vue', stub('ConsentModal'))
vi.mock('../../src/components/SectionPerson.vue', () => ({ default: { setup(props, { expose }) { expose({ isInUse: () => false, open() {}, openUnnamed() {} }); return () => null } } }))
vi.mock('../../src/components/PersonCard.vue', () => ({ default: { setup(props, { expose }) { expose({ isInUse: () => false, open() {}, openUnnamed() {} }); return () => null } } }))
vi.mock('../../src/components/CorrectionDialog.vue', stub('CorrectionDialog'))
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useSession.js', () => ({ useSession: (options) => Object.assign(fake.session, { options }) }))
vi.mock('../../src/composables/useTranscriptFiles.js', () => ({ useTranscriptFiles: () => ({ lookForSounds: async () => ({ sounds: [], hasNone: true }), files: fake.files = ref([]), isLoading: { value: false }, load: async () => { fake.files.value = fake.stored ?? [] } }) }))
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
        soundsUnderWay: ref(0), notesOf: computed(() => fake.session.file.value.fileId), notes: live, hasNotes: ref(true), expectsNotes: ref(false), isReadonly: ref(false), listPeople: () => [{ key: 'name:Anna', name: 'Anna', user: null }], readRest: vi.fn(), look: { runs: new Map(), find: () => null, cancel: vi.fn() }, lookThrough: vi.fn(),
        getText: () => editor.getText(), isEditorReady: ref(true), getSections: () => listSections(editor), getTitle: () => undefined, keepOutOfTitle: () => false, getSectionElement: ({ start }) => root.querySelector(`[data-start="${start}"]`), getCurrentSection: () => -1, getCuts: () => [],
        getSelectedWord: () => '', countWord: () => 0, namePerson() {}, renameSpeaker() {}, addSpeaker: () => ({}), selectSpeaker() {}, replaceText: vi.fn(async change => change()), pause() {}, resume() {}, stop: async () => {}, close: async () => {}, open: async () => {},
    }
    root = document.body.appendChild(document.createElement('div'))
    app = createApp(App)
    app.mount(root)
    await nextTick()
    root.querySelector('.workspace__editor').innerHTML = '<div class="ProseMirror"><p data-start="60">Anna (00:01:00 - 00:01:10)</p><p>Wir beschließen, das Fest findet im Stadtpark statt.</p><p data-start="80">Eva (00:01:20 - 00:01:30)</p><p>Paul bestellt das Zelt.</p></div>'
})
afterEach(() => {
    app.unmount()
    root.remove()
    vi.unstubAllGlobals()
})

describe('where the overview stands', () => {
    it('beside people and text where there is room for all of them', async () => {
        await setRoom(1300)
        expect(['.people', '.workspace__document', '.notes-panel'].map(isSeen)).toEqual([true, true, true])
        expect(root.querySelector('.choice-bar')).toBeNull()
    })
    it('takes turns with the people where only one of them fits beside the text, with the four buttons below both', async () => {
        await setRoom(1000)
        expect([isSeen('.people'), isSeen('.notes-panel'), isSeen('.workspace__document')]).toEqual([false, true, true])
        await choose('People')
        expect([isSeen('.people'), isSeen('.notes-panel')]).toEqual([true, false])
        await click('Decision')
        expect([isSeen('.notes-panel'), root.querySelectorAll('form.note').length]).toEqual([true, 1])
    })
    it.each([[1300, 800], [1000, 800], [683, 800], [683, 330], [420, 700]])('has the same order in the page as on the screen, for whoever goes on with the Tab key (%i×%i)', async (width, height) => {
        await setRoom(width, height)
        // The buttons and fields somebody comes past, from the choice on
        const stops = () => [...root.querySelector('.workspace').querySelectorAll('input:checked, button, textarea')].filter(isShown)
        const behindChoice = () => { const all = stops(); return all.slice(all.findIndex(e => e.closest('.choice-bar')) + 1).filter(e => e.getAttribute('aria-label') !== 'Hide the overview') }
        const place = e => ['.people', '.notes-panel', '.workspace__kinds'].find(selector => e?.closest(selector))
        if (width === 1300) {
            expect(place(stops().find(e => place(e)))).toBe('.people')
            return
        }
        const [first] = root.querySelectorAll('.choice-bar input')
        const last = [...root.querySelectorAll('.choice-bar label')].find(l => l.textContent.trim().startsWith('People'))
        if (last) {
            await choose('People')
            expect(place(behindChoice()[0])).toBe('.people')
        } else {
            first.click()
            await nextTick()
            expect(place(behindChoice()[0])).toBe('.people')
        }
        await choose('Overview')
        expect(place(behindChoice()[0])).toBe('.notes-panel')
    })
    it('somebody types a name while the people move, and goes on typing', async () => {
        await setRoom(1300)
        await click('Add person')
        const field = root.querySelector('.people input')
        field.focus()
        field.value = 'Ev'
        for (const [width, side] of [[1000, 'right'], [1300, 'left'], [683, 'above']]) {
            await setRoom(width)
            if (side === 'right') await choose('People')
            expect([side, root.querySelector('.people input') === field, field.value, isShown(field)]).toEqual([side, true, 'Ev', true])
            if (side !== 'right') expect(document.activeElement).toBe(field)
            field.focus()
        }
    })
    it('takes turns with the text in a small window, also with the four buttons below both', async () => {
        await setRoom(683, 800)
        expect([isSeen('.people'), isSeen('.workspace__document'), isSeen('.notes-panel')]).toEqual([true, true, false])
        await click('Task')
        expect([isSeen('.workspace__document'), isSeen('.notes-panel')]).toEqual([false, true])
    })
    it('and on an enlarged page the people do not push the text out of sight either', async () => {
        await setRoom(683, 330)
        expect([isSeen('.people'), isSeen('.workspace__document')]).toEqual([false, true])
        await choose('People')
        expect([isSeen('.people'), isSeen('.workspace__document')]).toEqual([true, false])
        await setRoom(1300)
        expect(isSeen('.workspace__document')).toBe(true)
    })
    it('what somebody is typing survives every other size', async () => {
        await setRoom(1300)
        await click('Decision')
        await type('Es gibt Kuchen')
        const field = root.querySelector('.notes-panel textarea')
        for (const width of [1000, 683, 1300]) await setRoom(width)
        expect(root.querySelector('.notes-panel textarea')).toBe(field)
        expect(field.value).toBe('Es gibt Kuchen')
    })
    it('can make room for the text, and stays away until somebody wants it back', async () => {
        await setRoom(1300)
        await click('Hide the overview')
        expect(isSeen('.notes-panel')).toBe(false)
        expect(document.activeElement).toBe(button('Show the overview, entries: 1'))
        expect(localStorage.getItem('scribe-overview-hidden')).toBe('true')
        await click('Show the overview, entries: 1')
        expect(isSeen('.notes-panel')).toBe(true)
        expect(document.activeElement).toBe(button('Hide the overview'))
    })
    it('is not there where nobody may change anything and nothing stands there', async () => {
        session.isReadonly.value = true
        await nextTick()
        expect(root.querySelector('.notes-panel')).not.toBeNull()
        session.hasNotes.value = false
        await nextTick()
        expect(root.querySelector('.notes-panel')).toBeNull()
    })
})

it('the time of an entry leads to what was said, and tells it to whoever does not see it', async () => {
    await setRoom(683)
    await choose('Overview')
    const marked = []
    Element.prototype.animate = function () { marked.push(this.textContent) }
    root.querySelector('.note__time').click()
    await nextTick()
    await nextTick()
    await nextTick()
    delete Element.prototype.animate
    expect(isSeen('.workspace__document')).toBe(true)
    expect(marked).toEqual(['Wir beschließen, das Fest findet im Stadtpark statt.'])
    expect(root.querySelector('[role=status]').textContent).toContain('Stadtpark')
    expect(document.activeElement).toBe(root.querySelector('.workspace__document'))
})

it('"Skip to the text" shows the text first where the overview takes its place, otherwise nothing gets the cursor', async () => {
    session.state.value = 'done'
    session.isBusy.value = false
    session.hasOnlyText = ref(false)
    const seen = []
    session.focusText = vi.fn(() => seen.push(isSeen('.workspace__document')))
    await setRoom(683)
    await choose('Overview')
    expect(isSeen('.workspace__document')).toBe(false)
    root.querySelector('.workspace__skip').click()
    await vi.waitFor(() => expect(session.focusText).toHaveBeenCalledWith({ fromBeginning: true }))
    expect(seen).toEqual([true])
})

describe('where sound may go, chosen elsewhere since the page was opened', () => {
    const said = (improvesTranscripts, transcriptionMode) => { axios.get.mockResolvedValue({ data: { improvesTranscripts, transcriptionMode } }) }
    const tick = () => new Promise(resolve => setTimeout(resolve))
    const start = async () => { fake.start({ purpose: 'meeting', source: 'microphone', keep: 'text', language: 'de' }); await tick() }
    async function open(config) {
        app.unmount()
        state.config = { language: 'de', ...config }
        session.start = vi.fn(() => { session.promised = session.options.improves() })
        session.isBusy.value = false
        session.state.value = 'idle'
        app = createApp(App)
        app.mount(root)
        await tick()
    }
    afterEach(() => { state.config = { language: 'de' }; axios.get.mockReset() })
    it('only on this device: the start asks, and the sound stays', async () => {
        await open({ improvesTranscripts: true, transcriptionMode: 'auto' })
        said(true, 'offline')
        await start()
        expect(await session.options.mayImprove()).toBe(false)
        expect(session.options.improves()).toBe(false)
    })
    it('it took minutes until the recording began: asked once more', async () => {
        await open({ improvesTranscripts: true, transcriptionMode: 'auto' })
        said(true, 'auto')
        await start()
        said(true, 'offline')
        const now = Date.now()
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 5 * 60_000)
        expect(await session.options.mayImprove()).toBe(false)
        clock.mockRestore()
    })
    it('the service was switched off', async () => {
        await open({ improvesTranscripts: true, transcriptionMode: 'auto' })
        said(false, 'auto')
        await start()
        expect(await session.options.mayImprove()).toBe(false)
    })
    it('the other way round: what the page had said counts for this recording, the next one goes to the service', async () => {
        await open({ improvesTranscripts: true, transcriptionMode: 'offline' })
        said(true, 'auto')
        await start()
        expect(session.promised).toBe(false)
        await start()
        expect(session.promised).toBe(true)
    })
    it('whoever comes back from the settings reads the right thing before the start', async () => {
        await open({ improvesTranscripts: true, transcriptionMode: 'auto' })
        said(true, 'offline')
        document.dispatchEvent(new Event('visibilitychange'))
        await tick()
        expect(session.options.improves()).toBe(false)
    })
    it('nothing is added to the question for consent while somebody reads it, but it may get less', async () => {
        await open({ improvesTranscripts: true, transcriptionMode: 'offline', requireConsent: true })
        said(true, 'auto')
        await start()
        expect([session.start.mock.calls.length, session.options.improves()]).toEqual([0, false])
        await open({ improvesTranscripts: true, transcriptionMode: 'auto', requireConsent: true })
        said(true, 'offline')
        await start()
        expect(session.options.improves()).toBe(false)
    })
    it('no answer: nobody knows, so the sound waits, and it is asked again', async () => {
        await open({ improvesTranscripts: true, transcriptionMode: 'auto' })
        axios.get.mockRejectedValue(new Error('away'))
        await start()
        await expect(session.options.mayImprove()).rejects.toThrow()
        said(true, 'auto')
        expect(await session.options.mayImprove()).toBe(true)
    })
})

describe('own words that were entered elsewhere since the page was opened', () => {
    const words = () => session.options.getWords().map(({ word }) => word)
    const start = async () => { fake.start({ purpose: 'dictation', source: 'microphone', keep: 'text', language: 'de' }); await nextTick() }
    beforeEach(async () => { session.start = vi.fn(); session.isBusy.value = false; session.state.value = 'idle'; await nextTick() })

    it('are read with every start, and nobody waits for them', async () => {
        let answer
        axios.get.mockImplementation(() => new Promise(resolve => { answer = resolve }))
        await start()
        expect(session.start).toHaveBeenCalledOnce()
        expect(axios.get).toHaveBeenLastCalledWith('/apps/scribe/api/settings')
        expect(words()).toEqual([])
        answer({ data: { allWords: [{ word: 'Szczepanski', heard: ['Czepanski'] }] } })
        await new Promise(resolve => setTimeout(resolve))
        expect(words()).toEqual(['Szczepanski'])
        // Without an answer everything stays as it was
        axios.get.mockRejectedValue(new Error('offline'))
        await start()
        await new Promise(resolve => setTimeout(resolve))
        expect(session.start).toHaveBeenCalledTimes(2)
        expect(words()).toEqual(['Szczepanski'])
    })
})

describe('the more accurate text is ready', () => {
    beforeEach(async () => {
        session.state.value = 'done'
        session.isBusy.value = false
        axios.post.mockResolvedValue({ data: { isReplaced: true, fileId: 7 } })
        await nextTick()
    })
    it('waits for whoever is typing something in the overview', async () => {
        await click('Decision')
        await type('Es gibt Kuchen')
        const done = fake.onReady(3)
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(session.replaceText).not.toHaveBeenCalled()
        root.querySelector('.notes-panel form').dispatchEvent(new Event('submit', { cancelable: true }))
        await done
        expect(session.replaceText).toHaveBeenCalledTimes(1)
        expect(readNotes(editor).map(({ text }) => text)).toContain('Es gibt Kuchen')
    })
    it.each([['a new title', 'isTitleComing', '.result__waits', 'The file gets its new name'], ['the text', 'isTextComing', '.improvement', 'The more accurate text is ready. It comes']])('%s waits for whoever has the cursor in the text: one line says so, in an element that is always there', async (what, flag, place, words) => {
        await nextTick()
        const element = root.querySelector(place)
        expect(element.getAttribute('role')).toBe('status')
        fake.improvementState.value = 'working'
        session[flag].value = true
        await nextTick()
        expect(element.textContent).not.toContain(words)
        session.isWaitingForUser.value = true
        await nextTick()
        expect(root.querySelector(place)).toBe(element)
        expect(element.textContent).toContain(words)
    })
    it('the page asks before it is closed while a title waits', async () => {
        const asks = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
        expect(asks()).toBe(false)
        session.isTitleComing.value = true
        expect(asks()).toBe(true)
    })
    it('a title waits for forms and dialogs, the text only for forms: the minutes wait for it themselves', async () => {
        const { isOccupied } = session.options
        const both = () => [isOccupied('title'), isOccupied('text')]
        expect(both()).toEqual([false, false])
        await click('Correct a word')
        await vi.waitFor(() => expect(both()).toEqual([true, false]))
    })
    it('the text is copied when it is there again', async () => {
        const writeText = vi.fn(async () => {})
        vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
        session.isTextAway.value = true
        await click('Copy text')
        expect(writeText).not.toHaveBeenCalled()
        session.isTextAway.value = false
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledOnce())
    })
    it('of a dictation only what was dictated is copied: a letter shall be ready to send', async () => {
        const writeText = vi.fn(async () => {})
        vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
        const copied = async (text, isDictation) => {
            session.getText = () => text
            session.isDictation.value = isDictation
            await nextTick()
            await click('Copy text')
            await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
            const [[last]] = writeText.mock.calls.splice(0)
            return last
        }
        const letter = 'Sommerfest\n\nScribe - 14.12.2026, 08:30:37 – 08:32:10\n\nSehr geehrte Frau Huber,\n\nalles ist bestellt.'
        expect(await copied(letter, true)).toBe('Sehr geehrte Frau Huber,\n\nalles ist bestellt.')
        expect(await copied('Sehr geehrte Frau Huber', true)).toBe('Sehr geehrte Frau Huber')
        expect(await copied(letter, false)).toBe(letter)
    })
    describe('a button was pressed while the text is away', () => {
        let writeText
        beforeEach(() => {
            writeText = vi.fn(async () => {})
            showSuccess.mockClear()
            vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
            session.isTextAway.value = true
        })
        it('and the document does not come back: nobody reads "Text copied" about a title without text', async () => {
            await click('Copy text')
            // As showAgain() leaves it, and what getText() has then
            session.isEditorReady.value = false
            session.getText = () => 'Sommerfest\n\nScribe - 12/28/2026, 10:00:00 AM'
            session.isTextAway.value = false
            await new Promise(resolve => setTimeout(resolve, 20))
            expect(showSuccess.mock.calls.flat()).not.toContain('Text copied')
        })
        it('and Text never answers: after ten seconds the button says so', async () => {
            vi.useFakeTimers()
            showError.mockClear()
            await click('Copy text')
            await vi.advanceTimersByTimeAsync(9000)
            expect(showError).not.toHaveBeenCalled()
            await vi.advanceTimersByTimeAsync(2000)
            expect(showError.mock.calls.flat().join()).toContain('The text is not there right now')
            session.isTextAway.value = false
            await vi.advanceTimersByTimeAsync(1000)
            vi.useRealTimers()
            expect(writeText).not.toHaveBeenCalled()
        })
        it('and another transcript was opened meanwhile: the text of that one is not copied', async () => {
            await click('Copy text')
            session.file.value = { fileId: 8, title: 'Anderes', path: '/y.md' }
            session.getText = () => 'Ein ganz anderer Text'
            session.isTextAway.value = false
            await new Promise(resolve => setTimeout(resolve, 20))
            expect(writeText).not.toHaveBeenCalledWith('Ein ganz anderer Text')
        })
    })
    describe('and somebody writes for more than an hour, so the server makes a file of its own', () => {
        const other = title => ({ fileId: title.length + 100, title, path: `Scribe/${title}.md` })
        const wait = async () => {
            session.file.value = { fileId: 7, title: 'Fest', path: 'Scribe/Fest.md' }
            fake.files.value = fake.stored = [other('Fest'), other('Fest (improved)')]
            session.replaceText.mockImplementationOnce(() => new Promise(() => {}))
            fake.improvementState.value = 'working'
            fake.onReady(3).catch(() => {})
            await new Promise(resolve => setTimeout(resolve, 20))
            expect(fake.isWaiting()).toBe(true)
        }
        afterEach(() => { fake.stored = undefined })
        it('the page leads to it, not to one of before', async () => {
            await wait()
            fake.stored = [other('Anderes (improved)'), other('Fest (improved)'), other('Fest (improved) (2)')]
            fake.improvementState.value = 'gone'
            await vi.waitFor(() => expect(root.querySelector('.improvement').textContent).toContain('It is a file of its own'))
            session.close = vi.fn(async () => true)
            session.open = vi.fn(async () => {})
            await click('Open it')
            await vi.waitFor(() => expect(session.open.mock.calls[0]?.[0].title).toBe('Fest (improved) (2)'))
        })
        it('if it is not in the list, the page says where to look', async () => {
            await wait()
            fake.improvementState.value = 'gone'
            await vi.waitFor(() => expect(root.querySelector('.improvement').textContent).toContain('you will find it in Files beside this transcript'))
        })
    })
    it('and is not put into another transcript that was opened meanwhile', async () => {
        await click('Decision')
        const done = fake.onReady(3).catch(err => err)
        session.file.value = { fileId: 8, title: 'Anderes', path: '/y.md' }
        expect(await done).toBeInstanceOf(Error)
        expect(session.replaceText).not.toHaveBeenCalled()
    })
})

it.each([['another transcript', () => fake.list('open', { fileId: 9, title: 'Neun', path: '/9.md' }), [9]], ['a new recording', () => fake.list('new'), []]])('closing takes a moment, and whoever clicks %s meanwhile gets that', async (what, clickNext, opened) => {
    session.state.value = 'done'
    session.isBusy.value = false
    const closings = []
    session.close = () => new Promise(resolve => closings.push(() => resolve(true)))
    session.open = vi.fn(async () => {})
    fake.list('open', { fileId: 8, title: 'Acht', path: '/8.md' })
    clickNext()
    // The later one may be through first
    for (const done of closings.reverse()) {
        done()
        await new Promise(resolve => setTimeout(resolve))
    }
    expect(session.open.mock.calls.map(([{ fileId }]) => fileId)).toEqual(opened)
})

describe('whoever chooses a transcript in the list', () => {
    const places = () => ['.workspace', '.workspace__body', '.workspace__document'].map(selector => root.querySelector(selector).scrollTop)
    /** What was said stands 700 px below the top of the document, behind title, day and overview */
    const layOut = () => {
        root.querySelector('.workspace__document').style.overflowY = 'auto'
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () { return { top: this.dataset?.start === '60' ? 700 - root.querySelector('.workspace__document').scrollTop : 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } })
    }
    afterEach(() => vi.restoreAllMocks())
    const open = async (title, meanwhile = async () => {}) => {
        session.close = async () => true
        session.isBusy.value = false
        session.open = async (file) => { session.file.value = file; session.state.value = 'done'; await meanwhile() }
        fake.list('open', { fileId: 8, title, path: '/y.md' })
        await vi.waitFor(() => expect(root.querySelector('[role=status]').textContent).toContain(`“${title}” is open`))
    }
    it('stands at its very beginning, also with the overview beside it and after another one that was scrolled down', async () => {
        await setRoom(1300)
        layOut()
        for (const selector of ['.workspace', '.workspace__body', '.workspace__document']) root.querySelector(selector).scrollTop = 900
        await open('Budget')
        expect(isSeen('.notes-panel')).toBe(true)
        expect(places()).toEqual([0, 0, 0])
    })
    it('… but whoever scrolls while the rest still loads stays there', async () => {
        await setRoom(1300)
        layOut()
        await open('Umzug', async () => {
            await nextTick()
            root.querySelector('.workspace__document').scrollTop = 250
            await nextTick()
        })
        expect(places()).toEqual([0, 0, 250])
    })
    it('… and whoever has just finished a recording still begins with what was said', async () => {
        await setRoom(1300)
        layOut()
        session.stop = async () => { session.isBusy.value = false; session.state.value = 'done' }
        await click('Finish')
        await vi.waitFor(() => expect(places()).toEqual([0, 0, 640]))
    })
})

it('whoever goes to another transcript while typing finds it again', async () => {
    session.state.value = 'done'
    session.isBusy.value = false
    await click('Decision')
    await type('Es gibt Kuchen')
    expect(session.options.isNeeded()).toBe(true)
    session.file.value = { fileId: 8, title: 'Anderes', path: '/y.md' }
    await nextTick()
    await nextTick()
    expect(root.querySelector('.notes-panel form')).toBeNull()
    session.file.value = { fileId: 7, title: 'Sommerfest', path: '/x.md' }
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(root.querySelector('.notes-panel textarea').value).toBe('Es gibt Kuchen')
})

describe('whoever is typing, looks at something else and presses one of the four buttons there', () => {
    const texts = () => [...root.querySelectorAll('.notes-panel textarea')].map(({ value }) => value)
    it('finds their words again, not a new form: from the full text', async () => {
        await setRoom(700)
        await click('Task')
        await type('Zelt bei Gruber bestellen, höchstens 500 Euro')
        await choose('Full text')
        await click('Decision')
        expect(texts()).toEqual(['Zelt bei Gruber bestellen, höchstens 500 Euro'])
        expect(isSeen('.notes-panel textarea')).toBe(true)
        await nextTick()
        expect(document.activeElement).toBe(root.querySelector('.notes-panel textarea'))
    })
    it('… and from the people', async () => {
        await setRoom(1000)
        await click('Task')
        await type('Zelt bei Gruber bestellen, höchstens 500 Euro')
        await choose('People')
        await click('Task')
        expect(texts()).toEqual(['Zelt bei Gruber bestellen, höchstens 500 Euro'])
    })
    it('gets the new form if nothing was typed', async () => {
        await setRoom(700)
        await click('Task')
        await choose('Full text')
        await click('Decision')
        expect([...root.querySelectorAll('.notes-panel form')]).toHaveLength(1)
        expect(root.querySelector('.notes-panel form input:checked')?.value ?? 'decision').toBe('decision')
    })
})

it('whoever has switched the AI on in the meeting before sees that it reads along, also in the full text, and can switch it off there', async () => {
    session.notes.setAi(true)
    session.notes.open(8) // the next meeting
    expect(session.notes.aiState.value).toBe('waiting')
    await setRoom(700)
    expect(isSeen('.workspace__document')).toBe(true)
    expect(isSeen('.ai-sign')).toBe(true)
    expect(root.querySelector('.ai-sign').textContent).toContain('AI is reading along')
    root.querySelector('.ai-sign__more button').click()
    await nextTick()
    expect(session.notes.aiState.value).toBe('off')
    expect(root.querySelector('.ai-sign')).toBeNull()
    session.notes.open(9)
    expect(session.notes.aiState.value).toBe('off')
})

it('… and is asked before the page is closed, although that form is not in sight', async () => {
    const leave = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
    session.state.value = 'done'
    session.isBusy.value = false
    await nextTick()
    expect(leave()).toBe(false)
    await click('Decision')
    await type('Es gibt Kuchen')
    session.file.value = { fileId: 8, title: 'Anderes', path: '/y.md' }
    await nextTick()
    await nextTick()
    expect(leave()).toBe(true)
    await new Promise(resolve => setTimeout(resolve))
    expect(showInfo).toHaveBeenCalledWith(expect.stringContaining('“Sommerfest”'))
    session.file.value = { fileId: 7, title: 'Sommerfest', path: '/x.md' }
    await new Promise(resolve => setTimeout(resolve, 20))
    root.querySelector('.notes-panel form').dispatchEvent(new Event('submit', { cancelable: true }))
    await nextTick()
    await nextTick()
    expect(leave()).toBe(false)
})

it('"That\'s me" at a voice can be taken back, and what was a task of the user before stays theirs', async () => {
    showUndo.mockClear()
    const voice = { id: 'B', name: 'Person 2', color: 'red', assignedUser: null, isNew: true }
    session.speakers.value = [voice]
    session.detectsSpeakers.value = true
    addNote(editor, { kind: 'task', text: 'Kuchen backen', person: 'Anna', at: 61 })
    addNote(editor, { kind: 'task', text: 'Zelt bestellen', person: 'Person 2', at: 62 })
    session.notes.look()
    // As in useSession: the voice and its tasks
    session.renameSpeaker = vi.fn((id, name, assignedUser = null) => {
        const speaker = session.speakers.value.find(other => other.id === id)
        renamePerson(editor, speaker.name, name)
        Object.assign(speaker, { name, assignedUser, isNew: false })
        session.notes.look()
        return true
    })
    const tasks = () => readNotes(editor).filter(({ kind }) => kind === 'task').map(({ person, text }) => `${person}: ${text}`)
    await setRoom(1300)
    root.querySelector('.people .person__me').click()
    await nextTick()
    expect(session.renameSpeaker).toHaveBeenCalledWith('B', 'Anna', { id: 'anna', displayName: 'Anna' })
    expect(tasks()).toEqual(['Anna: Kuchen backen', 'Anna: Zelt bestellen'])
    expect(showUndo).toHaveBeenCalledWith('Person 2 is now Anna', expect.any(Function))
    showUndo.mock.calls[0][1]()
    await nextTick()
    expect(tasks()).toEqual(['Anna: Kuchen backen', 'Person 2: Zelt bestellen'])
    expect(session.speakers.value[0]).toMatchObject({ name: 'Person 2', assignedUser: null, isNew: true })
})

describe('the document did not open', () => {
    const finish = async () => { session.hasOnlyText.value = true; session.isBusy.value = false; session.state.value = 'done'; await nextTick(); await nextTick() }
    it('offers to load the page again only after the recording, and says which document is meant', async () => {
        session.hasOnlyText.value = true
        await nextTick()
        expect(button('Reload the page')).toBeUndefined()
        await finish()
        expect(button('Reload the page')).toBeTruthy()
        expect(root.querySelector('.result').textContent).toContain('the document “Sommerfest” did not open')
    })
    it('and not as long as something is not stored', async () => {
        session.isTextUnsaved.value = true
        await finish()
        expect(button('Reload the page')).toBeUndefined()
        session.isTextUnsaved.value = false
        session.soundsUnderWay.value = 1
        await nextTick()
        expect(button('Reload the page')).toBeUndefined()
        session.soundsUnderWay.value = 0
        await nextTick()
        expect(button('Reload the page')).toBeTruthy()
    })
})
