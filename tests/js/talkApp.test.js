import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { computed, createApp, h, nextTick, reactive, shallowRef, toRefs } from 'vue'

const env = vi.hoisted(() => ({ config: {}, sources: [], session: null, record: null, isEncrypted: false }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.config }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna', displayName: 'Anna' }), getRequestToken: () => 'token' }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all), generateOcsUrl: path => path }))
const axios = vi.hoisted(() => ({ get: null }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/vue', async () => {
    const { defineComponent, h } = await import('vue')
    const element = (tag, defaults) => defineComponent({ props: ['href'], setup: (props, { slots, attrs }) => () => h(props.href ? 'a' : tag, { ...defaults, ...attrs, href: props.href }, Object.values(slots).map(slot => slot())) })
    return { NcAvatar: element('i'), NcButton: element('button', { type: 'button' }), NcDialog: element('div'), NcHotkey: { props: ['label'], render() { return h('p', [this.label, this.$slots.hotkey?.()]) } }, NcHotkeyList: { props: ['label'], render() { return h('div', [this.label, this.$slots.default()]) } }, NcKbd: element('kbd'), NcLoadingIcon: element('i'), NcNoteCard: element('div'), NcPopover: { props: ['shown'], emits: ['update:shown'], render() { return h('div', [h('div', { onClick: () => this.$emit('update:shown', !this.shown) }, this.$slots.trigger()), this.shown ? this.$slots.default() : null]) } } }
})
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn() }))
vi.mock('../../src/composables/useCallSession.js', () => ({ useCallSession: (options) => { env.sessionOptions = options; return env.session } }))
vi.mock('../../src/composables/useTranscriptFiles.js', () => ({ useTranscriptFiles: () => ({}) }))
vi.mock('../../src/talk/callSources.js', () => ({ findSources: async () => env.sources, isEncrypted: () => env.isEncrypted }))
vi.mock('../../src/talk/callRecord.js', () => ({ findRecord: () => env.record }))

import { createFakeTalk } from './fakeTalk.js'
import { openCall } from '../../src/talk/talkCall.js'
import { createTalkKeys } from '../../src/talk/talkKeys.js'
import TalkApp from '../../src/TalkApp.vue'
import { announcement } from '../../src/utils/announce.js'

const ROOM = { token: 'abc', displayName: 'Budgetrunde', type: 2, participantType: 1, attributes: 0, objectType: '', liveTranscriptionLanguageId: '' }
let app
let page
let call
let gone
let progress
let state
let notes
let sent

async function open(room = ROOM, more = {}) {
    page = { tab: Object.assign(document.createElement('section'), { className: 'scribe-talk-tab' }), bar: document.createElement('div'), sync: vi.fn(), openTab: vi.fn(), focusCall: vi.fn(), returnToTab: vi.fn(() => { page.isVisible = true }), isTabVisible: () => page.isVisible, isVisible: true, hasTab: () => page.isKnown, isKnown: true }
    page.keys = createTalkKeys(page.tab)
    call = {
        token: 'abc', isRunning: true, isActive: () => call.isRunning,
        loadPeople: async () => {}, listPresent: () => [], sendMessage: vi.fn(async () => {}),
        listPeople: () => [
            { key: 'users/miriam', name: 'Miriam Kaya', user: { id: 'miriam' } }, { key: 'guests/Gerda', name: 'Gerda', user: null },
            { key: 'users/ben1', name: 'Ben', user: { id: 'ben1' } }, { key: 'users/ben2', name: 'Ben', user: { id: 'ben2' } },
        ],
        ...more,
    }
    gone = vi.fn()
    progress = []
    const result = ({ file, isOwn, isRunning, startedAt, seconds }) => h('p', { class: 'result' }, JSON.stringify([file.fileId, isOwn, isRunning, startedAt, seconds]))
    app = createApp({ render: () => h(TalkApp, { page, call, room, onGone: gone, onProgress: (...args) => progress.push(args) }, { result, next: ({ file, isOwn }) => h('p', { class: 'next' }, JSON.stringify([file.fileId, isOwn])) }) })
    app.mount(page.tab)
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()
}
const text = () => page.tab.textContent.replace(/\s+/g, ' ')
const result = () => { const found = page.tab.querySelector('.result'); return found ? JSON.parse(found.textContent) : undefined }
const button = label => [...page.tab.querySelectorAll('button, a, .talk__views label')].find(b => b.textContent.includes(label))

beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    env.config = { language: 'de', transcriptionMode: 'auto', wsUrl: '', requireConsent: false }
    env.sources = ['talk-captions', 'transformers']
    env.record = null
    env.isEncrypted = false
    state = reactive({
        state: 'idle', problem: null, step: null, file: null, provider: null, switchedFrom: null, isSilent: false, isBusy: false, hasSaveFailed: false, time: '00:00', live: null, agenda: null, agendaTitle: null,
        audience: 'none', hasAudienceFailed: false, isHelping: false, startedAt: 1000, seconds: 62,
    })
    const stored = new Map()
    vi.stubGlobal('localStorage', { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) })
    notes = shallowRef([])
    sent = shallowRef([])
    env.session = {
        ...toRefs(state),
        saveAgain: vi.fn(async () => true), getText: () => 'Alles',
        start: vi.fn(),
        join: vi.fn(),
        stop: vi.fn(),
        setAudience: vi.fn(),
        reread: vi.fn(async () => {}),
        amend: vi.fn(async () => true),
        accept: vi.fn(async () => true),
        readRest: vi.fn(),
        handOver: vi.fn(),
        look: { runs: reactive(new Map()), find: () => null, cancel: vi.fn() }, lookThrough: vi.fn(),
        notes: {
            notes, suggestions: shallowRef([]), heldCount: shallowRef(0), showHeld: () => [], unsent: computed(() => notes.value.filter(note => !sent.value.includes(note))),
            hasAi: shallowRef(false), aiState: shallowRef('off'), answeredAt: shallowRef(null), hasFailed: shallowRef(false), isWaiting: shallowRef(false), isRunning: shallowRef(true),
            claim: vi.fn(async (list) => {
                const before = sent.value
                const open = list.filter(note => !before.includes(note))
                sent.value = [...before, ...open]
                return { notes: open, giveBack: () => { sent.value = before } }
            }),
            changes: shallowRef([]), entryChanges: shallowRef([]), changeOf: () => null, correct: vi.fn(async () => true), leaveAsIs: vi.fn(async () => {}), chatState: note => sent.value.includes(note) ? 'sent' : null, latest: kind => ({ kind, text: '', person: '', at: 0 }), readPassages: () => [], readWords: () => [], isSettled: () => true, delay: () => 0, hasRest: shallowRef(false), skipRest: vi.fn(), isLate: shallowRef(false), others: shallowRef([]), lost: shallowRef(null), waitingFor: shallowRef(null), canWrite: () => true, tellWriting: vi.fn(), recent: () => [], settledAs: () => null, dismiss: vi.fn(async () => {}),
        },
    }
    axios.get = vi.fn(async () => ({ data: { hasAi: true, summaryBot: null } }))
    axios.post = vi.fn(async () => ({ data: { contacts: [] } }))
})
afterEach(() => {
    app.unmount()
    page.keys.stop()
    page.tab.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it('only uses what a real call offers', async () => {
    await open()
    window.OCA = { Talk: { SimpleWebRTC: createFakeTalk() } }
    const real = openCall('abc')
    delete window.OCA
    const used = Object.keys(call).filter(name => typeof call[name] === 'function')
    expect(used.filter(name => !(name in real))).toEqual([])
})

describe('before a transcript', () => {
    it('says what will happen and starts with one click', async () => {
        await open()
        expect(text()).toContain('Everyone can read and edit it. No sound is recorded. To finish, just hang up.')
        expect(text()).toMatch(/Speech recognition: ?Server of your organization \(Talk\)/)
        button('Start transcript').click()
        expect(env.session.start).toHaveBeenCalledWith({
            call, sources: ['talk-captions', 'transformers'], language: 'de', container: expect.any(HTMLElement), record: null, audience: 'none',
        })
    })

    it('begins at once with a server too, although the address is asked for anew: nobody presses twice', async () => {
        env.sources = ['whisperlivekit', 'transformers']
        await open()
        axios.get = vi.fn(() => new Promise(() => {}))
        button('Start transcript').click()
        await nextTick()
        expect(env.session.start).toHaveBeenCalledTimes(1)
    })
    it.each([
        ['another server', { wsUrl: 'wss://new', transcriptionMode: 'auto' }, 'wss://new', true, ['found anew']],
        ['“Only on this device”, chosen elsewhere', { wsUrl: 'wss://new', transcriptionMode: 'offline' }, '', false, ['found anew']],
        ['nothing has changed: nobody looks again', { wsUrl: 'wss://old', transcriptionMode: 'auto' }, 'wss://old', true, null],
        ['no answer: as the page knows it', null, 'wss://old', true, null],
    ])('where the sound may go: %s', async (_, data, expected, mayUseServer, found) => {
        env.config.wsUrl = 'wss://old'
        await open()
        axios.get = vi.fn(async () => { if (!data) throw new Error('away'); return { data } })
        button('Start transcript').click()
        await vi.advanceTimersByTimeAsync(10)
        env.sources = ['found anew']
        expect([env.sessionOptions.getWsUrl(), env.sessionOptions.mayUseServer(), await env.sessionOptions.findSources()]).toEqual([expected, mayUseServer, found])
    })
    it('says that guests can read along', async () => {
        await open({ ...ROOM, type: 3 })
        expect(text()).toContain('Guests can read along too')
    })

    it('says that the transcript of an encrypted call can be read on the server', async () => {
        env.config.platformName = 'Amtscloud'
        await open()
        expect(text()).not.toContain('encrypted')
        app.unmount()
        env.isEncrypted = true
        await open()
        expect(text()).toContain('This call is end-to-end encrypted, the transcript is not: it is stored in Amtscloud as readable text.')
    })

    it('asks for consent with the same click', async () => {
        env.config.requireConsent = true
        await open()
        expect(text()).toContain('Ask them briefly: “Scribe is writing along here. Does everyone agree?”')
        expect(button('Everyone agrees')).toBeTruthy()
    })

    it('mentions the load on the computer', async () => {
        env.sources = ['transformers']
        await open()
        expect(text()).toContain('Recognition runs on your computer')
    })

    it('uses the language of the captions if the conversation has one', async () => {
        await open({ ...ROOM, liveTranscriptionLanguageId: 'cs' })
        expect(page.tab.querySelector('#scribe-talk-language').value).toBe('cs')
        expect(text()).not.toContain('captions of everyone')
        page.tab.querySelector('select').value = 'en'
        page.tab.querySelector('select').dispatchEvent(new Event('change'))
        await nextTick()
        expect(text()).toContain('This language then applies to the captions of everyone.')
    })

    it('says that the language applies to everyone if Talk guessed it so far', async () => {
        await open()
        expect(text()).toContain('This language then applies to the captions of everyone.')
    })

    it('explains why there is nothing to start with', async () => {
        env.sources = []
        await open()
        expect(text()).toContain('This browser cannot write down calls in this language yet. Your administration can load Whisper in the settings of Scribe.')
        expect(page.tab.querySelector('#scribe-talk-language')).toBeTruthy() // another one may work
        expect(button('Start transcript')).toBeUndefined()
    })

    it('or that the user allows nothing but a server', async () => {
        env.sources = []
        env.config.transcriptionMode = 'server'
        await open()
        expect(text()).toContain('There is no server for speech recognition')
        expect(text()).not.toContain('Whisper')
    })

    it('says that the browser is loading its language pack, and lets people cancel', async () => {
        Object.assign(state, { state: 'connecting', isBusy: true, provider: 'webspeech', step: 'language-pack' })
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Google Chrome', version: '159' }] } })
        await open()
        expect(text()).toContain('Downloading the language pack, 100 to 150 MB. With a slow connection this can take half an hour.')
        expect(button('Cancel')).toBeTruthy()
        expect(button('Start right away with Whisper')).toBeFalsy()
        app.unmount()
        state.step = 'language-pack-other'
        await open()
        delete navigator.userAgentData
        expect(text()).toContain('Downloading the language pack')
        expect(button('Start right away with Whisper')).toBeTruthy()
        // It comes a moment later, so it stands behind the button that is there already
        expect(button('Cancel').compareDocumentPosition(button('Start right away with Whisper'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    })

    it.each([
        ['Brave', { brands: [{ brand: 'Brave', version: '159' }] }, 'Brave Chrome/159.0', /Your browser may ask whether it may load its speech recognition\. This happens only once\./],
        ['Firefox', undefined, 'Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0', /Firefox is asking whether it may set up speech recognition/],
    ])('says in %s that the browser asks first, not that it is loading already', async (name, userAgentData, agent, words) => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(agent)
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: userAgentData })
        for (const step of ['language-pack', 'language-pack-other']) {
            Object.assign(state, { state: 'connecting', isBusy: true, provider: 'webspeech', step })
            await open()
            expect(text()).toMatch(words)
            expect(text()).not.toMatch(/\d MB|Downloading/)
            app.unmount()
        }
        delete navigator.userAgentData
        vi.restoreAllMocks()
        await open()
    })

    it('asks for a click after a long wait', async () => {
        Object.assign(state, { state: 'connecting', isBusy: true, provider: 'webspeech', step: 'confirm' })
        await open()
        expect(text()).toContain('Speech recognition is ready')
        expect(button('Start transcript')).toBeTruthy()
        expect(button('Cancel')).toBeTruthy()
        // The red dot says that it is writing along
        expect(page.tab.querySelector('.talk__dot')).toBeNull()
        expect(page.tab.querySelector('.talk__status .check-icon')).toBeTruthy()
    })

    it.each([['talk', 'Talk does not answer'], ['role', 'Only moderators'], ['engine', 'does not answer'], ['no-pack', 'The language pack of the browser could not be loaded. Check your connection, try again, and allow it if your browser asks. Your administration can load Whisper'], ['share', 'could not be shared'], ['document', 'could not be opened'], ['document', 'whether your storage is full']])(
        'explains a problem (%s) and can start again', async (problem, expected) => {
            Object.assign(state, { state: 'failed', problem })
            await open()
            expect(text()).toContain(expected)
            expect(button('Start transcript')).toBeTruthy()
        })
})

describe('back in the same call, after hanging up, a lost connection or a reload', () => {
    const buttons = () => [...page.tab.querySelectorAll('button')].filter(({ className }) => className !== 'talk__skip').map(({ textContent }) => textContent.trim())
    beforeEach(() => { env.record = { file: { fileId: 7 }, startedAt: 5, language: 'en' } })

    it('one click at the very top goes on: in a test it took 40 seconds to find the button below the explanations, and all that was said is missing', async () => {
        await open()
        expect(text()).toMatch(/^Scribe is not writing along right now ?Continue transcript/)
        expect(text()).toContain('in the same document, with the same settings as before. Whatever is said until you continue will be missing.')
        expect(text()).not.toContain('Transcribe this call')
        expect(buttons()).toEqual(['Continue transcript', 'Change settings'])
        button('Continue transcript').click()
        expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ record: env.record, language: 'en', audience: 'none' }))
    })

    it('does not go on by itself: whoever hangs up may have ended it on purpose', async () => {
        await open()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(env.session.start).not.toHaveBeenCalled()
    })

    it('also with the same people working on it', async () => {
        localStorage.setItem('scribe-audience', JSON.stringify({ abc: 'moderators' }))
        await open()
        button('Continue transcript').click()
        expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ audience: 'moderators' }))
    })

    it('the settings can still be changed', async () => {
        await open()
        button('Change settings').click()
        await nextTick()
        const languages = page.tab.querySelector('#scribe-talk-language')
        expect(languages.value).toBe('en')
        languages.value = 'fr'
        languages.dispatchEvent(new Event('change'))
        await vi.advanceTimersByTimeAsync(0)
        button('Continue transcript').click()
        expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ record: env.record, language: 'fr' }))
    })

    it('takes the language of the conversation for a transcript from before the update', async () => {
        delete env.record.language
        await open({ ...ROOM, liveTranscriptionLanguageId: 'fr' })
        button('Continue transcript').click()
        expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ language: 'fr' }))
    })

    it('says what matters before the click: consent, encryption', async () => {
        env.config.requireConsent = true
        env.isEncrypted = true
        await open()
        expect(text()).toContain('Does everyone agree?')
        expect(text()).toContain('This call is end-to-end encrypted, the transcript is not')
    })

    it('does not show the long form for a moment, while Scribe looks for speech recognition', async () => {
        env.sources = new Promise(() => {})
        await open()
        expect(text()).toMatch(/^Scribe is not writing along right now/)
        expect(button('Continue transcript').disabled).toBe(true)
        button('Continue transcript').click()
        expect(env.session.start).not.toHaveBeenCalled()
    })

    it('says why it does not work, and can be tried again', async () => {
        Object.assign(state, { state: 'failed', problem: 'engine' })
        await open()
        expect(text()).toContain('Speech recognition does not answer. Please try again.')
        expect(buttons()[0]).toBe('Continue transcript')
        env.sources = []
        app.unmount()
        await open()
        expect(text()).toContain('This browser cannot write down calls in this language yet')
        expect(button('Continue transcript')).toBeUndefined()
    })

    describe('with another tab of Talk open', () => {
        const hint = () => page.bar.querySelector('button')
        async function look() {
            page.isVisible = false
            await vi.advanceTimersByTimeAsync(1000)
        }

        it('goes on with one click above the call, and shows it', async () => {
            await open()
            await look()
            expect(hint().textContent).toContain('Continue transcript')
            hint().click()
            await vi.advanceTimersByTimeAsync(0)
            expect(page.openTab).toHaveBeenCalledOnce()
            expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ record: env.record, language: 'en' }))
        })

        it('leads to the tab if the others have to be asked, or if there is nothing to go on with', async () => {
            env.config.requireConsent = true
            await open()
            await look()
            hint().click()
            await vi.advanceTimersByTimeAsync(0)
            app.unmount()
            env.config.requireConsent = false
            env.sources = []
            await open()
            await look()
            hint().click()
            await vi.advanceTimersByTimeAsync(0)
            expect(page.openTab).toHaveBeenCalled()
            expect(env.session.start).not.toHaveBeenCalled()
        })

        it('waits for the server first: somebody else may write by now, and two transcripts help nobody', async () => {
            let answer
            axios.get = vi.fn(() => new Promise(resolve => { answer = resolve }))
            await open()
            await look()
            hint().click()
            await vi.advanceTimersByTimeAsync(0)
            expect(page.openTab).toHaveBeenCalledOnce()
            expect(env.session.start).not.toHaveBeenCalled()
            answer({ data: { hasAi: false, summaryBot: null, transcript: { id: 4, by: 'Ben Kaya', canJoin: false } } })
            await vi.advanceTimersByTimeAsync(1000)
            expect(text()).toContain('Ben Kaya is already writing down this call.')
            expect(env.session.start).not.toHaveBeenCalled()
        })

        it('only starts the first transcript in the tab, where it says what will happen', async () => {
            env.record = null
            await open()
            await look()
            expect(hint().textContent).toContain('Start transcript')
            hint().click()
            await vi.advanceTimersByTimeAsync(0)
            expect(env.session.start).not.toHaveBeenCalled()
        })

        it('does not lose the place of whoever has no mouse', async () => {
            await open()
            page.tab.tabIndex = 0
            document.body.append(page.tab, page.bar)
            await look()
            hint().focus()
            env.session.start = vi.fn(() => Object.assign(state, { state: 'connecting', isBusy: true }))
            hint().click()
            await vi.advanceTimersByTimeAsync(1000)
            expect(document.activeElement).toBe(page.tab)
            page.tab.remove()
            page.bar.remove()
        })
    })
})

describe('the keyboard focus', () => {
    it('stays in the tab when the pressed button disappears', async () => {
        await open()
        page.tab.tabIndex = 0
        document.body.append(page.tab)
        button('Start transcript').focus()
        Object.assign(state, { state: 'connecting', isBusy: true })
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(page.tab)
        page.tab.remove()
    })

    /** Whoever is on nothing presses the buttons of Talk with the next keys */
    it.each([
        ['somebody goes on with Whisper, or it goes on by itself', 'language-pack-other', 'Start right away with Whisper', null, null],
        ['the language pack is there after all', 'language-pack-other', 'Start right away with Whisper', 'confirm', 'Start transcript'],
        ['somebody starts after a long wait', 'confirm', 'Start transcript', null, null],
        ['something else changes', 'language-pack', 'Cancel', 'language-pack-other', 'Cancel'],
    ])('stays in the tab while speech recognition gets ready: %s', async (what, step, label, next, expected) => {
        Object.assign(state, { state: 'connecting', isBusy: true, provider: 'webspeech', step })
        await open()
        page.tab.tabIndex = 0
        document.body.append(page.tab)
        button(label).focus()
        state.step = next
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(expected ? button(expected) : page.tab)
        page.tab.remove()
    })

    it('is not fetched into the tab while speech recognition gets ready', async () => {
        Object.assign(state, { state: 'connecting', isBusy: true, provider: 'webspeech', step: 'language-pack-other' })
        await open()
        page.tab.tabIndex = 0
        document.body.append(page.tab)
        for (const step of ['confirm', null]) {
            state.step = step
            await nextTick()
            await nextTick()
            expect(document.activeElement).toBe(document.body)
        }
        page.tab.remove()
    })

    it('leads from the end of the tab to the buttons of the call, which are far away without a mouse, but not after the call', async () => {
        await open()
        const last = () => [...page.tab.querySelectorAll('button, select, input')].at(-1)
        expect(last().textContent).toBe('Go to the buttons of the call')
        last().click()
        expect(page.focusCall).toHaveBeenCalledOnce()
        Object.assign(state, { state: 'recording', isBusy: true })
        await nextTick()
        expect(last().textContent).toBe('Go to the buttons of the call')
        // Next to the clock nobody knows what "Only me" is about
        expect([...page.tab.querySelector('.talk__audience').options].map(({ text }) => text)).toEqual(['Work on it: only me', 'With moderators', 'With everyone'])
    })

    it('comes to the result after hanging up: the button for that is gone, and with it the place on the page', async () => {
        await open()
        page.tab.tabIndex = 0
        document.body.append(page.tab)
        Object.assign(state, { state: 'recording', isBusy: true })
        await nextTick()
        document.activeElement.blur()
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(page.tab)
        page.tab.remove()
    })

    it('is not taken away from Talk', async () => {
        await open()
        const chat = document.body.appendChild(document.createElement('input'))
        document.body.append(page.tab)
        chat.focus()
        Object.assign(state, { state: 'done' })
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(chat)
        page.tab.remove()
        chat.remove()
    })
})

