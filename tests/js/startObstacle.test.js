import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'

const env = vi.hoisted(() => ({ config: {}, model: 'missing', speech: 'downloadable', user: null }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => key === 'config' ? env.config : fallback }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => env.user }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text, getLanguage: () => 'en' }))
vi.mock('@nextcloud/vue', async () => { const { h } = await import('vue'); return { NcButton: (props, { slots }) => h('button', slots.default?.()) } })
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => env.model, canCacheModels: () => true, isModelCached: async () => env.isCached }))
vi.mock('../../src/utils/betterChoice.js', () => ({ isBetterReady: async () => env.hasBetter === true }))
vi.mock('../../src/utils/webSpeech.js', () => ({ hearsTracks: () => env.hearsTracks !== false, checkWebSpeechAvailability: async language => language === 'nl' ? 'unavailable' : env.speech, installWebSpeechLanguage: vi.fn(), mapToBcp47: language => language }))
vi.mock('../../src/utils/computerSound.js', () => ({ canShareSound: () => true, computerSoundOn: async () => null, isGoogleChrome: () => !env.asksFirst }))
import StartView from '../../src/components/StartView.vue'
import { findObstacle, loadsFirst } from '../../src/utils/engineObstacle.js'
import { pack } from '../../src/utils/languagePack.js'

let app, root, started
const settle = () => new Promise(resolve => setTimeout(resolve, 10))
async function open(choice = {}) {
    const kept = new Map([['scribe_start_options', JSON.stringify({ source: 'tab', keep: 'text', language: 'de', defaultLanguage: 'de', ...choice })]])
    vi.stubGlobal('localStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) })
    started = []
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(StartView, { onStart: options => started.push(options) }) })
    app.mount(root)
    await settle()
}
const hint = () => { const found = root.querySelector('.start__obstacle'); return found && !found.classList.contains('start__hint--away') ? found.textContent.replace(/\s+/g, ' ').trim() : '' }
const press = async (name) => { [...root.querySelectorAll('.card')].find(card => card.textContent.includes(name)).click(); await settle() }
/** 0: sound, 1: language, 2: what to keep */
const choose = async (index, value) => { const select = root.querySelectorAll('select')[index]; select.value = value; select.dispatchEvent(new Event('change')); await settle() }

beforeEach(() => { Object.assign(env, { config: { language: 'de', provider: null, transcriptionMode: 'auto', wsUrl: '' }, model: 'missing', speech: 'unavailable', hearsTracks: true, isCached: false, hasBetter: false, asksFirst: false, user: { uid: 'anna' } }) })
afterEach(() => { app?.unmount(); root?.remove(); app = null; vi.unstubAllGlobals() })

describe('whether nothing can recognize a sound', () => {
    const SERVER = { wsUrl: 'ws://host/asr' }
    it.each([
        // source, Whisper, recognizer, settings → obstacle
        ['tab', 'missing', 'available', {}, null],
        ['both', 'missing', 'available', {}, null],
        ['tab', 'missing', 'downloadable', {}, null],
        ['tab', 'missing', 'unavailable', {}, 'no-recognizer'],
        // It would open the microphone instead
        ['tab', 'missing', 'available', { hearsTracks: false }, 'no-model'],
        ['microphone', 'missing', 'available', { hearsTracks: false }, null],
        ['tab', 'ready', 'unavailable', {}, null],
        ['tab', 'unknown', 'unavailable', {}, null],
        ['tab', 'offline', 'unavailable', {}, null],
        ['tab', 'missing', 'available', SERVER, null],
        ['tab', 'missing', 'available', { ...SERVER, transcriptionMode: 'offline' }, null],
        ['tab', 'ready', 'available', { transcriptionMode: 'server' }, 'no-server'],
        ['tab', 'ready', 'available', { ...SERVER, transcriptionMode: 'server' }, null],
        ['microphone', 'missing', 'available', {}, null],
        ['microphone', 'missing', 'downloadable', {}, null],
        ['microphone', 'missing', 'unavailable', {}, 'no-recognizer'],
        ['microphone', 'ready', 'unavailable', {}, null],
    ])('%s, Whisper %s, recognizer %s, %j: %s', async (source, model, speech, settings, expected) => {
        Object.assign(env, { model, speech, hearsTracks: settings.hearsTracks !== false })
        Object.assign(env.config, settings)
        expect(await findObstacle({ source, language: 'de' })).toBe(expected)
    })
})

describe('whether something has to be loaded before a tab is shared', () => {
    it.each([
        // recognizer, Whisper in this browser, what else
        ['available', false, {}, false],
        ['downloadable', true, {}, true],
        ['downloadable', false, { asksFirst: true }, true],
        ['downloadable', true, { asksFirst: true }, false], // Whisper begins then
        ['unavailable', false, {}, true],
        ['unavailable', true, {}, false],
        ['available', false, { hearsTracks: false }, true],
        ['available', false, { provider: 'transformers' }, true],
        ['available', true, { provider: 'transformers' }, false],
        ['available', false, { provider: 'whisperlivekit' }, false], // there is no address
        ['available', false, { transcriptionMode: 'server', wsUrl: 'ws://host/asr' }, true],
        ['available', true, { hasBetter: true }, false],
    ])('recognizer %s, Whisper there: %s, %j: %s', async (speech, isCached, { asksFirst = false, hearsTracks = true, hasBetter = false, ...settings }, expected) => {
        Object.assign(env, { speech, isCached, hearsTracks, hasBetter, asksFirst })
        Object.assign(env.config, settings)
        expect(await loadsFirst({ language: 'de' })).toBe(expected)
    })
})

