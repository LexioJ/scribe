import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
const server = vi.hoisted(() => ({}))
vi.mock('@nextcloud/axios', () => ({ default: Object.assign(options => server.dav(options), {
    get: (...args) => server.get(...args), put: (...args) => server.put(...args), post: async () => ({}),
}) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path, { fileId } = {}) => path.replace('{fileId}', fileId), generateOcsUrl: path => path }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: () => server.upload }))
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useTranscriptionEngine.js', async original => ({ ...await original(), useTranscriptionEngine: () => fake.engine }))
vi.mock('../../src/composables/useAudioCapture.js', () => ({ useAudioCapture: () => fake.capture }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useSession } from '../../src/composables/useSession.js'
import { useTranscriptFiles } from '../../src/composables/useTranscriptFiles.js'
import { isStored, writeMarkdown, writeText } from '../../src/utils/transcriptText.js'

/** Files on the server: name → { content, etag, id }. Refuses what Nextcloud refuses. */
const stored = new Map()
const FIRST_ID = 7
const idOf = name => stored.get(name).id ??= FIRST_ID + [...stored.keys()].indexOf(name)
let refuses = () => false
let app, session, text, handlers
const pass = ms => vi.advanceTimersByTimeAsync(ms)
const nameOf = url => decodeURIComponent(url.split('/').pop())
const fail = status => Object.assign(new Error(`${status}`), { response: { status } })

/** What Text does: 'works', 'refused' (says "loaded" without an editor), 'never' answers, 'offline' stores nothing, 'fails' says so */
function installText(kind) {
    text = { kind, tiptap: null, saves: 0 }
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        if (text.kind === 'never') return { destroy() {} }
        if (text.kind !== 'refused') {
            text.tiptap = createFakeTiptap()
            el.innerHTML = '<div class="ProseMirror"></div>'
            el.firstChild.editor = text.tiptap
        }
        setTimeout(onLoaded)
        return {
            save: async () => {
                text.saves++
                if (text.kind === 'fails') throw new Error('Request failed with status code 500')
                if (text.kind === 'works') stored.get([...stored.keys()].at(-1)).content = text.tiptap.getText()
            },
            destroy() { el.innerHTML = '' },
            insertAtCursor() {},
        }
    } } }
}

function mount(options = {}) {
    const files = useTranscriptFiles({ userId: 'anna', folder: 'Scribe' })
    app = createApp({ setup() { session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files, ...options }); return () => null } })
    app.mount(document.createElement('div'))
}
async function start(options = {}) {
    // Not returned as it is: that would wait for the document
    const isStarted = session.start({ purpose: 'meeting', source: 'microphone', keep: 'text', language: 'de', container: document.createElement('div'), ...options })
    await pass(200)
    return { isStarted }
}
async function say(words, seconds) {
    fake.capture.elapsedSeconds.value = seconds
    handlers.onSegments(fake.segments = [...fake.segments, { text: words, start: seconds, end: seconds, speaker: null }])
    await pass(3100)
}
async function stop(ms = 60_000) {
    session.stop()
    await pass(ms)
    expect(session.state.value).toBe('done')
}
const contents = () => Object.fromEntries([...stored].map(([name, { content }]) => [name, content]))

beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00') })
    stored.clear()
    refuses = () => false
    server.upload = { stop: vi.fn(), finish: vi.fn(async () => true), cancel: vi.fn(), pause() {}, resume() {} }
    server.dav = async ({ method, url, headers }) => {
        const file = stored.get(nameOf(url))
        if (method === 'MKCOL') return {}
        if (!file) throw fail(404)
        if (method === 'PROPFIND') return { data: `<d:r xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response><d:href>/${encodeURIComponent(nameOf(url))}</d:href><oc:fileid>${idOf(nameOf(url))}</oc:fileid></d:response></d:r>` }
        if (method === 'DELETE') {
            if (headers?.['If-Match'] && headers['If-Match'] !== `"${file.etag}"`) throw fail(412)
            stored.delete(nameOf(url))
        }
        return {}
    }
    server.get = async (url) => {
        // Nextcloud sends files over DAV without "Cache-Control", so a browser may answer with what stood there before. Seen in Chrome.
        if (url.includes('remote.php')) throw new Error('Not to be trusted')
        if (refuses('GET', url)) throw fail(500)
        const name = [...stored.keys()].find(other => idOf(other) === Number(nameOf(url)))
        if (!name) throw fail(404)
        const { content, etag } = stored.get(name)
        return { data: { path: `Scribe/${name}`, etag, content } }
    }
    server.put = async (url, content, { headers }) => {
        const file = stored.get(nameOf(url))
        if (refuses('PUT', url, content)) throw fail(507)
        if (headers['If-None-Match'] && file) throw fail(412)
        if (headers['If-Match'] && headers['If-Match'] !== `"${file?.etag}"`) throw fail(412)
        stored.set(nameOf(url), { ...file, content, etag: (file?.etag ?? 0) + 1 })
        idOf(nameOf(url))
        return {}
    }
    fake.segments = []
    fake.engine = {
        connect: vi.fn(async (own) => { handlers = own }), finish: vi.fn(async () => true), disconnect() {}, pause() {}, resume() {}, sendAudio() {},
        activeProvider: ref('webspeech'), connectionState: ref('connected'), connectStep: ref('ready'), transcriptionLag: ref(0),
        getProviderInfo: () => ({ supportsDiarization: false }),
    }
    fake.capture = {
        micLevel: ref(0), screenLevel: ref(0), elapsedSeconds: ref(0), formattedTime: ref(''), isRecording: ref(false),
        startCapture: async () => {}, stopCapture: () => null, discardPrepared() {}, getStream: () => null, pauseCapture() {}, resumeCapture() {}, prepareDisplay: async () => {},
    }
})
afterEach(() => {
    app?.unmount()
    vi.useRealTimers()
    delete window.OCA
})