it('explains a long wait for Whisper', async () => {
    Object.assign(state, { state: 'connecting', isBusy: true, provider: 'transformers' })
    await open()
    expect(text()).toContain('The first time can take a minute')
    expect(button('Cancel')).toBeTruthy()
})

describe('during a transcript', () => {
    beforeEach(async () => {
        Object.assign(state, { state: 'recording', isBusy: true, time: '12:41', provider: 'talk-captions', live: { text: 'Die könnte ich', person: { name: 'Miriam Kaya' } } })
        await open()
    })

    it('shows time, live text and where the text comes from', () => {
        expect(text()).toContain('12:41')
        expect(text()).toContain('Miriam Kaya')
        expect(text()).toContain('Die könnte ich')
        expect(text()).toContain('Speech recognition: Server of your organization (Talk)')
        // "Leave call" stands above: somebody who only hears the buttons did not know what of both ends here
        expect(button('Finish').getAttribute('aria-label')).toBe('Finish the transcript')
        button('Finish').click()
        expect(env.session.stop).toHaveBeenCalled()
    })

    it('something can be written down from the full text as well: three of four people had to guess that the overview is for that', async () => {
        const place = () => page.tab.querySelector('.talk__source [role=group]')
        expect([...place().querySelectorAll('button')].map(b => b.textContent.replace(/[A-Z]$/, '').trim())).toEqual(['Decision', 'Task', 'Open question', 'Note'])
        env.session.notes.latest = kind => ({ kind, text: 'Wir nehmen den zweiten Februar', person: '', at: 5 })
        place().querySelector('[data-capture=decision]').click()
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
        expect(place()).toBeNull()
        const form = page.tab.querySelector('.notes form')
        expect(form.closest('.notes').style.display).toBe('')
        expect(form.querySelector('textarea').value).toContain('2. Februar')
    })

    it('the way to the buttons of the call is short in both directions: with Shift and Tab it led through every entry, 32 steps', async () => {
        notes.value = [{ kind: 'decision', text: 'Start im März', person: '', at: 5 }]
        const before = (view) => {
            const all = [...page.tab.querySelectorAll(`${view} :is(button, a, input, select, [tabindex="0"])`)].filter(b => b.dataset.keys === undefined && b.dataset.topic === undefined) // the small button about the keys stands beside the four
            return all[all.findIndex(b => b.dataset.capture === 'decision') - 1]
        }
        expect(before('.talk__source').textContent).toBe('Go to the buttons of the call')
        button('Overview').click()
        await nextTick()
        await nextTick()
        const way = before('.notes')
        expect(way.textContent).toBe('Go to the buttons of the call')
        way.click()
        expect(page.focusCall).toHaveBeenCalled()
    })

    it('announces the state but not every second', () => {
        const status = page.tab.querySelector('[role="status"]')
        expect(status.textContent).toContain('Scribe is writing along')
        expect(status.textContent).not.toContain('12:41')
    })

    it('tells when the source changed or none delivers', async () => {
        Object.assign(state, { provider: 'transformers', switchedFrom: 'talk-captions' })
        await nextTick()
        expect(text()).toContain('No text arrived from “Server of your organization (Talk)”.')
        state.isSilent = true
        await nextTick()
        expect(text()).toContain('no text arrives')
    })

    it('says that the text is far behind, wherever people look, and also to those who help', async () => {
        const warning = 'Speech recognition cannot keep up at the moment, the text comes late. What has not arrived when the call ends stays missing.'
        expect(text()).not.toContain('cannot keep up')
        env.session.notes.isLate.value = true
        await nextTick()
        expect(text()).toContain(warning)
        button('Overview').click()
        await nextTick()
        expect(text()).toContain(warning)
        state.isHelping = true
        await nextTick()
        expect(text()).toContain(warning)
        // Above the buttons, because they must not move when it comes or goes
        const all = [...page.tab.querySelectorAll('.notes__footer .notes__warning, .notes__footer .kinds')]
        expect(all.map(element => element.matches('.kinds') ? 'buttons' : 'warning')).toEqual(['warning', 'buttons'])
        // Whoever has written it down has finished
        env.session.notes.isRunning.value = false
        await nextTick()
        expect(text()).not.toContain(warning)
        expect(text()).toContain('Speech recognition could not keep up. The last part of the call is missing in the transcript.')
    })

    it('points to the tab from the bar above the call when it is not visible', async () => {
        expect(page.bar.textContent).toBe('')
        page.isVisible = false
        await vi.advanceTimersByTimeAsync(1000)
        expect(page.bar.textContent).toContain('Scribe is writing along')
        page.bar.querySelector('button').click()
        expect(page.openTab).toHaveBeenCalled()
        // A button that leads nowhere is worse than none, e.g. in a future version of Talk
        page.isKnown = false
        await vi.advanceTimersByTimeAsync(1000)
        expect(page.bar.textContent).toBe('')
    })
})

