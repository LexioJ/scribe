import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: {} }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path, generateOcsUrl: path => path }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({
    startAudioUpload: () => ({ stop() {}, finish: async () => true, cancel() {}, hasEndedEarly: () => false, duration: () => 60, pause() {}, resume() {} }),
}))
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useTranscriptionEngine.js', async original => ({ ...await original(), useTranscriptionEngine: () => fake.engine }))
vi.mock('../../src/composables/useAudioCapture.js', () => ({ useAudioCapture: () => fake.capture }))

import { createFakeTextApp } from './fakeTextApp.js'
import { useSession } from '../../src/composables/useSession.js'

/**
 * Text shows both texts beside each other ("The file was overwritten") if the server has replaced a file while the copy in the
 * browser was still marked as not stored. Seen in 4 of 4 short recordings on a real server.
 */
let requestMs = 100
const pass = ms => vi.advanceTimersByTimeAsync(ms)
const answer = value => new Promise(resolve => setTimeout(resolve, requestMs, value))
let app, session, text, contents, segments, handlers

function mount() {
    const files = {
        create: async (titles, content = '') => {
            const [title] = [titles].flat() // the first one that is free, as in useTranscriptFiles()
            const fileId = 7 + contents.size
            contents.set(fileId, content)
            return answer({ fileId, title, path: `Scribe/${title}.md` })
        },
        look: async ({ fileId, path }) => answer({ path, content: contents.get(fileId) }),
        rename: async (file, title) => answer({ title, path: `Scribe/${title}.md` }),
        whenUnlocked: change => change(),
        remove: async ({ fileId }) => { contents.delete(fileId) },
    }
    app = createApp({ setup() { session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files, improves: true }); return () => null } })
    app.mount(document.createElement('div'))
}
const container = () => document.body.appendChild(document.createElement('div'))
async function record(words, options = {}) {
    session.start({ purpose: 'dictation', source: 'microphone', keep: 'text', language: 'de', container: container(), ...options })
    await pass(1000)
    for (const [i, sentence] of words.entries()) {
        fake.capture.elapsedSeconds.value = 5 * (i + 1)
        handlers.onSegments(segments = [...segments, { text: sentence, start: 5 * i, end: 5 * i + 4, speaker: null }])
        await pass(4000)
    }
}
/** … and the last sentence is there only at the end, as it nearly always is */
async function finish(sentence) {
    fake.engine.finish = async () => {
        handlers.onSegments(segments = [...segments, { text: sentence, start: 40, end: 44, speaker: null }])
        return true
    }
    session.stop()
    while (session.state.value !== 'done') await pass(50)
}
const BETTER = '# Diktat\n\n---\n\nDer genauere Text.'
/** What the server does as soon as the browser has closed the document */
const improve = (fileId, content = BETTER) => session.replaceText(async () => {
    await answer()
    const before = contents.get(fileId)
    text.write(fileId, content)
    return { data: { isReplaced: true }, before }
})
async function until(work, ms = 30_000) {
    let result
    work.then((value) => { result = { value } }, (err) => { result = { err } })
    const begun = Date.now()
    while (!result && Date.now() - begun < ms) await pass(50)
    if (!result) throw new Error('It hangs')
    if (result.err) throw result.err
    return { ...result, ms: Date.now() - begun }
}

