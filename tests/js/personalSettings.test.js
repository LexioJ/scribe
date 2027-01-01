import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createApp, nextTick } from 'vue'

const env = vi.hoisted(() => ({ state: {}, call: null, talk: undefined, isAdmin: false, speech: 'unavailable', put: null, install: null, model: null, canLoad: true }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app) => app === 'core' ? { spreed: { version: env.talk, config: { call: env.call ?? {} } } } : env.state }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna', isAdmin: env.isAdmin }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), showUndo: vi.fn(), getFilePickerBuilder: vi.fn() }))
vi.mock('@nextcloud/dialogs/style.css', () => ({}))
vi.mock('@nextcloud/axios', () => ({ default: { put: (...args) => env.put(...args) } }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path) => path }))
vi.mock('@nextcloud/l10n', () => ({
    translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all),
}))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const box = (tag) => ({ props: ['name', 'description'], render() { return h(tag, [this.name, this.description, this.$slots.default?.()]) } })
    return {
        NcButton: box('button'),
        NcNoteCard: box('aside'),
        NcProgressBar: box('i'),
        NcSettingsSection: box('section'),
        NcTextField: { props: ['modelValue'], emits: ['update:modelValue'], methods: { focus() {} }, render() { return h('input', { value: this.modelValue, onInput: event => this.$emit('update:modelValue', event.target.value) }) } },
        NcCheckboxRadioSwitch: {
            props: ['value', 'modelValue', 'disabled', 'description'],
            emits: ['update:modelValue'],
            render() {
                return h('label', [h('input', {
                    type: 'radio',
                    value: this.value,
                    checked: this.value === this.modelValue,
                    disabled: this.disabled,
                    onChange: () => this.$emit('update:modelValue', this.value),
                }), this.$slots.default?.(), this.description])
            },
        },
    }
})
vi.mock('../../src/utils/webSpeech.js', () => ({ hearsTracks: () => true,
    checkWebSpeechAvailability: vi.fn(async () => env.speech),
    canLoadLanguages: () => env.canLoad,
    installWebSpeechLanguage: vi.fn((...args) => env.install(...args)),
    mapToBcp47: (lang) => lang,
}))

vi.mock('../../src/utils/modelCache.js', async (original) => {
    const real = await original()
    return { ...real, findModel: async () => env.model ?? real.findModel() }
})

vi.mock('../../src/utils/offlineStart.js', () => ({ isReadyOffline: async (address, owner) => env.readyFor === `${address} ${owner}` }))

import { checkWebSpeechAvailability, installWebSpeechLanguage } from '../../src/utils/webSpeech.js'
import { forgetPacks } from '../../src/utils/languagePack.js'
import PersonalSettings from '../../src/components/PersonalSettings.vue'

const apps = []
afterEach(() => { while (apps.length) apps.pop().unmount() })
const flush = async () => { for (let i = 0; i < 20; i++) await nextTick() }
async function open(state = {}) {
    env.state = { language: 'de', defaultFolder: 'Scribe', provider: 'webspeech', ...state }
    const root = document.createElement('div')
    const app = createApp(PersonalSettings)
    app.mount(root)
    apps.push(app)
    await flush()
    return { root, app, radio: (value) => root.querySelector(`input[value="${value}"]`) }
}

beforeEach(() => {
    env.speech = 'unavailable'
    env.model = null
    Object.assign(env, { call: null, talk: undefined, isAdmin: false })
    env.put = vi.fn(async (url, { words }) => ({ data: { words } }))
})