describe('the start page', () => {
    // The recognizer of this browser would open the microphone instead
    beforeEach(() => { Object.assign(env, { speech: 'downloadable', hearsTracks: false }) })

    it('has short labels, and what is kept says to a screen reader that it is not about reading along', async () => {
        await open()
        const labels = [...root.querySelectorAll('.start__options label')]
        const ownText = label => [...label.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent.trim()).join('')
        expect(labels.map(ownText)).toEqual(['Sound:', 'Language:', 'Keep:'])
        expect(root.querySelectorAll('select')[2].getAttribute('aria-label')).toBe('Keep from a meeting or dictation:')
    })

    it('says before anybody shares a tab that it leads to nothing, and what helps', async () => {
        await open()
        expect(hint()).toBe('In this browser, a tab or a video call needs the speech recognition Whisper, and your administration has to load it first. Until then, choose the microphone.')
        await press('Meeting')
        expect(started).toEqual([])
        expect(document.activeElement).toBe(root.querySelector('.start__reason'))
        await choose(0, 'microphone')
        await press('Meeting')
        expect(started).toMatchObject([{ source: 'microphone' }])
    })

    it('leads administrators to the settings', async () => {
        env.user = { uid: 'admin', isAdmin: true }
        await open()
        expect(hint()).toContain('you have not loaded it yet')
        expect(root.querySelector('.start__obstacle a').getAttribute('href')).toBe('/settings/admin/scribe')
    })

    it('goes on with the microphone if both were chosen, without a dialog, and says what is missing', async () => {
        await open({ source: 'both' })
        expect(hint()).toBe('In this browser, a tab or a video call needs the speech recognition Whisper, and your administration has to load it first. Until then, Scribe only hears your microphone.')
        await press('Meeting')
        expect(started).toMatchObject([{ source: 'microphone' }])
        // The choice stays for the day when it works
        expect(root.querySelector('select').value).toBe('both')
    })

    it('whoever begins with both although only the microphone works is told so, and not only by a line they may not have read', async () => {
        await open({ source: 'both' })
        await press('Meeting')
        const [withBoth] = started
        await choose(0, 'microphone')
        await press('Meeting')
        // The recording has to know that something is missing, otherwise neither the bar nor the transcript can say it
        expect(withBoth).not.toEqual(started[1])
    })

    it('but not in a language the microphone does not work in either', async () => {
        await open({ source: 'both' })
        await choose(1, 'nl')
        expect(hint()).toBe('In this browser, a tab or a video call needs the speech recognition Whisper, and your administration has to load it first.')
        await press('Meeting')
        expect(started).toEqual([])
    })

    it('leads to the own settings if these are the reason', async () => {
        Object.assign(env.config, { wsUrl: 'ws://host/asr', transcriptionMode: 'offline' })
        await open()
        expect(hint()).toContain('or you allow the server')
        expect(root.querySelector('.start__obstacle a').getAttribute('href')).toBe('/settings/user/scribe')
    })

    it('says nothing if it works, if only sound is kept, or with the microphone', async () => {
        env.model = 'ready'
        await open()
        expect(hint()).toBe('')
        await press('Meeting')
        expect(started).toMatchObject([{ source: 'tab' }])
        app.unmount()
        root.remove()
        env.model = 'missing'
        await open({ keep: 'audio' })
        expect(hint()).toBe('')
        await press('Meeting')
        expect(started).toMatchObject([{ source: 'tab', keep: 'audio' }])
        // Reading along needs text
        await press('Read along')
        expect(started).toHaveLength(1)
        expect(hint()).not.toBe('')
        // What they have chosen for the next meeting stays
        expect(JSON.parse(localStorage.getItem('scribe_start_options')).keep).toBe('audio')
    })

    it('says that only the microphone is heard before it goes on, also if there was nothing to say until now', async () => {
        await open({ source: 'both', keep: 'audio' })
        await press('Read along')
        expect(started).toEqual([])
        expect(hint()).toContain('Until then, Scribe only hears your microphone.')
        await press('Read along')
        expect(started).toMatchObject([{ source: 'microphone', keep: 'text' }])
    })

    it('starts only once with a double click', async () => {
        await open({ source: 'both' })
        const card = [...root.querySelectorAll('.card')].find(c => c.textContent.includes('Meeting'))
        card.click()
        card.click()
        await settle()
        expect(started).toHaveLength(1)
    })

    it('notices if Whisper was loaded meanwhile', async () => {
        await open()
        env.model = 'ready'
        await press('Meeting')
        expect(started).toMatchObject([{ source: 'tab' }])
    })

    it('tells whoever did not wait for the language pack when it is there', async () => {
        await open()
        expect(root.querySelector('.start__pack')).toBeNull()
        app.unmount()
        root.remove()
        pack.value = { language: 'de-DE', state: 'loading', isAwaited: true }
        await open()
        const line = root.querySelector('.start__pack')
        expect(line.textContent).toContain('still loading its language pack')
        pack.value = { ...pack.value, state: 'ready' }
        await settle()
        expect(root.querySelector('.start__pack')).toBe(line)
        expect(line.textContent).toContain('The language pack is there. You can start now.')
        pack.value = null
    })

    it('keeps the hint for sharing in its place, only out of sight', async () => {
        await open()
        const [sharing, obstacle] = root.querySelector('.start__sharing').children
        expect(sharing.classList).toContain('start__hint--away')
        expect(obstacle.getAttribute('role')).toBe('status')
    })
})
