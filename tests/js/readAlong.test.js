import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path, generateOcsUrl: path => path }))
vi.mock('@nextcloud/axios', () => ({ default: { get: async () => ({ data: {} }), post: async () => ({}) } }))
vi.mock('@nextcloud/vue', () => ({
    NcButton: defineComponent({ render() { return h('button', this.$slots.default?.()) } }),
    NcDialog: defineComponent({ props: ['name'], render() { return h('div', { role: 'dialog' }, [h('h2', this.name), this.$slots.default?.(), this.$slots.actions?.()]) } }),
}))
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: () => fake.upload() }))
vi.mock('../../src/composables/useTranscriptionEngine.js', async original => ({ ...await original(), useTranscriptionEngine: () => fake.engine }))
vi.mock('../../src/composables/useAudioCapture.js', () => ({ useAudioCapture: () => fake.capture }))

import ConsentModal from '../../src/components/ConsentModal.vue'
import StartView from '../../src/components/StartView.vue'
import { useSession } from '../../src/composables/useSession.js'
import { readStartChoice, soundToKeep } from '../../src/utils/startChoice.js'
import { createFakeTiptap } from './fakeTiptap.js'

/** Reading along: whoever is speaking has agreed that no sound is stored, and the text only if somebody keeps it */
let app
beforeEach(() => {
    const values = new Map()
    vi.stubGlobal('localStorage', { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) })
})
afterEach(() => { app?.unmount(); app = null; vi.useRealTimers(); vi.unstubAllGlobals(); delete window.OCA })

it.each([['captions', ['text', 'text', 'text']], ['dictation', ['text', 'text-audio', 'text-audio']], ['meeting', ['text', 'text-audio', 'audio']]])('%s keeps of text, text with sound, and sound only: %j', (purpose, kept) => {
    expect(['text', 'text-audio', 'audio'].map(keep => soundToKeep(purpose, keep))).toEqual(kept)
})

it.each(['text-audio', 'audio'])('the start page asks for no sound, and remembers "%s" for the next meeting', async (keep) => {
    const starts = []
    const root = document.createElement('div')
    app = createApp({ render: () => h(StartView, { onStart: options => starts.push(options) }) })
    app.mount(root)
    const select = [...root.querySelectorAll('select')].find(({ options }) => [...options].some(({ value }) => value === 'text-audio'))
    select.value = keep
    select.dispatchEvent(new Event('change'))
    await nextTick()
    const [meeting, , captions] = root.querySelectorAll('.card')
    expect(captions.textContent).toContain('Nothing is saved until you choose “Keep text”.')
    captions.click()
    expect(starts.at(-1)).toMatchObject({ purpose: 'captions', keep: 'text' })
    expect(readStartChoice().keep).toBe(keep)
    meeting.click()
    expect(starts.at(-1)).toMatchObject({ purpose: 'meeting', keep })
})

describe('the question before the start', () => {
    const ask = (purpose, more = {}) => {
        const answers = []
        const root = document.createElement('div')
        app = createApp({ render: () => h(ConsentModal, { show: true, purpose, ...more, onConfirm: () => answers.push('confirm'), onCancel: () => answers.push('cancel') }) })
        app.mount(root)
        return { answers, text: root.textContent, buttons: [...root.querySelectorAll('button')] }
    }

    it('in a hall nobody can ask everyone: it is about whoever is speaking, and says what is stored', () => {
        const { answers, text, buttons } = ask('captions')
        expect(text).not.toMatch(/everyone present|Everyone agrees/)
        expect(text).toContain('Tell whoever is speaking before you start')
        // Both are true, see "a recording" below
        expect(text).toContain('It does not store the sound, and the text only if you choose “Keep text”.')
        buttons.forEach(button => button.click())
        expect(answers).toEqual(['cancel', 'confirm'])
    })

    it('for a meeting it stays as it was', () => {
        const { text } = ask('meeting', { keepsSound: true })
        expect(text).toContain('Please confirm that everyone present knows about the recording and agrees to it.')
        expect(text).toContain('Then Scribe deletes its copy.')
        expect(text).toContain('Everyone agrees, start')
        expect(text).not.toContain('Tell whoever is speaking')
    })
})