describe('personal settings', () => {
    const says = ({ root }) => root.textContent.replace(/\s+/g, ' ')
    const beside = ({ radio }, mode) => radio(mode).parentElement.textContent
    const choose = async ({ radio }, mode) => { radio(mode).dispatchEvent(new Event('change')); await flush() }
    /** Without what is behind "More about this" */
    const visible = ({ root }) => { const copy = root.cloneNode(true); copy.querySelectorAll('details').forEach(fold => fold.remove()); return copy.textContent }

    describe('opening without a connection', () => {
        const canStart = () => {
            Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {} })
            Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory() {} } })
            vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined, keys: async () => [] }), keys: async () => [], delete: async () => true })
        }
        afterEach(() => { delete navigator.serviceWorker; delete navigator.storage; delete env.readyFor; vi.unstubAllGlobals() })
        const button = ({ root }) => [...root.querySelectorAll('button')].find(b => b.textContent.includes('Get ready now'))

        it('says whether this browser is ready, for this user, and leads to where it gets ready', async () => {
            canStart()
            const before = await open({ isOn: true, owner: 'eva' })
            expect(says(before)).toContain('does not open without a connection in this browser yet')
            expect(button(before).getAttribute('href')).toMatch(/\/apps\/scribe\/#offline$/)
            // Somebody comes back from there
            env.readyFor = '/apps/scribe/ eva'
            document.dispatchEvent(new Event('visibilitychange'))
            await flush()
            expect(says(before)).toContain('Ready. In this browser, Scribe opens without a connection as well.')
            expect(button(before)).toBeUndefined()
        })
        it('says it if the browser cannot, and nothing if the administrators have switched it off', async () => {
            const cannot = await open({ isOn: true, owner: 'eva' })
            expect(says(cannot)).toContain('In this browser, Scribe only opens with a connection.')
            expect(button(cannot)).toBeUndefined()
            expect(says(await open())).not.toContain('Without a connection')
        })
    })

    it('says that everything is ready, or what helps', async () => {
        vi.stubGlobal('caches', { open: async () => ({ match: async () => ({}), keys: async () => [] }), keys: async () => [], delete: async () => true })
        env.model = 'ready'
        expect(says(await open())).toContain('Ready. You do not have to load anything.')
        vi.unstubAllGlobals()
        Object.assign(env, { model: 'missing', speech: 'unavailable' })
        const text = says(await open())
        expect(text).toContain('There is no speech recognition for German in this browser yet. Use Chrome on a computer, or ask your administration.')
        expect(text).not.toContain('Ready')
        env.isAdmin = true
        expect(says(await open())).toContain('Load Whisper in the administration settings of Scribe.')
        expect(says(await open({ hasServer: true }))).toContain('Ready')
    })

    it('offers the server only if there is one, and says so if somebody has chosen it before it was gone', async () => {
        expect((await open()).radio('server')).toBeNull()
        expect((await open({ hasServer: true })).radio('server').disabled).toBe(false)
        const gone = await open({ transcriptionMode: 'server' })
        expect(gone.radio('server').disabled).toBe(true)
        expect(says(gone)).toContain('Choose another option, otherwise no recording starts.')
    })

    it('names no engine', async () => {
        env.model = 'ready'
        const page = await open({ hasServer: true, improvesTranscripts: true, sendsWords: true })
        expect(says(page)).not.toMatch(/Whisper|language pack|model/i)
    })

    describe('when sound goes to the speech service, which may be anywhere', () => {
        const AFTER = 'After meetings and dictations, the sound goes to a service that writes a more accurate text. It may be outside your organization.'
        const ONLY = 'Only audio and video files that you have turned into text go to a service. It may be outside your organization.'
        it.each(['auto', 'server'])('%s: after a recording', async (transcriptionMode) => {
            const page = await open({ improvesTranscripts: true, hasServer: true, transcriptionMode })
            expect(visible(page)).toContain(AFTER)
            expect(visible(page)).not.toContain(ONLY)
        })
        it('only on this device: just what somebody imports, and it says so right after the choice', async () => {
            const page = await open({ improvesTranscripts: true, hasServer: true })
            await choose(page, 'offline')
            expect(visible(page)).toContain(ONLY)
            expect(visible(page)).not.toContain(AFTER)
            expect(beside(page, 'offline')).toContain('No more accurate text then, and you say yourself who is speaking.')
        })
        it('nothing about it without such a service', async () => {
            const page = await open({ hasServer: true })
            expect(says(page)).not.toMatch(/service|more accurate/)
            expect(beside(page, 'offline')).toContain('You say yourself who is speaking.')
        })
        it('"Automatic" does not sound as if the sound stayed on this device then', async () => {
            expect(beside(await open({ improvesTranscripts: true }), 'auto')).toContain('While you record: on this device.')
            expect(beside(await open({ improvesTranscripts: true, hasServer: true }), 'auto')).toContain('While you record: on this device or on your organization\'s server.')
            expect(beside(await open(), 'auto')).not.toContain('While you record')
        })
        it('it is never called a server of the organization', async () => {
            const page = await open({ improvesTranscripts: true, sendsWords: true })
            expect(says(page)).not.toContain('organization\'s server')
        })
    })

    describe('calls: whether the voice can go to a server, whoever starts the transcript', () => {
        const AUTOMATIC = "In video calls in Nextcloud, your voice can go to your organization's server."
        const DEVICE = "If somebody else starts the transcript of a video call in Nextcloud, your voice can go to your organization's server."
        const captions = { 'live-transcription': true }
        it('the captions of Talk come from a server', async () => {
            Object.assign(env, { call: captions, talk: '25.0.10' })
            const page = await open()
            expect(beside(page, 'auto')).toContain(`On this device. ${AUTOMATIC}`)
            expect(beside(page, 'offline')).toContain(DEVICE)
        })
        it('an own live server: "Automatic" has said it already', async () => {
            env.talk = '25.0.10'
            const page = await open({ hasServer: true })
            expect(beside(page, 'auto')).toContain('On this device or on your organization\'s server.')
            expect(beside(page, 'offline')).toContain(DEVICE)
        })
        it.each([
            ['there is neither', { talk: '25.0.10', call: { 'live-transcription': false } }, {}],
            ['calls are encrypted', { talk: '25.0.10', call: { ...captions, 'end-to-end-encryption': true } }, { hasServer: true }],
            ['Scribe is not in calls of this Talk', { talk: '24.0.3', call: captions }, { hasServer: true }],
            ['there is no Talk', {}, { hasServer: true }],
        ])('not if %s', async (why, values, state) => {
            Object.assign(env, values)
            expect(says(await open(state))).not.toMatch(/In video calls|a video call/)
        })
    })

    it('uses the name of the platform in every state, and never says Nextcloud then', async () => {
        Object.assign(env, { talk: '25.0.10', call: { 'live-transcription': true }, model: 'ready' })
        for (const state of [{}, { hasServer: true, improvesTranscripts: true, sendsWords: true }]) for (const transcriptionMode of ['auto', 'offline']) {
            const text = says(await open({ ...state, transcriptionMode, platformName: 'Amtswolke & Co' }))
            expect(text).toContain('here, in Amtswolke & Co')
            expect(text).not.toMatch(/Nextcloud|\{platform\}|&amp;/)
        }
    })

    it('says who else sees the transcripts of calls, where there are calls', async () => {
        const CALLS = 'Everyone in the conversation sees those of video calls in Nextcloud.'
        expect(says(await open())).not.toContain(CALLS)
        env.talk = '25.0.10'
        expect(visible(await open())).toContain(CALLS)
    })

    it('says where the text is, at the folder and beside the choice that sounds as if it stayed on this device', async () => {
        const page = await open()
        expect(visible(page)).toContain('Your transcripts are here, in Nextcloud. Others see them if you share them.')
        expect(beside(page, 'offline')).toContain('The transcript is still stored in Nextcloud.')
    })

    describe('own words', () => {
        const LIST = 'The service gets this list as well, so that the words are more likely to be right.'
        const USELESS = 'The name alone does not help yet.'
        const words = [{ word: 'Hollerbach', heard: [] }]
        it('says that a service gets the list, and what for', async () => {
            const page = await open({ improvesTranscripts: true, sendsWords: true, words })
            expect(says(page)).toContain(LIST)
            expect(says(page)).not.toContain(USELESS)
            await choose(page, 'offline')
            expect(says(page)).toContain('It gets your own words as well.')
            expect(says(page)).not.toContain(LIST)
            expect(says(page)).toContain(USELESS)
        })
        it.each([['no service', {}], ['the speech recognition of Nextcloud, which has no field for words', { improvesTranscripts: true, sendsWords: false }]])('%s: promises nothing', async (what, state) => {
            const page = await open({ ...state, words })
            expect(says(page)).not.toMatch(/this list|your own words/)
            expect(says(page)).toContain(USELESS)
        })
        it('tells the server what the page had loaded, and shows what others have remembered meanwhile', async () => {
            const elsewhere = { word: 'Aşkın', heard: ['Askin'] }
            env.put = vi.fn(async (url, change) => ({ data: { words: [...change.words, elsewhere] } }))
            const page = await open({ words })
            const add = async (name) => {
                const input = page.root.querySelector('.words__add input')
                input.value = name
                input.dispatchEvent(new Event('input'))
                await flush()
                page.root.querySelector('.words__add').dispatchEvent(new Event('submit'))
                await flush()
            }
            await add('Zirmeto')
            expect(env.put.mock.lastCall[1]).toEqual({ words: [...words, { word: 'Zirmeto', heard: [] }], wordsBefore: words })
            expect(says(page)).toContain('instead of Askin')
            const now = [...words, { word: 'Zirmeto', heard: [] }, elsewhere]
            await add('Neu')
            expect(env.put.mock.lastCall[1]).toEqual({ words: [...now, { word: 'Neu', heard: [] }], wordsBefore: now })
        })
    })

    it('saves a single change immediately', async () => {
        const { radio } = await open()
        radio('offline').dispatchEvent(new Event('change'))
        await flush()
        expect(env.put).toHaveBeenCalledWith('/apps/scribe/api/settings', { transcriptionMode: 'offline' })
        expect(radio('offline').checked).toBe(true)
    })

    it('undoes a change that could not be saved', async () => {
        env.put = vi.fn(async () => { throw new Error('offline') })
        const { radio } = await open()
        radio('offline').dispatchEvent(new Event('change'))
        await flush()
        expect(radio('auto').checked).toBe(true)
    })
})

