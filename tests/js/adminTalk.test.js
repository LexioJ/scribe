import { describe, it, expect, vi } from 'vitest'
import { createApp } from 'vue'

const env = vi.hoisted(() => ({ capabilities: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.capabilities }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const box = tag => ({ render() { return h(tag, this.$slots.default?.()) } })
    return { NcButton: box('button'), NcLoadingIcon: box('i'), NcSettingsSection: box('section') }
})

import AdminTalk from '../../src/components/AdminTalk.vue'

function open(talk) {
    env.capabilities = talk ? { spreed: { version: talk.version, config: { signaling: { mode: talk.mode }, call: { 'live-transcription': talk.captions, 'end-to-end-encryption': talk.isEncrypted } } } } : {}
    const root = document.createElement('div')
    createApp(AdminTalk).mount(root)
    return Object.fromEntries([...root.querySelectorAll('[data-check]')].map(item => [item.dataset.check, `${item.dataset.state}: ${item.querySelector('p').textContent}`]))
}

describe('Talk on the admin page', () => {
    it('is complete with backend and captions', () => {
        const checks = open({ version: '25.0.10', mode: 'external', captions: true })
        expect(checks.talk).toBe('ok: Version 25.0.10')
        expect(checks.backend).toMatch(/^ok/)
        expect(checks.captions).toMatch(/^ok: .*Talk names the speaker/)
    })

    it('works without them, but recommends them', () => {
        const checks = open({ version: '25.0.10', mode: 'internal', captions: false })
        expect(checks.backend).toMatch(/^hint: .*small groups/)
        expect(checks.captions).toMatch(/^hint: .*in the browser/)
    })

    it('says where the text comes from if calls are encrypted', () => {
        const checks = open({ version: '25.0.10', mode: 'external', captions: true, isEncrypted: true })
        expect(checks.backend).toMatch(/^ok/)
        expect(checks.captions).toMatch(/^hint: .*end-to-end encrypted.*in the browser of the moderator/)
    })

    it.each([[null, 'not enabled'], [{ version: '24.0.3' }, 'needs version 25']])('needs a current Talk (%o)', (talk, expected) => {
        const checks = open(talk)
        expect(Object.keys(checks)).toEqual(['talk'])
        expect(checks.talk).toContain(expected)
    })
})
