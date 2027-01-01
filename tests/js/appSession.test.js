import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, nextTick } from 'vue'

const state = vi.hoisted(() => ({ config: { provider: 'webspeech', language: 'de', requireConsent: false } }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => state[key] ?? fallback }))
vi.mock('@nextcloud/dialogs', () => ({ showConfirmation: vi.fn(), showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({
    translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (match, key) => vars[key] ?? match),
}))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]), generateOcsUrl: (path) => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna', displayName: 'Anna' }), getRequestToken: () => 'token' }))
const axios = vi.hoisted(() => Object.assign(vi.fn(), { put: vi.fn(), get: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/vue', async () => {
    const { defineComponent, h } = await import('vue')
    const element = (tag) => defineComponent({
        // Text props such as name become part of the content
        render() { return h(tag, [this.$attrs.name, this.$attrs.description, this.$attrs.text, ...Object.values(this.$slots).map(slot => slot())]) },
    })
    // Only its link opens something, the menu lies beside it. The real one catches the Tab key to jump to the button of that menu.
    const catchTab = (event) => { if (event.key === 'Tab' && !event.shiftKey) event.preventDefault() }
    const NcAppNavigationItem = defineComponent({ props: ['name'], emits: ['click'], render() { return h('li', [h('a', { href: '#', onKeydown: catchTab, onClick: event => this.$emit('click', event) }, this.name), this.$slots.actions?.()]) } })
    const names = ['NcContent', 'NcAppContent', 'NcAppNavigation',
        'NcAppNavigationSearch', 'NcDialog', 'NcEmptyContent', 'NcLoadingIcon', 'NcNoteCard']
    return { ...Object.fromEntries(names.map(name => [name, element('div')])), NcAppNavigationItem, NcAvatar: element('i'), NcPopover: defineComponent({ render() { return h('div', this.$slots.trigger()) } }), NcButton: element('button'), NcCheckboxRadioSwitch: defineComponent({ props: ['modelValue'], emits: ['update:modelValue'], render() { return h('label', { 'data-on': String(this.modelValue), onClick: () => this.$emit('update:modelValue', !this.modelValue) }, this.$slots.default?.()) } }), NcActionButton: element('button'), NcAppNavigationNew: element('button'), NcProgressBar: element('i'), ...Object.fromEntries(['NcTextArea', 'NcTextField'].map(name => [name, defineComponent({ props: ['modelValue', 'label'], emits: ['update:modelValue'], render() { return h('textarea', { 'data-field': this.label, value: this.modelValue, onInput: event => this.$emit('update:modelValue', event.target.value) }) } })])) }
})

vi.mock('../../src/components/MinutesDialog.vue', async (original) => {
    const { h, ref } = await import('vue')
    const { default: real } = await original()
    // The real one only where it matters, it asks the server for templates
    return { default: { inheritAttrs: false, setup(props, { attrs, expose }) {
        const inner = ref(null)
        expose({ close: () => state.answer ? inner.value.close() : attrs.onClose() })
        return () => state.answer ? h(real, { ...attrs, ref: inner }) : h('i', { class: 'minutes-dialog', 'data-text': attrs.text })
    } } }
})
vi.mock('../../src/composables/useUnsent.js', async (original) => {
    const { useUnsent } = await original()
    return { useUnsent: (options) => {
        const unsent = useUnsent(options)
        return { ...unsent, whenSent: () => state.sending?.() ?? unsent.whenSent() }
    } }
})
vi.mock('../../src/composables/useAiTask.js', async original => ({ ...await original(), runTextTask: async () => state.answer }))

vi.mock('../../src/components/ShareDialog.vue', async () => {
    const { h } = await import('vue')
    return { default: { props: ['file', 'title', 'people'], render() { return h('i', { class: 'share-dialog' }, `${this.file.fileId} ${this.title}: ${this.people.map(({ name }) => name)}`) } } }
})

import { showConfirmation, showError, showInfo, showSuccess } from '@nextcloud/dialogs'
import { createFakeTiptap } from './fakeTiptap.js'
import { appendSection, listSections } from '../../src/utils/transcriptDocument.js'
import App from '../../src/App.vue'
import { createBrowser } from './helpers/browserStorage.js'
import { constants, generateKeyPairSync, privateDecrypt, webcrypto } from 'node:crypto'

let recognizers
let editors
let micTracks
let app
let root
let apiVersion = 35
/** What a transcript already contains when it is opened */
let written = []

class Recognition {
    static available = async () => 'available'
    constructor() { recognizers.push(this) }
    start() { this.listening = true; queueMicrotask(() => this.onstart?.()) }
    abort() { this.listening = false }
    stop() {
        // Chrome delivers the last final result only after stop()
        setTimeout(() => {
            this.listening = false
            if (this.lastWords) this.final(this.lastWords)
            this.lastWords = null
            this.onend?.()
        }, 10)
    }

    final(transcript) {
        const result = [{ transcript }]
        result.isFinal = true
        this.onresult?.({ resultIndex: 0, results: [result] })
    }
}

const originalStart = Recognition.prototype.start

function stubMedia() {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const node = () => ({
        connect() {}, disconnect() {}, frequencyBinCount: 8, gain: {},
        getByteFrequencyData() {}, getByteTimeDomainData() {}, getFloatTimeDomainData() {},
    })
    vi.stubGlobal('AudioContext', class {
        state = 'running'
        sampleRate = 48000
        createMediaStreamSource = node
        createAnalyser = node
        createGain = node
        close() {}
    })
    vi.stubGlobal('MediaRecorder', class {
        state = 'inactive'
        start() { this.state = 'recording' }
        pause() { this.state = 'paused' }
        resume() { this.state = 'recording' }
        stop() { this.state = 'inactive' }
    })
    Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
            getUserMedia: async () => {
                const track = { stopped: false, stop() { this.stopped = true } }
                micTracks.push(track)
                return { getTracks: () => [track], getAudioTracks: () => [track] }
            },
        },
    })
}

beforeEach(async () => {
    recognizers = []
    editors = []
    micTracks = []
    stubMedia()
    window.SpeechRecognition = Recognition
    window.OCA = {
        Text: {
            // apiVersion 35: onLoaded option, TipTap on the DOM element.
            // apiVersion 34: onLoaded method, TipTap inside the `.vm` tree.
            createEditor: async ({ el, fileId, onLoaded }) => {
                const tiptap = createFakeTiptap()
                written.forEach(([name, startTime, endTime, text]) => appendSection(tiptap, { startTime, endTime, text }, name))
                const editor = {
                    fileId,
                    tiptap,
                    get html() { return tiptap.getHTML() },
                    destroyed: false,
                    save: vi.fn(),
                    destroy() { this.destroyed = true },
                }
                if (apiVersion === 35) {
                    el.innerHTML = '<div class="ProseMirror"></div>'
                    el.firstChild.editor = tiptap
                    setTimeout(onLoaded, 0)
                } else {
                    editor.onLoaded = (callback) => setTimeout(callback, 0)
                    el.innerHTML = '<div class="ProseMirror"></div>'
                    tiptap.view.dom = el.firstChild
                    editor.vm = { editor: tiptap, $children: [] }
                }
                editors.push(editor)
                return editor
            },
        },
    }
    axios.mockImplementation(async ({ method }) => ({
        data: method === 'PROPFIND'
            ? '<d:r xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response><d:href>/Scribe/x.md</d:href><oc:fileid>7</oc:fileid><d:getlastmodified>Wed, 23 Dec 2026 10:00:00 GMT</d:getlastmodified></d:response></d:r>'
            : '',
    }))
    axios.put.mockResolvedValue({})
    // What Text has stored
    axios.get.mockImplementation(async url => ({ data: url.includes('/api/transcripts/') ? { path: 'Scribe/x.md', etag: 'a', content: editors.at(-1).tiptap.getText() } : undefined }))
    root = document.body.appendChild(document.createElement('div'))
    app = createApp(App)
    app.mount(root)
})
afterEach(() => {
    app.unmount()
    root.remove()
    axios.mockReset()
    axios.put.mockReset()
    delete window.SpeechRecognition
    vi.unstubAllGlobals()
})

function button(text) {
    return [...root.querySelectorAll('button')].find(b => b.textContent.includes(text))
}
async function press(text) {
    await vi.waitFor(() => expect(button(text), text).toBeTruthy(), { timeout: 3000 })
    button(text).click()
}
async function start(purpose = 'Meeting') {
    const count = editors.length
    await press(purpose)
    await vi.waitFor(() => expect(button('Finish')).toBeTruthy())
    if (purpose !== 'Read along') await vi.waitFor(() => expect(editors[count]?.html).toContain('<h1>'))
}
/** Say something and wait until it is in the document; a pause finalizes it */
async function say(text) {
    recognizers[0].final(text)
    await press('Pause')
    await vi.waitFor(() => expect(editors[0].html).toContain(text))
    await press('Continue')
    await vi.waitFor(() => expect(recognizers[0].listening).toBe(true))
}
async function stop() {
    await press('Finish')
    await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy(), { timeout: 3000 })
}

/** What a browser does that has Scribe installed: it only hands over the address */
let launch
const installApp = () => vi.stubGlobal('launchQueue', { setConsumer: (consumer) => { launch = (hash, files = []) => consumer({ targetURL: `${window.location.origin}${window.location.pathname}${hash}`, files: files.map(file => ({ getFile: async () => file })) }) } })