describe('a document that does not open', () => {
    it.each([['refused', 11_000], ['never', 46_000]])('does not cost a word: Text %s', async (kind, ms) => {
        installText(kind)
        mount()
        const { isStarted } = await start()
        await say('Guten Morgen zusammen.', 1)
        await pass(ms)
        await isStarted
        expect(session.hasOnlyText.value).toBe(true)
        expect(session.collectedText.value).toContain('Guten Morgen zusammen.')
        await say('Wir nehmen den [Stadtpark].', 20)
        expect(session.collectedText.value).toContain('Wir nehmen den [Stadtpark].')
        await stop()
        expect(session.isTextUnsaved.value).toBe(false)
        const [[name, content]] = Object.entries(contents())
        expect(stored.size).toBe(1)
        expect(content).toBe([
            `# ${name.slice(0, -3)}`, expect.any(String), '---',
            '@[Anna](mention://user/anna) *(00:00:01 - 00:00:01)*', 'Guten Morgen zusammen.',
            '@[Anna](mention://user/anna) *(00:00:20 - 00:00:20)*', 'Wir nehmen den \\[Stadtpark\\].',
        ].map((part, i) => i === 1 ? content.split('\n\n')[1] : part).join('\n\n'))
        expect(content.split('\n\n')[1]).toMatch(/^\*Scribe - .+ – .+\*$/)
        expect(session.getText()).toContain('@Anna (00:00:20 - 00:00:20)\n\nWir nehmen den [Stadtpark].')
    })

    it('does not cost a word either if somebody finishes before that is known', async () => {
        installText('refused')
        mount()
        await start()
        await say('Nur ein Satz.', 1)
        await stop()
        expect(Object.values(contents())[0]).toContain('Nur ein Satz.')
    })

    it('leaves alone what somebody has written into the file, and takes a second one', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        const [name] = stored.keys()
        stored.set(name, { content: 'Von Paul', etag: 9 })
        await stop()
        expect(contents()[name]).toBe('Von Paul')
        expect(Object.values(contents())[1]).toContain('Guten Morgen.')
        expect(session.title.value).toBe(`${name.slice(0, -3)} (2)`)
        expect(session.file.value.fileId).toBe(8)
    })

    it('does not overwrite what somebody writes in the very same moment', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        const [name] = stored.keys()
        const get = server.get
        server.get = async (url) => {
            const answer = await get(url)
            stored.set(name, { content: 'Von Paul', etag: 9 })
            return answer
        }
        await stop()
        expect(contents()[name]).toBe('Von Paul')
        expect(Object.values(contents())[1]).toContain('Guten Morgen.')
    })

    it('says that nothing is saved if the server refuses the text as well, and can try again', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        refuses = (method, url, content) => method === 'PUT' && content !== ''
        await stop()
        expect(session.isTextUnsaved.value).toBe(true)
        expect(session.getText()).toContain('Guten Morgen.')
        refuses = () => false
        await session.saveAgain()
        expect(session.isTextUnsaved.value).toBe(false)
        expect(Object.values(contents())[0]).toContain('Guten Morgen.')
        expect(stored.size).toBe(1)
    })

    it('leaves no file if nobody has said anything', async () => {
        installText('refused')
        mount()
        const dav = vi.fn(server.dav)
        server.dav = dav
        await start()
        await pass(11_000)
        await stop()
        expect(session.file.value).toBe(null)
        expect(dav).toHaveBeenCalledWith(expect.objectContaining({ method: 'DELETE' }))
    })

    it('lets the more accurate text take its place: nobody can have changed it', async () => {
        installText('refused')
        mount({ improves: true })
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        await stop()
        expect(server.upload.finish).toHaveBeenCalledWith(expect.objectContaining({ isEdited: false, tail: 0, fileId: 7 }))
        const answer = await session.replaceText(async () => ({ data: { isReplaced: true } }))
        expect(answer.data.isReplaced).toBe(true)
        expect(session.getText()).toContain('Guten Morgen.')
    })

    it('follows names given during the recording', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        session.renameSpeaker(session.speakers.value[0].id, 'Eva *Klein*')
        expect(session.collectedText.value).toContain('Eva *Klein* (00:00:12')
        await stop()
        expect(Object.values(contents())[0]).toContain('**Eva \\*Klein\\*** *(00:00:12 - 00:00:12)*')
    })

    it('is an error for a transcript that is there already', async () => {
        installText('refused')
        mount()
        const opened = session.open({ fileId: 3, title: 'Alt' }, document.createElement('div')).catch(err => err)
        await pass(11_000)
        expect(await opened).toBeInstanceOf(Error)
        expect(session.hasOnlyText.value).toBe(false)
    })
})