describe('the language pack of the browser', () => {
    const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0'
    const MINUTE = 60_000
    const pass = ms => vi.advanceTimersByTimeAsync(ms)
    /** Firefox answers when somebody has refused, or when all of it is there. Until then nobody knows which of both it will be. */
    let answer
    let isHidden
    const looks = () => checkWebSpeechAvailability.mock.calls.length
    const comeBack = async () => { isHidden = false; document.dispatchEvent(new Event('visibilitychange')); await pass(0) }
    /** Somebody has asked for it before, in the settings or with a recording */
    const askedBefore = () => { localStorage.setItem('scribe-language-pack-asked', '{"de":true}'); localStorage.setItem('scribe-language-pack-unanswered', JSON.stringify({ de: Date.now() - 1000 })) }
    const beFirefox = () => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(FIREFOX)
    const beChrome = () => Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Google Chrome', version: '159' }] } })
    const text = ({ root }) => { const texts = document.createTreeWalker(root.querySelector('.scribe-settings > section:nth-of-type(2)'), NodeFilter.SHOW_TEXT); let all = ''; while (texts.nextNode()) all += ` ${texts.currentNode.data}`; return all.replace(/\s+/g, ' ') }
    const button = ({ root }) => [...root.querySelectorAll('button')].find(({ textContent }) => /^\s*Load now/.test(textContent))
    const press = async (page) => { button(page).click(); await pass(0) }
    const show = async (state) => { const page = await open(state); await pass(0); return page }

    beforeEach(() => {
        vi.useFakeTimers()
        const kept = new Map()
        vi.stubGlobal('localStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) })
        forgetPacks()
        installWebSpeechLanguage.mockClear()
        checkWebSpeechAvailability.mockClear()
        isHidden = false
        vi.spyOn(document, 'hidden', 'get').mockImplementation(() => isHidden)
        Object.assign(env, { speech: 'downloadable', model: 'ready', install: () => new Promise((resolve) => { answer = resolve }) })
    })
    afterEach(() => {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
        vi.useRealTimers()
        delete navigator.userAgentData
        delete navigator.mediaDevices
    })

    const beBrave = () => Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Brave', version: '159' }] } })
    const WITHOUT = 'Your next recording loads up to 80 MB, only once.'
    beforeEach(() => { vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined, keys: async () => [] }), keys: async () => [], delete: async () => true }) })

    it.each([
        ['Firefox', beFirefox, 'de', WITHOUT, 'Load now (up to 785 MB)'],
        ['Firefox', beFirefox, 'en', WITHOUT, 'Load now (up to 140 MB)'],
        ['Brave', beBrave, 'en', WITHOUT, 'Load now (up to 700 MB)'],
        ['Chrome', beChrome, 'de', 'Your next recording loads up to 150 MB, only once.', 'Load now'],
    ])('%s (%#): the size of every download stands there before it starts, and nobody has to do anything', async (browser, be, language, expected, label) => {
        be()
        const page = await show({ language })
        expect(text(page)).toContain(`You do not have to do anything. ${expected}`)
        expect(button(page).textContent.trim()).toBe(label)
        expect(text(page).includes('It asks you before it loads it.')).toBe(browser !== 'Chrome')
        expect(text(page)).not.toContain('Ready')
    })
    it('any other browser: no size, and nobody claims that it asks', async () => {
        const page = await show()
        expect(text(page)).toContain('This browser can load its own speech recognition. It may ask you first.')
        expect(text(page)).not.toMatch(/(785|700|140|150) MB/)
    })
    it('Brave in German: only what a recording really loads, and nothing about other languages', async () => {
        beBrave()
        env.speech = 'unavailable'
        const page = await show()
        expect(text(page)).toContain('You do not have to do anything. Your next recording loads up to 80 MB, only once. If you do not want to wait then, load it now.')
        expect(text(page)).not.toMatch(/Ready|700|Firefox|Chrome/)
    })
    it('Chrome hears the microphone and a tab itself: nothing more to load', async () => {
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia() {}, getSupportedConstraints: () => ({ suppressLocalAudioPlayback: true }) } })
        env.speech = 'available'
        const page = await show()
        expect(text(page)).toContain('Ready. You do not have to load anything.')
        expect(text(page)).not.toMatch(/another tab|MB/)
        expect(button(page)).toBeUndefined()
        expect(text(await show({ provider: 'whisperlivekit', hasServer: true }))).toContain('Ready. You do not have to load anything.')
    })

    it.each([
        ['has no cache', undefined],
        ['refuses it, as Firefox does in a private window', { keys: async () => [], delete: async () => true, open: async () => { throw new DOMException('', 'SecurityError') } }],
    ])('a browser that %s loads the model every time: never "Ready", and nothing to load beforehand', async (what, value) => {
        vi.stubGlobal('caches', value)
        env.speech = 'unavailable'
        const page = await show()
        expect(text(page)).toContain('You do not have to do anything. Every recording loads up to 80 MB, because this browser does not keep them.')
        expect(text(page)).not.toContain('Ready')
        expect(button(page)).toBeUndefined()
        env.speech = 'available'
        expect(text(await show())).toContain('Ready')
    })
    it('claims nothing until the browser has looked', async () => {
        vi.stubGlobal('caches', { open: () => new Promise(() => {}), keys: async () => [], delete: async () => true })
        env.speech = 'unavailable'
        expect(text(await show())).not.toMatch(/Ready|MB|There is no/)
    })

    describe('what a recording really uses as long as it is missing', () => {
        it('the server: nothing about the other download', async () => {
            env.model = 'missing'
            beFirefox()
            const page = await show({ hasServer: true })
            expect(text(page)).toContain('With your next recording, your browser loads its speech recognition, and asks you first.')
            expect(text(page)).not.toContain(WITHOUT)
        })
        it('nothing yet: not ready, and the button is there', async () => {
            env.model = 'missing'
            const page = await show()
            expect(text(page)).not.toMatch(/Ready|There is no speech recognition/)
            expect(button(page).disabled).toBe(false)
        })
        it('whoever prefers Whisper stays with it, and is not asked to load anything else', async () => {
            const page = await show({ provider: 'transformers' })
            expect(text(page)).toContain(WITHOUT)
            expect(text(page)).not.toContain('This browser can load')
        })
    })

    it('whoever has pressed the button without a mouse is not on nothing afterwards', async () => {
        const page = await show()
        document.body.append(page.root)
        const pressed = button(page)
        pressed.focus()
        pressed.click()
        await pass(0)
        expect(document.activeElement.getAttribute('aria-label')).toBe('Speech recognition in this browser')
        page.root.remove()
    })

    describe('in Firefox, after the click', () => {
        beforeEach(beFirefox)
        const ASKS = 'Your browser asks whether it may load its speech recognition. Agree there.'

        it('says that Firefox is asking, right after the click, and asks it only once', async () => {
            const page = await show()
            button(page).click()
            expect(installWebSpeechLanguage).toHaveBeenCalledTimes(1) // before any wait: otherwise the click does not count
            await pass(20_000)
            expect(text(page)).toContain(ASKS)
            expect(button(page)).toBeUndefined()
        })
        it('after 45 seconds it may still be loading, or the question is gone: neither "failed" nor "loading" for ever', async () => {
            const page = await show()
            await press(page)
            await pass(46_000)
            expect(text(page)).toContain('is not there yet. If you have agreed, it is still loading.')
            expect(text(page)).not.toMatch(/could not|has not loaded/)
            expect(button(page)).toBeDefined()
            await press(page)
            expect(installWebSpeechLanguage).toHaveBeenCalledTimes(2)
            expect(text(page)).toContain(ASKS)
        })
        it('a slow line: still not "failed" after more than an hour, and ready as soon as it is there', async () => {
            env.install = (language, ms) => new Promise((resolve) => { setTimeout(() => resolve(false), ms) }) // as installWebSpeechLanguage() does
            const page = await show()
            await press(page)
            await pass(75 * MINUTE)
            expect(text(page)).toContain('is not there yet.')
            expect(text(page)).not.toMatch(/could not|has not loaded/)
            env.speech = 'available'
            await comeBack()
            expect(text(page)).toContain('Ready')
            expect(button(page)).toBeUndefined()
        })
        it('"Not now" is no fault, and one can begin again', async () => {
            const page = await show()
            await press(page)
            answer(false)
            await pass(5000)
            expect(text(page)).toContain('The browser has not loaded anything. You can try again at any time.')
            // Blocked, or Mozilla is out of reach: Firefox gives the same answer, and beginning again never helps then
            expect(text(page)).toContain('It may also be switched off in Firefox (Settings > AI controls), or Firefox cannot reach Mozilla.')
            expect(text(page)).not.toMatch(/failed|connection/)
            expect(button(page).disabled).toBe(false)
            await press(page)
            expect(text(page)).toContain(ASKS)
        })
        it('the page is opened again while Firefox goes on loading: it says so, and notices when it is there', async () => {
            const first = await show()
            await press(first)
            await pass(5000)
            first.app.unmount()
            apps.length = 0
            forgetPacks()
            const page = await show()
            expect(text(page)).toContain('If you have agreed, it is still loading.')
            expect(button(page).disabled).toBe(false)
            env.speech = 'available'
            await pass(5000)
            expect(text(page)).toContain('Ready')
        })
        it('a look that gets no answer in time does not take the button away', async () => {
            askedBefore()
            const page = await show()
            env.speech = 'unavailable'
            await pass(6000)
            expect(button(page)).toBeDefined()
            env.speech = 'available'
            await pass(60_000)
            expect(text(page)).toContain('Ready')
        })
    })

    describe('in Firefox every look goes to a server of Mozilla as long as the model is missing', () => {
        beforeEach(beFirefox)

        it('so there is none before somebody has asked for it', async () => {
            const page = await show()
            await pass(60 * MINUTE)
            await comeBack()
            expect(looks()).toBe(0)
            expect(button(page).disabled).toBe(false)
        })
        it('none while Firefox asks or loads: it answers by itself when all is there', async () => {
            const page = await show()
            await press(page)
            await pass(30 * MINUTE)
            expect(looks()).toBe(0)
            env.speech = 'available'
            answer(true)
            await pass(5000)
            expect(text(page)).toContain('Ready')
        })
        it('a second click while it is loading still gets the answer', async () => {
            const page = await show()
            await press(page)
            const first = answer
            await pass(MINUTE)
            await press(page)
            env.speech = 'available'
            first(true)
            answer(true)
            await pass(5000)
            expect(text(page)).toContain('Ready')
        })
        it('after it was opened again: less and less often, and only for an hour', async () => {
            askedBefore()
            await show()
            expect(looks()).toBe(1)
            await pass(MINUTE)
            expect(looks()).toBeLessThanOrEqual(5)
            await pass(60 * MINUTE)
            const all = looks()
            expect(all).toBeLessThan(25)
            await pass(600 * MINUTE)
            expect(looks()).toBe(all)
        })
        it('not while nobody sees the page, and once when somebody comes back', async () => {
            askedBefore()
            const page = await show()
            isHidden = true
            await pass(30 * MINUTE)
            expect(looks()).toBe(1)
            env.speech = 'available'
            await comeBack()
            expect(looks()).toBe(2)
            expect(text(page)).toContain('Ready')
            await pass(30 * MINUTE)
            await comeBack()
            expect(looks()).toBe(2)
        })
        it('nothing goes on when the page is gone', async () => {
            askedBefore()
            const page = await show()
            page.app.unmount()
            apps.length = 0
            await pass(30 * MINUTE)
            await comeBack()
            expect(looks()).toBe(1)
        })
    })

    it('Chrome, which says that it is loading: the button waits as long as it says so', async () => {
        beChrome()
        const page = await show()
        await press(page)
        env.speech = 'downloading'
        await pass(10 * MINUTE)
        expect(text(page)).toContain('Loading. That can take some minutes')
        expect(button(page)).toBeUndefined()
        env.speech = 'available'
        await pass(5000)
        expect(text(page)).toContain('Ready')
    })
    it('Chrome cannot load it: says so', async () => {
        beChrome()
        const page = await show()
        await press(page)
        answer(false)
        await pass(5000)
        expect(text(page)).toContain('The browser has not loaded anything. You can try again at any time. Check your connection')
    })
    it('not available in Firefox: names the place where it may be switched off', async () => {
        env.speech = 'unavailable'
        expect(text(await show())).not.toContain('AI controls')
        beFirefox()
        askedBefore()
        expect(text(await show())).toContain('It may also be switched off in Firefox (Settings > AI controls), or Firefox cannot reach Mozilla.')
        localStorage.setItem('scribe-language-pack-asked', '{}')
        env.canLoad = false // the long-term version
        expect(text(await show())).toContain('AI controls')
        env.canLoad = true
    })
})
