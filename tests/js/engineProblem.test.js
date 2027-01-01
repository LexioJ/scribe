import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'

const env = vi.hoisted(() => ({ user: null, get: null }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => env.user }))
vi.mock('@nextcloud/axios', () => ({ default: { get: (...args) => env.get(...args) } }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcButton: { render() { return h(this.$attrs.href ? 'a' : 'button', Object.values(this.$slots).map(slot => slot())) } },
        NcEmptyContent: { props: ['name', 'description'], render() { return h('section', [h('h2', this.name), h('p', this.description), this.$slots.action?.()]) } },
        NcLoadingIcon: () => h('i'), NcPopover: () => h('i'),
    }
})
import ProblemView from '../../src/components/ProblemView.vue'
import RecordingBar from '../../src/components/RecordingBar.vue'
import { findModel } from '../../src/utils/modelCache.js'
import { pack } from '../../src/utils/languagePack.js'
import { findMicrophoneProblem } from '../../src/utils/microphoneProblem.js'

let app
const show = async (component, props) => {
    const root = document.createElement('div')
    app = createApp(component, props)
    app.mount(root)
    await nextTick()
    return root
}
afterEach(() => { app?.unmount(); app = null })

describe('if nothing works, one sentence says what helps, and who can do it', () => {
    const [USER, ADMIN] = [{ uid: 'anna', isAdmin: false }, { uid: 'admin', isAdmin: true }]
    const [ASK, DO] = ['Your administration can load Whisper in the settings of Scribe.', 'Load Whisper in the administration settings of Scribe.']

    it.each([
        ['no-recognizer', 'This browser cannot recognize speech yet', /WHISPER Or use Chrome/],
        ['no-language', 'This browser does not recognize the chosen language', /WHISPER/],
        ['no-pack', 'The language pack of the browser could not be loaded', /^Check your connection, try again, and allow it if your browser asks\. WHISPER/],
        ['pack-late', 'not there yet', /Try again in a few minutes/],
        ['server-failed', 'The server for speech recognition does not answer', /^Please try again/],
        ['no-model', 'In this browser, the sound of a tab or the computer needs Whisper', /WHISPER/],
        ['offline', 'There is no connection', /^Check your connection and try again\.$/],
        ['server-away', 'The server for speech recognition does not answer', /allow recognition on this device/],
        ['no-server', 'There is no server for speech recognition', /Allow recognition on this device/],
        ['engine', 'Speech recognition is not available', /ask your administration/],
        ['microphone', 'Scribe may not use the microphone', /^Allow the microphone/],
        ['no-microphone', 'No microphone was found', /^Connect one, or choose another one/],
        ['microphone-busy', 'The microphone cannot be used right now', /Teams or Zoom\. Close that program/],
        ['microphone-gone', 'The chosen microphone is not there any more', /^Connect it again/],
    ])('%s', async (problem, name, help) => {
        for (const [user, words] of [[USER, ASK], [ADMIN, DO]]) {
            env.user = user
            const root = await show(ProblemView, { problem })
            expect(root.querySelector('h2').textContent).toContain(name)
            const description = root.querySelector('p').textContent
            expect(description.replace(words, 'WHISPER')).toMatch(help)
            const needsWhisper = help.source.includes('WHISPER')
            expect(root.querySelector('a')?.getAttribute('href')).toBe(needsWhisper && user === ADMIN ? '/settings/admin/scribe' : undefined)
            expect(root.textContent).not.toMatch(/https?:|huggingface/)
            app.unmount()
        }
        app = null
    })
})

describe('if the page itself is not allowed to use the microphone', () => {
    afterEach(() => { for (const name of ['permissionsPolicy', 'featurePolicy']) delete document[name] })

    it.each([
        ['permissionsPolicy', false, /^The server does not allow it so far\. Your administration can change that\.$/],
        ['featurePolicy', false, /^The server does not allow it so far/],
        ['permissionsPolicy', true, /^Allow the microphone via the icon/],
        [null, null, /^Allow the microphone via the icon/],
    ])('nobody looks for a setting of the browser that cannot help (%s: %s)', async (name, isAllowed, help) => {
        if (name) document[name] = { allowsFeature: feature => feature !== 'microphone' || isAllowed }
        const root = await show(ProblemView, { problem: 'microphone' })
        expect(root.querySelector('h2').textContent).toContain('Scribe may not use the microphone')
        expect(root.querySelector('p').textContent).toMatch(help)
    })
})