describe('the overview', () => {
    const TASK = { kind: 'task', text: 'zwei Angebote einholen', person: 'Miriam Kaya', at: 740 }
    const doc = () => page.tab.querySelector('.talk__document')
    const press = async (label) => { button(label).click(); await vi.advanceTimersByTimeAsync(0); await nextTick() }

    beforeEach(async () => {
        Object.assign(state, { state: 'recording', isBusy: true, provider: 'talk-captions', file: { fileId: 7, title: 'Budgetrunde' } })
        await open()
        document.body.append(page.tab)
    })
    afterEach(() => page.tab.remove())

    it('is one click away, and the document stays where it is', async () => {
        expect(doc().style.display).toBe('')
        await press('Overview')
        expect(doc().style.display).toBe('none')
        expect(text()).toContain('Write down:')
        await press('Full text')
        expect(doc().style.display).toBe('')
    })

    it('offers suggestions if there is an AI', async () => {
        await press('Overview')
        expect(button('Switch on suggestions')).toBeTruthy()
    })

    it('offers everybody who has been in the call for a task, whether they came later or have left already', async () => {
        const [david, gerda] = ['David Lang', 'Gerda'].map(name => ({ key: `guests/${name}`, name, user: null }))
        const offered = async () => {
            await press('Task')
            page.tab.querySelector('.person-field input').click()
            await nextTick()
            const names = page.tab.querySelector('[role=listbox] [role=group]').textContent
            await press('Cancel')
            return ['Gerda', 'David Lang'].filter(name => names.includes(name))
        }
        call.listPeople = () => [gerda]
        await press('Overview')
        expect(await offered()).toEqual(['Gerda'])
        call.listPeople = () => [david]
        expect(await offered()).toEqual(['Gerda', 'David Lang'])
    })

    it('says how many suggestions wait there', async () => {
        env.session.notes.suggestions.value = [TASK, TASK]
        await nextTick()
        // Two what? "Overview (2)" was a riddle for everybody.
        expect(button('Overview').textContent).toMatch(/^\s*Overview.*2 new\s*$/)
        expect(button('Overview').querySelector('[aria-label="Suggestions of the AI"]')).toBeTruthy()
        env.session.notes.suggestions.value = []
        await nextTick()
        expect(button('Overview').textContent.trim()).toBe('Overview')
    })

    it('leads to them with a click on that, also if the overview is open already', async () => {
        const shown = []
        window.Element.prototype.scrollIntoView = function () { shown.push(this.textContent.replace(/\s+/g, ' ').trim()) }
        const again = async () => { page.tab.querySelector('.talk__views input:checked').click(); await nextTick(); await nextTick() }
        const QUESTION = { id: 's2', kind: 'question', text: 'Wer hält die Rede?', person: '', at: 30 }
        notes.value = [{ kind: 'decision', text: 'Start im März', person: '', at: 5 }]
        env.session.notes.suggestions.value = [{ ...TASK, id: 's1' }, QUESTION]
        await nextTick()
        await press('Overview')
        await nextTick()
        expect(shown).toHaveLength(1)
        expect(shown[0]).toContain(TASK.text)
        // The next ones stand under another heading
        await again()
        expect(shown[1]).toContain(QUESTION.text)
        // Not away from what somebody is writing
        await press('Decision')
        shown.length = 0
        await again()
        expect(shown).toEqual([])
        // Nothing to show
        await press('Cancel')
        env.session.notes.suggestions.value = []
        await nextTick()
        shown.length = 0
        await again()
        expect(shown).toEqual([])
        delete window.Element.prototype.scrollIntoView
    })

    it('goes into the chat, in the format of the bot if it listens', async () => {
        axios.get.mockResolvedValue({ data: { hasAi: true, summaryBot: 'Protokoll' } })
        notes.value = [TASK, { ...TASK, person: 'Gerda' }, { ...TASK, person: 'Ben' }, { kind: 'decision', text: 'Start im März', person: '', at: 5 }]
        await press('Overview')
        await press('Post all in the chat (4)')
        expect(axios.get).toHaveBeenLastCalledWith('/apps/scribe/api/talk/abc', expect.anything())
        // Two people called Ben: better mention nobody than the wrong one
        expect(call.sendMessage).toHaveBeenCalledWith('- decision: Start im März\n- [ ] @"miriam" zwei Angebote einholen\n- [ ] Gerda: zwei Angebote einholen\n- [ ] Ben: zwei Angebote einholen')
        expect(text()).toContain('Everything is in the chat.')
        expect(env.session.stop).not.toHaveBeenCalled()
        // Only what is new
        notes.value = [...notes.value, { kind: 'point', text: 'Budget reicht', person: '', at: 9 }]
        await nextTick()
        await press('Post in the chat (1)')
        expect(call.sendMessage).toHaveBeenLastCalledWith('- note: Budget reicht')
    })

    it('can go into the chat one by one', async () => {
        const other = { kind: 'decision', text: 'Start im März', person: '', at: 5 }
        notes.value = [other, TASK]
        await press('Overview')
        page.tab.querySelector('[aria-label="Post in the chat: Start im März"]').click()
        await vi.advanceTimersByTimeAsync(0)
        expect(call.sendMessage).toHaveBeenCalledWith('**Decision:** Start im März')
        await press('Post in the chat (1)')
        expect(call.sendMessage).toHaveBeenLastCalledWith('- [ ] @"miriam" zwei Angebote einholen')
        expect(call.sendMessage).toHaveBeenCalledTimes(2)
    })

    it('is not forgotten when finishing', async () => {
        notes.value = [TASK]
        await press('Finish')
        expect(env.session.stop).not.toHaveBeenCalled()
        expect(text()).toContain('Some entries are not in the chat yet.')
        await press('Back')
        expect(text()).not.toContain('Some entries are not in the chat yet.')
        await press('Finish')
        call.sendMessage.mockRejectedValueOnce(new Error('no'))
        vi.spyOn(console, 'error').mockImplementation(() => {})
        await press('Post in the chat and finish')
        expect(text()).toContain('The message could not be sent.')
        expect(env.session.stop).not.toHaveBeenCalled()
        await press('Post in the chat and finish')
        expect(call.sendMessage).toHaveBeenLastCalledWith('- [ ] @"miriam" zwei Angebote einholen')
        expect(env.session.stop).toHaveBeenCalledOnce()
        console.error.mockRestore()
    })

    it('goes into the chat once, also if somebody else is faster', async () => {
        notes.value = [TASK]
        await press('Overview')
        env.session.notes.claim.mockImplementationOnce(async (list) => { sent.value = list; return { notes: [], giveBack() {} } })
        await press('Post in the chat (1)')
        expect(call.sendMessage).not.toHaveBeenCalled()
        expect(text()).toContain('Everything is in the chat.')
    })

    it('does not finish by itself when notes are posted one by one', async () => {
        notes.value = [TASK]
        await press('Finish')
        page.tab.querySelector('[aria-label^="Post in the chat: "]').click()
        await vi.advanceTimersByTimeAsync(0)
        expect(call.sendMessage).toHaveBeenCalledOnce()
        expect(env.session.stop).not.toHaveBeenCalled()
    })

    it('finishes without the chat if somebody wants that', async () => {
        notes.value = [TASK]
        await press('Finish')
        await press('Only finish')
        expect(call.sendMessage).not.toHaveBeenCalled()
        expect(env.session.stop).toHaveBeenCalledOnce()
    })

    it('can still go into the chat after hanging up, but the bot does not listen any more', async () => {
        axios.get.mockResolvedValue({ data: { hasAi: true, summaryBot: 'Protokoll' } })
        notes.value = [TASK]
        call.isRunning = false
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        expect(text()).toContain('One entry is not in the chat yet.')
        // Others may have corrected something since then
        env.session.reread.mockImplementation(async () => { notes.value = [{ ...TASK, text: 'drei Angebote einholen' }] })
        await press('Post in the chat (1)')
        expect(call.sendMessage).toHaveBeenCalledExactlyOnceWith('- [ ] @"miriam" drei Angebote einholen')
        expect(text()).toContain('Everything is in the chat.')
    })

    it('can be chosen one by one after hanging up as well', async () => {
        const start = { kind: 'decision', text: 'Start im März', person: '', at: 5 }
        const [school, budget] = ['Wer schult?', 'Reicht das Budget?'].map((question, i) => ({ kind: 'question', text: question, person: '', at: 20 + i }))
        notes.value = [start, TASK, school, budget]
        sent.value = [start] // during the call
        call.isRunning = false
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        const lines = () => [...page.tab.querySelectorAll('.notes-list li')].map(li => li.textContent.replace(/\s+/g, ' ').trim())
        // Complete, also with what was posted during the call
        expect(lines()).toEqual(['Start im März in the chat', 'Miriam Kaya: zwei Angebote einholen', 'Wer schult?', 'Reicht das Budget?'])
        page.tab.querySelector('[aria-label="Post in the chat: Wer schult?"]').click()
        await vi.advanceTimersByTimeAsync(0)
        expect(call.sendMessage).toHaveBeenCalledExactlyOnceWith('**Open question:** Wer schult?')
        expect(lines()).toEqual(['Start im März in the chat', 'Miriam Kaya: zwei Angebote einholen', 'Wer schult? in the chat', 'Reicht das Budget?'])
        await press('Post all in the chat (2)')
        expect(call.sendMessage).toHaveBeenLastCalledWith('**Tasks**\n- [ ] @"miriam" zwei Angebote einholen\n\n**Open questions**\n- Reicht das Budget?')
        expect(text()).toContain('Everything is in the chat.')
    })

    it('can be corrected after hanging up, with the names of the people', async () => {
        notes.value = [TASK]
        call.isRunning = false
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        page.tab.querySelector('[aria-label="Change: zwei Angebote einholen"]').click()
        await vi.advanceTimersByTimeAsync(0)
        page.tab.querySelector('.person-field input').click()
        await vi.advanceTimersByTimeAsync(0)
        // Two people called Ben: both are there
        expect([...page.tab.querySelector('[role=listbox] [role=group]').querySelectorAll('.person-field__name')].map(name => name.textContent.trim())).toEqual(['Miriam Kaya', 'Gerda', 'Ben', 'Ben'])
        page.tab.querySelector('textarea').value = 'drei Angebote einholen'
        page.tab.querySelector('textarea').dispatchEvent(new Event('input'))
        page.tab.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
        expect(env.session.amend).toHaveBeenCalledExactlyOnceWith(TASK, { ...TASK, text: 'drei Angebote einholen' })
    })

    describe('what somebody is still typing when the call ends', () => {
        const field = () => page.tab.querySelector('textarea')
        const type = async (words) => { field().value = words; field().dispatchEvent(new Event('input')); await nextTick() }
        const save = () => page.tab.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
        const end = async () => {
            call.isRunning = false
            state.state = 'finishing'
            await nextTick()
            Object.assign(state, { state: 'done', isBusy: false })
            await nextTick()
        }

        beforeEach(async () => {
            env.session.notes.latest = kind => ({ kind, text: 'Das war der letzte Satz', person: '', at: 5 })
            await press('Overview')
        })

        it('is not lost', async () => {
            await press('Decision')
            await type('Die Schulung findet im März statt')
            await end()
            expect(field().value).toBe('Die Schulung findet im März statt')
            expect(text()).toContain('You were just writing this. It is not saved yet.')
            save()
            const [[, saved]] = env.session.amend.mock.calls
            expect(saved).toEqual({ kind: 'decision', text: 'Die Schulung findet im März statt', person: '', at: 5 })
            notes.value = [saved]
            await vi.advanceTimersByTimeAsync(0)
            expect(field()).toBeNull()
            expect(text()).toContain('One entry is not in the chat yet.')
            expect(text()).not.toContain('It is not saved yet.')
        })

        it('is not lost either if it corrects something', async () => {
            notes.value = [TASK]
            await nextTick()
            page.tab.querySelector('[aria-label="Change: zwei Angebote einholen"]').click()
            await nextTick()
            await type('drei Angebote einholen')
            await end()
            // In the place of the old words, not beside them
            expect(page.tab.querySelectorAll('.notes-list li')).toHaveLength(1)
            expect(field().value).toBe('drei Angebote einholen')
            save()
            expect(env.session.amend).toHaveBeenCalledExactlyOnceWith(TASK, { ...TASK, text: 'drei Angebote einholen' })
        })

        it('can be thrown away', async () => {
            await press('Decision')
            await type('Die Schulung')
            await end()
            expect(button('Remove')).toBeUndefined() // it is nowhere yet
            await press('Cancel')
            expect(field()).toBeNull()
            expect(text()).toContain('Nothing has been written down.')
            expect(env.session.amend).not.toHaveBeenCalled()
        })

        it('belongs to the suggestion if it was about one', async () => {
            const MOVE = { id: 'a', kind: 'decision', text: 'Der Umzug ist im Mai', person: '', at: 520 }
            notes.value = [TASK]
            env.session.notes.suggestions.value = [MOVE]
            await nextTick()
            await press('Change')
            await type('Der Umzug ist am 3. Mai')
            await end()
            expect(page.tab.querySelector('.notes-list form')).toBeNull()
            expect(page.tab.querySelector('.suggestions form')).toBeTruthy()
            expect(field().value).toBe('Der Umzug ist am 3. Mai')
            save()
            expect(env.session.accept).toHaveBeenCalledExactlyOnceWith(MOVE, { ...MOVE, text: 'Der Umzug ist am 3. Mai' })
            expect(env.session.amend).not.toHaveBeenCalled()
        })

        it('is still there if the same transcript goes on and ends again', async () => {
            const goOn = async (fileId) => {
                call.isRunning = true
                Object.assign(state, { state: 'connecting', isBusy: true })
                await nextTick()
                Object.assign(state, { state: 'recording', file: { fileId, title: 'Budgetrunde' } })
                await nextTick()
            }
            await press('Decision')
            await type('Die Schulung')
            await end()
            await type('Die Schulung findet im März')
            await goOn(7)
            expect(field()).toBeNull()
            await end()
            expect(field().value).toBe('Die Schulung findet im März')
            // It does not belong into another one
            await goOn(8)
            await end()
            expect(field()).toBeNull()
        })

        it('is only what somebody has typed, not a proposal', async () => {
            await press('Decision')
            expect(field().value).toBe('Das war der letzte Satz')
            await end()
            expect(field()).toBeNull()
        })
    })

    describe('what the AI has suggested', () => {
        const MOVE = { id: 'a', kind: 'decision', text: 'Der Umzug ist im Mai', person: '', at: 520 }
        const end = async () => {
            call.isRunning = false
            Object.assign(state, { state: 'done', isBusy: false })
            await vi.advanceTimersByTimeAsync(0)
            await nextTick()
        }
        const block = () => page.tab.querySelector('.suggestions')

        it('is still there after hanging up, below the overview', async () => {
            notes.value = [TASK]
            env.session.notes.suggestions.value = [MOVE]
            await end()
            expect(page.tab.querySelector('.notes-list').compareDocumentPosition(block())).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
            expect(button('Suggestions of the AI (1)')).toBeTruthy()
            expect(block().textContent).toContain('Others only see what you accept.')
            // Whatever is posted, it is not among it
            await press('Post in the chat (1)')
            expect(call.sendMessage).toHaveBeenCalledExactlyOnceWith('- [ ] @"miriam" zwei Angebote einholen')
            await press('Accept')
            expect(env.session.accept).toHaveBeenCalledExactlyOnceWith(MOVE)
        })

        it('can be dismissed, and others may see it', async () => {
            env.session.notes.suggestions.value = [MOVE]
            state.audience = 'moderators'
            await end()
            expect(block().textContent).toContain('Those who work on it see them too.')
            await press('Dismiss')
            expect(env.session.notes.dismiss).toHaveBeenCalledExactlyOnceWith(MOVE)
        })

        it('comes later for what was said last, and nobody has to wait for it', async () => {
            Object.assign(env.session.notes, { hasRest: shallowRef(true), aiState: shallowRef('working') })
            app.unmount()
            await open()
            await end()
            expect(block().textContent).toContain('The AI is still reading what was said last.')
            await press('Cancel')
            expect(env.session.notes.skipRest).toHaveBeenCalledOnce()
            env.session.notes.aiState.value = 'failed'
            await nextTick()
            await press('Try again')
            expect(env.session.readRest).toHaveBeenCalledOnce()
        })

        it('is no topic without any', async () => {
            notes.value = [TASK]
            await end()
            expect(block()).toBeNull()
            expect(button('Suggestions of the AI')).toBeUndefined()
        })
    })

    it('leads to the place in the text, and marks it as in the app', async () => {
        const marked = []
        const editor = page.tab.querySelector('.talk__editor')
        editor.innerHTML = '<div class="ProseMirror"><h2>Overview</h2><p data-start="720">@Anna (00:12:00 - 00:12:10)</p><p>Hallo</p><p data-start="740">Miriam Kaya (00:12:20 - 00:14:00)</p><p>Gut</p><p data-start="900">Ben (00:15:00 - 00:15:01)</p></div>'
        env.session.getSections = () => [{ name: 'Anna', start: 720, end: 730, text: 'Hallo' }, { name: 'Miriam Kaya', start: 740, end: 840, text: 'Gut' }, { name: 'Ben', start: 900, end: 901, text: '' }]
        env.session.getSectionElement = ({ start }) => editor.querySelector(`[data-start="${start}"]`)
        editor.querySelectorAll('p').forEach((p) => { p.animate = () => { marked.push(p.textContent); return { cancel() {} } } })
        notes.value = [TASK]
        await press('Overview')
        await press('12:20')
        expect(doc().style.display).toBe('')
        expect(marked).toEqual(['Gut'])
    })
})

