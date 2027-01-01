import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: {} }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
const auth = vi.hoisted(() => ({ uid: 'anna' }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => auth }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: vi.fn() }))
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useTranscriptionEngine.js', async (original) => ({
    ...await original(),
    useTranscriptionEngine: () => fake.engine,
}))
const model = vi.hoisted(() => ({ isCached: true }))
vi.mock('../../src/utils/modelCache.js', () => ({ canCacheModels: () => true, isModelCached: async () => model.isCached, findModel: async () => 'ready' }))
const obstacle = vi.hoisted(() => ({ find: async () => null, loadsFirst: async () => false }))
vi.mock('../../src/utils/engineObstacle.js', () => ({ findObstacle: (...args) => obstacle.find(...args), loadsFirst: () => obstacle.loadsFirst() }))
vi.mock('../../src/composables/useAudioCapture.js', () => ({ useAudioCapture: () => fake.capture }))

import { createFakeTiptap } from './fakeTiptap.js'
import { addNote } from '../../src/utils/notesDocument.js'
import { startAudioUpload } from '../../src/composables/useAudioUpload.js'
import { runTextTask } from '../../src/composables/useAiTask.js'
import { useSession } from '../../src/composables/useSession.js'
import { Cancelled } from '../../src/utils/engineProblem.js'
import { momentOf } from '../../src/utils/moment.js'
import { readNotes } from '../../src/utils/notesDocument.js'
import { appendSection, listSections } from '../../src/utils/transcriptDocument.js'

let saves = 0
let onSave = () => {}
let app, session, documents, handlers, files, isNeeded, asked
const doc = () => documents.at(-1)
const lines = () => readNotes(doc()).map(({ person, text }) => `${person && `${person}: `}${text}`)
const pass = ms => vi.advanceTimersByTimeAsync(ms)
const at = (seconds) => { fake.capture.elapsedSeconds.value = seconds }
/** A finished sentence of Chrome's recognition, and the silence after it */
async function say(text, seconds = fake.capture.elapsedSeconds.value) {
    at(seconds)
    handlers.onSegments(fake.segments = [...fake.segments, { text, start: seconds, end: seconds, speaker: null }])
    await pass(3100)
}
const task = (person, text, time = 1) => ({ kind: 'task', person, text, at: time })
const contents = {} // what an existing file holds

function mount(options = {}) {
    files = {
        create: vi.fn(async title => ({ fileId: 7, title, path: '/x.md' })), remove: vi.fn(async () => {}),
        whenUnlocked: change => change(), look: async () => ({ path: '/x.md', content: doc().getText() }), discard: vi.fn(async () => {}), rename: vi.fn(async (file, title) => ({ title })),
    }
    app = createApp({ setup() { session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files, hasAi: true, isNeeded: () => isNeeded, ...options }); return () => null } })
    app.mount(document.createElement('div'))
}
const start = (options = {}) => session.start({ purpose: 'meeting', source: 'microphone', keep: 'text', language: 'de', container: document.createElement('div'), ...options })

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00') })
    const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), get length() { return values.size }, key: i => [...values.keys()][i] } }
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    documents = []
    auth.uid = 'anna'
    asked = []
    isNeeded = false
    for (const id of Object.keys(contents)) delete contents[id]
    runTextTask.mockImplementation((prompt, { signal }) => new Promise((resolve, reject) => {
        asked.push({ prompt, signal, answer: resolve })
        signal.addEventListener('abort', () => reject(signal.reason))
    }))
    fake.segments = []
    fake.engine = {
        connectionState: ref('connected'), hasStopped: ref(false), connectStep: ref('idle'), activeProvider: ref('webspeech'), transcriptionLag: ref(0),
        begin: vi.fn(),
        getProviderInfo: () => ({ supportsDiarization: fake.engine.activeProvider.value === 'whisperlivekit' }),
        connect: async (options) => { handlers = options }, finish: async () => true, disconnect() {}, pause() {}, resume() {}, sendAudio() {},
    }
    fake.capture = {
        isRecording: ref(false), micLevel: ref(0), screenLevel: ref(0), elapsedSeconds: ref(0), exactSeconds() { return this.elapsedSeconds.value }, formattedTime: ref('00:00'),
        startCapture: async () => { fake.capture.isRecording.value = true }, stopCapture: () => { fake.capture.isRecording.value = false; at(0) },
        discardPrepared() {}, pauseCapture() {}, resumeCapture() {}, getStream: () => null, changeFormat: async () => {},
    }
    window.OCA = { Text: { createEditor: async ({ el, fileId, onLoaded }) => {
        const tiptap = contents[fileId] ??= createFakeTiptap()
        documents.push(tiptap)
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        tiptap.view.dom = el.firstChild
        setTimeout(onLoaded, 0)
        return { save: async () => { saves++; onSave() }, destroy() { el.innerHTML = '' } }
    } } }
    vi.stubGlobal('AudioContext', class {})
    mount()
})
afterEach(() => {
    app.unmount()
    delete window.OCA
    vi.useRealTimers()
    vi.unstubAllGlobals()
})
const settle = async (promise) => { let isDone = false; promise.then(() => { isDone = true }); for (let i = 0; !isDone && i < 100; i++) await pass(50); expect(isDone).toBe(true) }

describe('during the recording', () => {
    it('what is written down stands in the document, above what was said', async () => {
        await settle(start())
        expect(session.hasNotes.value).toBe(true)
        await say('Wir treffen uns im Stadtpark.', 2)
        await session.notes.add({ kind: 'decision', text: 'Fest im Stadtpark', person: '', at: 2 })
        await say('Und dann reden wir über das Zelt.', 20)
        expect(doc().getText()).toMatch(/Overview\s+Decisions\s+Fest im Stadtpark \(00:00:02\)\s+Transcript\s+@Anna.*Stadtpark/s)
        expect(lines()).toEqual(['Fest im Stadtpark'])
        expect(doc().transactions.at(-1).meta.addToHistory).toBe(false)
        doc().type('Transcript', 'Word for word')
        expect(session.getText()).toContain('Word for word')
        expect(session.getText({ isForMinutes: true })).toMatch(/Fest im Stadtpark \(00:00:02\)\s+Transcript\s+@Anna/)
    })

    it('a click right after a sentence proposes it, although it is not in the document yet', async () => {
        await settle(start())
        await say('Guten Morgen, schön dass alle da sind.', 2)
        at(30)
        handlers.onBuffer({ text: 'Paul, kannst du bitte die Bühne reservieren?' })
        await pass(600)
        session.addSpeaker({ name: 'Paul' })
        expect(session.notes.latest('task')).toMatchObject({ text: expect.stringContaining('Bühne'), person: 'Paul', at: 30 })
    })

    it('nobody is proposed as long as everything stands below the own name', async () => {
        await settle(start())
        await say('Ich hole bis Mittwoch drei Angebote für das Zelt ein.', 2)
        expect(session.notes.latest('task')).toMatchObject({ person: '', at: 2 })
    })

    it('goes on in a pause, whose time does not count', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        session.pause()
        await pass(600_000)
        await session.notes.add({ kind: 'decision', text: 'Fest im Stadtpark', person: '', at: session.notes.latest('decision').at })
        expect(readNotes(doc())[0].at).toBe(2)
    })

    it('what somebody changes in the text itself counts, and is seen here', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        await session.notes.add({ kind: 'decision', text: 'Fest im Stadtpark', person: '', at: 2 })
        doc().type('Fest im', 'Sommerfest im')
        await pass(1000)
        expect(session.notes.notes.value.map(({ text }) => text)).toEqual(['Sommerfest im Stadtpark'])
    })

    it('there is none for a dictation, for reading along, or without a text', async () => {
        await settle(start({ purpose: 'dictation' }))
        expect(session.hasNotes.value).toBe(false)
        await settle(session.stop())
        await settle(start({ purpose: 'captions' }))
        expect(session.hasNotes.value).toBe(false)
        await settle(session.stop())
        await settle(start({ keep: 'audio' }))
        expect(session.hasNotes.value).toBe(false)
    })

    it('a server delivers words in pieces, and with breaks: no half word is proposed', async () => {
        fake.engine.activeProvider.value = 'whisperlivekit'
        await settle(start())
        session.addSpeaker({ name: 'Eva' })
        at(5)
        handlers.onBuffer({ text: 'Dann beschließen wir das Fest im Stadtp' })
        await pass(800)
        expect(session.notes.latest('decision').text).not.toContain('Stadtp')
        await pass(2000) // nothing has come after it
        expect(session.notes.latest('decision').text).toContain('Stadtp')
    })

    it('nothing is proposed while the server does not answer: the last sentence is about something else', async () => {
        fake.engine.activeProvider.value = 'whisperlivekit'
        await settle(start())
        await session.addSpeaker({ name: 'Eva' })
        fake.engine.connectionState.value = 'reconnecting'
        await pass(5000)
        expect(session.notes.isLate.value).toBe(true)
        fake.engine.connectionState.value = 'connected'
        await pass(1100)
        expect(session.notes.isLate.value).toBe(false)
    })
})

