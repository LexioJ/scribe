import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = { render() { return h('div', [this.$attrs.name, this.$attrs.description, ...Object.values(this.$slots).map(slot => slot())]) } }
    return { NcButton: element, NcEmptyContent: element, NcLoadingIcon: element, NcPopover: element }
})

import ProblemView from '../../src/components/ProblemView.vue'
import RecordingBar from '../../src/components/RecordingBar.vue'
import StartView from '../../src/components/StartView.vue'
import { canShareSound, computerSoundOn } from '../../src/utils/computerSound.js'

const agent = (platform, platformVersion, brand = 'Google Chrome', version = '159') => ({
    brands: [{ brand: 'Not A Brand', version: '99' }, { brand, version }, { brand: 'Chromium', version }], platform, mobile: false, getHighEntropyValues: async () => ({ platformVersion }),
})
const MAC = agent('macOS', '27.3.0')

let app
async function show(component, props = {}) {
    const root = document.createElement('div')
    app = createApp(component, props)
    app.mount(root)
    await new Promise(resolve => setTimeout(resolve))
    await nextTick()
    return root.textContent.replace(/\s+/g, ' ')
}
afterEach(() => {
    app?.unmount()
    delete navigator.userAgentData
    delete navigator.mediaDevices
})

describe('the sound of the whole computer', () => {
    it.each([
        ['Chrome on macOS', MAC, 'macOS'],
        ['… from 14.2 on', agent('macOS', '14.2.1'), 'macOS'],
        ['… not before', agent('macOS', '14.1.0'), null],
        ['Chrome on Windows', agent('Windows', '19.0.0'), 'Windows'],
        ['Linux', agent('Linux', '6.1'), null],
        ['an old Chrome', agent('macOS', '15.0.0', 'Google Chrome', '130'), null],
        ['another browser with the same engine', agent('Windows', '19.0.0', 'Microsoft Edge'), 'Windows'],
        ['Firefox', undefined, null],
    ])('%s', async (name, browser, expected) => {
        expect(await computerSoundOn(browser)).toBe(expected)
    })

    const CHROME = { getDisplayMedia() {}, getSupportedConstraints: () => ({ suppressLocalAudioPlayback: true }) }
    const FIREFOX = { getDisplayMedia() {}, getSupportedConstraints: () => ({ echoCancellation: true }) }
    async function startView(browser, devices = CHROME) {
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: devices })
        navigator.userAgentData = browser
        const root = document.createElement('div')
        app = createApp(StartView)
        app.mount(root)
        const select = root.querySelector('select')
        if (devices === FIREFOX) expect([...select.options].map(({ value }) => value)).toEqual(['microphone'])
        else select.value = 'tab'
        select.dispatchEvent(new Event('change'))
        await new Promise(resolve => setTimeout(resolve))
        await nextTick()
        return root.querySelector('.start__hint').textContent.replace(/\s+/g, ' ')
    }
    it('the start page names it only where it works, and the permission only on macOS', async () => {
        expect(await startView(MAC)).toMatch(/Share with system audio.*also other programs.*macOS may ask/)
        app.unmount()
        expect(await startView(agent('Windows', '19.0.0'))).not.toContain('macOS')
        app.unmount()
        const edge = await startView(agent('Windows', '19.0.0', 'Microsoft Edge'))
        expect(edge).toMatch(/share the whole screen together with the sound/)
        expect(edge).not.toContain('Entire Screen')
        app.unmount()
        const elsewhere = await startView(undefined)
        expect(elsewhere).toContain('listen to the loudspeakers')
        expect(elsewhere).not.toContain('system audio')
    })

    it('a browser that shares only the picture offers nothing but the microphone, and says what else is possible', async () => {
        expect([canShareSound(CHROME), canShareSound(FIREFOX), canShareSound({}), canShareSound(undefined)]).toEqual([true, false, false, false])
        expect(await startView(undefined, FIREFOX)).toContain('This browser cannot share the sound of a video call.')
    })

    it('a screen without sound does not lead to the switch for a tab', async () => {
        navigator.userAgentData = MAC
        expect(await show(ProblemView, { problem: 'screen' })).toMatch(/No sound was shared.*Share with system audio.*settings of macOS/)
        app.unmount()
        expect(await show(ProblemView, { problem: 'share' })).toContain('Share with tab audio')
        app.unmount()
        // The browser has failed: nobody has done anything wrong
        expect(await show(ProblemView, { problem: 'share-failed' })).toMatch(/^(?!.*Share with tab audio).*Sharing did not work.*That was the browser.*Share again/s)
    })
    it('a window without sound, as of Teams, does not lead to a tab either', async () => {
        navigator.userAgentData = MAC
        expect(await show(ProblemView, { problem: 'window' })).toMatch(/The window was shared without sound.*Entire Screen.*Share with system audio/)
        app.unmount()
        navigator.userAgentData = agent('Windows', '19.0.0', 'Microsoft Edge')
        const edge = await show(ProblemView, { problem: 'window' })
        expect(edge).toContain('Share the whole screen, and switch on the sound of the computer there.')
        expect(edge).not.toMatch(/tab|Entire Screen/)
        app.unmount()
        delete navigator.userAgentData
        expect(await show(ProblemView, { problem: 'window' })).toContain('let it listen to the loudspeakers')
    })
    it('… unless a screen has no sound there', async () => {
        expect(await show(ProblemView, { problem: 'screen' })).toContain('Share with tab audio')
    })
})