describe('a shortcut at the icon of the installed app', () => {
    const chosen = () => root.querySelector('.card--chosen')?.dataset.purpose
    /** A page that is opened with this address, by a browser that knows shortcuts */
    async function open(hash) {
        app.unmount()
        document.body.append(root)
        window.location.hash = hash
        installApp()
        app = createApp(App)
        app.mount(root)
        await vi.waitFor(() => expect(root.querySelector('.card')).toBeTruthy())
        await nextTick()
        await nextTick()
    }
    afterEach(() => { window.location.hash = ''; state.config.requireConsent = false })

    it('chooses on the start page, records nothing, and is no part of the address any more', async () => {
        await open('#start=dictation')
        expect(chosen()).toBe('dictation')
        expect(document.activeElement).toBe(root.querySelector('[data-purpose="dictation"]'))
        expect(root.querySelector('.card--chosen').textContent).toContain('Press here')
        await new Promise(resolve => setTimeout(resolve, 50))
        expect([recognizers.length, micTracks.length, editors.length]).toEqual([0, 0, 0])
        expect(window.location.hash).toBe('')
    })

    it('the people present are asked as always', async () => {
        state.config.requireConsent = true
        await open('#start=meeting')
        expect(chosen()).toBe('meeting')
        document.activeElement.click()
        await nextTick()
        expect(recognizers).toHaveLength(0)
        expect(root.textContent).toMatch(/agree|consent/i)
    })

    it('an address with something else chooses nothing', async () => {
        await open('#start=constructor')
        expect(chosen()).toBeUndefined()
        launch('')
        await nextTick()
        expect(chosen()).toBeUndefined()
    })

    it('the page is open already, and only this part of the address is new', async () => {
        await open('')
        window.location.hash = '#start=meeting'
        await vi.waitFor(() => expect(chosen()).toBe('meeting'))
        expect(window.location.hash).toBe('')
    })

    it('in a window that is open: from a finished transcript to the start page, and never away from a recording', async () => {
        await open('')
        launch('#start=meeting')
        await vi.waitFor(() => expect(chosen()).toBe('meeting'))
        launch('#start=dictation')
        await vi.waitFor(() => expect(chosen()).toBe('dictation'))
        await start('Dictation')
        await say('Guten Morgen.')
        launch('#start=meeting')
        await nextTick()
        expect(button('Finish')).toBeTruthy()
        expect(editors[0].html).toContain('Guten Morgen.')
        await stop()
        launch('#start=meeting')
        await vi.waitFor(() => expect(chosen()).toBe('meeting'), { timeout: 3000 })
        // Chosen once: the next time the start page is as always
        await start()
        await stop()
        await press('New recording')
        await vi.waitFor(() => expect(root.querySelector('.card')).toBeTruthy(), { timeout: 3000 })
        expect(chosen()).toBeUndefined()
    })
})

it('the title of the window says what goes on, and since when', async () => {
    document.title = 'Scribe - Cloud'
    await start('Dictation')
    await vi.waitFor(() => expect(document.title).toMatch(/^● \d+:\d\d Recording – Scribe - Cloud$/))
    await press('Pause')
    await vi.waitFor(() => expect(document.title).toMatch(/^❚❚ \d+:\d\d Paused – Scribe - Cloud$/))
    await press('Continue')
    await vi.waitFor(() => expect(document.title).toMatch(/^● /))
    await stop()
    await vi.waitFor(() => expect(document.title).toBe('Scribe - Cloud'))
})

describe('the keyboard focus while the language pack is loading', () => {
    // The others ask somebody first, and there nobody waits
    beforeEach(() => Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Google Chrome', version: '159' }] } }))
    afterEach(() => { delete navigator.userAgentData; Recognition.available = async () => 'available'; delete Recognition.install; globalThis.localStorage?.clear?.() })
    async function wait() {
        Recognition.available = async () => 'downloadable'
        Recognition.install = () => new Promise(() => {})
        vi.stubGlobal('Worker', class { postMessage() {} terminate() {} addEventListener() {} })
        const get = axios.get.getMockImplementation()
        axios.get.mockImplementation(async url => url.includes('models/status') ? { data: { data: { status: 'available' } } } : get(url))
        document.body.append(root)
        await press('Meeting')
        await vi.waitFor(() => expect(button('Start right away with Whisper')).toBeTruthy(), { timeout: 3000 })
    }
    it('whoever goes on with Whisper is not at the top of the page afterwards', async () => {
        await wait()
        button('Start right away with Whisper').focus()
        button('Start right away with Whisper').click()
        await vi.waitFor(() => expect(button('Start right away with Whisper')).toBeFalsy())
        await nextTick()
        expect(document.activeElement).toBe(root.querySelector('.workspace'))
    })
    it('nobody is taken away from where they are, not even from nowhere', async () => {
        await wait()
        document.activeElement.blur()
        button('Start right away with Whisper').click()
        await vi.waitFor(() => expect(button('Start right away with Whisper')).toBeFalsy())
        await nextTick()
        expect(document.activeElement).toBe(document.body)
    })
})

describe('sound for the more accurate text', () => {
    afterEach(() => { for (const key of ['improvesTranscripts', 'transcriptionMode']) delete state.config[key] })
    let notice
    async function startWith(transcriptionMode, improvesTranscripts = true) {
        const recorder = vi.fn(function () { return { start() {}, stop() {}, addEventListener() {}, state: 'inactive' } })
        recorder.isTypeSupported = () => true
        vi.stubGlobal('MediaRecorder', recorder)
        Object.assign(state.config, { improvesTranscripts, transcriptionMode })
        app = createApp(App)
        app.mount(root)
        notice = root.querySelector('.start__privacy').textContent
        await start()
        return recorder.mock.calls.length
    }
    it('is not recorded for whoever chose "Only on this device"', async () => {
        app.unmount()
        const withService = await startWith('auto')
        expect(notice).toContain('Afterwards, the speech service')
        app.unmount()
        // The capture itself has a recorder as well
        expect(await startWith('offline')).toBe(withService - 1)
        expect(notice.trim()).toBe('While you record, your voice stays on this device or on your organization\'s server.')
    })
    it.each([['auto', true, true], ['offline', true, false], ['auto', false, false]])('the panel promises names after the recording only if a service listens again (%s, service: %s)', async (transcriptionMode, improvesTranscripts, expected) => {
        app.unmount()
        await startWith(transcriptionMode, improvesTranscripts)
        await press('Add person')
        const name = root.querySelector('.people form input, .people input')
        name.value = 'Ben'
        name.dispatchEvent(new Event('input'))
        await nextTick()
        name.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        name.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }))
        await vi.waitFor(() => expect(root.querySelector('.people ul').textContent).toContain('Ben'))
        expect(root.querySelector('.people').textContent.includes('Scribe tries to tell the voices apart, and then you can give them these names')).toBe(expected)
    })
})

describe('a dictation goes on', () => {
    const texts = (editor) => editor.tiptap.state.doc.children.map(({ textContent }) => textContent).filter(Boolean)
    async function dictate(text) {
        recognizers.at(-1).final(text)
        await stop()
    }
    it('below what is there, in the same file', async () => {
        await start('Dictation')
        expect(root.querySelector('.meter')).toBeTruthy()
        await dictate('Der erste Teil')
        expect(button('Create minutes')).toBeFalsy()
        await press('Continue dictating')
        await vi.waitFor(() => expect(button('Finish')).toBeTruthy())
        await dictate('Der zweite Teil')
        expect(editors).toHaveLength(1)
        expect(texts(editors[0]).slice(2)).toEqual(['Der erste Teil', 'Der zweite Teil'])
        // A third time
        await press('Continue dictating')
        await vi.waitFor(() => expect(button('Finish')).toBeTruthy())
        await dictate('Der dritte Teil')
        expect(texts(editors[0]).slice(2)).toEqual(['Der erste Teil', 'Der zweite Teil', 'Der dritte Teil'])
    })
    it('changes nothing if nothing was said', async () => {
        await start('Dictation')
        await dictate('Der erste Teil')
        const before = editors[0].html
        await press('Continue dictating')
        await vi.waitFor(() => expect(button('Finish')).toBeTruthy())
        await stop()
        expect(editors[0].html).toBe(before)
        expect(axios.mock.calls.some(([{ method }]) => method === 'DELETE')).toBe(false)
        expect(button('Continue dictating')).toBeTruthy()
    })
    it('leads back to the text if the microphone is refused', async () => {
        await start('Dictation')
        await dictate('Der erste Teil')
        navigator.mediaDevices.getUserMedia = async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }) }
        await press('Continue dictating')
        await press('Back')
        await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy())
        expect(editors).toHaveLength(1)
        expect(editors[0].destroyed).toBe(false)
        expect(editors[0].html).toContain('Der erste Teil')
    })
    it('is not offered for a meeting, which gets minutes', async () => {
        await start()
        recognizers[0].final('Guten Tag')
        await stop()
        expect(button('Create minutes')).toBeTruthy()
        expect(button('Continue dictating')).toBeFalsy()
    })
})