describe('not a word was recognized', () => {
    const upload = () => { app.unmount(); startAudioUpload.mockReturnValue({ stop() {}, pause() {}, resume() {}, cancel() {}, hasEndedEarly: () => false, duration: () => 60, finish: async () => true }); mount({ improves: true }) }
    afterEach(() => { startAudioUpload.mockReset() })
    const run = async (options, work = () => {}) => { await settle(start(options)); await work(); await settle(session.stop()); return session.hasNoWords.value }
    it.each([['text'], ['text-audio']])('and text was wanted (%s): the page can say so at once', async (keep) => { expect(await run({ keep })).toBe(true) })
    it('also with a service, because there is no transcript it could write into', async () => { upload(); expect([await run(), session.file.value]).toEqual([true, null]) })
    it('but something was written down: without a service that is all, with one the sound is looked through first', async () => {
        const write = () => session.notes.add({ kind: 'decision', text: 'Fest im Stadtpark', person: '', at: 2 })
        expect(await run({}, write)).toBe(true)
        upload()
        expect(await run({}, write)).toBe(false)
    })
    it('not above what somebody has typed', async () => { expect(await run({ purpose: 'dictation' }, () => doc().commands.setContent(`${doc().getHTML()}<p>Selbst getippt.</p>`))).toBe(false) })
    it('it knows whether there was a voice, also before a pause: then the microphone is not the reason', async () => {
        const speak = async () => { for (let i = 0; i < 8; i++) { fake.capture.micLevel.value = i % 2 ? 0.05 : 0.3; await pass(150) } fake.capture.micLevel.value = 0 }
        expect([await run({}, async () => { await speak(); session.pause(); await pass(1000); session.resume(); await pass(1000) }), session.hasHeardVoice.value]).toEqual([true, true])
        expect([await run(), session.hasHeardVoice.value]).toEqual([true, false])
    })
    it.each([['only the sound was wanted', { keep: 'audio' }], ['somebody has only read along', { purpose: 'captions' }]])('%s: then it is no surprise', async (name, options) => { expect(await run(options)).toBe(false) })
    it('somebody was heard, or speech recognition has failed', async () => {
        expect(await run({}, () => say('Guten Morgen.', 2))).toBe(false)
        fake.engine.finish = async () => false
        expect([await run(), session.isTextIncomplete.value]).toEqual([false, true])
    })
    it('the next recording begins without it', async () => {
        await run()
        await settle(start())
        expect(session.hasNoWords.value).toBe(false)
    })
})

describe('speech recognition is gone before the first word, and the page has promised the text for after the end', () => {
    let uploads, isTaken
    beforeEach(() => {
        app.unmount()
        uploads = []
        isTaken = true
        startAudioUpload.mockImplementation(() => { const own = { stop() {}, pause() {}, resume() {}, cancel: vi.fn(), hasEndedEarly: () => false, duration: () => 60, finish: vi.fn(async () => isTaken) }; uploads.push(own); return own })
        mount({ improves: true })
    })
    afterEach(() => { startAudioUpload.mockReset() })
    /** With “Keep: text” this sound is all there is */
    const isKept = () => {
        const [{ finish, cancel }] = uploads.slice(-1)
        expect([files.remove.mock.calls.length, files.discard.mock.calls.length, cancel.mock.calls.length, finish.mock.calls.length]).toEqual([0, 0, 0, 1])
        expect([session.file.value?.fileId, session.isTextIncomplete.value, session.hasLostText.value]).toEqual([7, true, false])
        return finish.mock.calls[0]
    }
    const breaks = {
        'it has stopped': () => { fake.engine.hasStopped.value = true; fake.engine.finish = async () => false },
        'the server is gone at the end': () => { fake.engine.activeProvider.value = 'whisperlivekit'; fake.engine.connectionState.value = 'reconnecting'; fake.engine.finish = async () => false },
        'its last answer never comes': () => { fake.engine.finish = async () => { throw new Error('gone') } },
    }
    describe.each(Object.entries(breaks))('%s', (name, stopsWorking) => {
        it.each(['meeting', 'dictation'])('%s: the sound goes to the service, and the transcript stays for its text', async (purpose) => {
            await settle(start({ purpose }))
            stopsWorking()
            await pass(60_000)
            await settle(session.stop())
            const [details, options] = isKept()
            expect(details).toMatchObject({ fileId: 7, live: [], isEdited: false, tail: 0, hasHeadings: purpose === 'meeting' })
            // Nothing else is left of the recording
            expect(options).toEqual({ isAllThereIs: true })
        })
        it('there is no file yet, because the server was slow', async () => {
            files.create = vi.fn(() => new Promise(() => {}))
            files.keep = vi.fn(async file => ({ ...file, fileId: 7, title: 'x', path: '/x.md' }))
            session.start({ purpose: 'meeting', source: 'microphone', keep: 'text', language: 'de', container: document.createElement('div') })
            await pass(2000)
            stopsWorking()
            const stopped = session.stop()
            await pass(120_000)
            await stopped
            isKept()
        })
    })
    it('a dictation goes on: what stands there already is never replaced, the new text becomes a second file', async () => {
        await settle(start({ purpose: 'dictation' }))
        await say('Der erste Teil steht schon da.', 2)
        await settle(session.stop())
        await settle(start({ purpose: 'dictation', goesOn: true }))
        breaks['it has stopped']()
        await settle(session.stop())
        expect(isKept()[0]).toMatchObject({ live: [], isEdited: true, tail: 0 })
        expect(doc().getText()).toContain('Der erste Teil steht schon da.')
    })
    it('the sound does not reach the service: the page knows it, and nobody waits for a text', async () => {
        isTaken = false
        await settle(start())
        breaks['it has stopped']()
        await settle(session.stop())
        expect(session.hasLostText.value).toBe(true)
        // An empty transcript helps nobody
        expect([files.remove.mock.calls.length, session.file.value]).toEqual([1, null])
        await settle(start())
        expect(session.hasLostText.value).toBe(false)
    })
    it('… but the file stays if something was written down, and so does a dictation that should have gone on', async () => {
        isTaken = false
        await settle(start())
        await session.notes.add({ kind: 'decision', text: 'Fest im Stadtpark', person: '', at: 2 })
        breaks['it has stopped']()
        await settle(session.stop())
        expect([session.hasLostText.value, files.remove.mock.calls.length, session.file.value.fileId]).toEqual([true, 0, 7])
        isTaken = true
        fake.engine.hasStopped.value = false
        fake.engine.finish = async () => true
        await settle(session.close())
        await settle(start({ purpose: 'dictation' }))
        await say('Der erste Teil steht schon da.', 2)
        await settle(session.stop())
        isTaken = false
        await settle(start({ purpose: 'dictation', goesOn: true }))
        breaks['it has stopped']()
        await settle(session.stop())
        expect([session.hasLostText.value, files.remove.mock.calls.length, session.file.value.fileId]).toEqual([true, 0, 7])
    })
    it('without a service nothing was promised, and an empty file helps nobody', async () => {
        app.unmount()
        mount()
        await settle(start())
        breaks['it has stopped']()
        await settle(session.stop())
        expect([files.remove.mock.calls.length, session.file.value]).toEqual([1, null])
    })
    it('silence, and it has listened all the time: as before', async () => {
        await settle(start())
        await settle(session.stop())
        expect([files.remove.mock.calls.length, uploads[0].cancel.mock.calls.length, uploads[0].finish.mock.calls.length]).toEqual([1, 1, 0])
    })
    it('somebody was heard: nobody waits longer than before', async () => {
        await settle(start())
        await say('Guten Morgen.', 2)
        breaks['it has stopped']()
        await settle(session.stop())
        expect(isKept()[1]).toEqual({ isAllThereIs: false })
    })
})

