import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

// Choosing a service in the admin settings, the same for speech and texts
const env = vi.hoisted(() => ({ axios: {}, state: {} }))
vi.mock('@nextcloud/axios', () => ({ default: env.axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path) => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, values = {}) => text.replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn(), showUndo: vi.fn() }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const field = { props: ['modelValue', 'label', 'helperText', 'error'], emits: ['update:modelValue'], render() { return h('label', [this.label, h('input', { value: this.modelValue, onInput: (e) => this.$emit('update:modelValue', e.target.value) }), this.helperText]) } }
    return {
        NcSettingsSection: { props: ['name', 'description'], render() { return h('section', [h('h2', this.name), this.$slots.default()]) } },
        NcCheckboxRadioSwitch: { props: ['modelValue', 'value', 'disabled', 'description', 'name'], emits: ['update:modelValue'], render() { return h('label', [h('input', { type: 'radio', name: this.name, value: this.value, checked: this.value === this.modelValue, disabled: this.disabled, onChange: () => this.$emit('update:modelValue', this.value) }), this.$slots.default(), this.description]) } },
        NcTextField: field, NcPasswordField: field,
        NcButton: { props: ['disabled', 'type'], render() { return h('button', { disabled: this.disabled, type: this.type }, this.$slots.default()) } },
        NcLoadingIcon: { render: () => h('i') },
        NcNoteCard: { props: ['type'], render() { return h('div', { 'data-type': this.type }, this.$slots.default()) } },
    }
})
import AdminSpeech from '../../src/components/AdminSpeech.vue'
import AdminText from '../../src/components/AdminText.vue'
import { announcement } from '../../src/utils/announce.js'

const flush = async () => { for (let i = 0; i < 10; i++) await nextTick() }
let app
afterEach(() => { app?.unmount(); app = null; vi.useRealTimers() })
async function open(component, state = {}) {
    env.state = { aiSettings: { name: 'Assistant', url: '/settings/admin/ai' }, ...state }
    const root = document.createElement('div')
    app = createApp(component)
    app.mount(root)
    await flush()
    const type = async (label, value) => {
        const input = [...root.querySelectorAll('form label')].find(e => e.textContent.startsWith(label)).querySelector('input')
        input.value = value
        input.dispatchEvent(new Event('input'))
        await flush()
    }
    return {
        root, type,
        radio: (value) => root.querySelector(`input[value="${value}"]`),
        choose: async (value) => { root.querySelector(`input[value="${value}"]`).dispatchEvent(new Event('change')); await flush() },
        submit: async () => { root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true })); await flush() },
        stateText: () => root.querySelector('[role=status]').textContent.trim(),
    }
}
let saved
beforeEach(() => {
    saved = { source: 'nextcloud', url: '', model: '', hasKey: false }
    env.axios.put = vi.fn(async (url, { key, ...change }) => { Object.assign(saved, change, key !== undefined && { hasKey: key !== '' }); return { data: { ...saved } } })
    env.axios.post = vi.fn(async () => ({ data: { works: true } }))
    env.axios.get = vi.fn(async () => ({ data: { text: 'ready', speech: { state: 'ready', hasPlain: true } } }))
})