describe('while the language pack is loading', () => {
    it.each([['language-pack', /Downloading the language pack\. This happens only once/], ['language-pack-slow', /still on its way, 100 to 150 MB.*only once/], ['language-pack-long', /still loading.*slow connection.*goes on loading if you cancel/]])('the bar says so (%s), and people can cancel', async (step, words) => {
        const cancelled = vi.fn()
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Google Chrome', version: '159' }] } })
        const root = await show(RecordingBar, { state: 'connecting', step, onCancel: cancelled })
        delete navigator.userAgentData
        expect(root.querySelector('[role=status]').textContent).toMatch(words)
        root.querySelector('button').click()
        expect(cancelled).toHaveBeenCalledOnce()
    })
    it.each(['language-pack', 'language-pack-slow', 'language-pack-long'])('in Firefox it says that Firefox is asking (%s), and names no size of another browser', async (step) => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0')
        const root = await show(RecordingBar, { state: 'connecting', step })
        vi.restoreAllMocks()
        expect(root.querySelector('[role=status]').textContent).toMatch(/Firefox is asking.*Choose "Continue" there/)
        expect(root.textContent).not.toMatch(/\d MB|Downloading/)
    })
    it.each(['language-pack', 'language-pack-slow', 'language-pack-long'])('Brave asks as well, so in other browsers nothing says that it is loading already (%s)', async (step) => {
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Brave', version: '159' }, { brand: 'Chromium', version: '159' }] } })
        const root = await show(RecordingBar, { state: 'connecting', step })
        delete navigator.userAgentData
        expect(root.querySelector('[role=status]').textContent).toMatch(/Your browser may ask whether it may load its speech recognition\. This happens only once/)
        expect(root.textContent).not.toMatch(/\d MB|Downloading|on its way/)
    })
    it.each([['transformers', 'Start right away with Whisper'], ['whisperlivekit', 'Start right away with the server']])('what is ready is offered beside it (%s)', async (other, label) => {
        const used = vi.fn()
        const root = await show(RecordingBar, { state: 'connecting', step: 'language-pack', other, onUseOther: used })
        const buttons = [...root.querySelectorAll('button')]
        expect(buttons.map(button => button.textContent.trim())).toEqual([label, 'Cancel'])
        buttons[0].click()
        expect(used).toHaveBeenCalledOnce()
    })
    it('after a long wait it asks first, and the focus goes there unless somebody is elsewhere', async () => {
        const pressed = vi.fn()
        for (const isElsewhere of [false, true]) {
            const props = reactive({ state: 'connecting', step: 'language-pack-long', onStartNow: pressed })
            const root = document.body.appendChild(document.createElement('div'))
            root.tabIndex = -1
            const field = document.body.appendChild(document.createElement('input'))
            app = createApp({ render: () => h(RecordingBar, props) })
            app.mount(root)
            ;(isElsewhere ? field : root).focus()
            props.step = 'confirm'
            await nextTick()
            await nextTick()
            expect(root.querySelector('[role=status]').textContent).toContain('Speech recognition is ready')
            const button = [...root.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === 'Start recording')
            expect(document.activeElement).toBe(isElsewhere ? field : button)
            button.click()
            app.unmount()
            root.remove()
            field.remove()
        }
        app = null
        expect(pressed).toHaveBeenCalledTimes(2)
    })
    it('says all the time that the video call is missing, also beside a warning', async () => {
        for (const props of [{}, { isTooQuiet: true, meter: null }, { state: 'paused' }]) {
            const root = await show(RecordingBar, { state: 'recording', lacksCall: true, ...props })
            expect(root.querySelector('.bar__lacks').textContent).toBe('Video call missing')
            app.unmount()
        }
        app = null
    })
    it('the page that has given up tells when it is there, or that it has failed', async () => {
        pack.value = { language: 'de-DE', state: 'loading', isAwaited: true }
        const root = await show(ProblemView, { problem: 'pack-late' })
        const heading = () => root.querySelector('h2').textContent
        expect(heading()).toContain('not there yet')
        pack.value = { ...pack.value, state: 'ready' }
        await nextTick()
        expect(heading()).toContain('The language pack is there')
        pack.value = { ...pack.value, state: 'failed' }
        await nextTick()
        expect(heading()).toContain('could not be loaded')
        pack.value = null
    })
    it('the way back stands beside the button to try again, not somewhere below it', async () => {
        const root = await show(ProblemView, { problem: 'share' })
        const [again, back] = root.querySelectorAll('.problem__actions > *')
        expect([again.textContent, back.textContent].map(text => text.trim())).toEqual(['Try again', 'Back'])
    })
    it('there is nothing to cancel before and after it', async () => {
        const root = await show(RecordingBar, { state: 'connecting', step: 'ready' })
        expect(root.querySelector('button')).toBeNull()
    })
})

describe('if speech recognition stops in the middle of a recording', () => {
    it.each([
        ['text', 'The recording goes on, the text comes after the end.'],
        ['sound', 'The recording goes on, but only with sound.'],
        [null, 'Nothing is written down any more. Finish the recording, the text so far is kept.'],
    ])('the bar says what becomes of it (%s)', async (goesOnWith, words) => {
        const root = await show(RecordingBar, { state: 'recording', hasStopped: true, goesOnWith })
        expect(root.querySelector('.bar__warning').textContent.replace(/\s+/g, ' ')).toContain(words)
        expect([...root.querySelectorAll('button')].map(button => button.textContent.trim())).toContain('Finish')
    })
})