describe('a document that Text has opened', () => {
    it('is only looked at', async () => {
        installText('works')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        await stop()
        expect(session.isTextUnsaved.value).toBe(false)
        expect(text.saves).toBe(1)
        expect(stored.size).toBe(1)
    })

    it('is not called saved if Text has stored nothing. The text stays there, with all corrections.', async () => {
        installText('offline')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        await stop()
        expect(session.isTextUnsaved.value).toBe(true)
        expect(session.hasOnlyText.value).toBe(false)
        expect(session.getText()).toContain('Guten Morgen.')
        expect(stored.size).toBe(1)
        text.kind = 'works'
        session.saveAgain()
        await pass(10)
        expect(session.isTextUnsaved.value).toBe(false)
    })

    it('… nor if Text says so with an error', async () => {
        installText('fails')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        await stop()
        expect(session.isTextUnsaved.value).toBe(true)
    })

    describe('and that cannot be stored later on', () => {
        const open = async () => {
            installText('works')
            stored.set('Alt.md', { content: '', etag: 1 })
            mount()
            session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, document.createElement('div'))
            await pass(2000)
        }
        const close = async (options) => {
            const isClosed = session.close(options)
            await pass(5000)
            return isClosed
        }
        it('stays open, unless somebody is sure', async () => {
            await open()
            text.kind = 'fails'
            text.tiptap.type('', 'Neu ')
            expect(await close()).toBe(false)
            expect([session.state.value, session.isTextUnsaved.value]).toEqual(['done', true])
            expect(session.getText()).toContain('Neu')
            expect(await close({ isSure: true })).toBe(true)
            expect([session.state.value, session.isTextUnsaved.value]).toEqual(['idle', false])
        })
        it('is not even asked about if nobody has changed anything, or somebody may only read it', async () => {
            await open()
            text.kind = 'fails'
            expect(await close()).toBe(true)
            text.kind = 'works'
            session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, document.createElement('div'))
            await pass(10)
            text.tiptap.isEditable = false
            await pass(2000)
            text.kind = 'fails'
            text.tiptap.type('', 'Von jemand anderem ')
            expect(await close()).toBe(true)
        })
        it('keeps its title', async () => {
            await open()
            text.kind = 'fails'
            text.tiptap.type('', 'Neu ')
            const renamed = session.rename('Neu').catch(err => err)
            await pass(5000)
            expect(await renamed).toBeInstanceOf(Error)
            expect([session.title.value, session.isTextUnsaved.value]).toEqual(['Alt', true])
        })
    })

    it('is stored even if speech recognition fails at the end', async () => {
        installText('works')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        fake.engine.finish = async () => { throw new Error('gone') }
        await stop()
        expect(Object.values(contents())[0]).toContain('Guten Morgen.')
        expect(session.isTextIncomplete.value).toBe(true)
    })
})

const element = () => document.createElement('div')
const storeNow = () => { stored.get([...stored.keys()].at(-1)).content = text.tiptap.getText() }
async function openExisting({ isReadonly = false, content = '' } = {}, words = 'Der Saal kostet 500 Euro. Der Hauptschalter ist im Keller.') {
    installText('works')
    stored.set('Alt.md', { content, etag: 1 })
    mount()
    session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, element())
    await pass(20)
    text.tiptap.commands.setContent(`<h1>Alt</h1><p>${words}</p>`)
    storeNow()
    await pass(2000)
    const isClosed = session.close() // as it is now, it counts as stored
    await pass(5000)
    expect(await isClosed).toBe(true)
    const opened = text.tiptap
    opened.isEditable = !isReadonly
    const create = window.OCA.Text.createEditor
    window.OCA.Text.createEditor = async (options) => { const editor = await create(options); options.el.firstChild.editor = text.tiptap = opened; return editor }
    session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, element())
    await pass(2000)
}
const settle = async (promise, ms = 60_000) => { let result = 'never'; promise.then((value) => { result = value }, (err) => { result = err }); await pass(ms); return result }

describe('called saved, although something is missing', () => {
    it('a sentence was removed, but it is still in the file', async () => {
        await openExisting()
        text.kind = 'offline'
        text.tiptap.type('Der Saal kostet 500 Euro. ', '')
        const isClosed = await settle(session.close())
        expect(stored.get('Alt.md').content).toContain('500 Euro')
        expect(isClosed).toBe(false)
    })
})