describe('somebody does not want to wait for the speech recognition any longer', () => {
    it('is back at the start, without a problem and without a file', async () => {
        fake.engine.connect = async () => { throw new Cancelled() }
        await settle(start())
        expect(session.state.value).toBe('idle')
        expect(session.problem.value).toBeNull()
        expect(files.create).not.toHaveBeenCalled()
    })
    it('or at the dictation that should have gone on, with its text', async () => {
        await settle(start({ purpose: 'dictation' }))
        await say('Der erste Teil steht schon da.', 2)
        await settle(session.stop())
        fake.engine.connect = async () => { throw new Cancelled() }
        await settle(start({ purpose: 'dictation', goesOn: true }))
        expect(session.state.value).toBe('done')
        expect(session.problem.value).toBeNull()
        expect(session.file.value.fileId).toBe(7)
        expect(doc().getText()).toContain('Der erste Teil steht schon da.')
    })
})

describe('what the server gets to know for the more accurate text', () => {
    let details
    beforeEach(() => {
        app.unmount()
        startAudioUpload.mockReturnValue({ stop() {}, pause() {}, resume() {}, cancel() {}, hasEndedEarly: () => false, duration: () => 60, finish: async (all) => { details = all } })
        mount({ improves: true })
    })
    afterEach(() => { startAudioUpload.mockReset() })
    const note = { kind: 'decision', text: 'Fest im Stadtpark', person: '', at: 2 }

    it('entries are no edit: the text is replaced, and no second file comes', async () => {
        await settle(start())
        await session.notes.add({ ...note, text: 'Vor dem ersten Wort' })
        await say('Wir treffen uns im Stadtpark.', 2)
        await session.notes.add(note)
        await settle(session.stop())
        expect(details).toMatchObject({ isEdited: false, hasHeadings: true, live: [{ text: 'Wir treffen uns im Stadtpark.' }] })
    })
    it('also if nothing was recognized at all', async () => {
        await settle(start())
        await session.notes.add(note)
        await settle(session.stop())
        expect(details.isEdited).toBe(false)
    })
    it('a corrected word still is one, and so is a line of one\'s own', async () => {
        await settle(start())
        await session.notes.add(note)
        await say('Wir treffen uns im Stadtpark.', 2)
        doc().type('treffen uns', 'feiern')
        await settle(session.stop())
        expect(details.isEdited).toBe(true)
    })
    const kinds = () => details.turns.map(({ name, kind }) => `${name} ${kind}`).filter((turn, i, all) => turn !== all[i - 1])
    it('whoever is only added has not begun to speak: the server gets to know what was clicked', async () => {
        await settle(start())
        await say('Guten Morgen zusammen.', 2)
        const ben = session.addSpeaker({ name: 'Ben' })
        session.selectSpeaker(ben.id, { isClick: false })
        const eva = session.addSpeaker({ name: 'Eva' })
        session.selectSpeaker(eva.id, { isClick: false })
        at(5)
        session.selectSpeaker(session.speakers.value[0].id)
        await settle(session.stop())
        expect(kinds()).toEqual(['@Anna added', 'Ben added', 'Eva added', '@Anna clicked'])
    })
    it('a click on somebody who has just been added counts as well', async () => {
        await settle(start())
        const ben = session.addSpeaker({ name: 'Ben' })
        session.selectSpeaker(ben.id, { isClick: false })
        at(5)
        session.selectSpeaker(ben.id)
        expect(session.selectedSpeakerId.value).toBe(ben.id)
        await say('Das mache ich.', 6)
        await settle(session.stop())
        expect(kinds()).toEqual(['@Anna added', 'Ben added', 'Ben clicked'])
    })
    it('a section given to somebody by hand says so', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        const [section] = session.getSections()
        expect(session.namePerson(section.key, { name: 'Ben', userId: null }, section)).toBeTruthy()
        await settle(session.stop())
        expect(details.turns.findLast(({ from }) => from <= 2)).toMatchObject({ name: 'Ben', kind: 'given' })
    })
    it('whoever reads along has not said what others say', async () => {
        await settle(start({ purpose: 'captions' }))
        expect(session.speakers.value).toMatchObject([{ name: 'Person 1', assignedUser: null }])
    })
    describe('the line below the title has the start of the recording', () => {
        const moment = () => (contents[7]?.getText() ?? files.keep.mock.calls.at(-1)[1]).match(/Scribe - (.*)/)[1]
        beforeEach(() => { files.keep = vi.fn(async file => ({ ...file, fileId: 7 })) })
        it('also if a text that was read along gets its document only at the end', async () => {
            await settle(start({ purpose: 'captions' }))
            const startedAt = new Date()
            await say('Wir treffen uns im Stadtpark.', 2)
            await pass(60_000)
            const keeping = session.keepCaptions()
            await settle(session.stop())
            await keeping
            expect(moment()).toContain(`${startedAt.toLocaleString()} – `)
            expect(moment()).not.toContain(`${startedAt.toLocaleString()} – ${startedAt.toLocaleTimeString()}`)
        })
        it.each(['captions', 'meeting'])('also if the file comes late, or never, and the text is written without a document (%s)', async (purpose) => {
            let refuse
            files.create = vi.fn(() => new Promise((resolve, reject) => { refuse = () => reject(new Error('507')) }))
            const starting = start({ purpose })
            await pass(500)
            const startedAt = new Date(Date.now() - 500)
            await say('Wir treffen uns im Stadtpark.', 2)
            await pass(60_000)
            const keeping = purpose === 'captions' ? session.keepCaptions().catch(() => {}) : null
            const stopping = session.stop()
            refuse()
            await settle(stopping)
            await Promise.all([starting, keeping])
            expect(moment()).toContain(`${startedAt.toLocaleString()} – `)
        })
        it('also if creating the file has taken half a minute', async () => {
            files.create = vi.fn(async (title) => { await new Promise(resolve => setTimeout(resolve, 30_000)); return { fileId: 7, title, path: '/x.md' } })
            const startedAt = new Date()
            const starting = start()
            await pass(35_000)
            await starting
            await say('Wir treffen uns im Stadtpark.', 32)
            await settle(session.stop())
            expect(moment()).toContain(`${startedAt.toLocaleString()} – `)
        })
    })
    it('a task given to somebody by hand does not change who has spoken', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        await session.notes.add(task('Paul', 'Stadt anrufen'))
        await settle(session.stop())
        expect(details.turns.map(({ name }) => name)).toEqual(['@Anna'])
    })
})

