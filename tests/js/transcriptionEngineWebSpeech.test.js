import { describe, it, expect, vi } from 'vitest'

vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({}) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: () => {}, showInfo: () => {} }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { Provider } from '../../src/composables/useTranscriptionEngine.js'

describe('webspeech provider registration', () => {
    it('defines the webspeech provider id (never chromenative)', () => {
        expect(Provider.WEBSPEECH).toBe('webspeech')
        expect(Object.values(Provider)).not.toContain('chromenative')
    })
})