describe('a warning, although everything is saved', () => {
    it('Text has a connection again and has stored it by itself', async () => {
        installText('offline')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        await stop()
        expect(session.isTextUnsaved.value).toBe(true)
        text.kind = 'works'
        storeNow()
        await pass(5 * 60_000)
        expect(session.isTextUnsaved.value).toBe(false)
    })
    it('only a part of a word is bold', async () => {
        await openExisting()
        text.tiptap.type('Keller', 'Keller links')
        // What Text stores then
        const get = server.get
        server.get = async (url) => { const { data } = await get(url); return { data: { ...data, content: data.content.replace('Hauptschalter', '**Haupt**schalter') } } }
        expect(await settle(session.close())).toBe(true)
    })
    it('the file was moved or renamed in Files meanwhile. Text stores it all the same.', async () => {
        await openExisting()
        const file = stored.get('Alt.md')
        stored.delete('Alt.md')
        stored.set('Budget.md', file)
        text.tiptap.type('500', '600')
        expect(await settle(session.close())).toBe(true)
        expect(file.content).toContain('600')
    })
    it('somebody goes on typing while it is stored', async () => {
        installText('works')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        const get = server.get
        server.get = async (url) => { const answer = await get(url); text.tiptap.type('Morgen', 'Morgenx'); return answer }
        await stop()
        expect(session.isTextUnsaved.value).toBe(false)
    })
    it('somebody gives a transcript another name that they may only read', async () => {
        await openExisting({ isReadonly: true })
        text.kind = 'offline' // the server takes nothing from them
        const before = server.dav
        const moved = []
        server.dav = async (options) => { if (options.method === 'MOVE') moved.push(options.headers.Destination); return before(options) }
        const result = await settle(session.rename('Budget'))
        expect([result, moved.length, session.isTextUnsaved.value]).toEqual([true, 1, false])
    })
})

const failToStore = async () => {
    installText('refused')
    mount()
    await start()
    await pass(11_000)
    await say('Guten Morgen.', 12)
    refuses = (method, url, content) => method === 'PUT' && content !== ''
    await stop()
    expect(session.isTextUnsaved.value).toBe(true)
    refuses = () => false
}
const copies = () => Object.values(contents()).filter(content => content.includes('Guten Morgen.')).length

describe('a text is stored once, and in its own file', () => {
    it('the server has stored it, but its answer gets lost', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        const put = server.put
        let isLost = false
        server.put = async (...args) => { const answer = await put(...args); if (isLost || args[1] === '') return answer; isLost = true; throw new Error('Network Error') }
        await stop()
        expect(copies()).toBe(1)
    })
    it('somebody presses "Try again" twice', async () => {
        await failToStore()
        const put = server.put
        server.put = async (...args) => { await new Promise(resolve => setTimeout(resolve, 1000)); return put(...args) }
        session.saveAgain()
        await pass(500)
        session.saveAgain()
        await pass(60_000)
        expect(copies()).toBe(1)
    })
    it('somebody does not wait for "Try again" and begins something new', async () => {
        await failToStore()
        const [old] = stored.keys()
        const put = server.put
        server.put = async (...args) => { if (nameOf(args[0]) === old) await new Promise(resolve => setTimeout(resolve, 5000)); return put(...args) }
        session.saveAgain()
        await pass(100)
        await session.close({ isSure: true })
        installText('works')
        fake.segments = []
        await start({ purpose: 'dictation' })
        const [{ fileId }, title] = [session.file.value, session.title.value]
        expect(title).not.toBe(old.slice(0, -3))
        await pass(10_000)
        expect([session.file.value.fileId, session.title.value]).toEqual([fileId, title])
    })
})

describe('nothing of anybody is overwritten or deleted', () => {
    it('somebody writes into the empty file between two tries', async () => {
        await failToStore()
        const [name] = stored.keys()
        stored.set(name, { content: 'Von Paul', etag: 9 })
        await settle(session.saveAgain())
        expect(contents()[name]).toBe('Von Paul')
        expect(copies()).toBe(1)
    })
    it('nobody has said anything, but somebody has written something into the file', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        const [name] = stored.keys()
        stored.set(name, { content: 'Von Paul', etag: 9 })
        await stop()
        expect(contents()).toEqual({ [name]: 'Von Paul' })
        expect(session.file.value).toBe(null)
    })
})

describe('a recording ends, whatever the server does', () => {
    it('it never answers when the file is created', async () => {
        installText('works')
        mount()
        const put = server.put
        server.put = (url, ...args) => url.endsWith('.webm') ? put(url, ...args) : new Promise(() => {})
        await start({ keep: 'text-audio' })
        await say('Guten Morgen.', 1)
        fake.capture.stopCapture = () => new Blob(['sound'])
        session.stop()
        await pass(10 * 60_000)
        expect(session.state.value).toBe('done')
    })
    it('it never answers when the text is stored', async () => {
        installText('works')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        server.get = () => new Promise(() => {})
        session.stop()
        await pass(10 * 60_000)
        expect(session.state.value).toBe('done')
    })
    it('the file cannot be created: at least the sound is kept, if somebody wanted that', async () => {
        installText('works')
        mount()
        const put = server.put
        server.put = async (url, ...args) => {
            if (url.endsWith('.webm')) return put(url, ...args)
            await new Promise(resolve => setTimeout(resolve, 8000))
            throw fail(500)
        }
        await start({ keep: 'text-audio' })
        await say('Guten Morgen.', 1)
        fake.capture.stopCapture = () => new Blob(['sound'])
        session.stop()
        await pass(60_000)
        expect([...stored.keys()].filter(name => name.endsWith('.webm'))).toHaveLength(1)
    })
})