describe('names that come later', () => {
    it('a voice gets its name during the recording: its tasks as well', async () => {
        fake.engine.activeProvider.value = 'whisperlivekit'
        await settle(start())
        session.addSpeaker({ name: 'Eva' })
        const { id } = session.speakers.value[0]
        await session.notes.add(task('Eva', 'Stadt anrufen'))
        session.renameSpeaker(id, 'Eva Klein')
        expect(lines()).toEqual(['Eva Klein: Stadt anrufen'])
    })

    it('after the end, with a way back', async () => {
        await settle(start())
        await say('Wer ruft die Stadt an?', 2)
        await session.notes.add(task('Anna', 'Stadt anrufen'))
        await settle(session.stop())
        const [{ key }] = session.getSections()
        const before = doc().state.doc
        doc().commands.undo = () => { doc().state.doc = before; return true }
        const takeBack = session.namePerson(key, { name: 'Paul', userId: null })
        expect(lines()).toEqual(['Paul: Stadt anrufen'])
        expect(session.notes.notes.value[0].person).toBe('Paul')
        expect(takeBack()).toBe(true)
        expect(lines()).toEqual(['Anna: Stadt anrufen'])
        expect(session.notes.notes.value[0].person).toBe('Anna')
    })
})

describe('after the end', () => {
    const long = 'Darüber haben wir lange gesprochen, und es gab viele Meinungen zum Fest. '.repeat(4)
    it('everything stays, and the AI reads what was said last', async () => {
        await settle(start())
        session.notes.setAi(true)
        await say(`${long}Wir beschließen, das Fest findet im Stadtpark statt.`, 2)
        await settle(session.stop())
        expect(asked).toHaveLength(1)
        expect(asked[0].prompt).toContain('Stadtpark')
        asked[0].answer('### 1 Decisions\nDas Fest findet im Stadtpark statt [00:00:02]')
        await pass(100)
        expect(session.notes.suggestions.value).toHaveLength(1)
        await session.notes.accept(session.notes.suggestions.value[0])
        expect(lines()).toEqual(['Das Fest findet im Stadtpark statt'])
        await session.notes.add({ kind: 'point', text: 'Es gibt Kuchen', person: '', at: null })
        expect(lines()).toHaveLength(2)
    })

    it('whoever opens another transcript meanwhile gets no suggestions about this one there, but finds the rest later', async () => {
        contents[8] = createFakeTiptap()
        contents[8].commands.setContent('<h1>Alt</h1><hr>')
        appendSection(contents[8], { text: 'Das war etwas anderes.', startTime: 0, endTime: 5 }, 'Eva')
        await settle(start())
        session.notes.setAi(true)
        await say(`${long}Wir beschließen, das Fest findet im Stadtpark statt.`, 2)
        await settle(session.stop())
        await settle(session.open({ fileId: 8, title: 'Alt' }, document.createElement('div')))
        expect(asked[0].signal.aborted).toBe(true)
        asked[0].answer('### 1 Decisions\nDas Fest findet im Stadtpark statt [00:00:02]')
        await pass(100)
        expect(session.hasNotes.value).toBe(true)
        expect(session.notes.suggestions.value).toEqual([])
        await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
        expect(session.notes.hasRest.value).toBe(true)
        session.readRest()
        asked[1].answer('### 1 Decisions\nDas Fest findet im Stadtpark statt [00:00:02]')
        await pass(100)
        expect(session.notes.suggestions.value).toHaveLength(1)
    })

    it('open suggestions are there again after the page was loaded anew', async () => {
        await settle(start())
        session.notes.setAi(true)
        await say(`${long}Wir beschließen, das Fest findet im Stadtpark statt.`, 2)
        await settle(session.stop())
        asked[0].answer('### 1 Decisions\nDas Fest findet im Stadtpark statt [00:00:02]')
        await pass(100)
        app.unmount()
        mount()
        await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
        expect(session.notes.suggestions.value.map(({ text }) => text)).toEqual(['Das Fest findet im Stadtpark statt'])
    })

    it('a dictation has no overview, also if it has a heading and tasks', async () => {
        contents[9] = createFakeTiptap()
        contents[9].commands.setContent('<h1>Einkauf</h1><h2>Heute</h2><p>Ich muss noch:</p>')
        await settle(session.open({ fileId: 9, title: 'Einkauf' }, document.createElement('div')))
        expect([session.hasNotes.value, session.isDictation.value]).toEqual([false, true])
    })

    it('whoever may only read the file can change nothing here either', async () => {
        contents[8] = createFakeTiptap()
        contents[8].commands.setContent('<h1>Alt</h1><hr>')
        appendSection(contents[8], { text: 'Das war etwas anderes.', startTime: 0, endTime: 5 }, 'Eva')
        contents[8].isEditable = false
        await settle(session.open({ fileId: 8, title: 'Alt' }, document.createElement('div')))
        expect([session.hasNotes.value, session.isReadonly.value]).toEqual([true, true])
    })

    it('nothing was said, but something was written down: the file stays, and is no dictation later', async () => {
        await settle(start())
        await session.notes.add({ kind: 'decision', text: 'Fest im Stadtpark', person: '', at: 0 })
        await settle(session.stop())
        expect(files.remove).not.toHaveBeenCalled()
        await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
        expect([session.hasNotes.value, session.isDictation.value]).toEqual([true, false])
    })

    it('… or somebody is still typing something', async () => {
        await settle(start())
        isNeeded = true
        await settle(session.stop())
        expect(files.remove).not.toHaveBeenCalled()
        expect(session.hasNotes.value).toBe(true)
    })

    it('without both, there is no file and no overview', async () => {
        await settle(start())
        await settle(session.stop())
        expect(files.remove).toHaveBeenCalled()
        expect(session.hasNotes.value).toBe(false)
    })

    it('what is written down now is stored at once: whoever closes the page does not lose it', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
        await pass(2000)
        saves = 0
        await pass(5000)
        expect(saves).toBe(0) // looking at it changes nothing
        await session.notes.add({ kind: 'point', text: 'Es gibt Kuchen', person: '', at: null })
        await pass(100)
        expect(saves).toBe(1)
    })

    it('what somebody else writes down is stored by their browser: two of them at once, and Text refuses everything from then on', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        const tiptap = contents[7]
        const handlers = []
        let isByOthers = false
        tiptap.state.plugins = [{ key: 'y-sync$' }]
        tiptap.on = (event, handler) => handlers.push(handler)
        const { dispatch } = tiptap.view
        tiptap.view.dispatch = (tr) => {
            const before = tiptap.state.doc
            dispatch(tr)
            const getMeta = () => ({ isChangeOrigin: isByOthers })
            handlers.forEach(handler => handler({ editor: tiptap, transaction: { docChanged: tr.docChanged, before, doc: tr.doc, getMeta } }))
        }
        await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
        await session.notes.add({ kind: 'point', text: 'Es gibt Kuchen', person: '', at: null })
        await pass(2000)
        saves = 0
        isByOthers = true
        addNote(tiptap, { kind: 'point', text: 'Es gibt Saft', person: '', at: null })
        await pass(3000)
        expect([saves, session.notes.notes.value.map(({ text }) => text)]).toEqual([0, ['Es gibt Kuchen', 'Es gibt Saft']])
        isByOthers = false
        await session.notes.add({ kind: 'point', text: 'Es gibt Tee', person: '', at: null })
        await pass(100)
        expect(saves).toBe(1)
    })

    describe('Text refuses to store the document, because the file is another one than it knows', () => {
        let service
        let look
        afterEach(() => { files.look = look; onSave = () => {} })
        beforeEach(async () => {
            await settle(start())
            await say('Wir treffen uns im Stadtpark.', 2)
            await settle(session.stop())
            await settle(session.close())
            const handlers = []
            service = { bus: { on: (event, handler) => handlers.push(handler) }, refuse: () => handlers.forEach(handler => handler({ type: 3, data: { outsideChange: 'x' } })), save: vi.fn(async () => service.refuse()), forceSave: vi.fn(async () => {}) }
            look = files.look
            files.look = vi.fn()
            onSave = service.refuse
            const editorOf = () => ({ editor: contents[7], saveService: service, document: { lastSavedVersionTime: 100 }, dirty: false })
            window.OCA = { ...window.OCA, Text: { ...window.OCA?.Text, editorComponents: { [Symbol.iterator]: function* () { yield editorOf() } } } }
        })

        it('the file has not everything when it is opened: if Text refuses to store it, that is said, and somebody can decide', async () => {
            files.look.mockResolvedValue({ path: 'x.md', etag: 'a', mtime: 500, content: 'Etwas ganz anderes' })
            await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
            await pass(15_000)
            expect([session.isTextUnsaved.value, session.isChangedElsewhere.value, service.forceSave.mock.calls.length]).toEqual([true, true, 0])
            // Somebody decides that this text counts
            service.forceSave.mockImplementation(async () => { onSave = () => {}; files.look.mockResolvedValue({ path: 'x.md', etag: 'b', mtime: 500, content: contents[7].getText() }) })
            await settle(session.keepThisText())
            await pass(5000)
            expect([session.isTextUnsaved.value, session.isChangedElsewhere.value, service.forceSave.mock.calls.length]).toEqual([false, false, 1])
        })

        it('it has an older state: this page puts it right, and nobody has to do anything', async () => {
            const whole = contents[7].getText()
            files.look.mockResolvedValue({ path: 'x.md', etag: 'a', mtime: 100, content: whole.replace('Stadtpark', 'Sta') })
            service.forceSave.mockImplementation(async () => { onSave = () => {}; files.look.mockResolvedValue({ path: 'x.md', etag: 'b', mtime: 100, content: whole }) })
            await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
            await pass(15_000)
            expect([session.isTextUnsaved.value, session.isChangedElsewhere.value, service.forceSave.mock.calls.length]).toEqual([false, false, 1])
        })

        it('nothing is asked if the file has everything', async () => {
            files.look.mockResolvedValue({ path: 'x.md', etag: 'a', mtime: 100, content: contents[7].getText() })
            await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
            await pass(15_000)
            expect(service.save).not.toHaveBeenCalled()
        })
    })

    it('so are the topics, and what is taken back', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
        await pass(2000)
        saves = 0
        expect(session.changeTopic('rename', { pos: 0, own: 'Nowhere' }, 'Fest')).toBeNull()
        const { state, commands } = doc()
        const before = state.doc
        commands.undo = () => { state.doc = before; return true }
        const takeBack = session.changeTopic('begin', session.getSections()[0], 'Fest')
        await pass(100)
        expect([saves, session.getTopics().map(({ title }) => title)]).toEqual([1, ['Fest']])
        expect(takeBack()).toBe(true)
        await pass(100)
        expect([saves, session.getTopics()]).toEqual([2, []])
    })

    it.each([['everywhere', false], ['only there', true]])('and a name given to a voice, %s, and what is taken back', async (_, isOnlyThere) => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
        await pass(2000)
        saves = 0
        const { state, commands } = doc()
        const before = state.doc
        commands.undo = () => { state.doc = before; return true }
        const [section] = session.getSections()
        expect(session.namePerson('name:Nobody', { name: 'Clara', userId: null })).toBeNull()
        await pass(100)
        expect(saves).toBe(0)
        const takeBack = session.namePerson(section.key, { name: 'Clara', userId: null }, isOnlyThere ? section : null)
        await pass(100)
        expect([saves, session.getSections()[0].name]).toEqual([1, 'Clara'])
        expect(takeBack()).toBe(true)
        await pass(100)
        expect([saves, session.getSections()[0].name]).toEqual([2, section.name])
    })

    it('a new title changes nothing', async () => {
        await settle(start())
        await say('Wir treffen uns im Stadtpark.', 2)
        await session.notes.add({ kind: 'decision', text: 'Fest im Stadtpark', person: '', at: 2 })
        await settle(session.stop())
        await settle(session.rename('Sommerfest'))
        await pass(1100)
        expect(session.notes.notes.value).toHaveLength(1)
        await session.notes.add({ kind: 'point', text: 'Es gibt Kuchen', person: '', at: null })
        expect(lines()).toHaveLength(2)
    })
})