describe('AI for texts', () => {
    it.each([['ready', 'decides where the text is processed'], ['off', '"Free text to text prompt" is switched off'], ['missing', 'has a model for "Text generation"']])('names what is needed: %s', async (state, text) => {
        expect((await open(AdminText, { nextcloudText: state })).root.textContent).toContain(text)
    })

    it('stays with the AI of Nextcloud as long as nobody has chosen', async () => {
        const page = await open(AdminText, { nextcloudText: 'ready' })
        expect(page.radio('nextcloud').checked).toBe(true)
        expect(page.root.querySelector('form')).toBeNull()
    })

    it('can be chosen before an app offers it, because it is the default', async () => {
        const page = await open(AdminText, { nextcloudText: 'missing', text: { source: 'off' } })
        expect(page.radio('nextcloud').disabled).toBe(false)
        expect(page.root.textContent).toContain('Nothing is set up yet')
    })

    describe('nobody takes the default for a fault while there is no AI', () => {
        const waits = (page) => page.root.querySelector('.waits')?.textContent ?? null
        const label = (page) => page.radio('nextcloud').closest('label').textContent

        it.each(['missing', 'off'])('its state stands beside it, and that nothing has to be done: %s', async (state) => {
            const page = await open(AdminText, { nextcloudText: state })
            expect(page.radio('nextcloud').checked).toBe(true)
            expect(label(page)).toMatch(/^AI of this Nextcloud Waits for an AI\s*Until there is one, no text goes to an AI\. If you do not want one, you do not have to do anything\. /)
        })

        it('it goes as soon as there is one, or something else is chosen', async () => {
            env.axios.get = vi.fn(async () => ({ data: { text: 'ready' } }))
            const page = await open(AdminText, { nextcloudText: 'soon' })
            expect(waits(page)).toBe('Waits for an AI')
            await page.choose('off')
            expect(waits(page)).toBeNull()
            await page.choose('nextcloud')
            expect(waits(page)).toBe('Waits for an AI')
            window.dispatchEvent(new Event('focus'))
            await flush()
            expect(waits(page)).toBeNull()
            expect(label(page)).not.toContain('Until there is one')
        })

        it('the speech service needs none: it is off by itself, and cannot be chosen before it works', async () => {
            const page = await open(AdminSpeech, { nextcloudSpeech: { state: 'missing', hasPlain: false } })
            expect([page.radio('off').checked, page.radio('nextcloud').disabled, waits(page)]).toEqual([true, true, null])
        })
    })

    it('counts the own server only once it has an address, and forgets the key in the page', async () => {
        const page = await open(AdminText)
        await page.choose('server')
        expect(env.axios.put).not.toHaveBeenCalled()
        expect(page.root.textContent).toContain('is sent to this address')
        await page.type('Address', 'https://ai.example.org')
        await page.type('API key', ' secret ')
        await page.type('Model', 'small')
        await page.submit()
        expect(env.axios.put).toHaveBeenCalledWith('/apps/scribe/admin/text', { source: 'server', url: 'https://ai.example.org', model: 'small', key: 'secret' })
        expect(env.axios.post).toHaveBeenCalledWith('/apps/scribe/admin/text/check')
        expect(page.stateText()).toBe('Works. Scribe uses this AI from now on.')
        expect([...page.root.querySelectorAll('form input')].map(e => e.value)).not.toContain('secret')
        expect(page.root.textContent).toContain('API key (saved, enter to change)')
    })

    it.each([
        [{ problem: 'key' }, 'the server refuses the API key'],
        [{ problem: 'model' }, 'does not know the model “small”'],
        [{ problem: 'notFound' }, 'Either the address is not quite right, or it does not know the model “small”'],
        [{ problem: 'away' }, 'nothing answers at this address'],
        [{ problem: 'slow' }, 'did not answer in time'],
        [{ problem: 'certificate' }, 'cannot verify the certificate'],
        [{ problem: 'status', status: 503 }, 'reports an error (503)'],
        [{ problem: 'answer' }, 'the answer of the server is not usable'],
    ])('says what is wrong: %o', async (answer, text) => {
        env.axios.post = vi.fn(async () => ({ data: { works: false, ...answer } }))
        saved.model = 'small'
        const page = await open(AdminText, { text: { source: 'server', url: 'https://ai.example.org/v1', model: 'small' } })
        const scroll = vi.fn()
        page.root.querySelector('[role=status]').scrollIntoView = scroll
        await page.submit()
        expect(page.stateText()).toContain(text)
        expect(page.root.querySelector('[role=status] [data-type=warning]')).not.toBeNull()
        // Below the edge of the window nobody has seen it
        expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
    })

    it('says so if the test itself has failed', async () => {
        env.axios.post = vi.fn(async () => { throw new Error('504') })
        const page = await open(AdminText, { text: { source: 'server', url: 'https://ai.example.org/v1' } })
        await page.submit()
        expect(page.stateText()).toBe('The test could not be finished. Please try again.')
    })

    it('says that OpenAI is only the name of a standard', async () => {
        const page = await open(AdminText, { text: { source: 'server', url: 'https://ai.example.org/v1' } })
        expect(page.root.textContent).toContain('Nothing goes to the company OpenAI unless you enter its address.')
    })

    it('leads to the AI settings, with the name that stands there', async () => {
        const link = (await open(AdminText, { nextcloudText: 'off' })).root.querySelector('a')
        expect(link.getAttribute('href')).toBe('/settings/admin/ai')
        expect(link.textContent).toContain('Administration settings → Assistant')
        expect((await open(AdminText, { nextcloudText: 'ready' })).root.querySelector('a')).toBeNull()
    })

    it('shows an example for an address that does not work', async () => {
        env.axios.put = vi.fn(async () => { throw { response: { status: 400 } } })
        const page = await open(AdminText, { text: { source: 'server', url: 'x' } })
        await page.submit()
        expect(page.root.textContent).toContain('This address does not work. Example: https://ai.example.org/v1')
        expect(env.axios.post).not.toHaveBeenCalled()
    })

    it('goes back if switching off could not be saved', async () => {
        env.axios.put = vi.fn(async () => { throw new Error('offline') })
        const page = await open(AdminText)
        await page.choose('off')
        expect(page.radio('nextcloud').checked).toBe(true)
    })
})