describe('a recording', () => {
    let session, handlers, files
    const pass = ms => vi.advanceTimersByTimeAsync(ms)
    const start = async (purpose, keep) => {
        session.start({ purpose, source: 'microphone', keep, language: 'en', container: document.createElement('div') })
        await pass(500)
        expect(session.state.value).toBe('recording')
        handlers.onSegments([{ text: 'Welcome to the lecture.', start: 0, end: 1, speaker: null }])
        await pass(3500)
    }
    const stop = async () => { session.stop(); await pass(70_000); expect(session.state.value).toBe('done') }
    beforeEach(() => {
        vi.useFakeTimers()
        fake.upload = vi.fn(() => ({ stop() {}, finish: async () => true, cancel() {}, pause() {}, resume() {} }))
        fake.engine = {
            connect: async (own) => { handlers = own }, finish: async () => true, disconnect() {}, pause() {}, resume() {}, sendAudio() {},
            activeProvider: ref('webspeech'), connectionState: ref('connected'), hasStopped: ref(false), connectStep: ref('ready'), transcriptionLag: ref(0), getProviderInfo: () => ({ supportsDiarization: false }),
        }
        fake.capture = {
            startCapture: vi.fn(async () => { fake.capture.isRecording.value = true }), prepareDisplay: async () => {}, discardPrepared() {}, pauseCapture() {}, resumeCapture() {}, changeFormat() {},
            // Even if there was some sound
            stopCapture: () => { fake.capture.isRecording.value = false; return new Blob(['sound']) },
            isRecording: ref(false), micLevel: ref(0), screenLevel: ref(0), elapsedSeconds: ref(5), exactSeconds: () => 5, formattedTime: ref('00:05'),
        }
        const tiptap = createFakeTiptap()
        window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => { el.innerHTML = '<div class="ProseMirror"></div>'; el.firstChild.editor = tiptap; setTimeout(onLoaded); return { save: async () => {}, destroy() {}, insertAtCursor() {} } } } }
        const file = { fileId: 7, title: 'Lecture', path: '/Scribe/Lecture.md', name: 'Lecture.md' }
        files = { create: vi.fn(async () => file), linkSound: vi.fn(async () => {}), lookForSounds: async () => ({ sounds: [], hasNone: true }), createAudio: vi.fn(async () => ({ fileId: 8, name: 'Lecture.webm' })), keep: async () => file, rename: async () => file, remove: async () => {}, discard: async () => {}, release: async () => {} }
        app = createApp({ setup() { session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files, improves: true }); return () => null } })
        app.mount(document.createElement('div'))
    })

    it.each(['text-audio', 'audio'])('to read along neither records nor stores any sound, whoever asks for "%s"', async (keep) => {
        await start('captions', keep)
        expect(fake.capture.startCapture.mock.calls[0][2]).toBe('transcribe')
        expect(session.spokenSegments.value.map(({ text }) => text)).toEqual(['Welcome to the lecture.'])
        await stop()
        expect([files.createAudio.mock.calls.length, files.create.mock.calls.length, fake.upload.mock.calls.length]).toEqual([0, 0, 0])
        expect([session.audioFile.value, session.audioFailed.value]).toEqual([null, false])
    })
    it('… and "Keep text", pressed late, keeps the text only', async () => {
        await start('captions', 'text-audio')
        session.keepCaptions()
        await pass(1000)
        expect(files.create).toHaveBeenCalledOnce()
        await stop()
        expect([files.createAudio.mock.calls.length, fake.upload.mock.calls.length]).toEqual([0, 0])
        expect(session.file.value.fileId).toBe(7)
    })
    it('of a meeting right after it has its sound again', async () => {
        await start('captions', 'text-audio')
        await stop()
        await start('meeting', 'text-audio')
        expect(fake.capture.startCapture.mock.calls[1][2]).toBe('both')
        await stop()
        expect(files.createAudio).toHaveBeenCalledOnce()
    })
})
