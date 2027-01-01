import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
const server = vi.hoisted(() => ({ post: async () => ({}) }))
vi.mock('@nextcloud/axios', () => ({ default: Object.assign(options => server.dav(options), {
    get: (...args) => server.get(...args), put: (...args) => server.put(...args), post: (...args) => server.post(...args),
}) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, { fileId } = {}) => path.replace('{fileId}', fileId), generateOcsUrl: path => path }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: (...args) => { server.uploadArgs = args; return server.upload } }))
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
let isOccupied = () => false
const pass = ms => vi.advanceTimersByTimeAsync(ms)
const nameOf = url => decodeURIComponent(url.split('/').pop())
const fail = status => Object.assign(new Error(`${status}`), { response: { status } })

/** What Text does: 'works', 'refused' (says "loaded" without an editor), 'never' answers, 'offline' stores nothing, 'fails' says so */
let nextcloud = 35
function installText(kind) {
    text = { kind, tiptap: null, hidden: null, saves: 0 }
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        const isOld = nextcloud < 35
        // Up to 34 there is an editor from the beginning, but not on the page. TipTap throws if it has no view at all.
        const hidden = text.hidden = isOld ? createFakeTiptap() : null
        if (nextcloud === 34) hidden.view.dom = document.createElement('div')
        if (nextcloud === 33) Object.defineProperty(hidden.view, 'dom', { configurable: true, get() { throw new Error('The editor view is not available') } })
        const old = isOld ? { vm: { $children: [{ editor: hidden, $children: [] }] }, onLoaded: (tell) => { if (text.kind !== 'never') setTimeout(tell) } } : {}
        if (text.kind === 'never') return { ...old, destroy() {} }
        if (text.kind !== 'refused') {
            text.tiptap = hidden ?? createFakeTiptap()
            el.innerHTML = '<div class="ProseMirror"></div>'
            if (isOld) Object.defineProperty(hidden.view, 'dom', { configurable: true, value: el.firstChild })
            else el.firstChild.editor = text.tiptap
        }
        if (!isOld) setTimeout(onLoaded)
        return {
            ...old,
            save: async () => {
                text.saves++
                if (text.kind === 'fails') throw new Error('Request failed with status code 500')
                if (text.kind === 'works') stored.get([...stored.keys()].findLast(name => name.endsWith('.md'))).content = text.tiptap.getText()
            },
            destroy() { el.innerHTML = '' },
            insertAtCursor() {},
        }
    } } }
}

function mount(options = {}) {
    const files = useTranscriptFiles({ userId: 'anna', folder: 'Scribe' })
    app = createApp({ setup() { session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files, isOccupied: what => isOccupied(what), ...options }); return () => null } })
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
    server.upload = { stop: vi.fn(), finish: vi.fn(async () => true), cancel: vi.fn(), hasEndedEarly: () => false, duration: () => 60, pause() {}, resume() {} }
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
        activeProvider: ref('webspeech'), connectionState: ref('connected'), hasStopped: ref(false), connectStep: ref('ready'), transcriptionLag: ref(0),
        getProviderInfo: () => ({ supportsDiarization: false }),
    }
    fake.capture = {
        micLevel: ref(0), screenLevel: ref(0), elapsedSeconds: ref(0), exactSeconds() { return this.elapsedSeconds.value }, formattedTime: ref(''), isRecording: ref(false),
        startCapture: async () => {}, stopCapture: () => null, discardPrepared() {}, getStream: () => null, pauseCapture() {}, resumeCapture() {}, prepareDisplay: async () => {},
    }
})
afterEach(() => {
    app?.unmount()
    vi.useRealTimers()
    delete window.OCA
})