it('a change is also heard', async () => {
    const page = await open(AdminSpeech, { nextcloudSpeech: { state: 'ready', hasPlain: true } })
    announcement.value = ''
    await page.choose('nextcloud')
    expect(announcement.value).toBe('Saved')
    env.axios.put = vi.fn(async () => { throw new Error('offline') })
    await page.choose('off')
    expect(announcement.value).toBe('The change could not be saved.')
})

describe('service for speech', () => {
    const about = async (state, hasPlain) => { const page = await open(AdminSpeech, { nextcloudSpeech: { state, hasPlain } }); return [page.radio('nextcloud').disabled, page.root.textContent] }
    const why = 'only there the text has times'

    it.each([
        ['ready', true, false, 'Uses "Generate subtitles"', '"Transcribe audio" is not needed for Scribe.'],
        // Only the similar one is there: "not available" alone would send people looking in the wrong place
        ['off', true, true, '"Generate subtitles" is switched off', '"Transcribe audio" is there, but it has no times and is not enough.'],
        ['missing', true, true, 'no app offers "Generate subtitles"', '"Transcribe audio" is there, but it has no times and is not enough.'],
        ['off', false, true, 'in the AI settings', '"Transcribe audio" is not needed for Scribe.'],
        ['missing', false, true, 'has a model for "Audio transcription"', '"Transcribe audio" is not needed for Scribe.'],
        ['external', true, true, 'runs outside of Nextcloud', 'is not enough'],
    ])('names what is needed: %s, plain transcription: %s', async (state, hasPlain, isDisabled, ...texts) => {
        const [disabled, text] = await about(state, hasPlain)
        expect(disabled).toBe(isDisabled)
        for (const part of [...texts, why]) expect(text).toContain(part)
    })

    it('has its own address, texts and state', async () => {
        const page = await open(AdminSpeech, { nextcloudSpeech: { state: 'missing', hasPlain: false }, speech: { source: 'server', url: 'https://whisper.example.org/v1' } })
        expect(page.radio('nextcloud').disabled).toBe(true)
        expect(page.radio('server').name).toBe('scribe-speech')
        await page.submit()
        expect(env.axios.put).toHaveBeenCalledWith('/apps/scribe/admin/speech', expect.objectContaining({ source: 'server' }))
        expect(page.stateText()).toBe('Works. New recordings get a more accurate text.')
    })

    it('notices by itself that it was switched on: Nextcloud needs up to a minute for that', async () => {
        vi.useFakeTimers()
        const answers = ['soon', 'soon', 'ready']
        env.axios.get = vi.fn(async () => ({ data: { text: 'ready', speech: { state: answers.shift(), hasPlain: true } } }))
        const page = await open(AdminSpeech, { nextcloudSpeech: { state: 'off', hasPlain: true } })
        await vi.advanceTimersByTimeAsync(60_000)
        expect(env.axios.get).not.toHaveBeenCalled()
        // Back from the AI settings
        window.dispatchEvent(new Event('focus'))
        await vi.advanceTimersByTimeAsync(0)
        expect(env.axios.get).toHaveBeenCalledWith('/apps/scribe/admin/nextcloud-state')
        expect(page.root.textContent).toContain('up to a minute to notice that. Scribe asks again by itself.')
        expect(page.radio('nextcloud').disabled).toBe(true)
        await vi.advanceTimersByTimeAsync(10_000)
        expect(page.radio('nextcloud').disabled).toBe(false)
        expect(announcement.value).toContain('Speech recognition of this Nextcloud: Uses "Generate subtitles"')
        await vi.advanceTimersByTimeAsync(60_000)
        expect(env.axios.get).toHaveBeenCalledTimes(3)
    })

    it('does not ask for ever', async () => {
        vi.useFakeTimers()
        env.axios.get = vi.fn(async () => ({ data: { speech: { state: 'soon', hasPlain: true } } }))
        await open(AdminSpeech, { nextcloudSpeech: { state: 'soon', hasPlain: true } })
        await vi.advanceTimersByTimeAsync(600_000)
        expect(env.axios.get.mock.calls.length).toBeLessThan(40)
    })

    it.each([
        [{ works: true }, 'Works. New recordings get a more accurate text.'],
        [{ works: false, problem: 'nextcloud' }, 'reports an error'],
        [{ works: false, problem: 'times' }, 'a text without times'],
    ])('can be tried through Nextcloud, without a voice: %o', async (answer, text) => {
        env.axios.post = vi.fn(async () => ({ data: answer }))
        const page = await open(AdminSpeech, { nextcloudSpeech: { state: 'ready', hasPlain: true }, speech: { source: 'nextcloud' } })
        const button = [...page.root.querySelectorAll('button')].find(e => e.textContent === 'Test with a short sound')
        button.click()
        await flush()
        expect(env.axios.post).toHaveBeenCalledWith('/apps/scribe/admin/speech/check')
        expect(page.stateText()).toContain(text)
        await page.choose('off')
        expect(page.stateText()).toBe('')
        expect(page.root.querySelector('button')).toBeNull()
    })

    it('is off as long as nobody has chosen one', async () => {
        const page = await open(AdminSpeech, { nextcloudSpeech: { state: 'ready', hasPlain: true } })
        expect(page.radio('off').checked).toBe(true)
    })
})