describe.each(['8.0.0', '9.0.0', '9.0.3'])('no conflict in Text %s', (version) => {
    beforeEach(() => {
        vi.useFakeTimers({ now: new Date('2026-12-29T10:00:00') })
        requestMs = 100
        contents = new Map()
        segments = []
        text = createFakeTextApp(version, contents, { requestMs })
        fake.engine = {
            connect: async (own) => { handlers = own }, disconnect() {}, pause() {}, resume() {}, sendAudio() {}, cancel() {},
            activeProvider: ref('webspeech'), connectionState: ref('connected'), hasStopped: ref(false), connectStep: ref('ready'), transcriptionLag: ref(0),
            getProviderInfo: () => ({ supportsDiarization: false }),
        }
        fake.capture = {
            micLevel: ref(0), screenLevel: ref(0), elapsedSeconds: ref(0), exactSeconds: () => 0, formattedTime: ref(''), isRecording: ref(false),
            startCapture: async () => {}, stopCapture: () => null, discardPrepared() {}, getStream: () => null, pauseCapture() {}, resumeCapture() {}, prepareDisplay: async () => {},
        }
        mount()
    })
    afterEach(() => {
        app.unmount()
        document.body.innerHTML = ''
        vi.useRealTimers()
        delete window.OCA
    })

    it.each([0, 200, 300, 400, 700, 1500, 5000, 12_000, 40_000])('if the better text is ready %i ms after the end', async (ms) => {
        await record(['Guten Morgen.', 'Wir bestellen die Tische.'])
        await finish('Das war alles.')
        const { fileId } = session.file.value
        await pass(ms)
        const { value } = await until(improve(fileId))
        await pass(3000)
        expect(text.conflicts).toEqual([])
        // Everything stood in the file before
        for (const sentence of ['Guten Morgen.', 'Wir bestellen die Tische.', 'Das war alles.']) expect(value.before).toContain(sentence)
        expect([contents.get(fileId), session.getText().includes('Der genauere Text.'), session.isDictation.value]).toEqual([BETTER, true, true])
    })

    it.each([300, 2000, 6000])('with a slow server, %i ms after the end', async (ms) => {
        requestMs = 1000
        text = createFakeTextApp(version, contents, { requestMs })
        await record(['Guten Morgen.', 'Wir bestellen die Tische.'])
        await finish('Das war alles.')
        const { fileId } = session.file.value
        await pass(ms)
        const { value } = await until(improve(fileId))
        await pass(5000)
        expect([text.conflicts, value.before.includes('Das war alles.'), contents.get(fileId)]).toEqual([[], true, BETTER])
    })

    it('after somebody has gone on typing', async () => {
        await record(['Wir bestellen fünf Tische.'])
        await finish('Das war alles.')
        const { fileId } = session.file.value
        await pass(20_000)
        document.querySelector('.ProseMirror').editor.type('fünf', 'sechs')
        await pass(250) // on its way to the server
        const { value } = await until(improve(fileId))
        await pass(3000)
        expect([text.conflicts, value.before.includes('sechs Tische')]).toEqual([[], true])
    })

    it.each([0, 250, 600])('if somebody goes to another transcript %i ms after the end, and the server writes the text', async (ms) => {
        contents.set(99, '# Anderes\n\n---\n\nEtwas.')
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        const entry = { ...session.file.value }
        await pass(ms)
        await until(session.open({ fileId: 99, title: 'Anderes', path: 'Scribe/Anderes.md' }, container()))
        await pass(5000)
        expect(contents.get(entry.fileId)).toContain('Das war alles.')
        text.write(entry.fileId, BETTER)
        await until(session.open(entry, container()))
        await pass(3000)
        expect([text.conflicts, session.getText().includes('Der genauere Text.')]).toEqual([[], true])
    })

    it('if the page is closed two seconds after the end', async () => {
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        const entry = { ...session.file.value }
        await pass(2000)
        text.crash()
        app.unmount()
        text.write(entry.fileId, BETTER)
        mount()
        await until(session.open(entry, container()))
        await pass(3000)
        expect(text.conflicts).toEqual([])
    })

    it.each([0, 250, 600])('of an import that is ready %i ms after it was opened', async (ms) => {
        contents.set(50, '# Sitzung\n\n---')
        await until(session.open({ fileId: 50, title: 'Sitzung', path: 'Scribe/Sitzung.md' }, container()))
        await pass(ms)
        await until(improve(50))
        await pass(3000)
        expect([text.conflicts, contents.get(50)]).toEqual([[], BETTER])
    })

    it.each([0, 250, 600])('with a new title %i ms after the end, and the text right behind it', async (ms) => {
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        const { fileId } = session.file.value
        await pass(ms)
        const renamed = session.rename('Budget')
        await until(improve(fileId))
        await pass(3000)
        expect([await renamed, text.conflicts, contents.get(fileId)]).toEqual([true, [], BETTER])
    })

    it('if a dictation goes on, for the first text and for the second one', async () => {
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        const { fileId } = session.file.value
        await until(improve(fileId))
        segments = []
        await record(['Noch etwas.'], { goesOn: true })
        await finish('Jetzt aber.')
        const { value } = await until(improve(fileId, `${BETTER}\n\nNoch genauer.`))
        await pass(3000)
        expect([text.conflicts, value.before.includes('Jetzt aber.')]).toEqual([[], true])
    })

    it('waits only for some seconds if Text never knows that everything is stored, and loses nothing', async () => {
        text.confirms = false
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        const { fileId } = session.file.value
        await pass(500)
        const { value, ms } = await until(improve(fileId))
        expect(ms).toBeLessThan(8000)
        expect([value.before.includes('Das war alles.'), contents.get(fileId)]).toEqual([true, BETTER])
    })

    describe('a document that Text has never stored: it has no version yet', () => {
        const typed = () => document.querySelector('.ProseMirror').editor.type('alles', 'wirklich alles')
        /** Until the page knows that this user may change it. With a slow server there is no version by then. */
        const show = async () => {
            requestMs = 1500
            text = createFakeTextApp(version, contents, { requestMs })
            // Text writes no empty line at the end, so the file changes
            contents.set(50, '# Sitzung\n\n---\n\nDas war alles.\n')
            await until(session.open({ fileId: 50, title: 'Sitzung', path: 'Scribe/Sitzung.md' }, container()))
            await pass(1050)
        }
        it.each([0, 100, 250])('is not stored before it has one, but completely: changed at once, closed %i ms later', async (ms) => {
            await show()
            typed()
            await pass(ms)
            const { value } = await until(session.close())
            await pass(15_000)
            expect([value, text.problems, contents.get(50).includes('wirklich alles')]).toEqual([true, [], true])
        })
        it('the same right after the better text has come', async () => {
            await record(['Guten Morgen.'])
            await finish('Das war alles.')
            const { fileId } = session.file.value
            await until(improve(fileId, `${BETTER}\n\nDas war alles.\n`))
            typed()
            await until(session.close())
            await pass(15_000)
            expect([text.problems, contents.get(fileId).includes('wirklich alles')]).toEqual([[], true])
        })
        it('with a mark from before, although nothing was changed', async () => {
            await show()
            typed()
            await pass(1000)
            text.crash()
            app.unmount()
            text.write(50, `${contents.get(50)}\n`)
            mount()
            await until(session.open({ fileId: 50, title: 'Sitzung', path: 'Scribe/Sitzung.md' }, container()))
            await until(session.close())
            await pass(15_000)
            expect(text.problems).toEqual([])
        })
        it('if it never gets one, the text stands in the file all the same', async () => {
            await show()
            text.receives = false
            typed()
            const { value, ms } = await until(session.close(), 60_000)
            expect([value, contents.get(50).includes('wirklich alles')]).toEqual([true, true])
            // Text 9.0.3 never asks without a version, so only settle() waits, for a mark that stays
            expect(ms).toBeLessThan(version === '9.0.3' ? 10_000 : 25_000)
            expect(text.problems).toEqual(version === '9.0.3' ? [] : ['500'])
        })
        it('if nothing arrives at all, nothing hangs, and nobody reads that it is saved', async () => {
            await show()
            text.receives = false
            text.refuses = true
            typed()
            const { value } = await until(session.close(), 60_000)
            expect([value, session.isTextUnsaved.value]).toEqual([false, true])
        })
    })

    it('stores no more once everything is certain', async () => {
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        await pass(30_000)
        const { saves } = text
        await pass(120_000)
        expect([text.saves, text.isMarked(session.file.value.fileId)]).toEqual([saves, false])
        expect(saves).toBeLessThan(12)
    })

    it('lets go soon if Text cannot store anything: it stands in the file already, and Text tells every refusal', async () => {
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        const { fileId } = session.file.value
        text.refuses = true
        document.querySelector('.ProseMirror').editor.type('Morgen', 'Abend')
        contents.set(fileId, contents.get(fileId).replace('Morgen', 'Abend'))
        await pass(1000)
        const { saves } = text
        const { value, ms } = await until(session.close())
        expect([value, ms < 2500, text.saves - saves <= 6]).toEqual([true, true, true])
    })

    it('stores nothing if Text knows of a conflict itself, and nobody has to wait', async () => {
        contents.set(50, '# Sitzung\n\n---')
        await until(session.open({ fileId: 50, title: 'Sitzung', path: 'Scribe/Sitzung.md' }, container()))
        await pass(30_000)
        text.collide()
        const { saves } = text
        const { value, ms } = await until(session.close())
        expect([value, ms <= 50]).toEqual([true, true])
        // Only what the closing Text of this test does by itself
        expect(text.saves - saves).toBeLessThanOrEqual(1)
    })

    it('goes by our own document, not by another editor on the page', async () => {
        contents.set(50, '# Sitzung\n\n---')
        await until(session.open({ fileId: 50, title: 'Sitzung', path: 'Scribe/Sitzung.md' }, container()))
        await pass(30_000)
        const elsewhere = container()
        const view = { dom: elsewhere.appendChild(document.createElement('div')) }
        const own = [...window.OCA.Text.editorComponents]
        window.OCA.Text.editorComponents.clear()
        // Closed ones stay in the list for a while, and have no view any more
        const closed = { dirty: true, editor: { get view() { throw new Error('The editor view is not available') } } }
        for (const other of [closed, { dirty: true, editor: { view } }, ...own]) window.OCA.Text.editorComponents.add(other)
        const { saves } = text
        const { ms } = await until(session.close())
        expect([ms <= 50, text.saves]).toEqual([true, saves])
    })

    it('looks after it once, however often something is stored', async () => {
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        text.confirms = false // so it never ends before its time
        document.querySelector('.ProseMirror').editor.type('Morgen', 'Abend')
        for (let i = 0; i < 6; i++) {
            session.saveAgain()
            await pass(500)
        }
        const { saves } = text
        await pass(5000)
        expect(text.saves - saves).toBeLessThanOrEqual(6)
    })

    it('does not go on with it while the dictation goes on', async () => {
        await record(['Guten Morgen.'])
        await finish('Das war alles.')
        text.confirms = false
        segments = []
        session.start({ purpose: 'dictation', source: 'microphone', keep: 'text', language: 'de', container: container(), goesOn: true })
        await pass(1500)
        const { saves } = text
        await pass(8000)
        expect(text.saves - saves).toBeLessThanOrEqual(1) // the one of Text itself
    })
})

