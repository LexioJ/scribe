import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { createApp, nextTick } from 'vue'

const env = vi.hoisted(() => ({ state: {}, axios: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showSuccess: vi.fn() }))
vi.mock('@nextcloud/dialogs/style.css', () => ({}))
vi.mock('@nextcloud/axios', () => ({ default: env.axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path) => path }))
vi.mock('@nextcloud/l10n', () => ({
    getLanguage: () => 'en',
    translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all),
}))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const box = (tag) => ({ props: ['name', 'description'], render() { return h(tag, [this.name, this.description, this.$slots.default?.()]) } })
    return {
        NcButton: box('button'),
        NcLoadingIcon: box('i'),
        NcNoteCard: box('aside'),
        NcSettingsSection: box('section'),
        NcTextField: {
            props: ['modelValue', 'helperText'],
            emits: ['update:modelValue'],
            render() {
                return h('label', [h('input', {
                    class: 'server-url',
                    value: this.modelValue,
                    onInput: (event) => this.$emit('update:modelValue', event.target.value),
                }), this.helperText])
            },
        },
        NcCheckboxRadioSwitch: {
            props: ['value', 'modelValue', 'disabled'],
            emits: ['update:modelValue'],
            render() {
                return h('input', {
                    type: 'radio',
                    value: this.value,
                    checked: this.value === this.modelValue,
                    disabled: this.disabled,
                    onChange: () => this.$emit('update:modelValue', this.value),
                })
            },
        },
    }
})

import { showError } from '@nextcloud/dialogs'
import AdminSettings from '../../src/components/AdminSettings.vue'

const flush = async () => { for (let i = 0; i < 8; i++) await nextTick() }
async function open(state = {}) {
    env.state = { provider: 'webspeech', serverUrl: '', requireConsent: true, modelStatus: 'available', hasTextApp: true, ...state }
    const root = document.createElement('div')
    createApp(AdminSettings).mount(root)
    await flush()
    return {
        root,
        radio: (value) => root.querySelector(`input[value="${value}"]`),
        check: (id) => root.querySelector(`[data-check="${id}"]`),
        async enterServer(url) {
            const input = root.querySelector('.server-url')
            input.value = url
            input.dispatchEvent(new Event('input'))
            await flush()
            root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
            await flush()
        },
    }
}

beforeEach(() => {
    env.axios.put = vi.fn(async (url, change) => ({ data: change }))
    env.axios.post = vi.fn(async () => ({ data: { reachable: true } }))
    env.axios.get = vi.fn(async () => ({ data: { data: { status: 'available' } } }))
})