describe('an answer that comes later than anybody has waited', () => {
    it('to the new file: the text gets one all the same, and the empty one goes', async () => {
        installText('works')
        mount()
        const put = server.put
        let isSlow = true
        server.put = async (...args) => { if (isSlow && args[1] === '') await new Promise(resolve => setTimeout(resolve, 300_000)); return put(...args) }
        await start()
        await say('Guten Morgen.', 1)
        await stop(100_000)
        expect([session.hasOnlyText.value, session.isTextUnsaved.value, copies()]).toEqual([true, false, 1])
        const { fileId } = session.file.value
        isSlow = false
        await pass(300_000)
        expect(stored.size).toBe(1)
        expect([session.file.value.fileId, session.state.value]).toEqual([fileId, 'done'])
    })
    it('to the new file, while the next recording is running', async () => {
        installText('works')
        mount()
        const put = server.put
        let isSlow = true
        server.put = async (...args) => { if (isSlow) await new Promise(resolve => setTimeout(resolve, 300_000)); return put(...args) }
        await start()
        await say('Guten Morgen.', 1)
        await stop(130_000)
        expect([session.isTextUnsaved.value, session.file.value]).toEqual([true, null])
        expect(await settle(session.close(), 100)).toBe(false) // asks first
        await session.close({ isSure: true })
        isSlow = false
        fake.segments = []
        await start({ purpose: 'dictation' })
        const { fileId } = session.file.value
        await pass(400_000)
        expect([session.state.value, session.file.value.fileId]).toEqual(['recording', fileId])
        expect(Object.values(contents()).filter(content => content === '')).toHaveLength(1) // that of the dictation
    })
    it('to the sound: it counts as lost until then, and the page is not to be closed', async () => {
        installText('works')
        mount()
        const put = server.put
        server.put = async (...args) => { if (args[0].endsWith('.webm')) await new Promise(resolve => setTimeout(resolve, 200_000)); return put(...args) }
        await start({ keep: 'text-audio' })
        await say('Guten Morgen.', 1)
        fake.capture.stopCapture = () => new Blob(['sound'])
        await stop(70_000)
        expect([session.audioFailed.value, session.soundsUnderWay.value, session.isTextUnsaved.value]).toEqual([true, 1, false])
        await pass(200_000)
        expect([session.audioFailed.value, session.soundsUnderWay.value, session.audioFile.value.name.endsWith('.webm')]).toEqual([false, 0, true])
    })
    it('a long sound may take its time as long as something moves', async () => {
        installText('works')
        mount()
        const put = server.put
        server.put = async (url, content, config) => {
            if (url.endsWith('.webm')) for (let i = 0; i < 20; i++) { await new Promise(resolve => setTimeout(resolve, 30_000)); config.onUploadProgress() }
            return put(url, content, config)
        }
        await start({ keep: 'text-audio' })
        await say('Guten Morgen.', 1)
        fake.capture.stopCapture = () => new Blob(['sound'])
        await stop(605_000)
        expect(session.audioFailed.value).toBe(false)
    })
})

describe('while something is not stored, the page looks again', () => {
    let looks
    let isHidden
    beforeEach(async () => {
        looks = []
        isHidden = false
        vi.spyOn(document, 'hidden', 'get').mockImplementation(() => isHidden)
        installText('offline')
        mount()
        await start()
        await say('Guten Morgen.', 1)
        await stop(4000)
        const [get, began] = [server.get, Date.now()]
        server.get = async (...args) => { looks.push(Math.round((Date.now() - began) / 1000)); return get(...args) }
    })
    afterEach(() => vi.restoreAllMocks())
    it('less and less often', async () => {
        await pass(20 * 60_000)
        expect(looks.length).toBeLessThan(9)
        expect(looks[0]).toBeLessThan(20)
        expect(looks.at(-1) - looks.at(-2)).toBe(300)
    })
    it('not while nobody sees it, and soon when somebody comes back', async () => {
        isHidden = true
        document.dispatchEvent(new Event('visibilitychange'))
        await pass(20 * 60_000)
        expect(looks).toEqual([])
        isHidden = false
        document.dispatchEvent(new Event('visibilitychange'))
        await pass(16_000)
        expect(looks).toHaveLength(1)
    })
    it('and never again once it is stored, or closed', async () => {
        text.kind = 'works'
        await pass(20 * 60_000)
        expect([looks.length, session.isTextUnsaved.value]).toEqual([1, false])
    })
})

it('a file that got another name in Files has it here as well', async () => {
    await openExisting()
    const file = stored.get('Alt.md')
    file.id = idOf('Alt.md')
    stored.delete('Alt.md')
    stored.set('Budget.md', file)
    text.kind = 'fails'
    text.tiptap.type('500', '600')
    await settle(session.close())
    text.kind = 'works'
    await settle(session.saveAgain())
    expect([session.title.value, session.file.value.path]).toEqual(['Budget', 'Scribe/Budget.md'])
})