describe('if speech recognition stops in the middle, the page knows what there will be all the same', () => {
    it.each([['text', false, null], ['text-audio', false, 'sound'], ['text', true, 'text'], ['text-audio', true, 'text']])('keep: %s, more accurate text: %s → %s', async (keep, improves, expected) => {
        app.unmount()
        startAudioUpload.mockReturnValue({ stop() {}, pause() {}, resume() {}, cancel() {}, hasEndedEarly: () => false, duration: () => 60, finish: async () => {} })
        mount({ improves })
        await settle(start({ keep }))
        expect(session.goesOnWith.value).toBe(expected)
        startAudioUpload.mockReset()
    })
})

describe('if the video call was wanted as well, and only the microphone works', () => {
    it.each([[true, /^Scribe - .* · Only the microphone was recorded, not the video call$/], [undefined, /^Scribe - [^·]*$/]])('it stands below the title (%s)', async (lacksCall, line) => {
        await settle(start({ lacksCall }))
        expect(session.lacksCall.value).toBe(lacksCall === true)
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        expect(doc().getText().split('\n').find(text => text.startsWith('Scribe - '))).toMatch(line)
        // Nothing else has changed: one section, and nobody has edited anything
        expect(listSections(doc())).toMatchObject([{ name: 'Anna', text: 'Wir treffen uns im Stadtpark.' }])
    })
    it.each(['meeting', 'dictation'])('it is no edit, so the more accurate text takes its place (%s)', async (purpose) => {
        app.unmount()
        let details
        startAudioUpload.mockReturnValue({ stop() {}, pause() {}, resume() {}, cancel() {}, hasEndedEarly: () => false, duration: () => 60, finish: async (all) => { details = all } })
        mount({ improves: true })
        await settle(start({ purpose, lacksCall: true }))
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        startAudioUpload.mockReset()
        expect(details.isEdited).toBe(false)
    })
})