describe('admin settings', () => {
    it('shows what is missing', async () => {
        const { check } = await open({ modelStatus: 'partial', hasTextApp: false })
        expect(check('text').dataset.state).toBe('problem')
        expect(check('model').textContent).toContain('Load missing files')
        expect(check('server')).toBeNull()
    })

    it('loads the model and reads the result from the status', async () => {
        env.axios.post = vi.fn(async () => { throw new Error('gateway timeout') })
        const { check } = await open({ modelStatus: 'not_downloaded' })
        check('model').querySelector('button').click()
        await flush()
        expect(check('model').dataset.state).toBe('ok')
    })

    describe('loading takes longer than the request', () => {
        const answers = (...list) => { env.axios.get = vi.fn(async (url) => /models\/status/.test(url) ? { data: { data: { status: list.length > 1 ? list.shift() : list[0] } } } : { data: {} }) }
        const errors = () => showError.mock.calls.map(([message]) => message)
        beforeEach(() => { vi.useFakeTimers(); showError.mockClear() })
        afterEach(() => vi.useRealTimers())
        const load = async (problem) => {
            env.axios.post = vi.fn(async () => { throw Object.assign(new Error('refused'), problem && { response: { data: problem } }) })
            const page = await open({ modelStatus: 'not_downloaded' })
            page.check('model').querySelector('button').click()
            await flush()
            return page
        }

        it('goes on looking as long as the server is loading, without a button and without an error', async () => {
            answers('loading', 'loading', 'available')
            const { check } = await load()
            expect(check('model').dataset.state).toBe('busy')
            expect(check('model').querySelector('button')).toBeNull()
            await vi.advanceTimersByTimeAsync(5000)
            expect(check('model').dataset.state).toBe('busy')
            await vi.advanceTimersByTimeAsync(5000)
            expect(check('model').dataset.state).toBe('ok')
            expect(errors()).toEqual([])
        })

        it('… also if somebody else has begun, or the page was opened anew', async () => {
            answers('loading', 'available')
            const { check } = await open({ modelStatus: 'loading' })
            expect(check('model').dataset.state).toBe('busy')
            await vi.advanceTimersByTimeAsync(5000)
            expect(check('model').dataset.state).toBe('ok')
            expect(env.axios.post).not.toHaveBeenCalled()
        })

        it('a look that fails does not mean that the server has stopped', async () => {
            answers('loading', 'available')
            const look = env.axios.get
            let n = 0
            env.axios.get = vi.fn((url) => /models\/status/.test(url) && [1, 2].includes(++n) ? Promise.reject(new Error('Network Error')) : look(url))
            const { check } = await load()
            await vi.advanceTimersByTimeAsync(10_000)
            expect(check('model').dataset.state).toBe('busy')
            expect(errors()).toEqual([])
            await vi.advanceTimersByTimeAsync(10_000)
            expect(check('model').dataset.state).toBe('ok')
        })

        it('… but five in a row do', async () => {
            env.axios.get = vi.fn(async (url) => { if (/models\/status/.test(url)) throw new Error('Network Error'); return { data: {} } })
            await load()
            await vi.advanceTimersByTimeAsync(15_000)
            expect(errors()).toEqual([])
            await vi.advanceTimersByTimeAsync(10_000)
            expect(errors()).toHaveLength(1)
        })

        it('says that the disk is too full, and does not send anybody to the network', async () => {
            answers('not_downloaded')
            await load({ reason: 'space', needed: 254, free: 100 })
            expect(errors()).toEqual(['There is not enough free space on the server: 254 MB are needed, 100 MB are free.'])
        })

        it('says that it could not be stored', async () => {
            answers('partial')
            await load({ reason: 'storage', needed: null, free: null })
            expect(errors()[0]).toMatch(/^The model could not be stored/)
        })

        it('… and everything else as before', async () => {
            answers('partial')
            await load()
            expect(errors()[0]).toMatch(/huggingface\.co/)
        })
    })

    it('half a better recognition can be loaded to its end or taken away', async () => {
        env.axios.delete = vi.fn(async () => ({ data: {} }))
        const { check } = await open({ betterStatus: 'partial' })
        const buttons = () => [...check('better').querySelectorAll('button')]
        expect(buttons().map(button => button.textContent.trim())).toEqual(['Load missing files', 'Remove from the server'])
        buttons()[1].click()
        await flush()
        expect(env.axios.delete).toHaveBeenCalledTimes(1)
        expect(buttons().map(button => button.textContent.trim())).toEqual(['Load now (376 MB)'])
    })

    it('offers the better recognition with size and licence, loads it, and takes it away again', async () => {
        env.axios.delete = vi.fn(async () => ({ data: {} }))
        const { root, check } = await open({ betterStatus: 'not_downloaded' })
        const row = () => check('better')
        expect(row().dataset.state).toBe('hint')
        expect(row().textContent).toMatch(/strong graphics card.*376 MB on this server, and every browser loads that once.*Apache License 2\.0.*Load now \(376 MB\)/)
        row().querySelector('button').click()
        await flush()
        const ID = { params: { id: 'onnx-community/cohere-transcribe-2.0-nano-ONNX' } }
        expect(env.axios.post).toHaveBeenCalledWith('/apps/scribe/api/models/download', null, ID)
        expect(row().dataset.state).toBe('ok')
        expect(row().textContent).toContain('Everybody can now switch it on in their personal settings')
        expect(root.querySelectorAll('[data-check=model][data-state=ok]')).toHaveLength(1)
        row().querySelector('button').click()
        await flush()
        expect(env.axios.delete).toHaveBeenCalledWith('/apps/scribe/api/models', ID)
        expect(row().dataset.state).toBe('hint')
    })

    it('says on a new server what works already, and what Whisper is good for, without an alarm', async () => {
        const { root, check, radio } = await open({ provider: null, modelStatus: 'not_downloaded' })
        expect(check('browser').dataset.state).toBe('ok')
        expect(check('browser').textContent).toMatch(/Chrome on a computer can record with the microphone right away.*Firefox can do that from version 160 on, but not in its long-term version/)
        expect(check('model').dataset.state).toBe('hint')
        expect(check('model').textContent).toMatch(/Not loaded yet. It lets browsers without speech recognition of their own record.*Load now/)
        expect(root.querySelector('[data-state=problem]:not([data-check=https])')).toBeNull()
        // Nobody has chosen: that is what counts then
        expect(radio('webspeech').checked).toBe(true)
        expect(env.axios.put).not.toHaveBeenCalled()
    })

    it('says so if the preferred Whisper is missing', async () => {
        const { check } = await open({ provider: 'transformers', modelStatus: 'not_downloaded' })
        expect(check('model').textContent).toContain('You prefer Whisper, but it is not loaded.')
    })

    it('saves and checks a server', async () => {
        const { radio, check, enterServer } = await open()
        expect(radio('whisperlivekit').disabled).toBe(true)
        await enterServer('ws://host/asr')
        expect(env.axios.put).toHaveBeenCalledWith('/apps/scribe/admin/settings', { serverUrl: 'ws://host/asr' })
        expect(check('server').dataset.state).toBe('ok')
        expect(radio('whisperlivekit').disabled).toBe(false)
    })

    it('stops preferring a server that was removed', async () => {
        const { enterServer } = await open({ provider: 'whisperlivekit', serverUrl: 'ws://host/asr' })
        await enterServer('')
        expect(env.axios.put).toHaveBeenCalledWith('/apps/scribe/admin/settings', { serverUrl: '', provider: 'webspeech' })
    })

    it('keeps the old server if the new address is refused', async () => {
        env.axios.put = vi.fn(async () => { throw Object.assign(new Error(), { response: { status: 400 } }) })
        const { root, check, enterServer } = await open({ serverUrl: 'ws://host/asr' })
        await enterServer('http://falsch')
        expect(root.textContent).toContain('This address does not work')
        expect(check('server')).not.toBeNull()
    })

    it('saves the name users know, and shows the one from the theming', async () => {
        const { root } = await open({ platformName: '', themingName: 'ConnectX' })
        expect(root.textContent).toContain('theming settings: ConnectX')
        const form = [...root.querySelectorAll('section')].find(section => section.textContent.includes('Name of this Nextcloud')).querySelector('form')
        const input = form.querySelector('input')
        input.value = ' Mein Portal '
        input.dispatchEvent(new Event('input'))
        await flush()
        form.dispatchEvent(new Event('submit', { cancelable: true }))
        await flush()
        expect(env.axios.put).toHaveBeenCalledWith('/apps/scribe/admin/settings', { platformName: 'Mein Portal' })
    })
})
