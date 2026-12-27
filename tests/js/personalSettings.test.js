import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createApp, nextTick } from 'vue'

const env = vi.hoisted(() => ({ state: {}, speech: 'unavailable', put: null }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.state }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showSuccess: vi.fn(), getFilePickerBuilder: vi.fn() }))
vi.mock('@nextcloud/dialogs/style.css', () => ({}))
vi.mock('@nextcloud/axios', () => ({ default: { put: (...args) => env.put(...args) } }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path) => path }))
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
        NcSelect: { props: ['modelValue'], render() { return h('output', this.modelValue?.label) } },
        NcSettingsSection: box('section'),
        NcTextField: box('label'),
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
vi.mock('../../src/utils/webSpeech.js', () => ({
    checkWebSpeechAvailability: async () => env.speech,
    installWebSpeechLanguage: vi.fn(),
    mapToBcp47: (lang) => lang,
}))

import PersonalSettings from '../../src/components/PersonalSettings.vue'

const flush = async () => { for (let i = 0; i < 5; i++) await nextTick() }
async function open(state = {}) {
    env.state = { language: 'de', defaultFolder: 'Scribe', provider: 'webspeech', ...state }
    const root = document.createElement('div')
    createApp(PersonalSettings).mount(root)
    await flush()
    return { root, radio: (value) => root.querySelector(`input[value="${value}"]`) }
}

beforeEach(() => {
    env.speech = 'unavailable'
    env.put = vi.fn(async () => ({}))
})

describe('personal settings', () => {
    it('says which speech recognition is in use', async () => {
        expect((await open()).root.textContent).toContain('currently use Whisper')
        env.speech = 'available'
        expect((await open()).root.textContent).toContain('speech recognition built into this browser.')
        expect((await open({ provider: 'whisperlivekit', hasServer: true })).root.textContent).toContain('currently use your organization\'s server')
    })

    it('offers the server only if there is one', async () => {
        expect((await open()).radio('server').disabled).toBe(true)
        expect((await open({ hasServer: true })).radio('server').disabled).toBe(false)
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
