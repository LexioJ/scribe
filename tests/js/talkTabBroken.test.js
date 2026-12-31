import { expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path, generateOcsUrl: path => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({}) }))
vi.mock('@nextcloud/axios', () => ({ default: { get: async () => ({ data: { transcripts: [], next: null } }) } }))
vi.mock('@nextcloud/vue', () => ({ NcButton: () => null, NcNoteCard: (props, { slots }) => slots.default?.() }))
// Scribe was updated while the page was open: its old files are gone
vi.mock('../../src/TalkApp.vue', () => { throw new Error('404') })

import TalkTab from '../../src/TalkTab.vue'

it('says so if a part of Scribe cannot be loaded', async () => {
    const page = { tab: document.createElement('section'), sync() {}, isTabVisible: () => true }
    const failed = vi.fn()
    const app = createApp(TalkTab, { token: 'abc', page })
    app.config.errorHandler = failed
    const tab = app.mount(page.tab)
    await tab.enterCall({ call: {}, room: {}, onGone() {} })
    await vi.waitFor(() => expect(page.tab.textContent).toContain('Scribe could not be loaded. Please load the page again.'))
    expect(failed).toHaveBeenCalled()
    await tab.finish()
    app.unmount()
})