describe('only the sound of a tab or the computer', () => {
    beforeEach(() => { fake.capture.prepareDisplay = async () => {} })

    it('is not the voice of the user, whose microphone is off', async () => {
        await settle(start({ source: 'tab' }))
        expect(session.speakers.value).toMatchObject([{ name: 'Person 1', assignedUser: null }])
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        expect(listSections(doc())).toMatchObject([{ name: 'Person 1', userId: null }])
    })
    it('the recognizer of the browser gets the sound as soon as it is there, and only then', async () => {
        const order = []
        const { startCapture } = fake.capture
        fake.capture.startCapture = async (...args) => { order.push('sound'); return startCapture?.(...args) }
        fake.engine.begin = () => { order.push('begin') }
        await settle(start({ source: 'both' }))
        expect(order).toEqual(['sound', 'begin'])
        fake.capture.startCapture = startCapture
    })
    describe('if nothing can recognize it', () => {
        beforeEach(() => { fake.capture.prepareDisplay = vi.fn(async () => {}) })
        afterEach(() => { obstacle.find = async () => null })

        it.each(['tab', 'both'])('says so before the browser asks what to share (%s)', async (source) => {
            obstacle.find = async () => 'no-model'
            await settle(start({ source }))
            expect(fake.capture.prepareDisplay).not.toHaveBeenCalled()
            expect(session.state.value).toBe('failed')
            expect(session.problem.value).toBe('no-model')
        })
        it('still records the sound alone', async () => {
            obstacle.find = async () => 'no-model'
            await settle(start({ source: 'tab', keep: 'audio' }))
            expect(fake.capture.prepareDisplay).toHaveBeenCalled()
        })
        it('does not wait for a slow server: the browser only asks shortly after a click', async () => {
            obstacle.find = () => new Promise(() => {})
            const started = start({ source: 'tab' })
            await pass(1600)
            expect(fake.capture.prepareDisplay).toHaveBeenCalled()
            await settle(started)
        })
    })
    it.each([
        [true, 'opens', false, ['share', 'connect']],
        // Loading the pack has used up the click, but the browser opens the dialog all the same: nobody has to press anything again
        [false, 'opens', false, ['connect', 'share']],
        [false, 'wants a click', false, ['connect', 'share', 'click', 'share']],
        [false, 'opens', true, ['connect', 'click', 'share']],
    ])('is shared before the engine gets ready, unless something has to be fetched first (there: %s, dialog: %s, page out of sight: %s)', async (isCached, dialog, isHidden, expected) => {
        const steps = []
        obstacle.loadsFirst = async () => !isCached
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(isHidden)
        const { connect } = fake.engine
        fake.engine.connect = async (options) => { steps.push('connect'); if (await options.needsClick()) steps.push('click'); return connect(options) }
        fake.capture.prepareDisplay = async () => {
            steps.push('share')
            if (dialog === 'wants a click' && !steps.includes('click')) throw Object.assign(new Error('no'), { name: 'InvalidStateError' })
        }
        await settle(start({ source: 'tab' }))
        obstacle.loadsFirst = async () => false
        hidden.mockRestore()
        expect(steps).toEqual(expected)
        expect(session.state.value).toBe('recording')
    })
    it.each([[false, 'NotAllowedError', 'share'], [true, 'NotAllowedError', 'share'], [false, 'AbortError', 'share-failed'], [true, 'AbortError', 'share-failed']])('whoever does not share anything then reads that, and the engine is let go (something to load: %s, %s)', async (loads, name, problem) => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        model.isCached = false
        obstacle.loadsFirst = async () => loads
        const { connect } = fake.engine
        fake.engine.connect = async (options) => { expect(await options.needsClick()).toBe(false); return connect(options) }
        fake.engine.disconnect = vi.fn()
        fake.capture.prepareDisplay = async () => { throw Object.assign(new Error('no'), { name }) }
        await settle(start({ source: 'tab' }))
        obstacle.loadsFirst = async () => false
        expect(session.problem.value).toBe(problem)
        expect(fake.engine.disconnect).toHaveBeenCalled()
        expect(fake.capture.isRecording.value).toBe(false)
    })
    it.each(['microphone', 'both'])('with the source "%s" it stays the user', async (source) => {
        await settle(start({ source }))
        expect(session.speakers.value).toMatchObject([{ name: 'Anna', assignedUser: { id: 'anna' } }])
    })
    it('tells the server no name, so that it can tell the voices apart', async () => {
        app.unmount()
        let details
        startAudioUpload.mockReturnValue({ stop() {}, pause() {}, resume() {}, cancel() {}, hasEndedEarly: () => false, duration: () => 60, finish: async (all) => { details = all } })
        mount({ improves: true })
        await settle(start({ source: 'tab' }))
        await say('Wir treffen uns im Stadtpark.', 2)
        await settle(session.stop())
        startAudioUpload.mockReset()
        expect(details.turns).toEqual([{ from: 0, name: 'Person 1', kind: 'added' }])
        expect(details.accounts).toEqual({})
    })
    it('a name for this voice goes into its tasks as well', async () => {
        await settle(start({ source: 'tab' }))
        await say('Ich bestelle das Zelt.', 2)
        await session.notes.add(task('Person 1', 'Zelt bestellen', 2))
        session.renameSpeaker(session.speakers.value[0].id, 'Eva')
        expect(lines()).toEqual(['Eva: Zelt bestellen'])
        await say('Bis morgen.', 9)
        expect(listSections(doc()).every(({ name }) => name === 'Eva')).toBe(true)
    })
    it.each([['monitor', 'screen'], ['window', 'window'], ['browser', 'share']])('what is shared without sound has a message of its own: %s', async (silentSurface, problem) => {
        fake.capture.prepareDisplay = async () => { throw Object.assign(new Error('Shared without sound'), { silentSurface }) }
        await settle(start({ source: 'tab' }))
        expect([session.state.value, session.problem.value]).toEqual(['failed', problem])
    })
})