describe('recording session', () => {
    it('stop ends listening, keeps the last words and leaves the transcript open', async () => {
        await start()
        const recognizer = recognizers[0]
        recognizer.final('Guten Tag')
        recognizer.lastWords = 'und auf Wiedersehen'
        await stop()

        expect(recognizer.listening).toBe(false)
        expect(micTracks.every(t => t.stopped)).toBe(true)
        expect(editors[0].html).toContain('Guten Tag und auf Wiedersehen')
        expect(editors[0].html).toMatch(/<p>(<em>)?Scribe - [^<]+\d:\d\d:\d\d[^<]* – [^<]*\d:\d\d:\d\d/)
        expect(editors[0].save).toHaveBeenCalled()
        expect(editors[0].destroyed).toBe(false)

        // Nothing may restart the recognizer or reach the document afterwards
        const html = editors[0].html
        recognizer.final('privates Gespräch')
        recognizer.onend?.()
        await new Promise(r => setTimeout(r, 50))
        expect(recognizer.listening).toBe(false)
        expect(editors[0].html).toBe(html)
    })

    it('goes on writing after a thousand sentences', async () => {
        await start()
        for (let i = 1; i <= 1100; i++) recognizers[0].final(`Satz ${i}`)
        await stop()
        const text = editors[0].tiptap.getText()
        expect(text.match(/Satz \d+/g)).toEqual(Array.from({ length: 1100 }, (_, i) => `Satz ${i + 1}`))
    })

    it('stop without any speech also ends listening', async () => {
        await start()
        // It may take a while until the first words are there, and people wonder whether it works
        expect(root.querySelector('.live').textContent).toContain('The text appears here a few seconds after')
        await stop()
        expect(recognizers[0].listening).toBe(false)
    })

    it('pause stops listening, resume continues', async () => {
        await start()
        await press('Pause')
        await vi.waitFor(() => expect(recognizers[0].listening).toBe(false))
        await press('Continue')
        await vi.waitFor(() => expect(recognizers[0].listening).toBe(true))
        await stop()
    })

    it('a second recording does not contain text of the first', async () => {
        await start()
        recognizers[0].final('Erste Sitzung')
        await stop()
        await press('New recording')
        await start()
        recognizers[1].final('Zweite Sitzung')
        await stop()
        expect(editors[0].destroyed).toBe(true)
        expect(editors[1].html).toContain('Zweite Sitzung')
        expect(editors[1].html).not.toContain('Erste Sitzung')
    })

    it('also writes the transcript with the editor API of Nextcloud 34', async () => {
        apiVersion = 34
        try {
            await start()
            recognizers[0].final('Alte Version')
            await stop()
            expect(editors[0].html).toContain('Alte Version')
        } finally {
            apiVersion = 35
        }
    })

    it('waits for an editor that appears late, and uses the visible one if Text replaces it', async () => {
        const createEditor = window.OCA.Text.createEditor
        window.OCA.Text.createEditor = async (options) => {
            const editor = await createEditor(options)
            const element = options.el.firstChild
            element.remove()
            setTimeout(() => options.el.append(element), 250)
            return editor
        }
        const writeText = vi.fn(async () => {})
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
        await start()
        await say('Guten Tag')
        await stop()

        const replaced = createFakeTiptap()
        replaced.getText = () => 'Genauerer Text.'
        root.querySelector('.ProseMirror').editor = replaced
        await press('Copy text')
        await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('Genauerer Text.'))
    })

    it('whoever does not see the page gets to know what has worked, and has a short way to the text', async () => {
        const said = () => root.querySelector('[role=status]').textContent
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true })
        await start()
        await say('Guten Tag')
        await stop()
        await vi.waitFor(() => expect(said()).toContain('Saved in'))
        await press('Copy text')
        await vi.waitFor(() => expect(said()).toBe('Text copied'))
        const answer = axios.getMockImplementation()
        axios.mockImplementation(async (request) => { if (request.method === 'MOVE') await new Promise(resolve => setTimeout(resolve, 150)); return answer(request) })
        const title = root.querySelector('#scribe-title')
        title.value = 'Umzug'
        title.dispatchEvent(new Event('input'))
        title.dispatchEvent(new Event('change'))
        // The file can only get its new name while it is closed. Otherwise people believe that the text is gone.
        const isAway = () => root.querySelector('.workspace__document').textContent.includes('The text will be back in a moment …')
        await vi.waitFor(() => expect(isAway()).toBe(true), { interval: 10 })
        await vi.waitFor(() => expect(said()).toBe('Title changed'))
        expect(isAway()).toBe(false)
        // The first thing behind the beginning of the page: otherwise the whole toolbar of the text lies between
        root.querySelector('.ProseMirror').tabIndex = 0
        expect(root.querySelector('.workspace button').textContent).toBe('Skip to the text')
        await press('Skip to the text')
        expect(document.activeElement.className).toBe('ProseMirror')
    })

    it('a new title, and "New recording" right behind it: no message, and the list is asked for after the file has its name', async () => {
        await start()
        await say('Guten Tag')
        await stop()
        await vi.waitFor(() => expect(button('New recording')).toBeTruthy())
        for (const show of [showError, showSuccess]) show.mockClear()
        const answer = axios.getMockImplementation()
        const asked = []
        axios.mockImplementation(async (request) => {
            if (request.method === 'MOVE') await new Promise(resolve => setTimeout(resolve, 100))
            if (request.method === 'MOVE' || request.headers?.Depth === '1') asked.push(request.method)
            return answer(request)
        })
        const title = root.querySelector('#scribe-title')
        title.value = 'Umzug'
        title.dispatchEvent(new Event('input'))
        title.dispatchEvent(new Event('change'))
        await press('New recording')
        await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
        await vi.waitFor(() => expect(asked).toEqual(['MOVE', 'PROPFIND']))
        await new Promise(resolve => setTimeout(resolve, 20))
        expect([showError.mock.calls, showSuccess.mock.calls]).toEqual([[], []])
    })

    it('a screen reader says where it is, not everything that stands there in one go', async () => {
        const place = () => { const { role, ariaLabel, tabIndex } = Object.fromEntries([...root.querySelector('.workspace').attributes].map(({ name, value }) => [{ 'aria-label': 'ariaLabel', tabindex: 'tabIndex' }[name] ?? name, value])); return [role, ariaLabel, tabIndex] }
        await start()
        expect(place()).toEqual(['group', 'The recording is running', '-1'])
        await press('Pause')
        await vi.waitFor(() => expect(place()[1]).toBe('Paused'))
        await press('Continue')
        await vi.waitFor(() => expect(place()[1]).toBe('The recording is running'))
        await say('Guten Tag')
        await stop()
        await vi.waitFor(() => expect(place()[1]).toBe('Transcript'))
        // Nothing is recorded there
        await press('New recording')
        await start('Read along')
        expect(place()[1]).toBe('Read along')
    })

    it('whoever opens a transcript without a mouse is there afterwards, not in the list any more', async () => {
        const workspace = root.querySelector('.workspace')
        const open = async (detail) => {
            await vi.waitFor(() => expect(root.querySelector('li a')).toBeTruthy())
            root.querySelector('li a').focus()
            root.querySelector('li a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
            await vi.waitFor(() => expect(button('Copy text')).toBeTruthy())
            await nextTick()
        }
        await open(1)
        expect(document.activeElement).toBe(root.querySelector('li a'))
        await press('New recording')
        await open(0)
        await vi.waitFor(() => expect(document.activeElement).toBe(workspace))
        expect(workspace.getAttribute('aria-label')).toBe('Transcript')
    })

    it('the tools of the editor only appear for whoever writes there: nobody needed them, and everybody asked what they are', async () => {
        const place = () => root.querySelector('.workspace__editor')
        const isEditing = () => place().classList.contains('workspace__editor--editing')
        await start()
        await say('Guten Tag')
        root.id = 'content-vue'
        const text = root.querySelector('.ProseMirror')
        text.tabIndex = 0
        expect(isEditing()).toBe(false)
        text.focus()
        await nextTick()
        expect(isEditing()).toBe(true)
        // A menu of the editor opens somewhere else on the page
        const menu = document.body.appendChild(document.createElement('button'))
        menu.focus()
        await nextTick()
        expect(isEditing()).toBe(true)
        menu.remove()
        button('Pause').focus()
        await nextTick()
        expect(isEditing()).toBe(false)
        // In their place it says what to do. Whoever clicks that wants to write as well.
        expect(place().style.getPropertyValue('--edit-hint')).toBe('"You can change the text directly."')
        const tools = place().appendChild(document.createElement('div'))
        tools.className = 'text-menubar'
        const frame = place().appendChild(document.createElement('div'))
        frame.tabIndex = -1
        frame.focus() // as a click beside the text does it
        await nextTick()
        expect(isEditing()).toBe(false)
        tools.click()
        await nextTick()
        expect(document.activeElement).toBe(text)
        expect(isEditing()).toBe(true)
    })

    it('unlocks the transcript when the tab is closed', async () => {
        navigator.sendBeacon = vi.fn()
        window.dispatchEvent(new Event('pagehide'))
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        await start()
        window.dispatchEvent(new Event('pagehide'))
        expect(navigator.sendBeacon).toHaveBeenCalledWith('/apps/scribe/api/transcripts/7/release', expect.any(FormData))

        // While recording, the user may still choose to stay
        navigator.sendBeacon.mockClear()
        window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
        expect(navigator.sendBeacon).not.toHaveBeenCalled()
        await say('Guten Tag')
        await stop()
        window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
        expect(navigator.sendBeacon).toHaveBeenCalled()
    })

    describe('a link from a call in Talk', () => {
        async function follow(hash) {
            app.unmount()
            window.location.hash = hash
            installApp()
            app = createApp(App)
            app.mount(root)
            await vi.waitFor(() => expect(axios).toHaveBeenCalled())
        }
        afterEach(() => { window.location.hash = '' })

        it('opens the transcript and asks for the minutes', async () => {
            await follow('#transcript=7&minutes')
            // Somebody believed to be in the wrong place when the start page flashed up
            expect(button('Meeting')).toBeUndefined()
            await vi.waitFor(() => expect(editors).toHaveLength(1))
            expect(editors[0].fileId).toBe(7)
            await vi.waitFor(() => expect(root.querySelector('.minutes-dialog')).toBeTruthy())
            // Reloading the page must not open it again
            expect(window.location.hash).toBe('')
        })

        it('only opens the transcript without that wish', async () => {
            written = [['Anna', 0, 9, 'Guten Morgen.']]
            await follow('#transcript=7')
            await vi.waitFor(() => expect(button('Create minutes')).toBeTruthy())
            expect(root.querySelector('.minutes-dialog')).toBeNull()
            written = []
        })
        it('offers to go on with a dictation from an earlier day', async () => {
            await follow('#transcript=7')
            await press('Continue dictating')
            await vi.waitFor(() => expect(button('Finish')).toBeTruthy())
            recognizers.at(-1).final('Noch etwas')
            await stop()
            expect(editors).toHaveLength(1)
            expect(editors[0].html).toContain('Noch etwas')
        })

        describe('shows who spoke when', () => {
            const lanes = () => root.querySelectorAll('.person__lane').length
            beforeEach(() => { written = [['Anna', 0, 9, 'Guten Morgen.'], ['Ben', 9, 12, 'Hallo.']] })
            afterEach(() => {
                written = []
                delete state.callTranscripts
            })

            it('at once for a call', async () => {
                state.callTranscripts = [5, 7]
                await follow('#transcript=7')
                await vi.waitFor(() => expect(button('Who spoke when')).toBeTruthy())
                expect(lanes()).toBe(2)
            })

            it('on request for a recording without a call', async () => {
                state.callTranscripts = [5]
                await follow('#transcript=7')
                await vi.waitFor(() => expect(button('Who spoke when')).toBeTruthy())
                expect(lanes()).toBe(0)
                await press('Who spoke when')
                await vi.waitFor(() => expect(lanes()).toBe(2))
            })
        })

        it('shows the start page if it cannot be opened', async () => {
            await follow('#transcript=99')
            await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
        })

        describe('into a window that is open already', () => {
            const hand = {
                // An installed app: the browser only tells the address
                launch: hash => launch(hash),
                // A tab
                address: (hash) => { window.location.hash = hash },
            }
            beforeEach(() => { written = [['Anna', 0, 9, 'Guten Morgen.']] })
            afterEach(() => { written = [] })

            it.each(Object.keys(hand))('opens the transcript, also for the minutes, and does nothing twice: %s', async (way) => {
                await follow('')
                await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
                hand[way]('#transcript=7')
                await vi.waitFor(() => expect(button('Create minutes')).toBeTruthy())
                expect(root.querySelector('.minutes-dialog')).toBeNull()
                hand[way]('#transcript=7&minutes')
                await vi.waitFor(() => expect(root.querySelector('.minutes-dialog')).toBeTruthy())
                expect(editors).toHaveLength(1)
                expect(window.location.hash).toBe('')
                // Another wish: the dialog belongs to the transcript before
                hand[way]('#start=dictation')
                await vi.waitFor(() => expect(root.querySelector('.card--chosen')?.dataset.purpose).toBe('dictation'), { timeout: 3000 })
                expect(root.querySelector('.minutes-dialog')).toBeNull()
            })

            describe('the wish for the minutes comes while the transcript is still opening', () => {
                const minutes = () => root.querySelector('.minutes-dialog')
                const later = ms => new Promise(resolve => setTimeout(resolve, ms))
                beforeEach(async () => {
                    await follow('')
                    await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
                })

                it('the dialog waits for the text', async () => {
                    const { createEditor } = window.OCA.Text
                    window.OCA.Text.createEditor = async (options) => { await later(150); return createEditor(options) }
                    launch('#transcript=7')
                    await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy())
                    launch('#transcript=7&minutes')
                    await vi.waitFor(() => expect(minutes()).toBeTruthy(), { timeout: 3000 })
                    expect(minutes().dataset.text).toContain('Guten Morgen.')
                    expect(editors).toHaveLength(1)
                })

                // Another transcript is open, and what waits in the browser is on its way: then the first link took the place of the second
                it('the later one counts, whichever list of transcripts arrives first', async () => {
                    const answer = axios.getMockImplementation()
                    let first = 0
                    axios.mockImplementation(async (request) => {
                        const all = await answer(request)
                        if (request.method !== 'PROPFIND') return all
                        const ms = first
                        first = 0
                        await later(ms)
                        return { data: all.data.replace('</d:r>', '<d:response><d:href>/Scribe/y.md</d:href><oc:fileid>8</oc:fileid><d:getlastmodified>Wed, 23 Dec 2026 10:00:00 GMT</d:getlastmodified></d:response></d:r>') }
                    })
                    launch('#transcript=7')
                    await vi.waitFor(() => expect(button('Create minutes')).toBeTruthy())
                    first = 40
                    state.sending = () => later(100)
                    launch('#transcript=8')
                    launch('#transcript=8&minutes')
                    await later(400)
                    delete state.sending
                    expect(editors.at(-1).fileId).toBe(8)
                    expect(minutes()?.dataset.text).toContain('Guten Morgen.')
                })

                it('nothing opens for whoever has gone on to something else', async () => {
                    const { createEditor } = window.OCA.Text
                    window.OCA.Text.createEditor = async (options) => { await later(150); return createEditor(options) }
                    launch('#transcript=7&minutes')
                    await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy())
                    launch('#start=dictation')
                    await later(400)
                    expect(root.querySelector('.card--chosen')?.dataset.purpose).toBe('dictation')
                    expect(minutes()).toBeNull()
                })
            })

            it.each(Object.keys(hand))('never leaves a recording, and says so: %s', async (way) => {
                await follow('')
                await start()
                await say('Guten Tag')
                hand[way]('#transcript=5')
                await vi.waitFor(() => expect(showInfo.mock.calls.flat()).toContain('A recording is running. Finish it first.'))
                expect([button('Finish') !== undefined, editors.length]).toEqual([true, 1])
                await stop()
            })
        })

        it('a draft of the minutes with corrections is there again after following a link', async () => {
            written = [['Anna', 0, 9, 'Wir kündigen die Lizenzen.']]
            state.answer = '### 1 Beschlüsse\n- Lizenzen kündigen'
            const get = axios.get.getMockImplementation()
            axios.get.mockImplementation(async (url, ...rest) => /minutes|templates/.test(url) ? { data: { templates: [{ id: 'a.docx', name: 'A', placeholders: [{ name: 'Beschlüsse', instruction: '' }] }], hasAi: true } } : get?.(url, ...rest) ?? { data: {} })
            try {
                await follow('#transcript=7&minutes')
                await vi.waitFor(() => expect(button('Draft with AI')).toBeTruthy())
                await press('Draft with AI')
                const line = () => root.querySelector('.draft li textarea')
                await vi.waitFor(() => expect(line()?.value).toBe('Lizenzen kündigen'))
                line().value = 'Alle Lizenzen im März kündigen'
                line().dispatchEvent(new Event('input'))
                await nextTick()
                launch('#start=dictation')
                await vi.waitFor(() => expect(root.querySelector('.card--chosen')).toBeTruthy(), { timeout: 3000 })
                expect(root.querySelector('.draft')).toBeNull()
                launch('#transcript=7&minutes')
                await vi.waitFor(() => expect(line()?.value).toBe('Alle Lizenzen im März kündigen'), { timeout: 3000 })
            } finally {
                state.answer = undefined
                axios.get.mockImplementation(get)
                written = []
            }
        })

        it('nobody has agreed yet: the question goes, and nothing is recorded', async () => {
            state.config.requireConsent = state.config.improvesTranscripts = true
            await follow('')
            await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
            await press('Meeting')
            await nextTick()
            expect(root.textContent).toMatch(/agree|consent/i)
            launch('#transcript=7')
            await vi.waitFor(() => expect(editors).toHaveLength(1), { timeout: 3000 })
            expect([root.textContent.match(/has agreed/i), recognizers.length]).toEqual([null, 0])
            state.config.requireConsent = state.config.improvesTranscripts = false
        })

        it('an import stays in front: somebody may have pasted a text there, or it is on its way', async () => {
            await follow('')
            await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
            await press('Open a file (SRT, VTT, TXT)')
            await nextTick()
            launch('#transcript=7')
            await vi.waitFor(() => expect(showInfo.mock.calls.flat()).toContain('Close the open dialog first.'))
            expect(editors).toHaveLength(0)
        })

        it('a file of the computer opens the dialog for importing, and never during a recording', async () => {
            const file = new File(['1\n00:00:00,000 --> 00:00:02,000\nHallo'], 'Sitzung.srt')
            await follow('')
            await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
            await launch('', [file])
            await vi.waitFor(() => expect(root.textContent).toContain('Sitzung'))
            expect(editors).toHaveLength(0)
            app.unmount()
            app = createApp(App)
            app.mount(root)
            await start()
            await launch('', [file])
            expect(showInfo.mock.calls.flat()).toContain('A recording is running. Finish it first.')
            expect(root.textContent).not.toContain('Sitzung')
            await stop()
        })

        it('the browser tells the address of a new window once more, and it is opened once', async () => {
            await follow('#transcript=7&minutes')
            launch('#transcript=7&minutes')
            await vi.waitFor(() => expect(root.querySelector('.minutes-dialog')).toBeTruthy())
            await new Promise(resolve => setTimeout(resolve, 50))
            expect(editors).toHaveLength(1)
        })

        it('says so if the transcript is not there any more', async () => {
            await follow('#transcript=99')
            await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('The transcript could not be opened.'))
            expect(editors).toHaveLength(0)
        })
    })

    describe('letting others read it', () => {
        afterEach(() => { delete state.config.canShare; written = [] })
        const openFirst = async () => {
            if (!written.length) written = [['Anna', 0, 9, 'Guten Morgen.']]
            app.unmount()
            app = createApp(App)
            app.mount(root)
            await vi.waitFor(() => expect(root.querySelector('li a')).toBeTruthy())
            root.querySelector('li a').click()
            await vi.waitFor(() => expect(button('Create minutes')).toBeTruthy())
        }

        it('does not lead to another app, and offers the people of the transcript', async () => {
            state.config.canShare = true
            written = [['Anna', 0, 9, 'Guten Morgen.'], ['Ben', 9, 12, 'Hallo.'], ['Anna', 20, 22, 'Gut.']]
            await openFirst()
            await press('Share')
            await vi.waitFor(() => expect(root.querySelector('.share-dialog')?.textContent).toBe('7 x: Anna,Ben'))
        })

        it('is not offered where the administrators do not allow it', async () => {
            await openFirst()
            expect(button('Share')).toBeUndefined()
        })
    })

    it('the list is up to date as soon as somebody comes back from another tab, but not during a recording', async () => {
        const lists = () => axios.mock.calls.filter(([{ method, headers }]) => method === 'PROPFIND' && headers.Depth === '1').length
        await vi.waitFor(() => expect(lists()).toBe(1))
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.waitFor(() => expect(lists()).toBe(2))
        await start()
        document.dispatchEvent(new Event('visibilitychange'))
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(lists()).toBe(2)
        await say('Guten Tag')
        await stop()
    })

    describe('a transcript nobody needs any more', () => {
        const removals = () => axios.mock.calls.filter(([{ method }]) => method === 'DELETE').map(([{ url }]) => decodeURIComponent(url.split('/').at(-1)))
        const answer = (method, response) => {
            const others = axios.getMockImplementation()
            axios.mockImplementation(async options => options.method === method ? response() : others(options))
        }
        beforeEach(() => { showConfirmation.mockReset().mockResolvedValue(true); showError.mockClear(); showSuccess.mockClear() })
        afterEach(() => { delete state.config.hasTrash })

        it('is deleted where people look for it, after a question', async () => {
            await vi.waitFor(() => expect(button('Delete')).toBeTruthy())
            showConfirmation.mockResolvedValue(false)
            await press('Delete')
            await vi.waitFor(() => expect(showConfirmation).toHaveBeenCalledOnce())
            expect(showConfirmation.mock.lastCall[0]).toMatchObject({ name: 'Delete this transcript?', labelConfirm: 'Delete' })
            expect(showConfirmation.mock.lastCall[0].text).toContain('“x” cannot be brought back')
            expect(removals()).toEqual([])

            showConfirmation.mockResolvedValue(true)
            await press('Delete')
            await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith('“x” is deleted'))
            expect(removals()).toEqual(['x.md'])
            expect(button('Delete')).toBeUndefined()
        })

        it('says that it can be brought back, if that is true here', async () => {
            state.config.hasTrash = true
            app.unmount()
            app = createApp(App)
            app.mount(root)
            await press('Delete')
            await vi.waitFor(() => expect(showConfirmation).toHaveBeenCalledOnce())
            expect(showConfirmation.mock.lastCall[0].text).toContain('deleted files')
            expect(showConfirmation.mock.lastCall[0].text).not.toContain('cannot be brought back')
        })

        it('closes it before, otherwise Text keeps the file locked', async () => {
            await start()
            await say('Guten Tag')
            await stop()
            await press('Delete')
            await vi.waitFor(() => expect(removals()).toEqual(['x.md']))
            expect(editors[0].destroyed).toBe(true)
            await vi.waitFor(() => expect(button('Meeting')).toBeTruthy()) // back at the beginning
        })

        it('is deleted although a new title still waits for its file', async () => {
            await start()
            await say('Guten Tag')
            await stop()
            await vi.waitFor(() => expect(button('Delete')).toBeTruthy())
            let name = 'x.md'
            const others = axios.getMockImplementation()
            const nameOf = url => decodeURIComponent(url.split('/').at(-1))
            axios.mockImplementation(async (options) => {
                if (options.method === 'MOVE') name = nameOf(options.headers.Destination)
                if (options.method === 'DELETE' && nameOf(options.url) !== name) throw Object.assign(new Error('404'), { response: { status: 404 } })
                return others(options)
            })
            const field = root.querySelector('#scribe-title')
            field.value = 'Budget'
            field.dispatchEvent(new Event('input'))
            field.dispatchEvent(new Event('change'))
            const text = root.querySelector('.ProseMirror')
            text.tabIndex = 0
            text.focus()
            await new Promise(resolve => setTimeout(resolve, 600))
            expect(name).toBe('x.md')
            await press('Delete')
            await vi.waitFor(() => expect(removals()).toHaveLength(1), { timeout: 5000 })
            await new Promise(resolve => setTimeout(resolve, 50))
            expect(showError.mock.calls.flat()).toEqual([])
            expect(removals()).toEqual(['Budget.md'])
        })

        it('the Tab key leads on from every entry: with a single action there is no menu to jump to, and the focus was stuck', async () => {
            await vi.waitFor(() => expect(button('Delete')).toBeTruthy())
            const link = button('Delete').closest('li').querySelector('a')
            const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
            link.dispatchEvent(event)
            expect(event.defaultPrevented).toBe(false)
        })

        it('without a mouse it goes on in the same place, and the button tells which one it is about', async () => {
            const list = (...names) => () => ({ data: `<d:r xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${names.map(name => `<d:response><d:href>/Scribe/${name}.md</d:href><oc:fileid>${name.charCodeAt(0)}</oc:fileid><d:getlastmodified>Wed, 23 Dec 2026 10:00:00 GMT</d:getlastmodified></d:response>`).join('')}</d:r>` })
            answer('PROPFIND', list('x', 'y', 'z'))
            app.unmount()
            app = createApp(App)
            app.mount(root)
            const bin = name => [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === `Delete ${name}`)
            const remove = async (name) => {
                await vi.waitFor(() => expect(bin(name)).toBeTruthy())
                bin(name).click()
                await vi.waitFor(() => expect(bin(name)).toBeUndefined())
                // The question closes after that, and leaves the focus nowhere
                await new Promise(resolve => setTimeout(resolve, 150))
                document.activeElement.blur()
                await vi.waitFor(() => expect(document.activeElement).not.toBe(document.body))
                return document.activeElement.textContent
            }
            // Nobody is led anywhere who has said no, also not when the list is read again
            await vi.waitFor(() => expect(bin('y')).toBeTruthy())
            showConfirmation.mockResolvedValueOnce(false)
            bin('y').click()
            document.dispatchEvent(new Event('visibilitychange'))
            await new Promise(resolve => setTimeout(resolve, 150))
            expect(document.activeElement).toBe(document.body)
            expect(await remove('y')).toBe('z')
            expect(await remove('z')).toBe('x')
            expect(await remove('x')).toContain('New recording')
        })

        it('tells why if somebody else has it open', async () => {
            vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 200 })
            axios.post = vi.fn(async () => ({}))
            answer('DELETE', () => { throw Object.assign(new Error('Locked'), { response: { status: 423 } }) })
            await press('Delete')
            await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('“x” is open in another window or at somebody else. Try again when it is closed.'), { timeout: 5000 })
            expect(button('Delete')).toBeTruthy()
            vi.useRealTimers()
        })

        describe('with a sound recording', () => {
            const RECORDED = { fileId: 8, path: 'Ton/Alt.webm', isImport: false, mayRename: true, mayDelete: true }
            let sounds
            const box = () => root.querySelector('.delete__sound')
            const question = () => box()?.parentElement.textContent
            const answerDialog = text => [...box().parentElement.querySelectorAll('button')].find(b => b.textContent === text).click()
            beforeEach(async () => {
                sounds = [RECORDED]
                const others = axios.get.getMockImplementation()
                axios.get.mockImplementation(async url => url.endsWith('/sounds') ? { data: { sounds, guesses: [] } } : others(url))
            })

            it('names it, and leaves it unless somebody ticks the box', async () => {
                await press('Delete')
                await vi.waitFor(() => expect(box()).toBeTruthy())
                expect(question()).toContain('“x” cannot be brought back')
                expect(question()).toContain('Also delete the sound recording “Alt.webm”')
                expect(box().dataset.on).toBe('false')
                await vi.waitFor(() => expect(document.activeElement.textContent).toBe('Cancel'))
                answerDialog('Cancel')
                await vi.waitFor(() => expect(box()).toBeNull())
                expect(removals()).toEqual([])
                await press('Delete')
                await vi.waitFor(() => expect(box()).toBeTruthy())
                answerDialog('Delete')
                await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith('“x” is deleted'))
                expect(removals()).toEqual(['x.md'])
                expect(showConfirmation).not.toHaveBeenCalled()
            })
            it('goes as well if somebody wants that, from wherever it is by then', async () => {
                await press('Delete')
                await vi.waitFor(() => expect(box()).toBeTruthy())
                box().click()
                await vi.waitFor(() => expect(box().dataset.on).toBe('true'))
                sounds = [{ ...RECORDED, path: 'Ton/Neu.webm' }, { ...RECORDED, fileId: 9, path: 'Ton/Nie gefragt.webm' }]
                answerDialog('Delete')
                await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith('“x” and its sound are deleted'))
                expect(removals()).toEqual(['x.md', 'Neu.webm'])
            })
            it('has got a second transcript while the question was open: it stays, and the page says so', async () => {
                await press('Delete')
                await vi.waitFor(() => expect(box()).toBeTruthy())
                box().click()
                await new Promise(resolve => setTimeout(resolve))
                sounds = [{ ...RECORDED, mayDelete: false }]
                answerDialog('Delete')
                await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('“x” is deleted, but its sound recording is still in Files. You can delete it there.'))
                expect(removals()).toEqual(['x.md'])
            })
            it('says it if only the sound could not be deleted', async () => {
                answer('DELETE', () => { if (removals().at(-1).endsWith('.webm')) throw Object.assign(new Error('403'), { response: { status: 403 } }) })
                await press('Delete')
                await vi.waitFor(() => expect(box()).toBeTruthy())
                box().click()
                await new Promise(resolve => setTimeout(resolve))
                answerDialog('Delete')
                await vi.waitFor(() => expect(showError).toHaveBeenCalledWith('“x” is deleted, but its sound recording is still in Files. You can delete it there.'))
                expect(button('Delete')).toBeUndefined()
            })
            it.each([['a file of their own', { isImport: true }], ['one with a second transcript', {}]])('%s is only named, never offered', async (name, more) => {
                sounds = [{ ...RECORDED, ...more, mayDelete: false }]
                await press('Delete')
                await vi.waitFor(() => expect(showConfirmation).toHaveBeenCalledOnce())
                expect(showConfirmation.mock.lastCall[0].text).toContain('The recording “Alt.webm” stays in Files.')
                await vi.waitFor(() => expect(showSuccess).toHaveBeenCalledWith('“x” is deleted'))
                expect(removals()).toEqual(['x.md'])
            })
            it('two clicks are one question', async () => {
                await press('Delete')
                await press('Delete')
                await vi.waitFor(() => expect(box()).toBeTruthy())
                await new Promise(resolve => setTimeout(resolve, 30))
                expect(root.querySelectorAll('.delete__sound')).toHaveLength(1)
                answerDialog('Cancel')
            })
        })

        it('mentions the sound with the same name: it stays, because it may belong to another recording', async () => {
            answer('PROPFIND', () => ({ data: `<d:r xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${['x.md', 'x.webm', 'y.md'].map((name, i) => `<d:response><d:href>/Scribe/${name}</d:href><oc:fileid>${i + 7}</oc:fileid><d:getlastmodified>Wed, 23 Dec 2026 10:0${9 - i}:00 GMT</d:getlastmodified></d:response>`).join('')}</d:r>` }))
            app.unmount()
            app = createApp(App)
            app.mount(root)
            const listButtons = () => [...root.querySelectorAll('button')].filter(b => b.textContent.includes('Delete'))
            await vi.waitFor(() => expect(listButtons()).toHaveLength(2))
            const buttons = listButtons()
            for (const [i, isMentioned] of [true, false].entries()) {
                buttons[i].click()
                await vi.waitFor(() => expect(showConfirmation).toHaveBeenCalledTimes(i + 1))
                expect(showConfirmation.mock.lastCall[0].text.includes('sound')).toBe(isMentioned)
            }
        })
    })

    it('leaves no file behind when nothing was said', async () => {
        await start()
        await stop()
        expect(axios).toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
        expect(root.textContent).toContain('Nothing was saved')
    })

    it('does not say "Saved" if the server has refused the text, tries again, and asks before it is lost', async () => {
        await start()
        await say('Das Budget beträgt 5000 Euro')
        editors[0].save.mockRejectedValue(new Error('Request failed with status code 500'))
        const answer = axios.get.getMockImplementation()
        axios.get.mockImplementation(async url => url.includes('/api/transcripts/') ? { data: { path: 'Scribe/x.md', etag: 'a', content: '' } } : answer(url))
        await press('Finish')
        const warning = () => root.querySelector('.result').textContent
        await vi.waitFor(() => expect(warning()).toContain('Not everything could be saved'), { timeout: 5000 })
        expect(warning()).not.toContain('Saved in Files')
        expect(root.querySelector('[role="status"].hidden-visually').textContent).toContain('Not everything could be saved')
        const leaving = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(leaving)
        expect(leaving.defaultPrevented).toBe(true)
        showConfirmation.mockReset().mockResolvedValue(false)
        await press('New recording')
        await vi.waitFor(() => expect(showConfirmation).toHaveBeenCalledOnce(), { timeout: 5000 })
        expect(editors[0].destroyed).toBe(false)
        editors[0].save.mockResolvedValue()
        axios.get.mockImplementation(answer)
        await press('Try again')
        await vi.waitFor(() => expect(warning()).toContain('Saved in Files'))
        await press('New recording')
        await vi.waitFor(() => expect(button('Meeting')).toBeTruthy())
        expect(showConfirmation).toHaveBeenCalledOnce()
    }, 15_000)

    it.each([['tab', 'browser', 'No sound was shared'], ['tab', 'monitor', 'No sound was shared'], ['both', 'window', 'The window was shared without sound']])('says so at once if nothing but the picture was shared: %s, %s', async (source, displaySurface, message) => {
        const track = { stop: vi.fn(), getSettings: () => ({ displaySurface }) }
        const getUserMedia = navigator.mediaDevices.getUserMedia = vi.fn()
        navigator.mediaDevices.getSupportedConstraints = () => ({ suppressLocalAudioPlayback: true })
        navigator.mediaDevices.getDisplayMedia = vi.fn(async () => ({ getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] }))
        const Loads = vi.fn(function () { return { addEventListener() {}, postMessage() {}, terminate() {} } }) // Whisper in the browser
        vi.stubGlobal('Worker', Loads)
        // The start page only offers what the browser can do
        app.unmount()
        app = createApp(App)
        app.mount(root)
        const select = [...root.querySelectorAll('select')].find(({ options }) => [...options].some(({ value }) => value === source))
        select.value = source
        select.dispatchEvent(new Event('change'))
        await press('Meeting')
        await vi.waitFor(() => expect(button('Try again')).toBeTruthy(), { timeout: 3000 })
        expect(root.textContent).toContain(message)
        expect(root.textContent).not.toContain('may not use the microphone')
        expect(track.stop).toHaveBeenCalled()
        // Before speech recognition loads, and before anybody is asked for the microphone
        expect([Loads.mock.calls.length, getUserMedia.mock.calls.length]).toEqual([0, 0])
    })

    it('tells what is saved also if it is only the sound: a screen reader said the opposite of what stood there', async () => {
        const Recorder = window.MediaRecorder
        vi.stubGlobal('MediaRecorder', class extends Recorder {
            start() { super.start(); setTimeout(() => this.ondataavailable?.({ data: new Blob(['sound']) })) }
        })
        const select = [...root.querySelectorAll('select')].find(({ options }) => [...options].some(({ value }) => value === 'audio'))
        select.value = 'audio'
        select.dispatchEvent(new Event('change'))
        await nextTick()
        await press('Meeting')
        await vi.waitFor(() => expect(button('Finish')).toBeTruthy())
        await new Promise(resolve => setTimeout(resolve, 20))
        await stop()
        expect(root.querySelector('.result__saved').textContent).toContain('Saved in Files › Scribe')
        await vi.waitFor(() => expect(root.querySelector('[role=status]').textContent).toBe('Saved in Files › Scribe'))
    })

    it('a wrong name in the text can be corrected with a click, already during the recording', async () => {
        await start()
        await say('Guten Tag')
        // As in the page: the first paragraph with a name
        const editor = root.querySelector('.ProseMirror')
        editor.innerHTML = '<p><strong>Anna</strong> <em>(00:00:00 - 00:00:01)</em></p>'
        editors[0].tiptap.view.nodeDOM = () => editor.firstChild
        editor.querySelector('strong').dispatchEvent(new MouseEvent('click', { bubbles: true }))
        await vi.waitFor(() => expect(root.querySelector('.section-person__anchor')).toBeTruthy())
        await stop()
    })

    it('uses a new name in everything the person has said', async () => {
        await start()
        recognizers[0].final('Das ist der erste Beitrag')
        await press('Add person')
        await nextTick()
        const type = async (name) => {
            const input = root.querySelector('.person-form input')
            input.value = name
            input.dispatchEvent(new Event('input'))
            await nextTick()
            root.querySelector('.person-form').dispatchEvent(new Event('submit'))
            await nextTick()
        }
        await type('Frau Berger')
        recognizers[0].final('Und das ist meine Antwort darauf')
        root.querySelectorAll('[aria-label^="Change name"]')[1].click()
        await nextTick()
        await type('Dr. Berger')
        await stop()
        expect(editors[0].html).toMatch(/Anna.*erste Beitrag.*Dr\. Berger.*meine Antwort/s)
        expect(editors[0].html).not.toContain('Frau Berger')
        // People with an account get an avatar in the text
        expect(listSections(editors[0].tiptap).map(({ name, userId }) => [name, typeof userId])).toEqual([[expect.stringContaining('Anna'), 'string'], ['Dr. Berger', 'object']])
    })

    it('does not repeat a sentence when the speaker changes in the middle of it', async () => {
        await start()
        await press('Add person')
        await nextTick()
        const interim = (transcript) => recognizers[0].onresult({ resultIndex: 0, results: [[{ transcript }]] })
        interim('dann sagen wir ja toll dass du ein')
        root.querySelector('.person-form').dispatchEvent(new Event('submit'))
        await nextTick()
        recognizers[0].final('dann sagen wir ja toll dass du im Projekt mitmachst')
        await stop()
        const text = editors[0].tiptap.getText()
        expect(text.match(/dann sagen wir/g)).toHaveLength(1)
        expect(text).toContain('im Projekt mitmachst')
    })

    it('keeps corrections made while recording', async () => {
        await start()
        await say('Wir treffen uns am Mondag')
        editors[0].tiptap.type('Mondag', 'Montag')
        editors[0].tiptap.type('Anna', 'Frau Berger')
        recognizers[0].final('um zehn Uhr')
        await stop()
        expect(editors[0].tiptap.getText()).toMatch(/Frau Berger \(.*\)\s+Wir treffen uns am Montag um zehn Uhr/)
    })

    it('leaves deleted text deleted and goes on below', async () => {
        await start()
        await say('Bitte nicht mitschreiben')
        const { state } = editors[0].tiptap
        editors[0].tiptap.commands.setContent('<h1>Titel</h1>')
        await say('Jetzt wieder offiziell')
        recognizers[0].final('zum nächsten Punkt')
        await stop()
        expect(editors[0].html).not.toContain('Bitte nicht')
        expect(editors[0].html).toContain('Jetzt wieder offiziell zum nächsten Punkt')
        expect(state.doc.blocks[0].textContent).toBe('Titel')
    })

    it('keeps the cursor in front of new text and out of the undo history', async () => {
        await start()
        await say('Der erste Satz')
        const { state, view, transactions } = editors[0].tiptap
        const end = state.doc.content.size - 2 - 1 // before the empty last line
        view.dispatch(state.tr.setSelection(state.selection.constructor.near(end)))
        await say('und der zweite')
        expect(state.selection.head).toBe(end)
        expect(transactions.at(-1).meta.addToHistory).toBe(false)
        await stop()
    })

    it('writes a dictation without names and times', async () => {
        await start('Dictation')
        recognizers[0].final('Sehr geehrte Damen und Herren')
        await stop()
        expect(editors[0].html).toContain('<p>Sehr geehrte Damen und Herren</p>')
        expect(editors[0].html).not.toContain('Anna')
    })

    it('shows captions without storing them, unless asked to', async () => {
        showSuccess.mockClear()
        await start('Read along')
        recognizers[0].final('Nur zum Mitlesen')
        await vi.waitFor(() => expect(root.querySelector('.captions').textContent).toContain('Nur zum Mitlesen'))
        expect(axios.put).not.toHaveBeenCalled()
        await press('Keep text')
        await vi.waitFor(() => expect(editors).toHaveLength(1))
        await stop()
        expect(editors[0].html).toContain('Nur zum Mitlesen')
        expect(root.querySelector('.workspace__document').style.getPropertyValue('--reading-size')).toBe('40px')
        expect(showSuccess).not.toHaveBeenCalled()
    })

    describe('finishing without having kept anything', () => {
        const TEXT = 'Nur zum Mitlesen'
        const isAsked = () => root.textContent.includes('Keep the text?')
        const inDialog = (label) => [...root.querySelectorAll('button')].filter(b => b.textContent.trim() === label).at(-1)
        async function readAndFinish() {
            await start('Read along')
            recognizers[0].final(TEXT)
            await vi.waitFor(() => expect(root.querySelector('.captions').textContent).toContain(TEXT))
            await press('Finish')
            await nextTick()
        }
        it('asks once, and goes on listening until there is an answer', async () => {
            await readAndFinish()
            expect(isAsked()).toBe(true)
            expect(recognizers[0].listening).toBe(true)
            expect(axios.put).not.toHaveBeenCalled()
            recognizers[0].final('Das kam noch dazu')
            await vi.waitFor(() => expect(root.querySelector('.captions').textContent).toContain('Das kam noch dazu'))
            inDialog('Keep text').click()
            inDialog('Keep text').click() // a double click
            await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy(), { timeout: 3000 })
            expect(isAsked()).toBe(false)
            expect(recognizers[0].listening).toBe(false)
            expect(editors).toHaveLength(1)
            expect(editors[0].html).toContain(TEXT)
            expect(editors[0].html).toContain('Das kam noch dazu')
            // Nobody knows who has said that
            expect(editors[0].html).not.toContain('Anna')
        })
        it('stores nothing if somebody does not want the text', async () => {
            await readAndFinish()
            await press('Discard text')
            await vi.waitFor(() => expect(button('Finish')).toBeFalsy(), { timeout: 3000 })
            expect(micTracks.every(track => track.stopped)).toBe(true)
            expect(axios.put).not.toHaveBeenCalled()
            expect(editors).toHaveLength(0)
        })
        it('keeps the text on the page if the file cannot be created', async () => {
            await readAndFinish()
            axios.put.mockRejectedValue(new Error('507'))
            inDialog('Keep text').click()
            await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy(), { timeout: 5000 })
            expect(root.querySelector('.workspace').textContent).toContain(TEXT)
            expect(button('Try again')).toBeTruthy()
        })
        it('does not ask if nobody has said anything', async () => {
            await start('Read along')
            await press('Finish')
            await vi.waitFor(() => expect(button('Finish')).toBeFalsy(), { timeout: 3000 })
            expect(isAsked()).toBe(false)
        })
        it('does not ask if the text is being kept, also as long as the file is not there yet', async () => {
            await start('Read along')
            recognizers[0].final(TEXT)
            await vi.waitFor(() => expect(root.querySelector('.captions').textContent).toContain(TEXT))
            let answer
            axios.put.mockReturnValue(new Promise((resolve) => { answer = () => resolve({}) }))
            await press('Keep text')
            await press('Finish')
            await nextTick()
            expect(isAsked()).toBe(false)
            answer()
            await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy(), { timeout: 3000 })
            expect(editors[0].html).toContain(TEXT)
        })
        it('closing the question is no answer: nothing is stored, nothing is gone, and "Finish" asks again', async () => {
            await readAndFinish()
            const leaving = new Event('beforeunload', { cancelable: true })
            window.dispatchEvent(leaving)
            expect(leaving.defaultPrevented).toBe(true)
            inDialog('Discard text').parentElement.dispatchEvent(new Event('closing'))
            await nextTick()
            expect(isAsked()).toBe(false)
            expect(recognizers[0].listening).toBe(true)
            expect(root.querySelector('.captions').textContent).toContain(TEXT)
            expect(axios.put).not.toHaveBeenCalled()
            await press('Finish')
            await nextTick()
            expect(isAsked()).toBe(true)
            expect(recognizers[0].listening).toBe(true)
        })
        it('asks again if the text could not be kept before', async () => {
            await start('Read along')
            recognizers[0].final(TEXT)
            await vi.waitFor(() => expect(root.querySelector('.captions').textContent).toContain(TEXT))
            axios.put.mockRejectedValue(new Error('507'))
            await press('Keep text')
            await vi.waitFor(() => expect(showError).toHaveBeenCalled())
            await press('Finish')
            await nextTick()
            expect(isAsked()).toBe(true)
        })
    })

    it('whoever has read along on an enlarged page goes on reading: in the same large letters, and not behind title and buttons', async () => {
        vi.stubGlobal('innerHeight', 384)
        showSuccess.mockClear()
        // The page: title and date first, then a line, then what was said
        const place = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () { return { top: this.id === 'first' ? 330 : 50 } })
        await start('Read along')
        recognizers[0].final('Nur zum Mitlesen')
        await vi.waitFor(() => expect(root.querySelector('.captions').textContent).toContain('Nur zum Mitlesen'))
        await press('Keep text')
        await vi.waitFor(() => expect(editors).toHaveLength(1))
        root.querySelector('.ProseMirror').innerHTML = '<h1>Conversation</h1><p><em>Scribe - …</em></p><hr><p id="first"><strong>Anna</strong> <em>(…)</em></p><p>Nur zum Mitlesen</p>'
        await stop()
        await vi.waitFor(() => expect(root.querySelector('.workspace').scrollTop).toBe(280))
        expect(root.querySelector('.workspace__document').style.getPropertyValue('--reading-size')).toBe('32px')
        // That line is out of sight now
        expect(showSuccess).toHaveBeenCalledExactlyOnceWith('Saved in Files › Scribe')
        place.mockRestore()
    })

    it('what somebody has read along is as large when they open it again, and nothing else is', async () => {
        const kept = new Map()
        vi.stubGlobal('localStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) })
        const look = () => { const { style, className } = root.querySelector('.workspace__document'); return [style.getPropertyValue('--reading-size'), className.includes('--large')] }
        const openAgain = async () => {
            await press('New recording')
            await vi.waitFor(() => expect(root.querySelector('li a')).toBeTruthy())
            root.querySelector('li a').click()
            await vi.waitFor(() => expect(button('Copy text')).toBeTruthy())
        }
        await openAgain()
        expect(look()).toEqual(['', false])
        await press('New recording')
        await start('Read along')
        await press('A+')
        recognizers[0].final('Nur zum Mitlesen')
        await press('Keep text')
        await vi.waitFor(() => expect(editors).toHaveLength(2))
        await stop()
        expect(look()).toEqual(['48px', true])
        await openAgain()
        expect(look()).toEqual(['48px', true])
    })

    it('explains a blocked microphone and offers another try', async () => {
        Recognition.prototype.start = function() { queueMicrotask(() => this.onerror?.({ error: 'not-allowed' })) }
        navigator.mediaDevices.getUserMedia = async () => { throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }) }
        vi.stubGlobal('Worker', class { constructor() { throw new Error('no worker') } })
        try {
            await press('Meeting')
            await vi.waitFor(() => expect(button('Try again')).toBeTruthy(), { timeout: 3000 })
            expect(root.textContent).toMatch(/may not use the microphone/)
        } finally {
            Recognition.prototype.start = originalStart
        }
    })
})