it('without a microphone, nobody is told to move closer to it', async () => {
    const bar = { state: 'recording', isTooQuiet: true }
    expect(await show(RecordingBar, bar)).toContain('There is hardly any sound.')
})

describe('the bar says what is going on', () => {
    const away = { isServerAway: true, hasOnlyText: true }
    it.each([
        ['connecting', 'Getting ready'],
        ['paused', 'Paused'],
        ['finishing', 'Writing down the last words'],
    ])('while %s, also in a small window with a warning: it was empty for half a minute', async (state, words) => {
        const root = document.createElement('div')
        app = createApp(RecordingBar, { state, ...away })
        app.mount(root)
        await nextTick()
        // This class hides the words where there is little room
        expect(root.querySelector('.bar').classList).not.toContain('bar--warns')
        expect(root.querySelector('.bar__status').textContent).toContain(words)
    })
    it.each([
        ['the server is away', { isServerAway: true }, 'The recording goes on, the text may come later.', 'The server does not answer'],
        ['the document does not open', { hasOnlyText: true }, 'The text is collected here and saved at the end.', 'does not open'],
        ['the server is away at the end', { state: 'finishing', isServerAway: true }, 'Scribe waits a little longer for the last words.', 'The server does not answer'],
        // There people have to do something
        ['it is too quiet', { isTooQuiet: true, meter: {} }, 'I can hardly hear you.', 'Move closer'],
    ])('what becomes of their words stands out, if %s, and is read first', async (what, props, first, then) => {
        const root = document.createElement('div')
        app = createApp({ render: () => h(RecordingBar, { state: 'recording', ...props, meter: null, ...(props.meter ? { meter: { verdict: { value: null }, loudness: { value: 0 } } } : {}) }) })
        app.mount(root)
        await nextTick()
        const warning = root.querySelector('.bar__warning')
        expect(warning.getAttribute('role')).toBe('status')
        expect(warning.querySelector('strong').textContent).toBe(first)
        expect(warning.textContent.replace(first, '')).toContain(then)
    })
    it('and why it takes so long at the end', async () => {
        expect(await show(RecordingBar, { state: 'finishing', ...away })).toMatch(/Writing down the last words.*Scribe waits a little longer for the last words\. ?The server does not answer/)
        app.unmount()
        expect(await show(RecordingBar, { state: 'finishing', hasOnlyText: true, isTooQuiet: true })).not.toMatch(/hardly|does not open/)
    })
})
