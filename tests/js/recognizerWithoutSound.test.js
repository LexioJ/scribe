import { it, expect, vi } from 'vitest'
import { ref } from 'vue'

// The recognizer of the browser listens to the microphone of the system, the page to the one chosen in the browser
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ provider: 'webspeech', wsUrl: '', language: 'de' }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('../../src/utils/webSpeech.js', () => ({ hearsTracks: () => true, checkWebSpeechAvailability: async () => 'available', installWebSpeechLanguage: async () => true, mapToBcp47: lang => lang }))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => 'ready' }))
const fake = (error) => ({ connectionState: ref('connected'), segments: ref([]), connect: async () => { if (error) throw new Error(error) }, disconnect() {}, sendAudio() {} })
vi.mock('../../src/composables/engines/WebSpeechAdapter.js', () => ({ useWebSpeechAdapter: () => fake('Web Speech error: audio-capture') }))
vi.mock('../../src/composables/useClientSideTranscription.js', () => ({ useClientSideTranscription: () => fake() }))
import { useTranscriptionEngine } from '../../src/composables/useTranscriptionEngine.js'

it('Whisper takes over if only the recognizer of the browser gets no sound, and a microphone is there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
    // It listens to the standard microphone of the system, the page to the one chosen in the browser
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { enumerateDevices: async () => [{ kind: 'audioinput' }] } })
    const engine = useTranscriptionEngine()
    await engine.connect({}).catch(() => {})
    expect(engine.activeProvider.value).toBe('transformers')
})