describe('after a transcript', () => {
    it('has room for its documents', async () => {
        await open()
        Object.assign(state, { state: 'recording', isBusy: true, file: { fileId: 7, title: 'Budgetrunde' } })
        await nextTick()
        expect(result()).toBeUndefined()
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        expect(text()).toContain('The transcript is finished')
        expect(result()).toEqual([7, true, false, 1000, 62])
        expect(progress).toEqual([['idle', null], ['recording', 7], ['done', 7]])
    })

    it('goes on at the end of a long list: whoever has worked through it is far away from the beginning', async () => {
        const note = (i) => ({ kind: 'point', text: `Punkt ${i}`, person: '', at: i })
        const next = () => page.tab.querySelector('.next')?.textContent
        notes.value = [1, 2, 3, 4].map(note)
        Object.assign(state, { state: 'done', file: { fileId: 7, title: 'Budgetrunde' } })
        await open()
        expect(next()).toBeUndefined()
        notes.value = [1, 2, 3, 4, 5].map(note)
        await nextTick()
        expect(next()).toBe('[7,true]')
        expect(page.tab.querySelector('.result').compareDocumentPosition(page.tab.querySelector('.next')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        // Nothing vanishes while somebody clears up
        notes.value = [1, 2].map(note)
        await nextTick()
        expect(next()).toBe('[7,true]')
        // The next transcript has a list of its own
        Object.assign(state, { state: 'recording', isBusy: true })
        await nextTick()
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        expect(next()).toBeUndefined()
    })

    it('says so if it could not be stored completely', async () => {
        Object.assign(state, { state: 'done', file: { fileId: 7, title: 'Budgetrunde' } })
        await open()
        expect(page.tab.querySelector('[role="alert"]')).toBeNull()
        state.hasSaveFailed = true
        await nextTick()
        const alert = page.tab.querySelector('[role="alert"]')
        expect(alert.textContent).toContain('The transcript could not be saved completely.')
        expect(result()).toBeTruthy()
        env.session.saveAgain = vi.fn(async () => { state.hasSaveFailed = false; return true })
        state.hasSaveFailed = false
        await nextTick()
        state.hasSaveFailed = true
        await nextTick()
        const again = [...page.tab.querySelectorAll('[role="alert"] button')].find(({ textContent }) => textContent.trim() === 'Try again')
        again.click()
        await nextTick()
        await nextTick()
        expect(env.session.saveAgain).toHaveBeenCalledOnce()
        expect(page.tab.querySelector('[role="alert"]')).toBeNull()
    })

    it('says so if the text had not caught up at the end', async () => {
        Object.assign(state, { state: 'done', file: { fileId: 7, title: 'Budgetrunde' } })
        env.session.notes.isLate.value = true
        await open()
        expect(page.tab.querySelector('[role="alert"]').textContent).toContain('Speech recognition could not keep up. The last part of the call is missing in the transcript.')
    })

    it('says so if nobody spoke', async () => {
        state.state = 'done'
        await open()
        expect(text()).toContain('Nothing was said')
    })

    it('can go on in the same call, with one click', async () => {
        Object.assign(state, { state: 'done', file: { fileId: 7, title: 'Budgetrunde' } })
        env.record = { file: { fileId: 7 }, startedAt: 5 }
        await open()
        expect(env.session.handOver).not.toHaveBeenCalled()
        button('Continue transcript').click()
        expect(env.session.handOver).toHaveBeenCalledOnce() // KeptNotes looks after the notes now
        expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ record: env.record }))
        expect(env.session.handOver.mock.invocationCallOrder[0]).toBeLessThan(env.session.start.mock.invocationCallOrder[0])
        expect(text()).toContain('The transcript is finished') // It stays on top until the new one is under way, so nothing flickers
    })

    const finishedOnce = async () => {
        Object.assign(state, { state: 'done', file: { fileId: 7, title: 'Budgetrunde' } })
        env.record = { file: { fileId: 7 }, startedAt: 5 }
        await open()
        document.body.append(page.tab)
    }
    it('… also if the others have to be asked: that stands below the button', async () => {
        env.config.requireConsent = true
        await finishedOnce()
        const own = button('Continue transcript')
        expect(page.tab.querySelector(`#${own.getAttribute('aria-describedby')}`).textContent).toBe('What is said in between will be missing. Ask them briefly: “Scribe is writing along here. Does everyone agree?”')
        // Near the top: behind the documents, above everything that was written down
        expect(text()).toMatch(/^The transcript is finished.*Continue transcript.*Change settings.*Overview/)
        own.click()
        expect(env.session.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ record: env.record }))
    })
    it('… with the form only if nothing is known that recognizes speech', async () => {
        env.sources = []
        await finishedOnce()
        button('Continue transcript').click()
        await nextTick()
        expect(env.session.start).not.toHaveBeenCalled()
        expect(env.session.handOver).toHaveBeenCalledOnce()
        expect(progress.at(-1)).toEqual(['idle', 7]) // it goes back into the list below
    })
    it('the settings can be changed before, and the focus goes there', async () => {
        await finishedOnce()
        button('Change settings').click()
        await vi.advanceTimersByTimeAsync(0)
        expect(env.session.start).not.toHaveBeenCalled()
        expect(page.tab.querySelector('#scribe-talk-language')).not.toBeNull()
        expect(page.tab.contains(document.activeElement)).toBe(true)
        button('Continue transcript').click()
        expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ record: env.record }))
    })
    it('not while somebody is still writing something there: it would be gone', async () => {
        await finishedOnce()
        button('Decision').click()
        await nextTick()
        button('Continue transcript').click()
        await nextTick()
        expect([env.session.start.mock.calls.length, env.session.handOver.mock.calls.length]).toEqual([0, 0])
        expect(document.activeElement.matches('form.note textarea')).toBe(true)
    })
    it('the focus stays in the tab when the button goes: the next keys are not for Talk', async () => {
        await finishedOnce()
        page.tab.tabIndex = 0 // as in talkPage.js
        button('Continue transcript').focus()
        button('Continue transcript').click()
        Object.assign(state, { state: 'connecting', isBusy: true })
        await vi.advanceTimersByTimeAsync(0)
        expect(document.activeElement).not.toBe(document.body)
        expect(page.tab.contains(document.activeElement)).toBe(true)
    })

    it('starts a new one with the form if nothing can go on', async () => {
        state.state = 'done'
        await open()
        button('Start transcript').click()
        await nextTick()
        expect(env.session.start).not.toHaveBeenCalled()
        expect(text()).toContain('Transcribe this call')
    })
})

describe('the end of the call', () => {
    it('takes Scribe away if there is nothing to show', async () => {
        await open()
        await vi.advanceTimersByTimeAsync(2000)
        expect(gone).not.toHaveBeenCalled()
        call.isRunning = false
        await vi.advanceTimersByTimeAsync(1000)
        expect(gone).toHaveBeenCalled()
    })

    it('does not hide the transcript, although Talk shows another tab after a call between two people', async () => {
        Object.assign(state, { state: 'recording', isBusy: true, file: { fileId: 7, title: 'Anna' } })
        await open({ ...ROOM, type: 1 })
        await vi.advanceTimersByTimeAsync(2000)
        call.isRunning = false
        await vi.advanceTimersByTimeAsync(1000)
        expect(page.returnToTab).not.toHaveBeenCalled()
        page.isVisible = false // that takes Talk a moment
        Object.assign(state, { state: 'done', isBusy: false })
        await vi.advanceTimersByTimeAsync(1000)
        expect(page.returnToTab).toHaveBeenCalledOnce()
        // Later it is somebody's choice
        page.isVisible = false
        await vi.advanceTimersByTimeAsync(5000)
        expect(page.returnToTab).toHaveBeenCalledOnce()
    })

    it('does not show the tab to somebody who had another one open', async () => {
        Object.assign(state, { state: 'recording', isBusy: true, file: { fileId: 7, title: 'Anna' } })
        await open({ ...ROOM, type: 1 })
        page.isVisible = false
        await vi.advanceTimersByTimeAsync(2000)
        call.isRunning = false
        Object.assign(state, { state: 'done', isBusy: false })
        await vi.advanceTimersByTimeAsync(5000)
        expect(page.returnToTab).not.toHaveBeenCalled()
    })

    it('keeps the finished transcript', async () => {
        Object.assign(state, { state: 'done', file: { fileId: 7, title: 'Budgetrunde' } })
        await open()
        call.isRunning = false
        await vi.advanceTimersByTimeAsync(5000)
        expect(gone).not.toHaveBeenCalled()
    })
})

