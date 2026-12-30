import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createApp, nextTick } from 'vue'

const env = vi.hoisted(() => ({ state: {}, axios: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showSuccess: vi.fn() }))
vi.mock('@nextcloud/dialogs/style.css', () => ({}))
vi.mock('@nextcloud/axios', () => ({ default: env.axios }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path) => path }))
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