it('whoever uses the same browser afterwards has not said yes to the AI, and does not see its suggestions', async () => {
    const words = n => `Satz ${n}: ${'Das Gehalt von Frau Huber wird im Jänner neu verhandelt. '.repeat(3)}`
    const record = async () => {
        await settle(start())
        for (let i = 1; i <= 12; i++) await say(words(i), i * 40)
        await pass(6 * 60_000)
    }
    await settle(start())
    session.notes.setAi(true)
    await settle(session.stop())
    fake.segments = []
    await record()
    expect(asked).toHaveLength(1) // she has said yes before
    asked[0].answer('### 1 Decisions\nDas Gehalt wird neu verhandelt [00:00:40]')
    await pass(100)
    expect(session.notes.suggestions.value).toHaveLength(1)
    await settle(session.stop())
    app.unmount()

    // Nobody has signed out: the session has ended, or another service looks after that
    asked = []
    fake.segments = []
    auth.uid = 'ben'
    mount({ user: { uid: 'ben', displayName: 'Ben' } })
    await settle(session.open({ fileId: 7, title: 'x' }, document.createElement('div')))
    expect(session.notes.suggestions.value).toEqual([])
    for (const id of Object.keys(contents)) delete contents[id]
    await record()
    await settle(session.stop())
    await pass(1000)
    expect([session.notes.aiState.value, asked.length]).toEqual(['off', 0])
})

// The AI passes on what was said, and Scribe makes a date of it: that of the week in which somebody said it.
describe('what the AI finds in a transcript counts its days from the day of the recording', () => {
    /** Today is Monday, December 28 */
    async function find(recorded, answer, line = `Scribe - ${momentOf(new Date(recorded))}`) {
        const old = contents[8] = createFakeTiptap()
        old.commands.setContent(`<h1>Summer party</h1><p>${line}</p><hr>`)
        appendSection(old, { text: 'We need three quotes for the tent.', startTime: 0, endTime: 9 }, 'Anna')
        appendSection(old, { text: 'I will get the three quotes for the tent by Wednesday, and we talk about them next week.', startTime: 10, endTime: 19 }, 'Paul')
        await settle(session.open({ fileId: 8, title: 'Summer party' }, document.createElement('div')))
        session.readRest()
        asked[0].answer(answer)
        await pass(0)
        return session.notes.suggestions.value.map(({ text }) => text)
    }
    const TASK = '### 2 Tasks\nPaul: Get three quotes for the tent (by Wednesday) [00:00:10]'

    it('today, that is this week', async () => {
        expect(await find('2026-12-28T09:00:00', TASK)).toEqual([expect.stringContaining('Dec 30, 2026')])
    })
    it('six weeks ago, it was the Wednesday of that week', async () => {
        expect(await find('2026-11-17T09:00:00', TASK)).toEqual([expect.stringContaining('Nov 18, 2026')])
    })
    it('and “next week” was the one after it', async () => {
        expect(await find('2026-11-17T09:00:00', '### 3 Key points\nThe quotes for the tent are discussed next week [00:00:10]')).toEqual([expect.stringContaining('week of Nov 23')])
    })
    it('also if the recording ended before midnight and the AI reads the rest after it', async () => {
        vi.setSystemTime(new Date('2026-12-31T00:10:00')) // Thursday
        expect(await find('2026-12-30T22:30:00', TASK.replace('Wednesday', 'tomorrow'))).toEqual([expect.stringContaining('Dec 31, 2026')])
    })
    it('with the end and a remark behind it, and in the language of somebody else', async () => {
        expect(await find('', TASK, 'Scribe - 17.11.2026, 09:00:00 – 10:02:11 · Only the microphone')).toEqual([expect.stringContaining('Nov 18, 2026')])
    })
    it('if the document does not tell the day, the words stay as they were said', async () => {
        expect(await find('', TASK, 'Our summer party')).toEqual(['Get three quotes for the tent (by Wednesday)'])
    })
    it('… and so does “next week”', async () => {
        expect(await find('', '### 3 Key points\nThe quotes for the tent are discussed next week [00:00:10]', 'Our summer party')).toEqual(['The quotes for the tent are discussed next week'])
    })
})

describe('the AI looks through a finished transcript', () => {
    const TASK = '### 1 Decisions\n-\n\n### 2 Tasks\nPaul: Get three quotes for the tent on Saturday [00:00:10]\n\n### 3 Key points\n-\n\n### 4 Open questions\nWho pays for the tent? [00:00:20]'
    function fill(fileId) {
        const old = contents[fileId] = createFakeTiptap()
        old.commands.setContent(`<h1>Summer party</h1><p>Scribe - ${momentOf(new Date('2026-11-17T09:00:00'))}</p><hr>`)
        appendSection(old, { text: 'We need three quotes for the tent.', startTime: 0, endTime: 9 }, 'Anna')
        appendSection(old, { text: 'I will get the three quotes for the tent on Saturday.', startTime: 10, endTime: 19 }, 'Paul')
        appendSection(old, { text: 'And who pays for the tent?', startTime: 20, endTime: 29 }, 'Anna')
        return old
    }
    const open = fileId => settle(session.open({ fileId, title: 'Summer party' }, document.createElement('div')))
    const found = () => session.notes.suggestions.value.map(({ person, text }) => `${person && `${person}: `}${text}`)

    it('only when somebody has asked for it, and each day has its date', async () => {
        fill(8)
        await open(8)
        await pass(20 * 60_000)
        expect([asked.length, session.look.runs.get(8)]).toEqual([0, undefined])
        session.lookThrough()
        expect(asked.length).toBe(1)
        asked[0].answer(TASK)
        await pass(0)
        expect(found()).toEqual(['Paul: Get three quotes for the tent on Saturday (Nov 21)', 'Who pays for the tent?'])
        expect(session.look.runs.get(8)).toMatchObject({ state: 'done', count: 2 })
        // Not a yes for later recordings
        expect([session.notes.aiState.value, localStorage.length]).toEqual(['off', 0])
    })
    it('what stands there already, or was dismissed, does not come back', async () => {
        const old = fill(8)
        await open(8)
        session.lookThrough()
        // Meanwhile somebody else has written it down
        session.notes.add({ kind: 'question', person: '', text: 'Who pays for the tent?', at: 20 })
        await pass(1100)
        asked[0].answer(TASK)
        await pass(0)
        expect(found()).toHaveLength(1)
        session.notes.dismiss(session.notes.suggestions.value[0])
        await pass(0)
        session.lookThrough()
        asked[1].answer(TASK)
        await pass(0)
        expect([found(), session.look.runs.get(8).count, readNotes(old).length]).toEqual([[], 0, 1])
    })
    it('a second try takes the place of what the first one has found, except for what somebody has settled', async () => {
        fill(8)
        await open(8)
        const add = answer => session.notes.addFound(answer)
        const { ids } = await add({ answers: ['### 1 Decisions\nThe tent is ordered from Miller [00:00:00]\nThe tent gets three walls [00:00:10]\n\n### 2 Tasks\nPaul: Get three quotes for the tent [00:00:10]'] })
        expect(ids).toHaveLength(3)
        const quotes = session.notes.suggestions.value.find(({ kind }) => kind === 'task').id
        await session.notes.dismiss(session.notes.suggestions.value.find(({ text }) => text.includes('walls')))
        const { count } = await add({ answers: [TASK], replaced: ids })
        expect([found(), count]).toEqual([['Paul: Get three quotes for the tent on Saturday (Nov 21)', 'Who pays for the tent?'], 1])
        expect(session.notes.suggestions.value.find(({ kind }) => kind === 'task').id).toBe(quotes)
    })
    it('goes on while another transcript is open, and what it has found waits there', async () => {
        const onLooked = vi.fn()
        app.unmount()
        mount({ onLooked })
        fill(8)
        fill(9)
        await open(8)
        session.lookThrough()
        await open(9)
        asked[0].answer(TASK)
        await pass(0)
        expect([asked[0].signal.aborted, found()]).toEqual([false, []])
        expect(onLooked).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Summer party', state: 'ready', count: null }))
        await open(8)
        expect(found()).toHaveLength(2)
    })
    it('a voice gets its name meanwhile', async () => {
        fill(8)
        await open(8)
        session.lookThrough()
        session.namePerson('name:Paul', { name: 'Paul Novak', userId: null })
        await pass(1100)
        asked[0].answer(TASK)
        await pass(0)
        expect(found()[0]).toMatch(/^Paul Novak: Get three quotes/)
    })
    it('whoever may only read gets nothing, because nothing could be accepted', async () => {
        fill(8).isEditable = false
        await open(8)
        expect(session.isReadonly.value).toBe(true)
    })
})