describe('working on it together', () => {
    const select = () => page.tab.querySelector('#scribe-talk-audience, .talk__bar select')
    const choose = async (value) => { select().value = value; select().dispatchEvent(new Event('change')); await nextTick() }
    const second = (count = 1) => vi.advanceTimersByTimeAsync(count * 1000)
    const others = (transcript) => axios.get.mockImplementation(async () => ({ data: { hasAi: true, summaryBot: null, transcript } }))
    const ANNA = { id: 5, by: 'Anna Berger', canJoin: true }

    describe('as the one who writes', () => {
        it('says who that is: "Moderators" alone does not tell whether a colleague is one', async () => {
            const person = (id, name, isModerator) => ({ key: `users/${id}`, name, user: { id, displayName: name }, isModerator })
            let present = [person('anna', 'Anna Berger', true), person('jonas', 'Jonas Wolf', false), { key: 'guests/Gerda', name: 'Gerda', user: null, isModerator: false }]
            await open(ROOM, { listPresent: () => present })
            expect(text()).not.toContain('In the call right now')
            await choose('moderators')
            await second(0)
            expect(text()).toContain('None of them is in the call right now.')
            // Many come a little later than whoever opens the tab, and some leave
            present = [...present, person('karim', 'Karim Haddad', true)]
            await second(5)
            expect(text()).toContain('In the call right now: Karim Haddad.')
            await choose('all')
            expect(text()).toContain('In the call right now: Jonas Wolf, Karim Haddad.')
            present = present.slice(0, 1)
            await second(5)
            expect(text()).toContain('None of them is in the call right now.')
        })

        it('… but nothing as long as Talk has not answered', async () => {
            const loadPeople = vi.fn(() => new Promise(() => {}))
            await open(ROOM, { listPresent: () => [], loadPeople })
            await choose('moderators')
            // Nobody knows yet: then it does not say anything wrong
            expect(text()).not.toContain('in the call right now')
        })

        it('is a choice at the start, only for oneself unless somebody changes it', async () => {
            await open()
            expect(select().value).toBe('none')
            expect([...select().options].map(({ text }) => text)).toEqual(['Only me', 'Moderators', 'Everyone'])
            expect(text()).toContain('Nobody else sees the suggestions of the AI.')
            await choose('moderators')
            expect(text()).toContain('They also see the suggestions of the AI, and can change everything and post it in the chat.')
            await choose('all')
            expect(text()).toContain('except guests without an account')
            button('Start transcript').click()
            expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ audience: 'all' }))
        })

        it('is remembered for this conversation', async () => {
            await open()
            await choose('moderators')
            button('Start transcript').click()
            app.unmount()
            await open()
            expect(select().value).toBe('moderators')
            app.unmount()
            await open({ ...ROOM, token: 'xyz' })
            expect(select().value).toBe('none')
        })

        it('offers only what makes sense between two people', async () => {
            await open({ ...ROOM, type: 1 })
            expect([...select().options].map(({ value }) => value)).toEqual(['none', 'all'])
        })

        it('says who can edit a public transcript', async () => {
            await open({ ...ROOM, type: 3 })
            expect(text()).toContain('Guests can read along too, only you can edit it.')
            await choose('all')
            expect(text()).toContain('Guests can read along too. Only you and those who work on it can edit it.')
        })

        it('can be changed during the call', async () => {
            Object.assign(state, { state: 'recording', isBusy: true, audience: 'none' })
            await open()
            await choose('all')
            expect(env.session.setAudience).toHaveBeenCalledWith('all')
            // Also when the transcript goes on later
            Object.assign(state, { state: 'done', isBusy: false, file: { fileId: 7, title: 'Budgetrunde' } })
            await nextTick()
            button('Start transcript').click()
            await nextTick()
            expect(select().value).toBe('all')
            Object.assign(state, { state: 'recording', isBusy: true })
            state.hasAudienceFailed = true
            await nextTick()
            expect(select().value).toBe('none')
            expect(text()).toContain('This could not be changed. Please try again.')
        })

        it('tells before the AI starts who sees the suggestions', async () => {
            Object.assign(state, { state: 'recording', isBusy: true, audience: 'all' })
            await open()
            button('Overview').click()
            await nextTick()
            expect(text()).toContain('Those who work on it see them too.')
            state.audience = 'none'
            await nextTick()
            expect(text()).toContain('Others only see what you accept.')
        })
    })

    describe('as another moderator', () => {
        it('learns that somebody writes already, and can still do it as well', async () => {
            others({ ...ANNA, id: null, canJoin: false })
            await open()
            await second(3)
            expect(text()).toContain('Anna Berger is already writing down this call.')
            expect(button('Start transcript')).toBeUndefined()
            expect(env.session.join).not.toHaveBeenCalled()
            button('Write along as well').click()
            await nextTick()
            expect(button('Start transcript')).toBeTruthy()
        })

        const enter = async () => { button('Open the overview').click(); await nextTick(); expect(env.session.join).toHaveBeenCalledOnce() }

        it('gets in after an own attempt has failed', async () => {
            Object.assign(state, { state: 'failed', problem: 'engine' })
            others(ANNA)
            await open()
            await second()
            expect(env.session.join).toHaveBeenCalledOnce()
        })

        it('gets in after finishing an own transcript, but only on demand', async () => {
            Object.assign(state, { state: 'done', file: { fileId: 9, title: 'Eigene' } })
            others(ANNA)
            await open()
            await second(3)
            expect(env.session.join).not.toHaveBeenCalled()
            expect(text()).toContain('The transcript is finished')
            expect(text()).toContain('Anna Berger is writing along')
            await enter()
        })

        it('can continue an own transcript after a reload, or help', async () => {
            env.record = { file: { fileId: 9 }, startedAt: 5 }
            others(ANNA)
            await open()
            await second(3)
            expect(env.session.join).not.toHaveBeenCalled()
            button('Continue transcript').click()
            expect(env.session.start).toHaveBeenCalledWith(expect.objectContaining({ record: env.record }))
        })

        it('can help instead of going on with an own transcript', async () => {
            env.record = { file: { fileId: 9 }, startedAt: 5 }
            others(ANNA)
            await open()
            await second()
            await enter()
        })

        it('learns it as well when somebody starts later', async () => {
            await open()
            expect(button('Start transcript')).toBeTruthy()
            others({ ...ANNA, id: null, canJoin: false })
            await second(31)
            expect(text()).toContain('Anna Berger is already writing down this call.')
            others(null)
            await second(31)
            expect(button('Start transcript')).toBeTruthy()
        })
    })

    describe('as somebody who is invited', () => {
        const MEMBER = { ...ROOM, participantType: 3 }
        async function help() {
            others(ANNA)
            await open(MEMBER)
            await second()
            Object.assign(state, { state: 'recording', isBusy: true, isHelping: true, time: '24:10', file: { fileId: 7, title: 'Budgetrunde' } })
            await nextTick()
        }

        it('opens it with the tab, not before', async () => {
            others(ANNA)
            await open(MEMBER)
            page.isVisible = false
            await second(5)
            expect(env.session.join).not.toHaveBeenCalled()
            expect(page.bar.textContent).toContain('Scribe is writing along')
            page.isVisible = true
            await second()
            expect(env.session.join).toHaveBeenCalledWith({ call, id: 5, container: expect.any(HTMLElement) })
        })

        it('does not see at the end that it is about to begin, or the full text for a moment', async () => {
            await help()
            const doc = () => page.tab.querySelector('.talk__document')
            Object.assign(state, { state: 'finishing' })
            await nextTick()
            expect(text()).toContain('Saving …')
            expect(text()).not.toContain('Getting ready …')
            expect(doc().style.display).toBe('none')
            // Whoever writes it down sees the last words
            Object.assign(state, { isHelping: false })
            await nextTick()
            expect(text()).toContain('Writing down the last words …')
            expect(doc().style.display).toBe('')
        })

        it('has the same overview, but does not finish the transcript', async () => {
            await help()
            // Nothing to cancel: it opens again as long as the tab is visible
            Object.assign(state, { state: 'connecting' })
            await nextTick()
            expect(button('Cancel')).toBeUndefined()
            Object.assign(state, { state: 'recording' })
            await nextTick()
            expect(text()).toContain('Anna Berger is writing along')
            expect(text()).toContain('24:10')
            expect(button('Overview')).toBeTruthy()
            expect(text()).toContain('Write down:')
            expect(button('Finish')).toBeUndefined()
            expect(select()).toBeNull()
            expect(env.session.notes.hasAi.value).toBe(false)
            expect(text()).not.toContain('Speech recognition:')
        })

        it('can finish what is left when the transcript is finished', async () => {
            await help()
            env.session.notes.isRunning.value = false
            await nextTick()
            expect(page.tab.querySelector('[role="status"]').textContent).toContain('The transcript is finished')
            expect(text()).not.toContain('24:10')
            notes.value = [{ kind: 'decision', text: 'Start im März', person: '', at: 5 }]
            others(null)
            button('Close').click()
            expect(env.session.stop).toHaveBeenCalledOnce()
            env.session.join.mockClear()
            Object.assign(state, { state: 'done', isBusy: false })
            await second(3)
            expect(env.session.join).not.toHaveBeenCalled()
            expect(text()).toContain('One entry is not in the chat yet.')
            expect(result()).toEqual([7, false, false, 1000, 62])
            expect(button('Start transcript')).toBeUndefined()
        })

        it('is invited again when the transcript goes on', async () => {
            await help()
            env.session.notes.isRunning.value = false
            others(null)
            Object.assign(state, { state: 'done', isBusy: false })
            await second(3)
            env.session.join.mockClear()
            others({ ...ANNA, id: 6 })
            await second(31)
            expect(env.session.join).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }))
        })

        it('does not see again what they have thrown away', async () => {
            await help()
            env.session.notes.latest = kind => ({ kind, text: 'Letzter Satz', person: '', at: 5 })
            button('Decision').click()
            await nextTick()
            page.tab.querySelector('textarea').value = 'Start im'
            page.tab.querySelector('textarea').dispatchEvent(new Event('input'))
            await nextTick()
            others(null)
            Object.assign(state, { state: 'done', isBusy: false })
            await second(3)
            expect(page.tab.querySelector('textarea').value).toBe('Start im')
            button('Cancel').click()
            others(ANNA) // goes on for a moment
            await second(31)
            expect(result()).toBeUndefined()
            others(null)
            await second(31)
            expect(result()).toBeTruthy()
            expect(page.tab.querySelector('textarea')).toBeNull()
        })

        it('learns after leaving the call that it goes on', async () => {
            await help()
            call.isRunning = false
            Object.assign(state, { state: 'done', isBusy: false })
            await second(2)
            expect(text()).toContain('Anna Berger is writing along')
            expect(text()).not.toContain('finished')
        })

        it('can try again if it does not work', async () => {
            others(ANNA)
            await open(MEMBER)
            Object.assign(state, { state: 'failed', problem: 'join' })
            await second(3)
            expect(text()).toContain('The overview could not be opened.')
            expect(env.session.join).not.toHaveBeenCalled()
            button('Try again').click()
            expect(env.session.join).toHaveBeenCalledOnce()
        })

        it('learns why it is not possible', async () => {
            others(ANNA)
            await open(MEMBER)
            Object.assign(state, { state: 'failed', problem: 'rights' })
            await second(3)
            expect(text()).toContain('You are not allowed to edit this transcript.')
            expect(button('Try again')).toBeUndefined()
            expect(env.session.join).not.toHaveBeenCalled()
        })

        it('never sees an empty message', async () => {
            Object.assign(state, { state: 'failed', problem: 'join' })
            await open() // a moderator, and the other transcript is over
            expect(page.tab.querySelector('[role="alert"]')).toBeNull()
            expect(button('Start transcript')).toBeTruthy()
        })

        it('disappears when nobody wants help any more', async () => {
            others(ANNA)
            await open(MEMBER)
            await second(5)
            expect(gone).not.toHaveBeenCalled()
            others(null)
            await second(30)
            expect(gone).toHaveBeenCalled()
        })
    })

    it('says if the server does not answer', async () => {
        Object.assign(state, { state: 'recording', isBusy: true, audience: 'all' })
        await open()
        button('Overview').click()
        env.session.notes.isWaiting.value = true
        await nextTick()
        expect(text()).toContain('The server does not answer. Your changes are caught up as soon as it does.')
        env.session.notes.isWaiting.value = false
        env.session.notes.hasFailed.value = true
        await nextTick()
        expect(text()).toContain('This did not work just now. Nothing was changed.')
    })
})

it('whoever only looks at the full text sees that the AI reads along, and can switch it off there', async () => {
    env.session.notes.setAi = vi.fn((is) => { env.session.notes.aiState.value = is ? 'waiting' : 'off' })
    env.session.notes.aiState.value = 'waiting'
    await open()
    Object.assign(state, { state: 'recording', isBusy: true, file: { fileId: 7, title: 'Budgetrunde' } })
    for (let i = 0; i < 5; i++) await nextTick()
    const sign = () => page.tab.querySelector('.ai-sign')
    expect(page.tab.querySelector('.talk__source')).toBeTruthy()
    expect(sign().textContent).toContain('AI is reading along')
    sign().click()
    await nextTick()
    page.tab.querySelector('.ai-sign__more button').click()
    await nextTick()
    expect(env.session.notes.setAi).toHaveBeenCalledWith(false)
    expect(sign()).toBeNull()
})

