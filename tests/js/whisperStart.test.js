import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ language: 'de' }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => 'ready' }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
import { showError } from '@nextcloud/dialogs'
import { useClientSideTranscription } from '../../src/composables/useClientSideTranscription.js'
import { useTranscriptionEngine } from '../../src/composables/useTranscriptionEngine.js'

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

/** A worker that answers the first message with this */
const workerThat = (answer) => class extends EventTarget {
    constructor() { super(); setTimeout(() => answer === 'breaks' ? this.onerror({ message: 'https://example.org/worker.mjs is gone' }) : this.say({ type: 'ready' })) }
    say(data) { this.dispatchEvent(new MessageEvent('message', { data })) }
    postMessage({ type }) { if (type === 'init') setTimeout(() => this.say({ type: 'error', data: { error: 'Could not load https://huggingface.co/Xenova/whisper-base' } })) }
    terminate() {}
}

it.each(['breaks', 'has no model'])('a Whisper that %s says so at once, and only to whoever has started it: something else may take over', async (answer) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('Worker', workerThat(answer))
    await expect(useClientSideTranscription().connect({})).rejects.toThrow()
    expect(showError).not.toHaveBeenCalled()
})

it('a Whisper that breaks in the middle of a recording, with nothing to take over, does not stay silent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let worker
    vi.stubGlobal('Worker', class extends EventTarget {
        constructor() { super(); worker = this; setTimeout(() => this.say({ type: 'ready' })) }
        say(data) { this.dispatchEvent(new MessageEvent('message', { data })) }
        postMessage({ type }) { if (type === 'init') setTimeout(() => this.say({ type: 'initialized', data: {} })) }
        terminate() {}
    })
    const engine = useTranscriptionEngine()
    // The sound of a tab: the recognizer of the browser cannot hear it, and there is no server
    await engine.connect({ source: 'tab' })
    expect(engine.connectionState.value).toBe('connected')
    worker.onerror({ message: 'out of memory' })
    await new Promise(resolve => setTimeout(resolve, 50))
    // Nothing else tells it: the bar only knows a server that is away ('reconnecting')
    expect(engine.connectionState.value).toBe('failed')
    expect(showError).toHaveBeenCalled()
})