describe('a transcript without the Text app', () => {
    const transcript = (words, person = { name: 'Eva', userId: null }) => ({ title: 'Titel', moment: 'heute', sections: [{ ...person, startTime: 1, endTime: 3661, text: words }] })
    it('has no markup in what was said, as in TranscriptWriter', () => {
        const body = words => writeMarkdown(transcript(words)).split('\n\n').at(-1)
        expect(body('# kein Titel')).toBe('\\# kein Titel')
        expect(body('- keine Liste')).toBe('\\- keine Liste')
        expect(body('24. Dezember, a*b_c [x](y) <b> `z` ~ & |')).toBe('24\\. Dezember, a\\*b\\_c \\[x\\](y) \\<b\\> \\`z\\` \\~ \\& \\|')
        expect(body('2027 ist gut')).toBe('2027 ist gut')
    })
    it('shows accounts with the avatar, but not with a name that would break the link', () => {
        const heading = person => writeMarkdown(transcript('Ja', person)).split('\n\n').at(-2)
        expect(heading({ name: 'Eva Klein', userId: 'eva klein' })).toBe('@[Eva Klein](mention://user/eva%20klein) *(00:00:01 - 01:01:01)*')
        expect(heading({ name: 'Eva [EDV]', userId: 'eva' })).toBe('**@Eva \\[EDV\\]** *(00:00:01 - 01:01:01)*')
        expect(writeText(transcript('Ja', { name: 'Eva', userId: 'eva' }))).toBe('Titel\n\nScribe - heute\n\n@Eva (00:00:01 - 01:01:01)\n\nJa')
    })
    it('has no headings for a dictation', () => {
        expect(writeMarkdown(transcript('Ja', { name: null, userId: null }))).toBe('# Titel\n\n*Scribe - heute*\n\n---\n\nJa')
    })
    it.each([
        ['**Haupt**schalter', 'Hauptschalter'], ['[Haupt](https://a.b/c_(d))schalter', 'Hauptschalter'], ['H~2~O a\\*b', 'H2O a*b'],
        ['Kolleg\\*innen', 'Kolleg*innen'], ['\\[x\\](y)', '[x](y)'], ['1. Milch\n2. Brot', 'Milch\nBrot'], ['24\\. Dezember', '24. Dezember'], ['- [ ] Saal\r\n- [x] Brot', 'Saal\nBrot'],
    ])('takes no mark for a missing word: %s', (content, text) => { expect(isStored(content, text)).toBe(true) })
    it('notices what was removed or corrected, although the words stand elsewhere', () => {
        const before = 'Der Saal kostet 500 Euro. Der Park kostet 600 Euro.'
        expect(isStored(before, 'Der Park kostet 600 Euro.', before)).toBe(false)
        expect(isStored(before, 'Der Saal kostet 600 Euro. Der Park kostet 600 Euro.', before)).toBe(false)
        expect(isStored('Der Park kostet 600 Euro.', 'Der Park kostet 600 Euro.', before)).toBe(true)
        // A mention has more words in the file than on the page
        expect(isStored('@[Anna](mention://user/anna): Ja', '@Anna: Ja', '@Anna: Ja Ja')).toBe(true)
    })
    it('takes whatever it writes itself for stored', () => {
        let seed = 1
        const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n) }
        const parts = ['Haus', '24.', '1)', '- ', '+', '* ', '_a_', 'a_b', '**', '~~', '`x`', '[Link](u)', '<b>', '&amp;', '&', '|', '#', '>', ':::', '20. Jänner', '3*4', 'E-Mail', 'Kolleg*innen', 'AT&T', "geht's", '1.000,50', '„so“', '😀', '1️⃣', 'u\u0308ber', 'İ', '中文', '한국어', 'हिन्दी', 'x\u00ady', '\\', '!', '@Eva', 'https://a.b/ä?c=d&e', '---', '==', '\t', 'm²']
        const words = () => Array.from({ length: 1 + next(8) }, () => parts[next(parts.length)]).join([' ', ''][next(2)]).trim() || 'x'
        for (let i = 0; i < 5000; i++) {
            const all = { title: words(), moment: '28.12.2026, 10:00:00 – 10:05:00', sections: [1, 2].map(() => ({ name: next(2) ? words() : null, userId: next(2) ? 'eva' : null, startTime: 1, endTime: 9, text: words() })) }
            expect([writeText(all), isStored(writeMarkdown(all), writeText(all))]).toEqual([writeText(all), true])
        }
    })
    it('knows whether everything stands in the file', () => {
        expect(isStored('Am **24\\. Dezember**, a\\_b @[Eva](mention://user/eva)', 'am 24. Dezember\n\na_b @Eva')).toBe(true)
        expect(isStored('Guten', 'Guten Morgen')).toBe(false)
        expect(isStored('Guten Morgen', 'Guten Morgen, guten Morgen')).toBe(false)
    })
})