// 33 stands for a Text whose editor has no view until it is shown
describe.each([35, 34, 33])('a document that does not open (Nextcloud %i)', (version) => {
    beforeEach(() => { nextcloud = version })
    afterEach(() => {
        // Whatever is written there, nobody would ever see
        if (text.kind === 'refused' && text.hidden) expect(text.hidden.getText().trim()).toBe('')
        nextcloud = 35
    })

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
        expect(server.upload.finish).toHaveBeenCalledWith(expect.objectContaining({ isEdited: false, tail: 0, fileId: 7 }), { isAllThereIs: false })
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

describe.each([35, 34])('a document that Text has opened (Nextcloud %i)', (version) => {
    beforeEach(() => { nextcloud = version })
    afterEach(() => { nextcloud = 35 })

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
async function openExisting({ isReadonly = false, content = '', name = 'Alt', heading = name } = {}, words = 'Der Saal kostet 500 Euro. Der Hauptschalter ist im Keller.') {
    installText('works')
    stored.set(`${name}.md`, { content, etag: 1 })
    mount()
    session.open({ fileId: 7, title: name, path: `Scribe/${name}.md` }, element())
    await pass(20)
    text.tiptap.commands.setContent(`<h1>${heading}</h1><p>${words}</p>`)
    storeNow()
    await pass(2000)
    const isClosed = session.close() // as it is now, it counts as stored
    await pass(5000)
    expect(await isClosed).toBe(true)
    const opened = text.tiptap
    opened.isEditable = !isReadonly
    const create = window.OCA.Text.createEditor
    window.OCA.Text.createEditor = async (options) => { const editor = await create(options); options.el.firstChild.editor = text.tiptap = opened; return editor }
    session.open({ fileId: 7, title: name, path: `Scribe/${name}.md` }, element())
    await pass(2000)
}
const settle = async (promise, ms = 60_000) => { let result = 'never'; promise.then((value) => { result = value }, (err) => { result = err }); await pass(ms); return result }

describe('a title with signs a file name cannot have', () => {
    it('is read from the document, and the file keeps its name', async () => {
        await openExisting({ name: 'Was kostet das- (2)', heading: 'Was kostet das?' })
        expect([session.title.value, session.file.value.path]).toEqual(['Was kostet das? (2)', 'Scribe/Was kostet das- (2).md'])
        // Nothing was written for that
        expect(text.tiptap.state.doc.firstChild.textContent).toBe('Was kostet das?')
    })
    it('another title, given in the field, is the one that counts', async () => {
        await openExisting({ name: 'Was kostet das-', heading: 'Was kostet das?' })
        const result = await settle(session.rename('Fest: Planung'))
        expect([result, session.title.value, text.tiptap.state.doc.firstChild.textContent]).toEqual([true, 'Fest: Planung', 'Fest: Planung'])
    })
    it('renamed in Files: the field has the new name', async () => {
        await openExisting({ name: 'Winterfest', heading: 'Was kostet das?' })
        expect(session.title.value).toBe('Winterfest')
    })
})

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
    it.each([['throws', () => { throw new Error('broken') }], ['fails later', async () => { throw new Error('broken') }]])('the recorder %s at the end: the text is stored, and the page does not stay at "Writing down the last words"', async (name, stopCapture) => {
        installText('works')
        mount()
        await start({ keep: 'text-audio' })
        await say('Guten Morgen.', 1)
        fake.capture.stopCapture = stopCapture
        session.stop().catch(() => {})
        await pass(60_000)
        expect([session.state.value, session.audioFailed.value]).toEqual(['done', true])
        expect(Object.values(contents())[0]).toContain('Guten Morgen.')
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
    describe('the server is told which sound belongs to which transcript', () => {
        const links = () => server.post.mock.calls.filter(([url]) => url.endsWith('/sounds')).map(([url, data]) => [Number(url.match(/(\d+)\/sounds$/)[1]), data.soundId])
        beforeEach(() => { server.post = vi.fn(async () => ({ data: {} })) })
        afterEach(() => { server.post = async () => ({}) })
        const record = async () => {
            installText('works')
            mount()
            await start({ keep: 'text-audio' })
            await say('Guten Morgen.', 1)
            fake.capture.stopCapture = () => new Blob(['sound'])
        }
        it('as soon as both are stored, once', async () => {
            await record()
            await stop()
            await pass(5000)
            expect(links()).toEqual([[session.file.value.fileId, session.audioFile.value.fileId]])
            expect(session.soundsLinked.value).toBe(1)
        })
        it('also if the sound arrives when the transcript is closed already', async () => {
            const put = server.put
            server.put = async (...args) => { if (args[0].endsWith('.webm')) await new Promise(resolve => setTimeout(resolve, 200_000)); return put(...args) }
            await record()
            await stop(70_000)
            const { fileId } = session.file.value
            expect(links()).toEqual([])
            await session.close({ isSure: true })
            await pass(200_000)
            expect(links()).toEqual([[fileId, expect.any(Number)]])
            // The page shows something else, and what plays there has nothing to do with it
            expect(session.soundsLinked.value).toBe(0)
        })
        it('a refusal does no harm', async () => {
            server.post = vi.fn(async () => { throw fail(500) })
            await record()
            await stop(20_000)
            expect([session.state.value, session.audioFailed.value, session.isTextUnsaved.value]).toEqual(['done', false, false])
        })
        it('nothing without a sound', async () => {
            installText('works')
            mount()
            await start()
            await say('Guten Morgen.', 1)
            await stop()
            expect(links()).toEqual([])
        })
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
            // Only the last one counts
            expect([await Promise.all(both), [...stored.keys()], titleOf('Budget 2027.md'), session.title.value]).toEqual([[false, true], ['Budget 2027.md'], 'Budget 2027', 'Budget 2027'])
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
    describe('a new title, and from there into the text to type on', () => {
        let place, opens, lost, moves
        const focused = () => document.activeElement
        const attached = []
        const inPage = (tag) => { const element = document.body.appendChild(document.createElement(tag)); attached.push(element); return element }
        /** One key after the other, wherever the focus is */
        async function type(words, ms = 110) {
            for (const letter of words) {
                if (focused().closest('.ProseMirror')) text.tiptap.view.dispatch(text.tiptap.state.tr.insertText(letter, text.tiptap.state.selection.from))
                else lost += letter
                await pass(ms)
            }
        }
        const goThere = () => { place.firstChild.focus(); text.tiptap.commands.setTextSelection(text.tiptap.state.doc.content.size - 3) }
        const goAway = () => { const button = inPage('button'); button.focus() }
        /** What the page asks before it is left, see warnBeforeLeaving() in App.vue */
        const asks = () => session.isBusy.value || session.isTextUnsaved.value || session.soundsUnderWay.value > 0 || session.isTitleComing.value
        const heading = () => text.tiptap.getText().split('\n')[0]
        beforeEach(async () => {
            lost = ''
            await openExisting()
            const own = window.OCA.Text.createEditor
            opens = 0
            window.OCA.Text.createEditor = async (options) => {
                const editor = await own(options)
                opens++
                place = options.el
                document.body.append(place)
                place.firstChild.tabIndex = 0
                return editor
            }
            await settle(session.close())
            session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, element())
            await pass(200)
            moveFiles()
            const dav = server.dav
            moves = []
            server.dav = (options) => { if (options.method === 'MOVE') moves.push(nameOf(options.headers.Destination)); return dav(options) }
        })
        afterEach(() => { place.remove(); attached.splice(0).forEach(element => element.remove()) })

        it('40 words: all there, and the document was not closed once', async () => {
            const renamed = session.rename('Budget')
            goThere()
            const words = Array.from({ length: 40 }, (_, i) => ` w${i}`).join('')
            await type(words)
            await pass(60_000) // thinking, or in another program
            await type(' Ende')
            expect([opens, lost, [...stored.keys()], session.title.value, heading()]).toEqual([1, '', ['Alt.md'], 'Budget', 'Budget'])
            expect(text.tiptap.getText()).toContain(`${words} Ende`)
            expect([session.isWaitingForUser.value, asks()]).toEqual([true, true])
            goAway()
            await pass(5000)
            expect([await renamed, moves, session.isWaitingForUser.value, asks()]).toEqual([true, ['Budget.md'], false, false])
            expect(stored.get('Budget.md').content).toContain(`${words} Ende`)
        })
        it.each([['a click on an empty place', () => focused().blur()], ['a button', goAway], ['the frame of Text around the text', () => { place.tabIndex = -1; place.focus() }]])('then %s: the file gets its title', async (name, leave) => {
            session.rename('Budget')
            goThere()
            await type(' eins')
            await pass(5000)
            expect(moves).toEqual([])
            leave()
            await pass(5000)
            expect([[...stored.keys()], stored.get('Budget.md').content.includes(' eins')]).toEqual([['Budget.md'], true])
        })
        it('a menu of the editor belongs to the text, although it stands elsewhere on the page', async () => {
            const content = inPage('div')
            content.id = 'content-vue'
            const popper = inPage('div')
            popper.className = 'v-popper__popper'
            const entry = popper.appendChild(document.createElement('button'))
            session.rename('Budget')
            goThere()
            entry.focus()
            await pass(5000)
            expect(moves).toEqual([])
            content.appendChild(document.createElement('button')).focus()
            entry.focus() // now it is one of ours
            await pass(5000)
            expect(moves).toEqual(['Budget.md'])
        })
        it('somebody comes back into the text while it is being stored: it is not closed under them', async () => {
            session.rename('Budget')
            slowly(1000)
            await pass(300)
            goThere()
            await type(' eins zwei')
            await pass(3000)
            expect([opens, lost, moves]).toEqual([1, '', []])
            goAway()
            await pass(5000)
            expect([moves, stored.get('Budget.md').content.includes('eins zwei')]).toEqual([['Budget.md'], true])
        })
        it('what others change does not keep it waiting', async () => {
            session.rename('Budget')
            const typing = setInterval(() => text.tiptap.type('', 'und '), 100)
            await pass(5000)
            clearInterval(typing)
            expect(moves).toEqual(['Budget.md'])
        })
        it('several titles: only the last one counts, and no file "(2)"', async () => {
            const all = ['Budget', 'Budget 2', 'Budget 2027'].map((title) => { const renamed = session.rename(title); goThere(); return renamed })
            await type(' eins')
            goAway()
            await pass(10_000)
            expect([await Promise.all(all), moves, session.title.value, heading()]).toEqual([[false, false, true], ['Budget 2027.md'], 'Budget 2027', 'Budget 2027'])
        })
        it('the old title again: the file stays as it is', async () => {
            session.rename('Budget')
            goThere()
            await type(' eins')
            session.rename('Alt')
            goAway()
            await pass(5000)
            expect([moves, opens, heading(), asks()]).toEqual([[], 1, 'Alt', false])
        })
        it('a newer title while the file gets the one before', async () => {
            const first = session.rename('Budget')
            for (let i = 0; i < 100 && !moves.length; i++) await pass(20)
            const second = session.rename('Budget 2027')
            await pass(20_000)
            await Promise.all([first, second])
            expect([moves, [...stored.keys()], session.title.value, heading()]).toEqual([['Budget.md', 'Budget 2027.md'], ['Budget 2027.md'], 'Budget 2027', 'Budget 2027'])
        })
        it('"New" and another transcript bring the title, although the cursor is still in the text', async () => {
            session.rename('Budget')
            goThere()
            await type(' eins')
            const closed = session.close()
            await pass(5000)
            expect([await closed, [...stored.keys()], stored.get('Budget.md').content.includes(' eins')]).toEqual([true, ['Budget.md'], true])
        })
        it.each(['refused', 'never'])('the document does not come back (Text %s): nothing that was typed is missing', async (kind) => {
            vi.spyOn(console, 'error').mockImplementation(() => {})
            session.rename('Budget').catch(() => {})
            goThere()
            await type(' zwei drei')
            window.OCA.Text.createEditor = async ({ onLoaded }) => { if (kind === 'refused') setTimeout(onLoaded); return { destroy() {} } }
            await pass(60_000)
            goAway()
            await pass(120_000)
            expect(lost).toBe('')
            expect(stored.get('Budget.md').content).toContain(' zwei drei')
        })
        it('the server refuses the title: the old one is back, and everything typed is there', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {})
            server.dav = async () => { throw fail(403) }
            const renamed = session.rename('Budget').catch(err => err.message)
            goThere()
            await type(' zwei')
            goAway()
            await pass(5000)
            expect([await renamed, session.title.value, heading(), asks()]).toEqual(['403', 'Alt', 'Alt', false])
            expect(text.tiptap.getText()).toContain(' zwei')
        })
        it('… and as long as a new title has not reached its file, the page asks', async () => {
            session.rename('Budget')
            goThere()
            for (let i = 0; i < 60; i++) {
                await type(' ja')
                await pass(2000)
            }
            expect([stored.has('Budget.md'), asks()]).toEqual([false, true])
        })
        it('waits as well while something is open that needs the document', async () => {
            isOccupied = what => what === 'title'
            session.rename('Budget')
            await pass(5000)
            expect(moves).toEqual([])
            isOccupied = () => false
            await pass(3000)
            expect(moves).toEqual(['Budget.md'])
        })

        describe('the more accurate text comes', () => {
            const change = vi.fn(async () => ({ data: { isReplaced: true } }))
            beforeEach(() => change.mockClear())
            it('while the cursor stands in the text: it waits, and says so', async () => {
                goThere()
                const replaced = session.replaceText(change)
                await type(' eins zwei')
                await pass(60_000)
                expect([change.mock.calls.length, opens, lost, session.isTextComing.value && session.isWaitingForUser.value]).toEqual([0, 1, '', true])
                goAway()
                await pass(5000)
                await replaced
                expect([change.mock.calls.length, session.isTextComing.value, stored.get('Alt.md').content.includes(' eins zwei')]).toEqual([1, false, true])
            })
            it('together with a title: both wait, and both come', async () => {
                session.rename('Budget')
                goThere()
                const replaced = session.replaceText(change)
                await type(' eins')
                expect([session.isTitleComing.value, session.isTextComing.value, session.isWaitingForUser.value]).toEqual([true, true, true])
                goAway()
                await pass(10_000)
                await replaced
                expect([moves, change.mock.calls.length]).toEqual([['Budget.md'], 1])
            })
            it('and a title waits for the dialog of the minutes: the text comes, because that dialog waits for it', async () => {
                // See isOccupied() in App.vue. "You can enter names as soon as the more accurate text is ready."
                isOccupied = what => what === 'title'
                session.rename('Budget')
                await pass(1000)
                session.replaceText(change).catch(() => {})
                await pass(60_000)
                const hasCome = change.mock.calls.length
                isOccupied = () => false
                await pass(10_000)
                expect(hasCome).toBe(1)
            })
            it('and somebody opens another transcript, with a title and the text both waiting: neither holds it up', async () => {
                session.rename('Budget')
                goThere()
                session.replaceText(change).catch(() => {})
                await type(' eins')
                expect(await settle(session.close(), 20_000)).toBe(true)
                expect([moves, stored.get('Budget.md').content.includes(' eins')]).toEqual([['Budget.md'], true])
            })
            it('but nobody wants it any more, or something else is open: the document stays as it is', async () => {
                goThere()
                let isWanted = true
                const dismissed = session.replaceText(change, () => isWanted).catch(err => err.message)
                await pass(1000)
                isWanted = false
                await pass(1000)
                expect([await dismissed, change.mock.calls.length, opens]).toEqual(['Nobody wants it any more', 0, 1])
                const late = session.replaceText(change).catch(err => err.message)
                await pass(1000)
                expect(await settle(session.close())).toBe(true)
                expect([await late, change.mock.calls.length]).toEqual(['Something else is shown', 0])
            })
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
    it.each([500, 502, 503, 504, 507])('the server has a fault (%i) in the moment of the start: it goes on, and everything is in the file afterwards', async (status) => {
        installText('works')
        mount()
        const put = server.put
        server.put = async () => { throw fail(status) }
        await start()
        await pass(10_000)
        expect([session.state.value, session.hasOnlyText.value]).toEqual(['recording', true])
        await say('Guten Morgen.', 12)
        server.put = put
        await stop()
        expect([Object.values(contents()).filter(text => text.includes('Guten Morgen.')).length, copies(), session.isTextUnsaved.value]).toEqual([1, 1, false])
    })
    it('a proxy says 504, but the server has made the file: no empty one is left beside the transcript', async () => {
        installText('works')
        mount()
        const put = server.put
        let isFirst = true
        server.put = async (...args) => {
            const answer = await put(...args)
            if (!isFirst) return answer
            isFirst = false
            throw fail(504)
        }
        await start()
        await say('Guten Morgen.', 12)
        await stop()
        expect([Object.values(contents()).map(text => text.includes('Guten Morgen.')), session.isTextUnsaved.value]).toEqual([[true], false])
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

describe.each([35, 34])('the overview of a document that does not open (Nextcloud %i)', (version) => {
    beforeEach(() => { nextcloud = version })
    afterEach(() => { nextcloud = 35 })

    it('can be written during the recording, and stands in the file', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        expect([session.hasNotes.value, session.isReadonly.value]).toEqual([true, false])
        await say('Guten Morgen.', 12)
        expect(session.notes.canWrite()).toBe(true)
        await session.notes.add({ kind: 'task', person: 'Anna', text: 'Anrufen', at: 12 })
        session.renameSpeaker(session.speakers.value[0].id, 'Eva')
        expect(session.notes.notes.value).toEqual([{ kind: 'task', person: 'Eva', text: 'Anrufen', at: 12 }])
        await stop()
        expect(Object.values(contents())[0]).toContain('---\n\n## Overview\n\n#### Tasks\n\n- [ ] Eva: Anrufen *(00:00:12)*\n\n## Transcript\n\n**Eva** *(00:00:12')
        expect(session.getText()).toContain('Overview\n\nTasks\n\nEva: Anrufen (00:00:12)\n\nTranscript\n\nEva (00:00:12')
        expect([session.hasNotes.value, session.isReadonly.value, session.notes.notes.value.length]).toEqual([true, true, 1])
    })

    it('is a reason to keep the file, also if nobody has said anything', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await session.notes.add({ kind: 'point', person: '', text: 'Paul fehlt', at: 3 })
        await stop()
        expect(Object.values(contents())[0]).toContain('- Paul fehlt *(00:00:03)*')
    })

    it('does not come back in the next recording', async () => {
        installText('refused')
        mount()
        await start()
        await pass(11_000)
        await session.notes.add({ kind: 'point', person: '', text: 'Paul fehlt', at: 3 })
        await stop()
        await start()
        await pass(11_000)
        expect(session.notes.notes.value).toEqual([])
    })
})

it('an entry written down after the end is not called saved either if it is not', async () => {
    installText('works')
    mount()
    await start()
    await say('Guten Morgen.', 1)
    await stop()
    await pass(2000)
    text.kind = 'fails'
    await session.notes.add({ kind: 'point', person: '', text: 'Paul fehlt', at: null })
    await pass(5000)
    expect(session.isTextUnsaved.value).toBe(true)
    text.kind = 'works'
    session.saveAgain()
    await pass(100)
    expect(session.isTextUnsaved.value).toBe(false)
})

it('the overview can be used although the server makes no file, and goes into the one that comes later', async () => {
    installText('works')
    mount()
    const put = server.put
    let isFull = true
    server.put = async (url, content, options) => {
        if (!isFull) return put(url, content, options)
        await new Promise(resolve => setTimeout(resolve, 4000))
        throw fail(507)
    }
    await start()
    await say('Guten Morgen.', 1)
    await pass(20_000)
    expect([session.file.value, session.hasNotes.value, session.isReadonly.value, session.notes.canWrite()]).toEqual([null, true, false, true])
    const whose = session.notesOf.value
    await session.notes.add({ kind: 'decision', person: '', text: 'Der Stadtpark', at: 2 })
    await stop(120_000)
    expect([session.isTextUnsaved.value, session.file.value, session.notes.notes.value.length]).toEqual([true, null, 1])
    expect(session.getText()).toContain('Der Stadtpark (00:00:02)')
    isFull = false
    await pass(5 * 60_000)
    expect([session.isTextUnsaved.value, stored.size]).toEqual([false, 1])
    expect(Object.values(contents())[0]).toContain('- Der Stadtpark *(00:00:02)*')
    // Still the same ones: a form that is open stays
    expect(session.notesOf.value).toBe(whose)
})

it('two entries while the first one is still on its way: the second one is looked at as well', async () => {
    installText('works')
    mount()
    await start()
    await say('Guten Morgen.', 1)
    await stop()
    await pass(2000)
    const get = server.get
    server.get = async (...args) => { const answer = await get(...args); await new Promise(resolve => setTimeout(resolve, 3000)); return answer }
    session.notes.add({ kind: 'point', person: '', text: 'Paul fehlt', at: null })
    await pass(1000)
    text.kind = 'offline'
    session.notes.add({ kind: 'point', person: '', text: 'Eva kommt später', at: null })
    await pass(4000)
    await pass(20_000)
    expect(session.isTextUnsaved.value).toBe(true)
})

async function begin(work, ms = 30_000) { const done = work.catch(err => err); await pass(ms); return done }

describe('called saved, or closed, too early', () => {
    const element = () => document.createElement('div')
    it('the better text takes the place of an empty file: decisions that are not stored yet are not called saved', async () => {
        installText('refused')
        mount({ improves: true })
        await start()
        await pass(11_000)
        await say('Guten Morgen.', 12)
        await session.notes.add({ kind: 'decision', person: '', text: 'Wir nehmen Gruber', at: 12 })
        refuses = (method, url, content) => method === 'PUT' && content !== ''
        await stop()
        expect(session.isTextUnsaved.value).toBe(true)
        refuses = () => false
        const [name] = stored.keys()
        // As ReworkService: the file is unchanged since finish(), so its body is replaced
        await begin(session.replaceText(async () => {
            const file = stored.get(name)
            if (file.content !== '') return { data: { isReplaced: false } }
            stored.set(name, { ...file, content: '**Anna** *(00:00:12 - 00:00:13)*\n\nGuten Morgen.\n', etag: file.etag + 1 })
            return { data: { isReplaced: true } }
        }))
        await pass(60_000)
        const isSomewhere = Object.values(contents()).some(content => content.includes('Wir nehmen Gruber'))
        expect({ isSomewhere, saysSaved: !session.isTextUnsaved.value }).not.toEqual({ isSomewhere: false, saysSaved: true })
    })

    describe('going on with a dictation that is not stored', () => {
        const unsaved = async () => {
            installText('offline')
            mount()
            await start({ purpose: 'dictation' })
            await say('Der erste Absatz ist wichtig.', 1)
            await stop()
            expect(session.isTextUnsaved.value).toBe(true)
        }
        it('… and nothing is said', async () => {
            await unsaved()
            await begin(session.start({ purpose: 'dictation', goesOn: true, source: 'microphone', keep: 'text', language: 'de', container: element() }), 500)
            await stop()
            expect(Object.values(contents())[0]).not.toContain('Absatz')
            expect(session.isTextUnsaved.value).toBe(true)
        })
        it('… and the microphone is refused', async () => {
            await unsaved()
            fake.capture.startCapture = async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }) }
            await begin(session.start({ purpose: 'dictation', goesOn: true, source: 'microphone', keep: 'text', language: 'de', container: element() }), 500)
            expect(session.state.value).toBe('failed')
            await session.giveUp()
            expect(session.state.value).toBe('done')
            await pass(20_000)
            expect(Object.values(contents())[0]).not.toContain('Absatz')
            expect(session.isTextUnsaved.value).toBe(true)
        })
    })

    describe('typed while the page looks whether everything is stored', () => {
        const open = async () => {
            installText('works')
            stored.set('Alt.md', { content: '', etag: 1 })
            mount()
            await begin(session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, element()), 2000)
            const get = server.get
            // Half a second, as on an ordinary server
            server.get = async (url) => { const answer = await get(url); await new Promise(resolve => setTimeout(resolve, 500)); return answer }
        }
        it.each([
            ['a new title', () => session.rename('Budget')],
            ['closing', () => session.close()],
            ['the better text', () => session.replaceText(async () => ({ data: { isReplaced: false } }))],
        ])('%s', async (what, act) => {
            await open()
            text.tiptap.type('', 'Eins ')
            const work = act().catch(err => err)
            await pass(200)
            text.tiptap.type('', 'Zwei ')
            await pass(5000)
            await work
            expect(stored.get('Alt.md').content).toContain('Zwei')
        })
        it('the better text waits as long as somebody goes on typing, and nothing counts as unsaved for that', async () => {
            await open()
            const change = vi.fn(async () => ({ data: { isReplaced: true } }))
            const { tiptap } = text
            tiptap.type('', 'Eins ')
            const typing = setInterval(() => tiptap.type('', 'und '), 100)
            const result = await begin(session.replaceText(change), 5000)
            clearInterval(typing)
            expect([result.message, change.mock.calls.length, session.isTextUnsaved.value, session.isTextAway.value]).toEqual(['Somebody is typing', 0, false, false])
            expect(session.getText()).toContain('Eins')
        })
    })

    it('the server never answers when it puts in the better text: after a new title, "New" still leads on', async () => {
        installText('works')
        stored.set('Alt.md', { content: '', etag: 1 })
        mount()
        await begin(session.open({ fileId: 7, title: 'Alt', path: 'Scribe/Alt.md' }, element()), 2000)
        session.replaceText(() => new Promise(() => {})).catch(() => {})
        await pass(1000)
        session.rename('Budget').catch(() => {})
        let isClosed = false
        session.close().then(() => { isClosed = true })
        await pass(10 * 60_000)
        expect(isClosed).toBe(true)
    })
})

describe('the title has the time of the start, rounded down to the quarter of an hour', () => {
    const DAY = '28. Dez. 2026'
    const names = () => [...stored.keys()]
    const move = async (options) => {
        const [from, to] = [nameOf(options.url), nameOf(options.headers?.Destination ?? '')]
        if (stored.has(to)) throw fail(412)
        stored.set(to, { ...stored.get(from), id: idOf(from) })
        stored.delete(from)
        return {}
    }
    /** One recording from its start to its end; "New" afterwards */
    async function record(hour, minute, options = {}) {
        vi.setSystemTime(new Date(2026, 11, 28, hour, minute, 20))
        fake.segments = []
        await start(options)
        await say('Guten Morgen.', 1)
        await stop()
    }
    const recordNext = async (...args) => { await session.close({ isSure: true }); await record(...args) }
    beforeEach(() => {
        document.documentElement.lang = 'de'
        installText('works')
        const dav = server.dav
        server.dav = options => options.method === 'MOVE' ? move(options) : dav(options)
        mount()
    })
    afterEach(() => { document.documentElement.lang = '' })

    it.each([['meeting', 'Meeting'], ['dictation', 'Dictation'], ['captions', 'Lecture']])('%s: the line below it keeps the exact one', async (purpose, name) => {
        await record(9, 9, { purpose, keepCaptions: true })
        expect(names()).toEqual([`${name}, ${DAY}, 9.00.md`])
        expect(session.title.value).toBe(`${name}, ${DAY}, 9.00`)
        const [heading, , line] = Object.values(contents())[0].split('\n')
        expect(heading).toContain(`${name}, ${DAY}, 9.00`)
        expect(Object.values(contents())[0]).toMatch(/Scribe - 28\.12\.2026, 09:09:2\d/)
        expect(line).not.toContain('09:00')
    })
    it('several in the same quarter: the minute, and a number only for the third', async () => {
        await record(9, 2)
        await recordNext(9, 7)
        await recordNext(9, 7)
        await recordNext(9, 16)
        expect(names()).toEqual(['9.00', '9.07', '9.07 (2)', '9.15'].map(time => `Meeting, ${DAY}, ${time}.md`))
        expect(session.title.value).toBe(`Meeting, ${DAY}, 9.15`)
    })
    it('counts from when it really begins, not from the click', async () => {
        vi.setSystemTime(new Date(2026, 11, 28, 9, 14, 0))
        const connect = fake.engine.connect
        fake.engine.connect = async (own) => { await new Promise(resolve => setTimeout(resolve, 120_000)); return connect(own) }
        const { isStarted } = await start()
        await pass(125_000)
        await isStarted
        expect(names()).toEqual([`Meeting, ${DAY}, 9.15.md`])
    })
    it('what was read along and is kept at the end has the time of its beginning', async () => {
        vi.setSystemTime(new Date(2026, 11, 28, 9, 9, 0))
        await start({ purpose: 'captions' })
        await say('Guten Morgen.', 1)
        await pass(50 * 60_000)
        const kept = session.keepCaptions()
        await pass(2000)
        await kept
        expect(names()).toEqual([`Lecture, ${DAY}, 9.00.md`])
    })
    it('the sound has the same name as the text, also alone', async () => {
        fake.capture.stopCapture = () => new Blob(['sound'])
        await record(9, 2, { keep: 'text-audio' })
        await recordNext(9, 7, { keep: 'text-audio' })
        expect(names().sort()).toEqual(['9.00.md', '9.00.webm', '9.07.md', '9.07.webm'].map(end => `Meeting, ${DAY}, ${end}`))
        await recordNext(10, 41, { keep: 'audio' })
        await recordNext(10, 44, { keep: 'audio' })
        expect(names().slice(4)).toEqual(['10.30.webm', '10.44.webm'].map(end => `Meeting, ${DAY}, ${end}`))
    })
    it('the file cannot be created at first: the text takes the minute as well before a number', async () => {
        await record(9, 2)
        await session.close({ isSure: true })
        const put = server.put
        server.put = async (url, content, ...rest) => { if (content === '') { await new Promise(resolve => setTimeout(resolve, 8000)); throw fail(500) } return put(url, content, ...rest) }
        await record(9, 7)
        expect(names()).toEqual(['9.00', '9.07'].map(time => `Meeting, ${DAY}, ${time}.md`))
    })
    it('a title given by hand stays, and so does that of a dictation that goes on', async () => {
        await record(9, 2, { purpose: 'dictation' })
        const renamed = session.rename('Umzug')
        await pass(5000)
        await renamed
        vi.setSystemTime(new Date(2026, 11, 28, 10, 41, 0))
        await start({ purpose: 'dictation', goesOn: true })
        await say('Noch etwas.', 1)
        await stop()
        expect([session.title.value, names()]).toEqual(['Umzug', ['Umzug.md']])
        await recordNext(9, 7, { purpose: 'dictation' })
        expect(session.title.value).toBe(`Dictation, ${DAY}, 9.00`) // free again
    })
    it('the more accurate text leaves it as it is', async () => {
        await record(14, 37)
        const replaced = session.replaceText(async () => ({ data: { isReplaced: true } }))
        await pass(5000)
        await replaced
        expect([session.title.value, names()]).toEqual([`Meeting, ${DAY}, 14.30`, [`Meeting, ${DAY}, 14.30.md`]])
    })
})

describe('“Only on this device”, chosen in another tab since the page was opened', () => {
    const settle = () => pass(50)
    it('the page promises no more accurate text, and no sound goes', async () => {
        let answer
        mount({ improves: () => true, mayImprove: () => new Promise(resolve => { answer = resolve }) })
        await start()
        const mayLeave = server.uploadArgs[2]
        const may = mayLeave()
        answer(false)
        await settle()
        expect(await may).toBe(false)
        expect(server.upload.cancel).toHaveBeenCalled()
        expect(session.goesOnWith.value).toBe(null)
        await say('Guten Morgen.', 12)
        await stop()
        expect(server.upload.finish).not.toHaveBeenCalled()
        expect(session.getText()).toContain('Guten Morgen.')
    })
    it('something looser than the page has said does not count for this recording', async () => {
        server.uploadArgs = null
        mount({ improves: () => false, mayImprove: async () => true })
        await start()
        await settle()
        expect([server.uploadArgs, session.goesOnWith.value]).toEqual([null, null])
    })
    it('as long as the server does not say, the recording goes on and the promise stays', async () => {
        mount({ improves: () => true, mayImprove: async () => { throw new Error('away') } })
        await start()
        await settle()
        await expect(server.uploadArgs[2]()).rejects.toThrow('away')
        expect([session.state.value, session.goesOnWith.value]).toEqual(['recording', 'text'])
    })
    it('it is asked once, and a recording that is running goes on as it began', async () => {
        const mayImprove = vi.fn(async () => true)
        mount({ improves: () => true, mayImprove })
        await start()
        await settle()
        mayImprove.mockResolvedValue(false)
        expect(await server.uploadArgs[2]()).toBe(true)
        expect([mayImprove.mock.calls.length, session.goesOnWith.value]).toEqual([1, 'text'])
    })
})