it.each([
    ['ready', async () => ({ data: { data: { status: 'available' } } })],
    ['missing', async () => ({ data: { data: { status: 'not_downloaded' } } })],
    ['missing', async () => ({ data: { data: { status: 'partial' } } })],
    ['missing', async () => ({ data: { data: { status: 'loading' } } })],
    ['unknown', async () => ({ data: { data: { status: 'error' } } })],
    ['unknown', async () => { throw Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }) }],
    ['unknown', async () => { throw Object.assign(new Error('503'), { response: { status: 503 } }) }],
    ['offline', async () => { throw Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }) }],
])('Whisper on the server: %s', async (expected, get) => {
    env.get = get
    expect(await findModel()).toBe(expected)
})

describe('why a microphone does not open', () => {
    const named = name => Object.assign(new Error('any words'), { name })
    const spoken = code => new Error(`Web Speech error: ${code}`)
    afterEach(() => { vi.unstubAllGlobals() })
    it.each([
        [named('NotAllowedError'), null, 'microphone'],
        [named('NotFoundError'), null, 'no-microphone'],
        [named('NotReadableError'), null, 'microphone-busy'],
        [named('OverconstrainedError'), null, 'microphone-gone'],
        [spoken('not-allowed'), null, 'microphone'],
        // The recognizer of the browser gets no sound. Only the own microphone of the page tells why.
        [spoken('audio-capture'), 'NotFoundError', 'no-microphone'],
        [spoken('audio-capture'), 'NotReadableError', 'microphone-busy'],
        [spoken('audio-capture'), null, null],
        [new Error('No speech recognition: engine', { cause: spoken('audio-capture') }), 'NotFoundError', 'no-microphone'],
        [spoken('service-not-allowed'), null, null],
        [new Error('Worker failed'), null, null],
    ])('%s, own microphone: %s → %s', async (err, own, expected) => {
        const stop = vi.fn()
        vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => { if (own) throw named(own); return { getTracks: () => [{ stop }] } } } })
        expect(await findMicrophoneProblem(err)).toBe(expected)
        // It was only a try
        if (/audio-capture/.test(err.message) && !own) expect(stop).toHaveBeenCalled()
    })
})

describe('the bar when the microphone has gone away', () => {
    const texts = async (props) => {
        const root = await show(RecordingBar, { state: 'recording', meter: null, ...props })
        return [root.querySelector('.bar__status').textContent.trim(), root.querySelector('.bar__warning').textContent.trim(), [...root.querySelectorAll('button')].map(({ textContent }) => textContent.trim())]
    }
    it('says that no sound arrives, and does not look as if it was listening', async () => {
        const [status, warning, buttons] = await texts({ hasNoSound: true })
        expect([status, buttons]).toEqual(['Not listening', ['Pause', 'Finish']])
        expect(warning).toMatch(/^No sound arrives at the moment\. Scribe tries to get it back\. Everything until now is kept\. If this stays, finish and start a new recording\.$/)
    })
    it.each([
        ['a meeting', { isForbidden: false, hearsCall: false }, false, 'Not listening', 'The microphone is gone. Finish the recording, everything until now is kept. Connect it again, then you can start a new recording.', ['Finish']],
        ['a dictation', { isForbidden: false, hearsCall: false }, true, 'Not listening', 'The microphone is gone. Finish the recording, everything until now is kept. Connect it again, then you can continue dictating.', ['Finish']],
        ['not allowed any more', { isForbidden: true, hearsCall: false }, false, 'Not listening', 'Scribe may not use the microphone any more. Finish the recording, everything until now is kept. To be heard again, allow the microphone via the icon next to the address bar and start a new recording.', ['Finish']],
        ['with a video call', { isForbidden: false, hearsCall: true }, false, 'Listening', 'The microphone is gone. Only the video call is still recorded. Connect it again, then you can start a new recording.', ['Pause', 'Finish']],
    ])('%s', async (what, lostMicrophone, canGoOn, status, warning, buttons) => {
        expect(await texts({ lostMicrophone, canGoOn })).toEqual([status, warning, buttons])
    })
    const nothing = ['Not listening', 'Scribe hears nothing more. Sharing has ended. Finish the recording. To go on, start a new one and share again.', ['Finish']]
    it.each([
        ['only the tab', { lostShare: { hearsMicrophone: false } }, nothing],
        ['the tab, and the microphone before it', { lostShare: { hearsMicrophone: false }, lostMicrophone: { isForbidden: false, hearsCall: true } }, nothing],
        ['with the microphone', { lostShare: { hearsMicrophone: true } }, ['Listening', 'Only your microphone is still recorded. Sharing has ended. To hear the others again, finish and start a new recording.', ['Pause', 'Finish']]],
        ['the microphone goes as well', { lostShare: { hearsMicrophone: true }, lostMicrophone: { isForbidden: false, hearsCall: false } }, ['Not listening', 'The microphone is gone. Finish the recording, everything until now is kept. Connect it again, then you can start a new recording.', ['Finish']]],
    ])('sharing has ended: %s', async (what, props, expected) => {
        expect(await texts(props)).toEqual(expected)
    })
})