describe('somebody was added by mistake', () => {
    const names = () => session.speakers.value.map(({ name }) => name)
    const add = (name, isClick = false) => { const { id } = session.addSpeaker({ name }); if (!session.detectsSpeakers.value) session.selectSpeaker(id, { isClick }); return id }

    it('they go, and everything belongs to whoever was chosen before', async () => {
        start()
        await pass(100)
        const [{ id: anna }] = session.speakers.value
        const id = add('Ben')
        const takeBack = session.removeSpeaker(id)
        expect([names(), session.selectedSpeakerId.value]).toEqual([['Anna'], anna])
        await say('Wir fangen an.', 5)
        expect(session.spokenSegments.value.at(-1).speaker).toBe(anna)
        // Undo brings them back, but nobody has said that they are speaking now
        expect(takeBack()).toBe(true)
        expect([names(), session.selectedSpeakerId.value]).toEqual([['Anna', 'Ben'], anna])
        await say('Wir gehen weiter.', 9)
        expect(session.spokenSegments.value.at(-1).speaker).toBe(anna)
    })
    it('whoever has said something stays, also if it is not finished yet', async () => {
        start()
        await pass(100)
        const id = add('Ben')
        at(3)
        handlers.onBuffer({ text: 'ich habe' })
        expect(session.removeSpeaker(id)).toBeNull()
        await say('ich habe eine Frage.', 5)
        expect([session.removeSpeaker(id), names()]).toEqual([null, ['Anna', 'Ben']])
    })
    it('with Whisper, a click on them means that their words are on the way', async () => {
        fake.engine.activeProvider.value = 'transformers'
        start()
        await pass(100)
        const [clicked, added] = [add('Ben', true), add('Eva')]
        expect([session.removeSpeaker(clicked), typeof session.removeSpeaker(added)]).toEqual([null, 'function'])
        // … and what comes late never makes them appear again
        handlers.onSegments([{ text: 'Zu spät.', start: 0, end: 0.1, speaker: null }])
        await pass(3100)
        expect(names()).toEqual(['Anna', 'Ben'])
    })
    it('undo leaves whoever was chosen meanwhile', async () => {
        start()
        await pass(100)
        const eva = add('Eva')
        const takeBack = session.removeSpeaker(add('Ben'))
        at(2)
        session.selectSpeaker(session.speakers.value[0].id)
        at(4)
        session.selectSpeaker(eva)
        expect([takeBack(), names(), session.selectedSpeakerId.value]).toEqual([true, ['Anna', 'Eva', 'Ben'], eva])
    })
    it.each(['webspeech', 'transformers'])('a click on them means that their words may be on the way (%s)', async (provider) => {
        fake.engine.activeProvider.value = provider
        start()
        await pass(100)
        const id = add('Ben', true)
        at(1)
        expect(session.removeSpeaker(id)).toBeNull()
        await say('Ich bin Ben.', 1.2)
        expect(session.spokenSegments.value.at(-1).speaker).toBe(id)
        // … also after somebody else was chosen
        const eva = add('Eva', true)
        session.selectSpeaker(session.speakers.value[0].id)
        expect(session.removeSpeaker(eva)).toBeNull()
    })
    it('if recognition has stopped, only the sound knows who has spoken, so whoever was chosen then stays', async () => {
        start()
        await pass(100)
        const ben = add('Ben')
        at(3)
        fake.engine.hasStopped.value = true
        at(300)
        const eva = add('Eva')
        expect([session.removeSpeaker(eva), session.removeSpeaker(ben)]).toEqual([null, null])
        // Something else has taken over: what was said before is still only in the sound
        fake.engine.hasStopped.value = false
        expect([session.removeSpeaker(ben), typeof session.removeSpeaker(add('Paul'))]).toEqual([null, 'function'])
    })
    it('the last one stays', async () => {
        start()
        await pass(100)
        expect(session.removeSpeaker(session.speakers.value[0].id)).toBeNull()
    })
    it('if a server tells the voices apart, only whoever was entered beforehand goes', async () => {
        fake.engine.activeProvider.value = 'whisperlivekit'
        start()
        await pass(100)
        const expected = add('Ben')
        const given = add('Eva')
        session.speakers.value.find(({ id }) => id === given).hasText = true
        expect([session.removeSpeaker(given), typeof session.removeSpeaker(expected), names()]).toEqual([null, 'function', ['Eva']])
    })
    it('it is too late to bring somebody back after the end', async () => {
        start()
        await pass(100)
        const takeBack = session.removeSpeaker(add('Ben'))
        const stopping = session.stop()
        await pass(40_000)
        await stopping
        expect(takeBack()).toBe(false)
    })
    it('nor does a typed name of somebody who is there: it chooses them, but they can still be removed', async () => {
        start()
        await pass(100)
        const ben = add('Ben')
        session.selectSpeaker(session.speakers.value[0].id)
        session.selectSpeaker(ben, { isClick: false })
        expect(typeof session.removeSpeaker(ben)).toBe('function')
    })
    it('undo does not make a second one of somebody who was added anew meanwhile', async () => {
        start()
        await pass(100)
        const takeBack = session.removeSpeaker(add('Ben'))
        const again = add('Ben')
        expect([takeBack(), names(), session.selectedSpeakerId.value]).toEqual([true, ['Anna', 'Ben'], again])
    })
    it('it can say before why somebody stays, also if all of their text was given to somebody else: it is the voice that stands there', async () => {
        start()
        await pass(100)
        const [{ id: anna }] = session.speakers.value
        expect(session.whyStays(anna)).toBe('only')
        const ben = add('Ben')
        expect([session.whyStays(anna), session.whyStays(ben)]).toEqual([null, null])
        await say('Ich bin Eva.', 5)
        expect([session.whyStays(ben), session.removeSpeaker(ben)]).toEqual(['text', null])
    })
    it('if somebody else has their place by now, both are there', async () => {
        start()
        await pass(100)
        const takeBack = session.removeSpeaker(add('Ben'))
        add('Eva')
        expect([takeBack(), names()]).toEqual([true, ['Anna', 'Eva', 'Ben']])
    })
})