describe('an own server that is not used any more', () => {
    const KEPT = { url: 'https://ai.example.org/v1', model: 'large', hasKey: true }
    it.each([['off', KEPT, 'Still saved: https://ai.example.org/v1, with its API key.'], ['nextcloud', { ...KEPT, hasKey: false }, 'Still saved: https://ai.example.org/v1'], ['off', { url: '', model: '', hasKey: true }, 'Still saved: an API key.']])('says what is kept: %s', async (source, kept, text) => {
        const page = await open(AdminSpeech, { speech: { source, ...kept } })
        expect(page.root.textContent).toContain(text)
    })
    it('and removes all of it with one click, without choosing anything else', async () => {
        const page = await open(AdminSpeech, { speech: { source: 'off', ...KEPT } })
        saved = { source: 'off', ...KEPT }
        ;[...page.root.querySelectorAll('button')].find(b => b.textContent.trim() === 'Remove').click()
        await flush()
        expect(env.axios.put).toHaveBeenCalledWith(expect.any(String), { url: '', model: '', key: '' })
        expect(page.root.textContent).not.toContain('Still saved')
        expect(page.radio('off').checked).toBe(true)
    })
    it('says nothing while it is used, or if nothing is kept', async () => {
        expect((await open(AdminSpeech, { speech: { source: 'server', ...KEPT } })).root.textContent).not.toContain('Still saved')
        app.unmount()
        expect((await open(AdminSpeech, { speech: { source: 'off', url: '', model: '', hasKey: false } })).root.textContent).not.toContain('Still saved')
    })
})