describe('the agenda of a call', () => {
    const item = (number, title, mark = null, at = null) => ({ number, title, at, mark })
    const line = () => page.tab.querySelector('.agenda')?.textContent.trim()
    const record = async (more = {}) => { await open(); Object.assign(state, { state: 'recording', isBusy: true, seconds: 62, ...more }); await vi.advanceTimersByTimeAsync(0) }

    it('says where the meeting is', async () => {
        await record({ agenda: [item(1, 'Budget', null, 5), item(2, 'Hiring', 'now', 600), item(4, 'Party'), item(null, 'Printer', 'removed', 3)] })
        expect(line()).toBe('2 of 4: Hiring')
        state.agenda = [item(1, 'Budget', null, 5), item(2, 'Hiring'), item(3, 'Party')]
        await nextTick()
        expect(line()).toBe('Agenda: 2 items left')
        state.agenda = [item(1, 'Budget', 'done'), item(2, 'Hiring')]
        await nextTick()
        expect(line()).toBe('Agenda: 1 item left')
        state.agenda = [item(1, 'Budget', 'done'), item(2, 'Hiring', null, 7)]
        await nextTick()
        expect(line()).toBe('Agenda: everything done')
    })

    it('names it as the document does, whatever language this page has', async () => {
        await record({ agenda: [item(1, 'Budget'), item(2, 'Hiring')], agendaTitle: 'Tagesordnung' })
        expect(line()).toBe('Tagesordnung: 2 items left')
        state.agenda = [item(1, 'Budget', 'done'), item(2, 'Hiring')]
        await nextTick()
        expect(line()).toBe('Tagesordnung: 1 item left')
        state.agenda = [item(1, 'Budget', 'done')]
        await nextTick()
        expect(line()).toBe('Tagesordnung: everything done')
    })

    it('is not there without an agenda, and not after the end', async () => {
        await record()
        expect(line()).toBeUndefined()
        state.agenda = [item(1, 'Budget', 'now', 5)]
        await nextTick()
        expect(line()).toBe('1 of 1: Budget')
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        expect(line()).toBeUndefined()
    })

    it('comes and goes only while nobody has the mouse there, but its text is always right', async () => {
        await record()
        let isPointedAt = true
        const { matches } = page.tab
        page.tab.matches = selector => selector === ':hover' ? isPointedAt : matches.call(page.tab, selector)
        state.agenda = [item(1, 'Budget', 'now', 5)]
        await vi.advanceTimersByTimeAsync(3000)
        expect(line()).toBeUndefined()
        isPointedAt = false
        await vi.advanceTimersByTimeAsync(1000)
        expect(line()).toBe('1 of 1: Budget')
        isPointedAt = true
        state.agenda = [item(1, 'Budget 2027', 'now', 5)]
        await nextTick()
        expect(line()).toBe('1 of 1: Budget 2027')
        state.agenda = null
        await vi.advanceTimersByTimeAsync(3000)
        expect(line()).toBe('1 of 1: Budget 2027')
        isPointedAt = false
        await vi.advanceTimersByTimeAsync(1000)
        expect(line()).toBeUndefined()
    })

    it('at 200 % it takes the place of the least important line instead of the last bit of text, and leaves the overview alone', async () => {
        let change
        const low = { matches: true, addEventListener: (event, callback) => { change = callback }, removeEventListener: vi.fn() }
        vi.stubGlobal('matchMedia', query => query.includes('max-height') ? low : { matches: false })
        await record({ agenda: [item(1, 'Budget', 'now', 5)], provider: 'talk-captions' })
        const places = () => [...page.tab.querySelectorAll('.agenda')].map(found => found.closest('.talk__source') ? 'below the text' : 'elsewhere')
        expect(places()).toEqual(['below the text'])
        expect(page.tab.querySelector('.talk__source').textContent).not.toContain('Speech recognition:')
        // Whoever helps has no such line there
        state.isHelping = true
        await nextTick()
        expect(places()).toEqual(['below the text'])
        const choose = (label) => { const input = button(label).querySelector('input'); input.checked = true; input.dispatchEvent(new Event('change')) }
        choose('Overview')
        await nextTick()
        expect(places()).toEqual([])
        choose('Full text')
        // What went wrong is more important
        Object.assign(state, { isHelping: false, switchedFrom: 'talk-captions', provider: 'transformers' })
        await nextTick()
        expect(page.tab.querySelector('.talk__source').textContent).toContain('No text arrived')
        low.matches = false
        change()
        await nextTick()
        expect(places()).toEqual(['elsewhere'])
    })

    describe('with planned minutes', () => {
        const planned = (minutes, ...rest) => ({ ...item(...rest), planned: minutes })
        const said = () => announcement.value
        beforeEach(() => { announcement.value = '' })

        it('says how long the item has run and how long it may', async () => {
            await record({ agenda: [planned(5, 1, 'Budget', 'took:4', 5), planned(10, 2, 'Hiring', 'now', 600), planned(20, 3, 'Party')], seconds: 600 + 6 * 60 + 59 })
            expect(line()).toBe('2 of 3: Hiring · 6 of 10 min')
            state.seconds += 1
            await nextTick()
            expect(line()).toBe('2 of 3: Hiring · 7 of 10 min')
            state.agenda = [planned(5, 1, 'Budget', 'took:4', 5), planned(10, 2, 'Hiring', null, 600), planned(20, 3, 'Party'), planned(5, 4, 'Lunch')]
            await nextTick()
            expect(line()).toBe('Agenda: 2 items left · 25 min planned')
        })

        it.each([['began before the transcript', 'early:3', 0, '1 of 1: Budget · 5 of 10 min'], ['was taken up once more', 'again', 0, '1 of 1: Budget · 10 min planned'],
            ['has lost its time', 'now', null, '1 of 1: Budget · 10 min planned'], ['has a time that is still to come', 'now', 500, '1 of 1: Budget · 10 min planned']])('an item that %s', async (name, mark, at, expected) => {
            await record({ agenda: [planned(10, 1, 'Budget', mark, at)], seconds: 125 })
            expect(line()).toBe(expected)
        })

        it('is calm when the time is over, and a screen reader hears it once', async () => {
            await record({ agenda: [planned(10, 1, 'Budget', 'now', 0)], seconds: 659 })
            const isOver = () => page.tab.querySelector('.agenda').classList.contains('agenda--over')
            expect([line(), isOver(), said()]).toEqual(['1 of 1: Budget · 10 of 10 min', false, ''])
            state.seconds = 660
            await vi.advanceTimersByTimeAsync(0)
            expect([line(), isOver(), said()]).toEqual(['1 of 1: Budget · 11 of 10 min', true, 'The planned time for “Budget” is over.'])
            announcement.value = ''
            for (const minutes of [12, 9, 13]) { state.seconds = minutes * 60; await vi.advanceTimersByTimeAsync(0) }
            expect(said()).toBe('')
        })

        it('says nothing if it was over already when the page was loaded', async () => {
            await record({ agenda: [planned(10, 1, 'Budget', 'now', 0)], seconds: 900 })
            state.seconds = 960
            await vi.advanceTimersByTimeAsync(0)
            expect(line()).toBe('1 of 1: Budget · 16 of 10 min')
            expect(said()).toBe('')
        })

        it('at 200 % it stands in the overview as well, above the four buttons, which keep their name', async () => {
            vi.stubGlobal('matchMedia', query => ({ matches: query.includes('max-height'), addEventListener: vi.fn(), removeEventListener: vi.fn() }))
            await record({ agenda: [planned(10, 1, 'Budget', 'now', 0)], provider: 'talk-captions' })
            const label = page.tab.querySelector('.notes .kinds__label')
            expect(label.querySelector('.agenda').textContent).toContain('1 of 10 min')
            const group = page.tab.querySelector('.notes .kinds__buttons')
            expect(page.tab.querySelector(`[id="${group.getAttribute('aria-labelledby')}"]`).textContent).toBe('Write down:')
        })
    })

    it('a click shows all of it, also for whoever may not moderate, and the text below stays where it is', async () => {
        await record({ agenda: [item(1, 'Budget', 'done', 5), item(2, 'Hiring', 'now', 40), item(3, 'Party')] })
        const overview = button('Overview').querySelector('input')
        overview.checked = true
        overview.dispatchEvent(new Event('change'))
        await nextTick()
        page.tab.querySelector('.agenda').click()
        await nextTick()
        const shown = [...page.tab.querySelectorAll('.agenda-look li')]
        expect(shown.map(found => found.textContent.replace(/\s+/g, ' ').trim())).toEqual(['1. Budget done', '2. Hiring', '3. Party'])
        expect(shown.map(found => found.getAttribute('aria-current'))).toEqual([null, 'step', null])
        expect(page.tab.querySelector('.talk__document').style.display).toBe('none')
    })
})

describe('the five letters', () => {
    const letters = () => [...(page.tab.querySelector('.talk__source') ?? page.tab).querySelectorAll('.kinds__letter')].map(letter => letter.textContent)
    const press = async (key) => {
        const event = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true })
        ;(document.activeElement ?? document.body).dispatchEvent(event)
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
    }
    const begin = async (more = {}) => {
        document.body.append(page.tab)
        page.tab.tabIndex = 0
        Object.assign(state, { state: 'recording', isBusy: true, file: { fileId: 7 }, ...more })
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
    }
    const form = () => page.tab.querySelector('form.note')
    const kind = () => form()?.querySelector('fieldset input:checked').closest('label').textContent.trim()

    it.each([['whoever writes the transcript', false], ['somebody invited', true]])('for %s: on the buttons, and they open the form', async (who, isHelping) => {
        await open()
        await begin({ isHelping })
        expect(letters()).toEqual(['P', 'D', 'T', 'O', 'N'])
        page.tab.focus()
        await press('t')
        expect(kind()).toBe('Task')
        expect(document.activeElement).toBe(form().querySelector('textarea'))
        // Back to the tab, where the next letter works and the space bar belongs to Talk
        await press('Escape')
        expect([form(), document.activeElement === page.tab]).toEqual([null, true])
    })

    it('only while the transcript runs and its tab is in sight', async () => {
        await open()
        document.body.append(page.tab)
        await press('t')
        await begin()
        page.isVisible = false
        await press('t')
        expect(form()).toBeNull()
        page.isVisible = true
        env.session.notes.isRunning.value = false
        await nextTick()
        await press('t')
        expect([form(), letters()]).toEqual([null, []])
        Object.assign(state, { state: 'done', isBusy: false })
        await nextTick()
        await press('t')
        expect([form(), letters()]).toEqual([null, []])
    })

    it('not while it asks for the chat before the end', async () => {
        await open()
        await begin()
        notes.value = [{ kind: 'decision', text: 'Start im März', person: '', at: 0 }]
        await nextTick()
        button('Finish').click()
        await nextTick()
        await press('t')
        expect(form()).toBeNull()
    })

    it('none of them with the setting of Nextcloud, but the button that explains it', async () => {
        window.OCP = { Accessibility: { disableKeyboardShortcuts: () => true } }
        await open()
        await begin()
        await press('t')
        expect([form(), letters()]).toEqual([null, []])
        expect(page.tab.querySelector('[data-keys]')).toBeTruthy()
        delete window.OCP
    })

    it('a small button says which keys there are, and not “?”, which could belong to Talk', async () => {
        await open()
        await begin()
        expect(page.tab.querySelector('[data-keys]').hasAttribute('aria-keyshortcuts')).toBe(false)
        page.tab.querySelector('[data-keys]').click()
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
        const window = document.querySelector('.keys')
        expect(window.textContent).toContain('Decision')
        expect(window.textContent).toContain('The keys of Talk go on working')
        expect(window.textContent).not.toContain('Show the keyboard shortcuts')
        expect(window.textContent).not.toContain('Space bar')
    })

    it('a name that was being typed when the call ended goes on where it was', async () => {
        await open()
        await begin()
        page.tab.focus()
        await press('t')
        const who = form().querySelector('[role=combobox]')
        const words = form().querySelector('textarea')
        words.value = 'Kuchen backen'
        words.dispatchEvent(new Event('input'))
        who.focus()
        who.value = 'Omar Had'
        who.dispatchEvent(new Event('input'))
        await nextTick()
        Object.assign(state, { state: 'done', isBusy: false })
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
        const now = page.tab.querySelector('form.note [role=combobox]')
        expect(now).not.toBe(who)
        expect([now.value, document.activeElement === now, now.selectionStart, now.selectionEnd]).toEqual(['Omar Had', true, 8, 8])
    })
})