it.each([['another list', () => new WeakSet()], ['something else', () => ({ size: 1 })], ['nothing in it', () => [null, {}]]])('a Text that shows its editors in another way holds nobody up: %s', async (name, make) => {
    vi.useFakeTimers()
    contents = new Map([[50, '# Sitzung\n\n---']])
    createFakeTextApp('9.0.0', contents)
    window.OCA.Text.editorComponents = make()
    mount()
    await until(session.open({ fileId: 50, title: 'Sitzung', path: 'Scribe/Sitzung.md' }, container()))
    const { value, ms } = await until(session.close())
    expect([value, ms <= 50]).toEqual([true, true])
    app.unmount()
    vi.useRealTimers()
    delete window.OCA
})

it('a Text that does not show its editors changes nothing', async () => {
    vi.useFakeTimers()
    contents = new Map([[50, '# Sitzung\n\n---']])
    createFakeTextApp('9.0.0', contents)
    delete window.OCA.Text.editorComponents
    mount()
    await until(session.open({ fileId: 50, title: 'Sitzung', path: 'Scribe/Sitzung.md' }, container()))
    const { ms } = await until(session.close())
    expect(ms).toBeLessThanOrEqual(50)
    app.unmount()
    vi.useRealTimers()
    delete window.OCA
})