describe('while somebody waits, something else happens', () => {
    const never = () => new Promise(() => {})
    it('a recording ends, although Text never finishes loading its own parts', async () => {
        installText('works')
        window.OCA.Text.createEditor = never
        mount()
        await start()
        await say('Guten Morgen zusammen.', 1)
        session.stop()
        await pass(300_000)
        expect(session.state.value).toBe('done')
        expect(Object.values(contents()).join()).toContain('Guten Morgen zusammen.')
    })

    it('somebody presses "New" twice on a slow server, and records: the second click does not end the recording', async () => {
        installText('works')
        stored.set('Alt.md', { content: '', etag: 1 })
        mount()
        session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, document.createElement('div'))
        await pass(2000)
        text.tiptap.type('', 'Neu ')
        const get = server.get
        let asked = 0
        server.get = async (url) => {
            const wait = [2000, 6000][asked++] ?? 0
            await new Promise(resolve => setTimeout(resolve, wait))
            return get(url)
        }
        session.close()
        await pass(1000)
        session.close()
        await pass(1500)
        expect(session.state.value).toBe('idle')
        await start()
        await say('Guten Morgen zusammen.', 1)
        await pass(3000)
        expect(session.state.value).toBe('recording')
        await stop()
        expect(Object.values(contents()).join()).toContain('Guten Morgen zusammen.')
    })

    it('the file is refused after 50 seconds: what was said until then is not thrown away', async () => {
        installText('works')
        mount()
        const put = server.put
        server.put = async (url, content, options) => {
            if (content) return put(url, content, options)
            await new Promise(resolve => setTimeout(resolve, 50_000))
            throw fail(504)
        }
        await start()
        await say('Guten Morgen zusammen.', 1)
        await say('Wir nehmen den Stadtpark.', 20)
        await pass(60_000)
        expect(session.state.value).toBe('recording')
        await stop(120_000)
        expect(Object.values(contents()).join()).toContain('Stadtpark')
    })

    it('a look that fails while the file gets another name does not take the text off the page, and makes no second file', async () => {
        installText('works')
        stored.set('Alt.md', { content: '', etag: 1 })
        mount()
        session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, document.createElement('div'))
        await pass(2000)
        text.kind = 'offline'
        text.tiptap.type('', 'Neu ')
        const closed = session.close()
        await pass(20_000)
        expect([await closed, session.isTextUnsaved.value]).toEqual([false, true])
        // Text has a connection again, but one look hangs and fails later
        const get = server.get
        let refuse
        server.get = () => new Promise((resolve, reject) => { refuse = () => reject(fail(504)) })
        session.saveAgain()
        await pass(10)
        server.get = get
        text.kind = 'works'
        const dav = server.dav
        server.dav = async (options) => {
            if (options.method === 'MOVE') {
                await new Promise(resolve => setTimeout(resolve, 1000))
                const file = stored.get(nameOf(options.url))
                stored.delete(nameOf(options.url))
                stored.set(nameOf(options.headers.Destination), file)
                return {}
            }
            return dav(options)
        }
        const renamed = session.rename('Anders').catch(err => err)
        await pass(500)
        expect(session.isTextAway.value).toBe(true)
        refuse()
        await pass(10_000)
        await renamed
        expect([...stored.keys()]).toEqual(['Anders.md'])
        expect(session.hasOnlyText.value).toBe(false)
    })

    const slowly = (...waits) => {
        const get = server.get
        server.get = async (url) => { await new Promise(resolve => setTimeout(resolve, waits.shift() ?? 0)); return get(url) }
    }
    const moveFiles = () => {
        const dav = server.dav
        server.dav = async (options) => {
            if (options.method !== 'MOVE') return dav(options)
            await new Promise(resolve => setTimeout(resolve, 500))
            const [from, to] = [nameOf(options.url), nameOf(options.headers.Destination)]
            stored.get(from).id = idOf(from)
            stored.set(to, stored.get(from))
            stored.delete(from)
            return {}
        }
    }
    describe('a new title is brought to its end, whatever comes right behind it', () => {
        const titleOf = name => stored.get(name)?.content.split('\n')[0]
        /** The answers to the looks of both come in this order, after so many milliseconds */
        const orders = [['the title first', [1000, 3000]], ['the other one first', [3000, 1000]], ['at once', []], ['both slowly', [2000, 2000]]]
        beforeEach(async () => {
            await openExisting()
            moveFiles()
        })
        it.each(orders)('"New": %s', async (name, waits) => {
            slowly(...waits)
            const renamed = session.rename('Budget')
            const closed = session.close()
            await pass(20_000)
            expect([await renamed, await closed, session.state.value, session.file.value, session.isTextAway.value]).toEqual([false, true, 'idle', null, false])
            expect([[...stored.keys()], titleOf('Budget.md')]).toEqual([['Budget.md'], 'Budget'])
        })
        it.each(orders)('"New" twice, and a recording: %s', async (name, waits) => {
            slowly(...waits)
            const renamed = session.rename('Budget')
            session.close()
            await pass(200)
            const closed = session.close()
            for (let i = 0; i < 100 && session.state.value !== 'idle'; i++) await pass(100)
            await start()
            await say('Guten Morgen.', 1)
            const { fileId } = session.file.value
            await pass(10_000)
            expect([await renamed, await closed, session.state.value, session.file.value.fileId]).toEqual([false, true, 'recording', fileId])
            await stop()
            expect([stored.size, titleOf('Budget.md'), copies()]).toEqual([2, 'Budget', 1])
        })
        it.each(orders)('another title: %s', async (name, waits) => {
            slowly(...waits)
            const both = [session.rename('Budget'), session.rename('Budget 2027')]
            await pass(20_000)
            expect([await Promise.all(both), [...stored.keys()], titleOf('Budget 2027.md'), session.title.value]).toEqual([[true, true], ['Budget 2027.md'], 'Budget 2027', 'Budget 2027'])
        })
        it('another title, and "New"', async () => {
            slowly(1000, 1000, 1000)
            session.rename('Budget')
            session.rename('Budget 2027')
            const closed = session.close()
            await pass(20_000)
            expect([await closed, [...stored.keys()], titleOf('Budget 2027.md')]).toEqual([true, ['Budget 2027.md'], 'Budget 2027'])
        })
        it.each(orders)('the more accurate text: %s', async (name, waits) => {
            slowly(...waits)
            const renamed = session.rename('Budget')
            const change = vi.fn(async () => ({ data: { isReplaced: true } }))
            const replaced = session.replaceText(change)
            await pass(20_000)
            expect([await renamed, (await replaced).data.isReplaced, change.mock.calls.length, [...stored.keys()], session.isTextAway.value, session.title.value]).toEqual([true, true, 1, ['Budget.md'], false, 'Budget'])
        })
        it('going on with a dictation', async () => {
            slowly(1000)
            session.rename('Budget')
            const started = session.start({ purpose: 'dictation', goesOn: true, source: 'microphone', keep: 'text', language: 'de', container: element() })
            await pass(5000)
            await started
            expect([session.state.value, session.file.value.path]).toEqual(['recording', 'Scribe/Budget.md'])
        })
        it('a try to save that is still on its way', async () => {
            text.kind = 'offline'
            text.tiptap.type('500', '600')
            expect(await settle(session.close(), 10_000)).toBe(false)
            text.kind = 'works'
            slowly(3000, 1000)
            session.saveAgain()
            const renamed = session.rename('Budget')
            await pass(20_000)
            expect([await renamed, session.isTextUnsaved.value, session.hasOnlyText.value, [...stored.keys()]]).toEqual([true, false, false, ['Budget.md']])
        })
        it('the server refuses it: that is said, the old title is back, and "New" still leads to the start', async () => {
            const dav = server.dav
            server.dav = async (options) => { if (options.method === 'MOVE') throw fail(403); return dav(options) }
            const renamed = session.rename('Budget').catch(err => err.message)
            const closed = session.close()
            await pass(20_000)
            expect([await renamed, await closed, session.state.value, titleOf('Alt.md')]).toEqual(['403', true, 'idle', 'Alt'])
        })
        it('… also if it never answers', async () => {
            const dav = server.dav
            server.dav = options => options.method === 'MOVE' ? new Promise(() => {}) : dav(options)
            const renamed = session.rename('Budget').catch(() => 'told')
            const closed = session.close()
            await pass(100_000)
            expect([await renamed, await closed]).toEqual(['told', true])
        })
    })
    it('"New", but then the dictation goes on: it is not ended', async () => {
        installText('works')
        mount()
        await start({ purpose: 'dictation' })
        await say('Milch kaufen.', 1)
        await stop()
        text.tiptap.type('Milch', 'Butter')
        slowly(3000)
        const closed = session.close()
        await pass(100)
        await start({ purpose: 'dictation', goesOn: true })
        await say('Und Brot.', 2)
        await pass(5000)
        expect([await closed, session.state.value]).toEqual([true, 'recording'])
        await stop()
        expect(Object.values(contents())).toEqual([expect.stringMatching(/Butter kaufen[^]*Und Brot/)])
    })
    it('Text opens an old transcript so late that the next recording is running already', async () => {
        installText('works')
        const create = window.OCA.Text.createEditor
        const late = { destroy: vi.fn(), save: vi.fn() }
        let answer
        window.OCA.Text.createEditor = () => new Promise((resolve) => { answer = resolve })
        stored.set('Alt.md', { content: 'Alt', etag: 1 })
        mount()
        const opened = session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, element()).catch(err => err)
        await pass(1000)
        await session.close()
        window.OCA.Text.createEditor = create
        await start()
        await say('Guten Morgen.', 1)
        answer(late)
        await pass(60_000)
        await opened
        expect([late.destroy.mock.calls.length, session.state.value, session.isEditorReady.value]).toEqual([1, 'recording', true])
        await stop()
        expect(copies()).toBe(1)
        expect(stored.get('Alt.md').content).toBe('Alt')
    })
    it('nobody may look into the file: nothing is said about it, and nothing is written into it', async () => {
        const get = () => { const ask = server.get; server.get = async (url) => { const { data } = await ask(url); return { data: { ...data, content: null } } } }
        await openExisting()
        get()
        text.kind = 'offline'
        text.tiptap.type('500', '600')
        expect(await settle(session.close())).toBe(true)
        app.unmount()
        stored.clear()
        fake.segments = []
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        const [name] = stored.keys()
        stored.get(name).content = 'Von Paul'
        await stop()
        expect([stored.get(name).content, copies(), session.isTextUnsaved.value]).toEqual(['Von Paul', 1, false])
    })
    it('the file is refused at once: says so, because nobody has said anything yet', async () => {
        installText('works')
        mount()
        server.put = async () => { throw fail(403) }
        await start()
        expect([session.state.value, session.problem.value]).toEqual(['failed', 'document'])
    })
    it('the storage is full, and somebody talks already: text and sound stay', async () => {
        installText('works')
        mount()
        const put = server.put
        server.put = async (url, content, options) => {
            if (url.endsWith('.webm')) return put(url, content, options)
            await new Promise(resolve => setTimeout(resolve, 4000))
            throw fail(507)
        }
        await start({ keep: 'text-audio' })
        await say('Guten Morgen.', 1)
        await pass(20_000)
        expect([session.state.value, session.hasOnlyText.value, session.collectedText.value.includes('Guten Morgen.')]).toEqual(['recording', true, true])
        fake.capture.stopCapture = () => new Blob(['sound'])
        await stop(120_000)
        expect([session.isTextUnsaved.value, session.getText().includes('Guten Morgen.'), session.audioFile.value.name.endsWith('.webm')]).toEqual([true, true, true])
    })
})