describe('a new topic', () => {
    const press = async (key) => {
        const event = new KeyboardEvent('keydown', { key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true })
        ;(document.activeElement ?? document.body).dispatchEvent(event)
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
        return event
    }
    const place = () => page.tab.querySelector('.talk__source')
    const field = () => place().querySelector('.topic input, .change input')
    const type = async (title) => { field().value = title; field().dispatchEvent(new Event('input')); await nextTick() }
    const submit = async () => { place().querySelector('form').dispatchEvent(new Event('submit', { cancelable: true })); await vi.advanceTimersByTimeAsync(0); await nextTick() }
    const line = () => place().querySelector('.kinds__label')
    beforeEach(async () => {
        Object.assign(state, { topic: null, begun: null, askedTopic: null })
        Object.assign(env.session, {
            topic: toRefs(state).topic, begun: toRefs(state).begun, askedTopic: toRefs(state).askedTopic,
            beginTopic: vi.fn(() => ({ id: 'x1', at: 61 })), cancelTopic: vi.fn(), keepTopic: vi.fn(),
            addTopic: vi.fn((topic, title) => { Object.assign(state, { topic: title, begun: { id: topic.id, title, isByBot: false, canMove: true } }); return true }),
            takeTopicBack: vi.fn(() => { Object.assign(state, { topic: null, begun: null }); return true }),
            changeTopic: vi.fn(title => { state.topic = title; return true }),
            moveTopic: vi.fn(async () => ({ canGoBack: true, quote: 'Kommen wir zum Fest.' })),
        })
        // The same buttons stand below the overview, out of sight
        Element.prototype.checkVisibility = function () { for (let element = this; element; element = element.parentElement) if (element.style.display === 'none') return false; return true }
        await open()
        document.body.append(page.tab)
        page.tab.tabIndex = 0
        Object.assign(state, { state: 'recording', isBusy: true, file: { fileId: 7 } })
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
        page.tab.focus()
    })
    afterEach(() => { delete Element.prototype.checkVisibility })

    it('with its letter: the title, Enter, and the focus is at the tab again', async () => {
        await press('p')
        expect(env.session.beginTopic).toHaveBeenCalledTimes(1)
        expect(document.activeElement).toBe(field())
        // In the form every letter belongs to the title, and none reaches Talk
        await press('m')
        await type('Sommerfest')
        await submit()
        expect(env.session.addTopic).toHaveBeenCalledWith({ id: 'x1', at: 61 }, 'Sommerfest')
        expect(field()).toBeNull()
        expect(document.activeElement).toBe(page.tab)
        expect(line().textContent).toContain('Topic: Sommerfest')
    })

    it('Esc leaves nothing behind, and a title that could not be written stays in the form', async () => {
        await press('p')
        await press('Escape')
        expect([env.session.cancelTopic.mock.calls.length, field()]).toEqual([1, null])
        await vi.advanceTimersByTimeAsync(2000)
        env.session.addTopic.mockReturnValue(false)
        env.session.addTopic.mockImplementation(() => false)
        await press('p')
        await type('Fest')
        await submit()
        expect(field().value).toBe('Fest')
        // … and another letter leads back there
        page.tab.focus()
        await vi.advanceTimersByTimeAsync(2000)
        await press('d')
        expect([document.activeElement === field(), page.tab.querySelector('form.note')]).toEqual([true, null])
    })

    it('goes up by a sentence or goes again for a minute, and can be changed after that', async () => {
        await press('p'); await type('Fest'); await submit()
        const shown = { scrollIntoView: vi.fn() }
        env.session.getTopicElement = title => title === 'Fest' ? shown : null
        const buttons = () => [...place().querySelectorAll('[data-step]')].map(b => `${b.dataset.step}${b.classList.contains('kinds__away') ? ' away' : ''}`)
        expect(buttons()).toEqual(['earlier', 'later away', 'remove'])
        place().querySelector('[data-step=earlier]').click()
        await vi.advanceTimersByTimeAsync(0)
        expect(env.session.moveTopic).toHaveBeenCalledWith('Fest', 'earlier')
        expect(announcement.value).toContain('Kommen wir zum Fest.')
        expect(shown.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
        // None of them has moved
        expect(buttons()).toEqual(['earlier', 'later', 'remove'])
        page.tab.focus()
        // jsdom takes what was clicked last for the place of the mouse
        for (const label of page.tab.querySelectorAll('.kinds__label')) label.matches = what => what !== ':hover' && Element.prototype.matches.call(label, what)
        await vi.advanceTimersByTimeAsync(62_000)
        expect(place().querySelector('[data-steps]')).toBeNull()
        place().querySelector('[data-topic-change]').click()
        await vi.advanceTimersByTimeAsync(0)
        expect([field().value, document.activeElement === field()]).toEqual(['Fest', true])
        await type('Sommerfest'); await submit()
        expect(env.session.changeTopic).toHaveBeenLastCalledWith('Sommerfest', 'Fest')
        place().querySelector('[data-topic-change]').click()
        await vi.advanceTimersByTimeAsync(0)
        button('Remove topic').click()
        await vi.advanceTimersByTimeAsync(0)
        expect(env.session.changeTopic).toHaveBeenLastCalledWith(null, 'Sommerfest')
        expect(document.activeElement).toBe(place().querySelector('[data-topic]'))
    })

    it('the letter for a new topic does not throw away another title somebody is typing, and the change is for the topic it was opened for', async () => {
        Object.assign(state, { topic: 'Budget' })
        await nextTick()
        place().querySelector('[data-topic-change]').click()
        await vi.advanceTimersByTimeAsync(0)
        await type('Budget 2027')
        Object.assign(state, { topic: 'Fest' })
        page.tab.focus()
        await vi.advanceTimersByTimeAsync(2000)
        await press('p')
        expect([field().value, document.activeElement === field(), env.session.beginTopic.mock.calls.length]).toEqual(['Budget 2027', true, 0])
        await submit()
        expect(env.session.changeTopic).toHaveBeenLastCalledWith('Budget 2027', 'Budget')
    })

    it.each([['nobody is there', false, 500], ['the mouse is in the text', true, 10]])('a topic that was moved stays in sight, and then the text goes on, if %s', async (name, isPointing, top) => {
        await press('p'); await type('Fest'); await submit()
        const scroller = page.tab.querySelector('.talk__document')
        Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 500 })
        scroller.matches = what => what === ':hover' ? isPointing : Element.prototype.matches.call(scroller, what)
        env.session.getTopicElement = () => ({ scrollIntoView: () => { scroller.scrollTop = 10 } })
        place().querySelector('[data-step=earlier]').click()
        await vi.advanceTimersByTimeAsync(4000)
        expect(scroller.scrollTop).toBe(10)
        await vi.advanceTimersByTimeAsync(2000)
        expect(scroller.scrollTop).toBe(top)
    })

    it('while others have the document open the button goes over a whole passage, and says so', async () => {
        let isElsewhere = true
        env.session.isOpenElsewhere = () => isElsewhere
        await press('p'); await type('Fest'); await submit()
        const names = () => [...place().querySelectorAll('[data-step]')].map(b => b.getAttribute('aria-label'))
        expect(names()).toEqual(['One passage earlier', 'One passage later', 'Remove topic'])
        isElsewhere = false
        await vi.advanceTimersByTimeAsync(1100)
        expect(names()).toEqual(['One sentence earlier', 'One sentence later', 'Remove topic'])
    })

    it('of the Agenda Bot can be taken back at once, but its buttons never come where somebody is at it', async () => {
        place().querySelector('[data-topic]').focus()
        Object.assign(state, { topic: 'Budget', begun: { id: 'b', title: 'Budget', isByBot: true, canMove: true } })
        await vi.advanceTimersByTimeAsync(3000)
        expect(place().querySelector('[data-steps]')).toBeNull()
        page.tab.focus()
        await vi.advanceTimersByTimeAsync(1100)
        place().querySelector('[data-step=remove]').click()
        await vi.advanceTimersByTimeAsync(0)
        expect([env.session.takeTopicBack.mock.calls.length, place().querySelector('[data-steps]')]).toEqual([1, null])
    })

    it('a title nobody has saved when the call ends is kept', async () => {
        await press('p'); await type('Fest')
        state.state = 'finishing'
        await nextTick()
        expect(env.session.keepTopic).toHaveBeenCalledWith({ id: 'x1', at: 61 }, 'Fest')
    })

    it('says that it is on its way for whoever helps, and offers no moving then', async () => {
        Object.assign(state, { isHelping: true, askedTopic: 'Fest' })
        await nextTick()
        expect(line().textContent).toContain('“Fest” is on its way')
        Object.assign(state, { askedTopic: null, topic: 'Fest', begun: { id: 'x', title: 'Fest', isByBot: false, canMove: false } })
        await nextTick()
        expect([place().querySelector('[data-step=earlier]'), place().querySelector('[data-step=remove]') !== null]).toEqual([null, true])
    })
})

describe('the AI looks through a finished transcript', () => {
    const finished = async (more = {}) => {
        await open()
        Object.assign(state, { state: 'recording', isBusy: true, file: { fileId: 7, title: 'Budgetrunde' } })
        await vi.advanceTimersByTimeAsync(0)
        Object.assign(state, { state: 'done', isBusy: false, ...more })
        env.session.notes.hasAi.value = more.hasAi ?? true
        await vi.advanceTimersByTimeAsync(0)
        await nextTick()
    }
    it('the button stands right below the overview, and says what happens before anything is sent', async () => {
        await finished()
        expect(text()).toMatch(/Nothing has been written down\..*Did something get missed\?.*gets the whole text once/)
        button('Look through the text').click()
        expect(env.session.lookThrough).toHaveBeenCalledOnce()
    })
    it.each([['whoever helps', { isHelping: true }], ['a server without an AI', { hasAi: false }]])('not for %s', async (who, more) => {
        await finished(more)
        expect(button('Look through the text')).toBeUndefined()
    })
    it('not once the administrators have switched it off', async () => {
        await finished()
        env.session.look.runs.set(7, { state: 'off', title: 'x', done: 0, total: 1, missing: 1 })
        await nextTick()
        expect(button('Look through the text')).toBeUndefined()
    })
    it('while it reads, people may go to another conversation', async () => {
        await finished()
        env.session.look.runs.set(7, { state: 'reading', title: 'x', done: 0, known: 0, total: 1, missing: 0, startedAt: Date.now(), answeredAt: Date.now() })
        await nextTick()
        expect(text()).toContain('also in another conversation')
        button('Cancel').click()
        expect(env.session.look.cancel).toHaveBeenCalledWith(7)
    })
})