describe('the page is gone in the middle of a recording', () => {
    let browser
    let put
    beforeEach(() => {
        browser = createBrowser()
        const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
        axios.post = vi.fn(async (url, { locked } = {}) => ({ data: url.endsWith('/journal/open') ? { key: privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(locked, 'base64')).toString('base64') } : {} }))
        state.journal = { key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), owner: '7', keeps: true }
        for (const [name, value] of Object.entries(browser.globals.navigator)) Object.defineProperty(navigator, name, { configurable: true, value })
        vi.stubGlobal('indexedDB', { ...browser.globals.indexedDB, deleteDatabase: () => { const request = {}; queueMicrotask(() => request.onsuccess()); return request } })
        vi.stubGlobal('crypto', webcrypto)
        put = () => axios.put.mock.calls.filter(([, content]) => content).map(([, content]) => content)
        // Text has stored nothing
        axios.get.mockImplementation(async url => ({ data: url.includes('/api/transcripts/') ? { path: 'Scribe/x.md', etag: 'a', content: put().at(-1) ?? '' } : undefined }))
    })
    afterEach(() => {
        delete state.journal
        delete axios.post
        delete navigator.storage
        delete navigator.locks
    })
    const waiting = () => browser.root.children.get('scribe-unsent')?.children.size ?? 0
    /** What was said is on the disk. A busy computer needs longer than the second after which the copy is written */
    async function untilWritten() {
        await vi.waitFor(() => {
            expect(waiting()).toBe(1)
            expect([...browser.root.children.get('scribe-unsent').children.values()][0].children.get('state')?.content.size).toBeGreaterThan(0)
        }, { timeout: 10000 })
        await new Promise(resolve => setTimeout(resolve, 2500))
    }
    async function crash() {
        browser.crash()
        app.unmount()
        // Until whatever the page of before still encrypts has come to the disk that is gone
        await new Promise(resolve => setTimeout(resolve, 500))
        browser.restart()
        app = createApp(App)
        app.mount(root)
    }

    it('the next page stores what was said, and tells it', async () => {
        app.unmount()
        app = createApp(App)
        app.mount(root)
        await start('Dictation')
        await say('Guten Morgen.')
        recognizers.at(-1).final('Der Saal kostet 450 Euro.')
        await untilWritten()
        await crash()
        await vi.waitFor(() => expect(waiting()).toBe(0), { timeout: 10000 })
        expect(put().at(-1)).toMatch(/Guten Morgen\..*Der Saal kostet 450 Euro\./s)
        expect(showInfo.mock.calls.flat().join()).toContain('Now everything of your recording is stored')
    }, 30000)

    it('as long as something waits, the start page says so, and signing out asks first', async () => {
        axios.put.mockImplementation(async () => { throw new Error('Network Error') })
        const link = document.body.appendChild(Object.assign(document.createElement('a'), { href: '/index.php/logout?requesttoken=1' }))
        app.unmount()
        app = createApp(App)
        app.mount(root)
        const signOut = () => { const event = new MouseEvent('click', { bubbles: true, cancelable: true }); link.addEventListener('click', own => own.preventDefault(), { once: true }); link.dispatchEvent(event) }
        showConfirmation.mockReset()
        signOut()
        expect(showConfirmation).not.toHaveBeenCalled()
        axios.put.mockReset()
        await start('Dictation')
        await say('Guten Morgen.')
        await untilWritten()
        axios.put.mockImplementation(async () => { throw new Error('Network Error') })
        axios.get.mockImplementation(async url => ({ data: url.includes('/api/transcripts/') ? { path: 'Scribe/x.md', etag: 'a', content: '' } : undefined }))
        await crash()
        await vi.waitFor(() => expect(root.textContent).toMatch(/Your recording of .* is kept on this device/), { timeout: 10000 })
        showConfirmation.mockResolvedValue(false)
        signOut()
        await vi.waitFor(() => expect(showConfirmation).toHaveBeenCalledWith(expect.objectContaining({ name: 'Sign out all the same?' })), { timeout: 10000 })
        link.remove()
    }, 30000)

    it('after a normal end nothing is left', async () => {
        app.unmount()
        app = createApp(App)
        app.mount(root)
        await start('Dictation')
        await say('Guten Morgen.')
        await vi.waitFor(() => expect(waiting()).toBe(1))
        axios.get.mockImplementation(async url => ({ data: url.includes('/api/transcripts/') ? { path: 'Scribe/x.md', etag: 'a', content: editors.at(-1).tiptap.getText() } : undefined }))
        await stop()
        await vi.waitFor(() => expect(waiting()).toBe(0))
    })

    it('signed out in the middle: the page stays, the document is given up, and everything is one file after signing in again', async () => {
        const navigation = new EventTarget()
        vi.stubGlobal('navigation', navigation)
        let user = null
        vi.stubGlobal('fetch', vi.fn(async url => String(url).endsWith('/api/session') ? new Response(JSON.stringify({ user })) : String(url).includes('csrftoken') ? new Response('{"token":"new"}') : new Response('{"installed":true}')))
        app.unmount()
        app = createApp(App)
        app.mount(root)
        await start('Dictation')
        await say('Guten Morgen.')
        const event = Object.assign(new Event('navigate', { cancelable: true }), { userInitiated: false, destination: { url: `${window.location.origin}/login?redirect_url=x` } })
        navigation.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        await nextTick()
        expect(editors[0].destroyed).toBe(true)
        expect(root.textContent).toContain('You have been signed out.')
        recognizers.at(-1).final('Der Saal kostet 450 Euro.')
        user = 'anna'
        window.dispatchEvent(new Event('focus'))
        await vi.waitFor(() => expect(root.textContent).not.toContain('You have been signed out.'))
        // Text had stored the beginning
        axios.get.mockImplementation(async url => ({ data: url.includes('/api/transcripts/') ? { path: 'Scribe/x.md', etag: 'a', content: put().at(-1) ?? '' } : undefined }))
        await stop()
        await vi.waitFor(() => expect(put().at(-1)).toMatch(/Guten Morgen\.[^]*Der Saal kostet 450 Euro\./))
        expect(put().at(-1).match(/Guten Morgen/g)).toHaveLength(1)
        await vi.waitFor(() => expect(waiting()).toBe(0))
    })

    describe('the administrators sign out whoever sits still', () => {
        const told = vi.fn()
        beforeEach(() => {
            Object.assign(state.config, { auto_logout: true, session_lifetime: 900 })
            told.mockReset()
            window.addEventListener('storage', told)
        })
        afterEach(() => {
            window.removeEventListener('storage', told)
            delete state.config.auto_logout
            delete state.config.session_lifetime
        })
        function open() {
            app.unmount()
            app = createApp(App)
            app.mount(root)
        }
        const answerLook = () => axios.get.mockImplementation(async url => ({ data: url.includes('/api/transcripts/') ? { path: 'Scribe/x.md', etag: 'a', content: editors.at(-1).tiptap.getText() } : undefined }))

        it('whoever is heard is there', async () => {
            open()
            expect(told).not.toHaveBeenCalled()
            await start('Dictation')
            expect(told.mock.lastCall[0]).toMatchObject({ key: 'lastActive' })
            expect(Date.now() - JSON.parse(told.mock.lastCall[0].newValue)).toBeLessThan(5000)
            await say('Guten Morgen.')
            answerLook()
            await stop()
        })

        it('a pause without an end: finished, stored, and said on the page and in the tab', async () => {
            state.config.session_lifetime = 3
            open()
            await start('Dictation')
            await say('Guten Morgen.')
            answerLook()
            await press('Pause')
            await vi.waitFor(() => expect(root.querySelector('.result')).toBeTruthy(), { timeout: 6000 })
            await vi.waitFor(() => expect(document.title).toContain('✓ Recording finished'))
            expect(root.textContent).toContain('Nobody has spoken or touched anything for a while.')
            expect(editors.at(-1).html).toContain('Guten Morgen.')
            await vi.waitFor(() => expect(waiting()).toBe(0))
            // The next one has nothing to do with it
            state.config.session_lifetime = 900
            await press('Continue dictating')
            await vi.waitFor(() => expect(button('Finish')).toBeTruthy())
            expect(document.title).not.toContain('Recording finished')
        }, 15000)

        it('it cannot be stored: the tab says so, and in the end nobody has to answer a question', async () => {
            state.config.session_lifetime = 3
            open()
            await start('Dictation')
            await say('Guten Morgen.')
            axios.get.mockImplementation(async () => { throw new Error('Network Error') })
            axios.put.mockImplementation(async () => { throw new Error('Network Error') })
            await press('Pause')
            await vi.waitFor(() => expect(document.title).toContain('Not stored yet'), { timeout: 12000 })
            const leave = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
            await vi.waitFor(() => expect(leave()).toBe(false), { timeout: 10000 })
            // It lies on this device
            expect(waiting()).toBe(1)
        }, 30000)
    })

    it('reading along leaves no trace', async () => {
        app.unmount()
        app = createApp(App)
        app.mount(root)
        await start('Read along')
        recognizers.at(-1).final('Guten Morgen.')
        await new Promise(resolve => setTimeout(resolve, 1200))
        expect(browser.root.children.size).toBe(0)
    })
})
