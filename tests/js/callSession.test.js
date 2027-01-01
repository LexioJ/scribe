import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
const http = vi.hoisted(() => ({}))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, params = {}) => path.replace(/\{(\w+)\}/g, (match, key) => params[key]), generateOcsUrl: path => path }))
const ai = vi.hoisted(() => ({ run: null }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: (...args) => ai.run(...args) }))

import { showInfo } from '@nextcloud/dialogs'
import { callLook } from '../../src/talk/callLook.js'
import { createFakeNotesServer } from './fakeNotesServer.js'
import { createFakeTextApp } from './fakeTextApp.js'
import { createFakeTiptap } from './fakeTiptap.js'
import { useCallSession } from '../../src/composables/useCallSession.js'
import { createSoundSource } from '../../src/talk/soundSource.js'
import { isAnyRecording } from '../../src/utils/quiet.js'
import { askSettings } from '../../src/utils/settingsNow.js'
import { findKeptNotes } from '../../src/talk/keptNotes.js'
import { addNote, changeNote, readNotes, removeNote } from '../../src/utils/notesDocument.js'

const ROOM = { token: 'abc', displayName: 'Budgetrunde', participantType: 1, type: 2, attributes: 0, objectType: '', callStartTime: 1000, liveTranscriptionLanguageId: 'de' }
const PEOPLE = {
    s1: { key: 'users/anna', name: 'Anna Berger', user: { id: 'anna', displayName: 'Anna Berger' } },
    s2: { key: 'guests/Gerda', name: 'Gerda', user: null },
}
/** Of the WhisperLiveKit server, as the administrators want it now */
let wsUrl = 'wss://speech.example.org/asr'
/** “Only on this device”, as the user wants it now */
let isOffline = false
let findSources // … and what is left then
let made // [provider, address] of every source
let app
let session
let steps
let tiptap
let editorIsBroken
let isStorageFull
let call
let files
let sources
let refused
let stored
let waitingFor
let loading // Whisper loads its model
let broken
let usesRealServer // WhisperLiveKit as it is, with whatever stands behind WebSocket
let server
let appointments // in the calendar of the user

beforeEach(() => {
    server = createFakeNotesServer()
    Object.assign(http, server.axios)
    appointments = []
    http.get = async (url, ...rest) => url.includes('/dav/') ? { data: { ocs: { data: { events: appointments } } } } : server.axios.get(url, ...rest)
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 25, 10))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    steps = []
    sources = []
    refused = []
    waitingFor = []
    loading = undefined
    broken = []
    usesRealServer = false
    editorIsBroken = false
    isStorageFull = false
    stored = new Map()
    vi.stubGlobal('localStorage', { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) })
    window.OCA = {
        Text: {
            createEditor: async ({ el, fileId, onLoaded }) => {
                steps.push(`open ${fileId}`)
                if (editorIsBroken) throw new Error('broken')
                tiptap = createFakeTiptap()
                el.innerHTML = '<div class="ProseMirror"></div>'
                el.firstChild.editor = tiptap
                setTimeout(onLoaded)
                return { save: async () => { steps.push('save'); if (isStorageFull) throw new Error('507') }, destroy: () => steps.push('close') }
            },
        },
    }
    call = {
        token: 'abc', isRunning: true, present: ['s1', 's2'], room: ROOM, people: PEOPLE,
        isActive() { return this.isRunning },
        isPresent(id) { return this.present.includes(id) },
        async getRoom() { steps.push('check'); return this.room },
        loadPeople: vi.fn(async () => {}),
        personOf(id) { return this.people[id] ?? null },
        listPeople() { return Object.values(this.people) },
        onCaption(callback) { this.caption = callback; return () => { this.caption = () => {} } },
        caption() {},
        requestCaptions: vi.fn(async () => {}),
        releaseCaptions: vi.fn(async () => {}),
        onSpeaking(callback) { this.signal = (id, isSpeaking = true) => callback({ session: id, isSpeaking }); return () => { this.signal = () => {} } },
    }
    files = {
        create: vi.fn(async ([title]) => { steps.push(`create ${title}`); return { fileId: 7, path: `Scribe/${title}.md`, title } }),
        share: vi.fn(async () => { steps.push('share') }),
        remove: vi.fn(async () => { steps.push('remove') }),
        isShared: vi.fn(async () => true),
        // What Text has stored
        look: vi.fn(async () => ({ path: 'Scribe/x.md', etag: 'e', content: isStorageFull ? '' : tiptap.getText() })),
    }
    isOffline = false
    findSources = async () => null
    made = []
    const createSource = (provider, options) => {
        made.push([provider, options.wsUrl])
        if (usesRealServer && provider === 'whisperlivekit') {
            steps.push(`connect ${provider}`)
            return createSoundSource({ provider, ...options })
        }
        const source = {
            provider,
            ...options,
            connect: async () => {
                steps.push(`connect ${provider}`)
                waitingFor.push(session.provider.value)
                await loading
                if (refused.includes(provider)) throw new Error('refused')
            },
            // Not every source has to wait for something here
            begin: () => {
                steps.push(`begin ${provider}`)
                if (broken.includes(provider)) throw new Error('broken')
            },
            retry: vi.fn(async () => !refused.includes(provider)),
            finish: vi.fn(async () => { steps.push('finish') }),
            stop: vi.fn(),
        }
        sources.push(source)
        return source
    }
    app = createApp({ setup() { session = useCallSession({ getWsUrl: () => wsUrl, mayUseServer: () => !isOffline, findSources: (...args) => findSources(...args), user: { uid: 'anna', displayName: 'Anna Berger' }, files, getWords: () => [{ word: 'ConnectX', heard: ['Konnektiks'] }], createSource }); return () => null } })
    app.mount(document.createElement('div'))
})
afterEach(() => {
    app.unmount()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

/** Something that tries several times */
async function inTime(work) {
    let isDone = false
    work.then(() => { isDone = true })
    for (let i = 0; !isDone && i < 300; i++) await vi.advanceTimersByTimeAsync(500)
    return work
}
const settle = () => vi.advanceTimersByTimeAsync(200)
async function start(options = {}) {
    const started = session.start({ call, sources: ['talk-captions', 'transformers'], language: 'de', container: document.createElement('div'), ...options })
    await settle()
    await expect(started).resolves.toBeUndefined()
}
/** Somebody speaks: Talk says so again after every short pause */
async function talk(id, seconds) {
    for (let second = 0; second < seconds; second++) {
        if (second % 3 === 0) call.signal(id)
        await vi.advanceTimersByTimeAsync(1000)
    }
}
it('while a call is written down, nothing plays in another window of Scribe', async () => {
    let held = []
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (name, options, work) => { const own = { name }; held.push(own); await work(); held = held.filter(lock => lock !== own) }, query: async () => ({ held }) } })
    try {
        expect(await isAnyRecording()).toBe(false)
        await start()
        expect(await isAnyRecording()).toBe(true)
        app.unmount()
        await vi.advanceTimersByTimeAsync(10)
        expect(await isAnyRecording()).toBe(false)
    } finally {
        delete navigator.locks
    }
})
const say = (session, text, start, end) => sources.at(-1).onSentence({ session, text, start, end })
const header = () => tiptap.getText().split('\n\n')[1]
const lines = () => tiptap.getText().split('\n\n').slice(3).filter(Boolean)

describe('a transcript of a call', () => {
    it('begins after everybody was told, not before', async () => {
        await start()
        expect(session.state.value).toBe('recording')
        expect(steps).toEqual(['check', 'connect talk-captions', 'create Budgetrunde, Dec 25, 2026, 10.00 AM', 'share', 'open 7', 'save', 'begin talk-captions'])
        expect(files.share).toHaveBeenCalledWith(expect.objectContaining({ fileId: 7 }), {
            token: 'abc', canEdit: true, message: 'Scribe is writing down this call. Everyone can read along and edit.',
        })
    })

    it('is named after the appointment, without waiting for a slow calendar', async () => {
        appointments = [{ summary: 'Jour fixe', start: Date.now() / 1000 - 300 }]
        await start()
        expect(files.create).toHaveBeenCalledWith(['Jour fixe, Dec 25, 2026', 'Jour fixe, Dec 25, 2026, 10.00 AM'])
    })

    it('that was cancelled while the language pack is loading does not hold up the next one', async () => {
        loading = new Promise(resolve => setTimeout(resolve, 45_000))
        const options = { call, language: 'de', container: document.createElement('div') }
        session.start({ ...options, sources: ['webspeech'] })
        await settle()
        session.stop()
        expect(session.state.value).toBe('idle')
        loading = undefined
        session.start({ ...options, sources: ['talk-captions'] })
        await settle()
        expect(session.state.value).toBe('recording')
    })

    describe('after a long wait', () => {
        const begin = async (seconds) => {
            loading = new Promise(resolve => setTimeout(resolve, seconds * 1000))
            session.start({ call, sources: ['webspeech'], language: 'de', container: document.createElement('div') })
            await settle()
            sources[0].onStep('language-pack')
            await vi.advanceTimersByTimeAsync(seconds * 1000 + 1000)
        }
        it('nobody is told anything and nothing listens before somebody presses the button', async () => {
            await begin(60)
            expect(session.step.value).toBe('confirm')
            expect(files.create).not.toHaveBeenCalled()
            expect(steps.filter(step => step !== 'check')).toEqual(['connect webspeech'])
            session.startNow()
            await settle()
            expect(session.state.value).toBe('recording')
            expect(steps).toContain('begin webspeech')
        })
        it('it ends with the call, or if somebody cancels', async () => {
            await begin(60)
            call.isActive = () => false
            await vi.advanceTimersByTimeAsync(1100)
            expect(session.state.value).toBe('idle')
            call.isActive = () => true
            await begin(60)
            expect(session.step.value).toBe('confirm')
            session.stop()
            await settle()
            expect(session.state.value).toBe('idle')
            expect(files.create).not.toHaveBeenCalled()
        })
        it('after a short one it begins as always', async () => {
            await begin(10)
            await settle()
            expect(session.state.value).toBe('recording')
        })
    })

    it('no longer offers Whisper once the language pack is there and the document is being prepared', async () => {
        loading = new Promise(resolve => setTimeout(resolve, 5000))
        files.create = () => new Promise(() => {}) // a slow server
        session.start({ call, sources: ['webspeech', 'transformers'], language: 'de', container: document.createElement('div') })
        await settle()
        sources[0].onStep('language-pack-other')
        await vi.advanceTimersByTimeAsync(6000)
        expect(session.state.value).toBe('connecting')
        expect(session.step.value).toBeNull()
    })

    it('spells own words correctly', async () => {
        await start()
        sources[0].onLive({ session: 's1', text: 'Mit Konnektiks' })
        expect(session.live.value.text).toBe('Mit ConnectX')
        say('s1', 'Mit Konnektiks geht es.', 3, 5)
        expect(lines().at(-1)).toBe('Mit ConnectX geht es.')
    })

    it('is read-only for others where guests can join', async () => {
        call.room = { ...ROOM, type: 3 }
        await start()
        expect(files.share).toHaveBeenCalledWith(expect.anything(), { token: 'abc', canEdit: false, message: 'Scribe is writing down this call. Everyone can read along.' })
    })

    it('has the names of the people', async () => {
        await start()
        say('s1', 'Guten Morgen.', 3, 5)
        say('s2', 'Hallo.', 6, 7)
        say('s1', 'Fangen wir an.', 8, 9)
        expect(lines()).toEqual([
            '@Anna Berger (00:00:03 - 00:00:05)', 'Guten Morgen.',
            'Gerda (00:00:06 - 00:00:07)', 'Hallo.',
            '@Anna Berger (00:00:08 - 00:00:09)', 'Fangen wir an.',
        ])
    })

    it('gets names that arrive late', async () => {
        await start()
        call.loadPeople.mockImplementation(async () => { call.people = { ...PEOPLE, s3: { key: 'users/ben', name: 'Ben Wolf', user: { id: 'ben', displayName: 'Ben Wolf' } } } })
        say('s3', 'Ich bin neu.', 3, 5)
        expect(lines()[0]).toBe('Person 1 (00:00:03 - 00:00:05)')
        await settle()
        expect(lines()[0]).toBe('@Ben Wolf (00:00:03 - 00:00:05)')
    })

    describe('a name that Talk does not tell at once', () => {
        const BEN = { key: 'users/ben', name: 'Ben Wolf', user: { id: 'ben', displayName: 'Ben Wolf' } }
        const isKnownFrom = (attempt) => call.loadPeople.mockImplementation(async () => {
            if (call.loadPeople.mock.calls.length < attempt) throw new Error('503')
            call.people = { ...PEOPLE, s3: BEN }
        })
        beforeEach(async () => {
            await start()
            call.loadPeople.mockClear()
        })

        it('is asked for again, for example when the server is busy', async () => {
            isKnownFrom(3)
            say('s3', 'Ich bin neu.', 3, 5)
            say('s1', 'Willkommen.', 6, 7)
            await settle()
            expect(lines()[0]).toBe('Person 1 (00:00:03 - 00:00:05)')
            await vi.advanceTimersByTimeAsync(30_000)
            expect(lines()[0]).toBe('@Ben Wolf (00:00:03 - 00:00:05)')
            const asked = call.loadPeople.mock.calls.length
            await vi.advanceTimersByTimeAsync(60_000)
            expect(call.loadPeople.mock.calls.length).toBe(asked)
        })

        it('counts for everything they said, whoever asked for it', async () => {
            isKnownFrom(99)
            say('s3', 'Ich bin neu.', 3, 5)
            await settle()
            say('s1', 'Willkommen.', 6, 7)
            call.people = { ...PEOPLE, s3: BEN }
            say('s3', 'Danke.', 8, 9)
            expect(lines().filter((line, i) => i % 2 === 0)).toEqual(['@Ben Wolf (00:00:03 - 00:00:05)', '@Anna Berger (00:00:06 - 00:00:07)', '@Ben Wolf (00:00:08 - 00:00:09)'])
        })

        it('is given up after a while', async () => {
            isKnownFrom(99)
            say('s3', 'Ich rufe von einem Telefon an.', 3, 5)
            await vi.advanceTimersByTimeAsync(300_000)
            expect(call.loadPeople.mock.calls.length).toBeGreaterThan(3)
            expect(call.loadPeople.mock.calls.length).toBeLessThan(10)
        })

        it('is not asked for if nobody is known to have spoken', async () => {
            say(null, 'Woher kommt das?', 3, 5)
            await vi.advanceTimersByTimeAsync(60_000)
            expect(lines()[0]).toBe('Person 1 (00:00:03 - 00:00:05)')
            expect(call.loadPeople).not.toHaveBeenCalled()
        })
    })

    it('knows who was speaking already when it began', async () => {
        let shared
        files.share.mockImplementation(() => new Promise(resolve => { shared = resolve }))
        const started = start()
        await settle()
        call.signal('s2')
        call.signal('s1')
        call.signal('s1', false)
        await vi.advanceTimersByTimeAsync(5000)
        shared()
        await settle()
        await started
        expect(sources[0].speaking.speakers()).toEqual(['s2'])
        expect(sources[0].speaking.main(0, 1)).toBe('s2')
    })

    it('shows who is speaking and what', async () => {
        await start()
        const live = (id, text) => sources[0].onLive({ session: id, text })
        live('s1', 'Ich glaube')
        live('s2', 'Nein')
        expect(session.live.value).toMatchObject({ text: 'Nein', person: { name: 'Gerda' } })
        live('s2', '')
        expect(session.live.value).toMatchObject({ text: 'Ich glaube', person: { name: 'Anna Berger' } })
        live('s1', '')
        expect(session.live.value).toBeNull()
    })

    it('knows a sentence that was just said before its text is finished, to write it down by hand', async () => {
        await start()
        await vi.advanceTimersByTimeAsync(9900)
        const live = (id, text) => sources[0].onLive({ session: id, text })
        live('s1', 'Ich')
        await vi.advanceTimersByTimeAsync(2000)
        live('s1', 'Ich bestelle ConnectX für das nächste Jahr')
        live('s2', 'Und jetzt zum nächsten Punkt auf der Liste')
        live('s1', 'Ich bestelle Konnektiks für das nächste Jahr')
        // The voice was a little earlier than the text
        expect(session.notes.latest('task')).toEqual({ kind: 'task', text: 'Ich bestelle ConnectX für das nächste Jahr', person: 'Anna Berger', at: expect.closeTo(8.6, 0) })
        live('s1', '')
        expect(session.notes.latest('task')).toMatchObject({ text: 'Und jetzt zum nächsten Punkt auf der Liste', person: '' })
    })

    it('takes off how far a server is behind: the sentence was said that much earlier, as its finished text will say', async () => {
        await start({ sources: ['whisperlivekit'] })
        await vi.advanceTimersByTimeAsync(15_800)
        sources[0].delay = () => 4
        sources[0].onLive({ session: 's1', text: 'Dann nehmen wir den Turnsaal am' })
        await vi.advanceTimersByTimeAsync(1000)
        expect(session.notes.latest('decision').at).toBeCloseTo(10.5, 0)
        expect(session.notes.readWords().at(-1)).toMatchObject({ start: expect.closeTo(10.5, 0), end: expect.closeTo(12, 0), isOver: true })
        expect(session.notes.delay()).toBe(4)
    })

    it('does not propose half a sentence of Whisper, whose next words take seconds', async () => {
        await start({ sources: ['transformers'] })
        sources[0].onSentence({ session: 's1', text: 'Wir nehmen den siebzehnten April.', start: 1, end: 4 })
        await vi.advanceTimersByTimeAsync(3000)
        sources[0].onLive({ session: 's1', text: 'Und dann sollten wir auch noch' })
        await vi.advanceTimersByTimeAsync(3000)
        expect(session.live.value.text).toBe('Und dann sollten wir auch noch')
        expect(session.notes.latest('decision').text).toBe('Wir nehmen den siebzehnten April.')
    })

    it('leaves out the end of the sentence before: a decision began with ", den geben wir zurück"', async () => {
        await start()
        sources[0].onLive({ session: 's1', text: ', den geben wir zurück' })
        expect(session.live.value.text).toBe('den geben wir zurück')
        expect(session.notes.readWords().at(-1).text).toBe('den geben wir zurück')
        // Nothing has been said yet
        sources[0].onLive({ session: 's1', text: '. ' })
        expect(session.live.value).toBeNull()
    })

    it('knows whether somebody is done: the text does not grow any more', async () => {
        await start()
        const isOver = () => session.notes.readWords().map(passage => passage.isOver)
        const live = (text) => sources[0].onLive({ session: 's1', text })
        live('Dann nehmen wir')
        expect(isOver()).toEqual([false])
        await vi.advanceTimersByTimeAsync(400)
        live('Dann nehmen wir ConnectX')
        await vi.advanceTimersByTimeAsync(400)
        live('Dann nehmen wir ConnectX') // Some servers repeat it all the time
        expect(isOver()).toEqual([false])
        await vi.advanceTimersByTimeAsync(200)
        expect(isOver()).toEqual([true])
    })
})

describe('the agenda of the Agenda Bot', () => {
    let items
    const agenda = () => tiptap.getText().split('\n\n').slice(3, 5)
    beforeEach(() => {
        items = [{ id: 1, number: 1, title: 'Budget', startedAgo: 0, doneAgo: null, isDone: false, isOver: false }, { id: 2, number: 2, title: 'Aufgaben', startedAgo: null, doneAgo: null, isDone: false, isOver: false }]
        const { get } = http
        http.get = async (url, ...rest) => url.endsWith('/abc/agenda') ? { data: { isActive: true, items } } : get(url, ...rest)
    })

    it('has the word of the bot somebody has chosen, also for whoever only reads', async () => {
        const { get } = http
        http.get = async (url, ...rest) => url.endsWith('/abc/agenda') ? { data: { isActive: true, language: 'de_DE', items } } : get(url, ...rest)
        await start()
        await vi.advanceTimersByTimeAsync(2500)
        expect(agenda()[0]).toBe('Tagesordnung')
        expect(session.agendaTitle.value).toBe('Tagesordnung')
    })

    it('stands there before anybody has said a word, and is kept up to date until the end', async () => {
        await start()
        await vi.advanceTimersByTimeAsync(1500)
        expect(agenda()).toEqual(['Agenda', '1. Budget (00:00:01) – now2. Aufgaben'])
        await vi.advanceTimersByTimeAsync(1000)
        expect(session.agenda.value).toEqual([{ number: 1, title: 'Budget', at: 1, mark: 'now' }, { number: 2, title: 'Aufgaben', at: null, mark: null }])
        say('s1', 'Guten Morgen.', 3, 5)
        Object.assign(items[0], { startedAgo: 300, doneAgo: 0, isDone: true })
        await vi.advanceTimersByTimeAsync(12_000)
        expect(session.agenda.value[0].mark).toBeNull()
        await inTime(session.stop())
        expect(agenda()).toEqual(['Agenda', '1. Budget (00:00:01)2. Aufgaben – not reached'])
        expect(tiptap.getText()).toContain('Guten Morgen.')
        expect(steps).not.toContain('remove')
    })

    it('alone is no transcript: if nobody has said anything, no file stays behind', async () => {
        await start()
        await vi.advanceTimersByTimeAsync(5000)
        expect(agenda()[0]).toBe('Agenda')
        await inTime(session.stop())
        expect(files.remove).toHaveBeenCalled()
        expect(session.file.value).toBeNull()
    })

    it('… but whatever somebody has written into it does', async () => {
        await start()
        await vi.advanceTimersByTimeAsync(5000)
        tiptap.type('1. Budget', '1. Budget 2027')
        await inTime(session.stop())
        expect(files.remove).not.toHaveBeenCalled()
        expect(agenda()[1]).toContain('Budget 2027')
    })

    it('stands above entries of the overview, also those from after the end', async () => {
        await start()
        await vi.advanceTimersByTimeAsync(1500)
        say('s1', 'Guten Morgen.', 3, 5)
        addNote(tiptap, { kind: 'decision', text: 'Wir kaufen.', person: '', at: 3 })
        const blocks = tiptap.getText().split('\n\n').slice(3)
        expect(blocks.slice(0, 5)).toEqual(['Agenda', expect.any(String), 'Overview', 'Decisions', 'Wir kaufen. (00:00:03)'])
    })
})

describe('topics of a call', () => {
    /** So many people have the document open */
    const isOpenFor = (count) => { tiptap.extensionManager = { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness: { getStates: () => ({ size: count }), getLocalState: () => ({}), setLocalState() {} } } } }] } }
    beforeEach(() => { const { createEditor } = window.OCA.Text; window.OCA.Text.createEditor = async (...args) => { const created = await createEditor(...args); isOpenFor(1); return created } })
    /** Without the line with the names: what was said, and the topics with a # */
    const body = () => tiptap.state.doc.children.slice(3).filter(node => node.plainText && !/\d\d:\d\d:\d\d - /.test(node.plainText) && node.attrs.level !== 2).map(node => node.type.name === 'heading' ? `#${node.plainText}` : node.plainText)
    const wait = seconds => vi.advanceTimersByTimeAsync(seconds * 1000)
    /** The bot tells its items as seconds from now */
    const bot = (...items) => {
        const at = Date.now()
        const ago = (time) => time === undefined ? null : Math.floor((Date.now() - at) / 1000) - time
        Object.defineProperty(server.agenda, 'isActive', { configurable: true, value: true, enumerable: true })
        Object.defineProperty(server.agenda, 'items', { configurable: true, enumerable: true, get: () => items.map(({ id, title, began, ended }, i) => ({
            id, number: i + 1, title, planned: null, startedAgo: ago(began), doneAgo: ago(ended), isDone: ended !== undefined, isOver: false,
        })) })
        return items
    }

    it('begins when the form opens: a sentence that has begun before stands above it, however late its text is', async () => {
        await start()
        await wait(20)
        say('s1', 'Das Budget ist erledigt.', 12, 16)
        const topic = session.beginTopic()
        await wait(3)
        say('s1', 'Das war noch davor.', 17, 21)
        say('s1', 'Reden wir über das Fest.', 21, 23)
        expect(session.addTopic(topic, 'Sommerfest')).toBe(true)
        say('s1', 'Im Juli.', 23, 24)
        expect(body()).toEqual(['Das Budget ist erledigt. Das war noch davor.', '#Sommerfest', 'Reden wir über das Fest. Im Juli.'])
        expect([session.topic.value, session.begun.value.title, session.begun.value.isByBot]).toEqual(['Sommerfest', 'Sommerfest', false])
        expect([session.takeTopicBack(), session.topic.value]).toEqual([true, null])
    })

    it('one sentence earlier, and back', async () => {
        await start()
        await wait(20)
        say('s1', 'Das war es.', 10, 12)
        say('s1', 'Kommen wir zum Fest.', 12.5, 15)
        session.addTopic(session.beginTopic(), 'Fest')
        say('s1', 'Im Juli.', 21, 22)
        expect((await session.moveTopic('Fest', 'earlier')).canGoBack).toBe(true)
        expect(body()).toEqual(['Das war es.', '#Fest', 'Kommen wir zum Fest.', 'Im Juli.'])
        await session.moveTopic('Fest', 'later')
        expect(body()).toEqual(['Das war es. Kommen wir zum Fest.', '#Fest', 'Im Juli.'])
    })

    it('with the Agenda Bot by itself, also in the middle of what somebody says, and once more when people come back to it', async () => {
        await start()
        const items = bot({ id: 1, title: 'Budget' }, { id: 2, title: 'Fest' })
        await wait(20)
        say('s1', 'Guten Morgen.', 3, 5)
        say('s1', 'Zum Budget.', 12, 14)
        items[0].began = 11
        await wait(5)
        expect(body()).toContain('#Budget')
        say('s1', 'Es ist klein.', 20, 22)
        Object.assign(items[0], { ended: 40 }); items[1].began = 40
        await wait(30)
        say('s2', 'Im Juli.', 42, 44)
        Object.assign(items[0], { began: 80, ended: undefined }); delete items[1].began
        await wait(40)
        say('s1', 'Noch etwas.', 90, 92)
        const list = body().filter(line => !/^\d\. |not reached|now/.test(line))
        expect(list.filter(line => !line.startsWith('1. '))).toEqual(['Guten Morgen.', '#Budget', 'Zum Budget. Es ist klein.', '#Fest', 'Im Juli.', '#Budget', 'Noch etwas.'])
        expect(session.begun.value).toMatchObject({ title: 'Budget', isByBot: true })
    })

    it('an item that began before the transcript stands at its beginning, and what people do with a topic stays', async () => {
        const items = bot({ id: 1, title: 'Budget', began: -300 }, { id: 2, title: 'Fest' })
        await start()
        await wait(5)
        say('s1', 'Also gut.', 3, 4)
        const topics = () => body().filter(line => line.startsWith('#'))
        expect(topics()).toEqual(['#Budget'])
        expect(session.changeTopic('Geld')).toBe(true)
        await wait(30)
        expect(topics()).toEqual(['#Geld'])
        expect(session.changeTopic(null)).toBe(true)
        await wait(30)
        expect(topics()).toEqual([])
        items[1].began = 50
        await wait(10)
        expect(session.takeTopicBack()).toBe(true)
        await wait(30)
        expect(topics()).toEqual([])
    })

    it('the same topic by hand and by the bot stands there once, whoever is faster', async () => {
        const items = bot({ id: 1, title: 'Budget 2027' }, { id: 2, title: 'Fest' })
        await start()
        await wait(10)
        say('s1', 'Also gut.', 3, 4)
        session.addTopic(session.beginTopic(), 'Budget')
        items[0].began = 12
        await wait(10)
        say('s1', 'Zahlen.', 15, 17)
        items[1].began = 25
        const topic = session.beginTopic()
        await wait(10)
        expect(session.addTopic(topic, 'fest')).toBe(true)
        expect(body().filter(line => line.startsWith('#'))).toEqual(['#Budget', '#Fest'])
    })

    it('people have begun with an item long before they tell the bot: that is the same topic', async () => {
        const items = bot({ id: 1, title: 'Budget' }, { id: 2, title: 'Fest' })
        await start()
        await wait(10)
        say('s1', 'Also gut.', 3, 4)
        session.addTopic(session.beginTopic(), 'Fest')
        for (let second = 12; second < 200; second += 20) { await wait(20); say('s1', `Satz ${second}.`, second, second + 2) }
        items[1].began = 205
        await wait(12)
        expect(body().filter(line => line.startsWith('#'))).toEqual(['#Fest'])
    })

    it('the wrong item, and the right one right after it: only that one stays', async () => {
        const items = bot({ id: 1, title: 'Budget' }, { id: 2, title: 'Fest' })
        await start()
        await wait(10)
        say('s1', 'Also gut.', 3, 4)
        items[1].began = 10
        await wait(5)
        delete items[1].began
        items[0].began = 16
        await wait(8)
        expect(body().filter(line => line.startsWith('#'))).toEqual(['#Budget'])
    })

    it.each([[32, true], [20, true], [8, true], [8, false], [3, true]])('an item of %i s, somebody has spoken: %s. Its text comes after the next one has begun', async (length, speaks) => {
        const items = bot({ id: 1, title: 'Kassa', began: 1 }, { id: 2, title: 'Ausflug' })
        await start()
        await wait(length - 2)
        if (speaks) call.signal('s1')
        await wait(2)
        Object.assign(items[0], { ended: 1 + length }); items[1].began = 1 + length
        await wait(4)
        if (speaks) { call.signal('s1', false); say('s1', 'Zahlen.', length - 1, length) }
        say('s1', 'Nach Graz.', length + 3, length + 5)
        const isMistake = length < 5 || !speaks
        expect(body().filter(line => !/^\d\. /.test(line))).toEqual([...(isMistake ? speaks ? ['Zahlen.'] : [] : ['#Kassa', 'Zahlen.']), '#Ausflug', 'Nach Graz.'])
    })

    const topics = () => body().filter(line => line.startsWith('#'))
    it.each([
        ['Projekt Nord: Stand', 'Projekt Nord: Kosten'], ['Bericht von Anna', 'Bericht von Ben'], ['Budget', 'Budget Marketing'], ['1. Quartal', '2. Quartal'],
    ])('two items with nearly the same name are two topics: %s, %s', async (one, other) => {
        const items = bot({ id: 1, title: one, began: 2 }, { id: 2, title: other })
        await start()
        await wait(20)
        say('s1', 'Das ist der Stand.', 5, 8)
        await wait(40)
        Object.assign(items[0], { ended: 60 }); items[1].began = 60
        await wait(10)
        say('s1', 'Und nun das andere.', 62, 66)
        expect(topics()).toEqual([`#${one}`, `#${other}`])
    })

    it('an item people have talked about keeps its topic, although their text is late', async () => {
        const items = bot({ id: 1, title: 'Budget', began: 2 }, { id: 2, title: 'Fest' }, { id: 3, title: 'Website' })
        await start()
        await wait(10)
        say('s1', 'Zahlen.', 4, 6)
        await wait(30)
        Object.assign(items[0], { ended: 40 }); items[1].began = 40
        await wait(50)
        Object.assign(items[1], { ended: 90 }); items[2].began = 90
        await wait(10)
        say('s1', 'Im Juli feiern wir.', 50, 55)
        say('s1', 'Die Website ist alt.', 92, 95)
        expect(body().filter(line => !/^\d\. /.test(line))).toEqual(['#Budget', 'Zahlen.', '#Fest', 'Im Juli feiern wir.', '#Website', 'Die Website ist alt.'])
    })

    it('the title of a topic is changed while the bot goes on: the one it was meant for gets it, and only that one goes', async () => {
        const items = bot({ id: 1, title: 'Budget', began: 2 }, { id: 2, title: 'Fest' })
        await start()
        await wait(10)
        say('s1', 'Zahlen.', 4, 6)
        const meant = session.topic.value
        await wait(20)
        Object.assign(items[0], { ended: 31 }); items[1].began = 31
        await wait(10)
        say('s1', 'Im Juli.', 33, 35)
        expect([session.changeTopic('Geld', meant), topics()]).toEqual([true, ['#Geld', '#Fest']])
        expect([session.changeTopic(null, 'Geld'), topics()]).toEqual([true, ['#Fest']])
        expect([session.changeTopic('Anderes', 'Geld'), topics()]).toEqual([false, ['#Fest']])
    })

    it('while others have the document open nothing is divided: the topic begins with the nearest section', async () => {
        const items = bot({ id: 1, title: 'Budget' })
        await start()
        isOpenFor(2)
        await wait(20)
        say('s1', 'Guten Morgen.', 3, 5)
        say('s1', 'Zum Budget.', 7, 9)
        say('s2', 'Gern.', 10, 11)
        items[0].began = 5
        await wait(5)
        expect(body().filter(line => !/^\d\. /.test(line))).toEqual(['#Budget', 'Guten Morgen. Zum Budget.', 'Gern.'])
    })

    it('while others have the document open a topic goes over whole passages, and back again. No spoken word changes.', async () => {
        await start()
        isOpenFor(2)
        await wait(30)
        say('s1', 'Das Budget. Es ist klein.', 3, 8)
        say('s2', 'Gut. Zum Fest.', 10, 15)
        say('s1', 'Im Juli. Mit Zelt.', 16, 20)
        session.addTopic(session.beginTopic(), 'Fest')
        const said = ['Das Budget. Es ist klein.', 'Gut. Zum Fest.', 'Im Juli. Mit Zelt.']
        const at = () => body().indexOf('#Fest')
        expect(await session.moveTopic('Fest', 'earlier')).toMatchObject({ canGoBack: true, begins: 16, quote: 'Im Juli.' })
        expect(at()).toBe(2)
        await session.moveTopic('Fest', 'earlier')
        expect(at()).toBe(1)
        // The same person goes on: that is said after it was begun, so it has a section of its own, and the way back ends above it
        say('s1', 'Und jetzt?', 31, 32)
        await session.moveTopic('Fest', 'later')
        expect(await session.moveTopic('Fest', 'later')).toMatchObject({ canGoBack: false, begins: 31 })
        expect(body()).toEqual([...said, '#Fest', 'Und jetzt?'])
        expect(await session.moveTopic('Fest', 'later')).toBe('limit')
        expect(session.takeTopicBack()).toBe(true)
        expect(body()).toEqual([...said, 'Und jetzt?'])
    })

    it('moved by sentences while alone, and back while somebody else has it open: never further down than it began', async () => {
        await start()
        await wait(30)
        say('s1', 'Eins. Zwei. Drei.', 3, 20)
        session.addTopic(session.beginTopic(), 'Fest')
        await session.moveTopic('Fest', 'earlier')
        await session.moveTopic('Fest', 'earlier')
        say('s1', 'Im Juli.', 31, 33)
        isOpenFor(2)
        await session.moveTopic('Fest', 'later')
        const back = body()
        await session.moveTopic('Fest', 'later')
        expect(back.slice(-2)).toEqual(['#Fest', 'Im Juli.'])
        expect(body()).toEqual(back)
    })

    it('nothing is taken from the topic before', async () => {
        await start()
        isOpenFor(2)
        await wait(30)
        session.addTopic(session.beginTopic(), 'Budget')
        say('s1', 'Zahlen.', 31, 33)
        await wait(10)
        session.addTopic(session.beginTopic(), 'Fest')
        expect(await session.moveTopic('Fest', 'earlier')).toBe('limit')
        expect(body()).toEqual(['#Budget', 'Zahlen.', '#Fest'])
    })

    it('whoever announces an item and tells the bot at the same time: their sentence stands below it', async () => {
        const items = bot({ id: 1, title: 'Budget' })
        await start()
        isOpenFor(2)
        await wait(20)
        say('s1', 'Das war es.', 15, 18)
        items[0].began = 20
        await wait(3)
        say('s1', 'Zum Budget.', 19.2, 22)
        expect(body().filter(line => !/^\d\. /.test(line))).toEqual(['Das war es.', '#Budget', 'Zum Budget.'])
    })

    it('… and what is said after it began stands below it, if Scribe knows in time', async () => {
        const items = bot({ id: 1, title: 'Budget' })
        await start()
        isOpenFor(2)
        await wait(20)
        say('s1', 'Guten Morgen.', 17, 19)
        items[0].began = 20
        await wait(3)
        say('s1', 'Zum Budget.', 21, 23)
        expect(body().filter(line => !/^\d\. /.test(line))).toEqual(['Guten Morgen.', '#Budget', 'Zum Budget.'])
    })

    it('a dash in a title belongs to it', async () => {
        await start()
        await wait(5)
        session.addTopic(session.beginTopic(), 'Projekt – Stand')
        expect([session.topic.value, session.getTopicTitle()]).toEqual(['Projekt – Stand', 'Projekt – Stand'])
    })

    it('nothing but the agenda and its topic is no transcript', async () => {
        bot({ id: 1, title: 'Budget', began: 1 })
        await start()
        await wait(20)
        await session.stop()
        expect(files.remove).toHaveBeenCalled()
    })

    it('after the page was loaded anew nothing comes twice, and a late one finds its place', async () => {
        const items = bot({ id: 1, title: 'Budget', began: 1 }, { id: 2, title: 'Fest' })
        await start()
        await wait(20)
        say('s1', 'Zahlen.', 5, 8)
        say('s2', 'Im Juli.', 15, 18)
        const before = tiptap
        const record = { file: session.file.value, startedAt: session.startedAt.value, language: 'de' }
        const kept = new Map(stored)
        app.unmount()
        for (const [key, value] of kept) stored.set(key, value)
        items[1].began = 14
        window.OCA.Text.createEditor = async ({ el, onLoaded }) => { tiptap = before; el.innerHTML = '<div class="ProseMirror"></div>'; el.firstChild.editor = tiptap; setTimeout(onLoaded); return { save: async () => {}, destroy() {} } }
        app = createApp({ setup() { session = useCallSession({ user: { uid: 'anna', displayName: 'Anna Berger' }, files, createSource: (provider, options) => { const own = { ...options, connect: async () => {}, begin() {}, retry: async () => true, finish: async () => {}, stop() {} }; sources.push(own); return own } }); return () => null } })
        app.mount(document.createElement('div'))
        await start({ record })
        await wait(10)
        say('s2', 'Mit Zelt.', 30, 32)
        expect(body().filter(line => !/^\d\. |^1\. /.test(line))).toEqual(['#Budget', 'Zahlen.', '#Fest', 'Im Juli.', 'Mit Zelt.'])
    })

    it('goes on below a topic nobody has said anything about, also with the very first words after the page was loaded anew', async () => {
        await start()
        await wait(20)
        say('s1', 'Zahlen.', 5, 8)
        session.addTopic(session.beginTopic(), 'Fest')
        const before = tiptap
        const record = { file: session.file.value, startedAt: session.startedAt.value, language: 'de' }
        app.unmount()
        window.OCA.Text.createEditor = async ({ el, onLoaded }) => { tiptap = before; el.innerHTML = '<div class="ProseMirror"></div>'; el.firstChild.editor = tiptap; setTimeout(onLoaded); return { save: async () => {}, destroy() {} } }
        app = createApp({ setup() { session = useCallSession({ user: { uid: 'anna', displayName: 'Anna Berger' }, files, createSource: (provider, options) => { const own = { ...options, connect: async () => {}, begin() {}, retry: async () => true, finish: async () => {}, stop() {} }; sources.push(own); return own } }); return () => null } })
        app.mount(document.createElement('div'))
        await start({ record })
        const now = (Date.now() - record.startedAt) / 1000
        await wait(1.2)
        say('s2', 'Im Juli.', now, now + 1)
        expect(body()).toEqual(['Zahlen.', '#Fest', 'Im Juli.'])
    })

    describe('of somebody who helps', () => {
        const state = () => [...server.rows.values()][0].state
        const change = (topics) => { const [row] = server.rows.values(); row.state = { ...row.state, topics }; row.version++ }

        it('whoever writes the call divides the text at once, puts it in, and its title leaves the server', async () => {
            await start({ audience: 'all' })
            await wait(20)
            say('s1', 'Das war es.', 10, 12)
            change([{ id: 'x1', at: 19, title: null }])
            await wait(4)
            say('s1', 'Zum Fest.', 21, 23)
            expect(body()).toEqual(['Das war es.', 'Zum Fest.'])
            change([{ id: 'x1', at: 19, title: 'Fest' }])
            await wait(5)
            expect(body()).toEqual(['Das war es.', '#Fest', 'Zum Fest.'])
            expect(state().topics).toEqual([])
            // Nobody has pressed anything here
            expect(session.begun.value).toBeNull()
        })

        it('what comes at the very end still gets there', async () => {
            await start({ audience: 'all' })
            await wait(20)
            say('s1', 'Das war es.', 10, 12)
            change([{ id: 'x1', at: 19, title: 'Fest' }])
            await session.stop()
            expect(body()).toEqual(['Das war es.', '#Fest'])
        })

        it('only the browser that writes asks the bot, and nobody after the call', async () => {
            const asked = vi.spyOn(http, 'get')
            const count = () => asked.mock.calls.filter(([url]) => url.endsWith('/agenda')).length
            bot({ id: 1, title: 'Budget' })
            server.open(5, { elapsed: 60 })
            session.join({ call, id: 5, container: document.createElement('div') })
            await settle()
            await wait(20)
            expect([session.state.value, count()]).toEqual(['recording', 0])
            await session.stop()
            await start()
            await wait(10)
            expect(count()).toBeGreaterThan(3)
            say('s1', 'Also gut.', 3, 4)
            call.isRunning = false
            await wait(5)
            const before = count()
            await wait(60)
            expect([session.state.value, count() - before]).toEqual(['done', 0])
        })

        it('they ask for it, see at once that it is on its way, and can take it back once it is there', async () => {
            server.open(5, { elapsed: 60, state: { suggestions: [], handled: [], sent: [], changes: [], changed: [], isLate: false, writing: [], topics: [] } })
            session.join({ call, id: 5, container: document.createElement('div') })
            await settle()
            const topic = session.beginTopic()
            await wait(1)
            expect(state().topics).toEqual([{ id: topic.id, at: topic.at, title: null }])
            expect(session.addTopic(topic, 'Fest')).toBe(true)
            await wait(1)
            expect([session.askedTopic.value, state().topics[0].title, body()]).toEqual(['Fest', 'Fest', []])
            // Whoever writes it down has taken it
            change([])
            const { tr, schema, doc } = tiptap.state
            tiptap.view.dispatch(tr.insert(doc.content.size, schema.nodes.heading.create({ level: 4 }, schema.text('Fest'))))
            await wait(4)
            expect([session.askedTopic.value, session.topic.value, session.begun.value.canMove]).toEqual([null, 'Fest', false])
            expect([session.takeTopicBack(), body()]).toEqual([true, []])
        })

        it('Esc takes the mark away, and if nobody writes the call any more, they put it in themselves', async () => {
            server.open(5, { elapsed: 60, state: { suggestions: [], handled: [], sent: [], changes: [], changed: [], isLate: false, writing: [], topics: [] } })
            session.join({ call, id: 5, container: document.createElement('div') })
            await settle()
            session.cancelTopic(session.beginTopic())
            await wait(1)
            expect(state().topics).toEqual([])
            session.addTopic(session.beginTopic(), 'Fest')
            await wait(1)
            const [row] = server.rows.values()
            row.isRunning = false
            row.version++
            await wait(5)
            expect([tiptap.getText().trim(), state().topics, session.askedTopic.value]).toEqual(['Fest', [], null])
        })
    })
})

describe('what can go wrong at the start', () => {
    it.each([
        ['somebody lost the right to moderate', () => { call.room = { ...ROOM, participantType: 3 } }, 'role', ['check']],
        ['Talk does not answer', () => { call.getRoom = async () => { throw new Error('500') } }, 'talk', []],
        ['no source answers', () => { refused = ['talk-captions', 'transformers'] }, 'engine', ['check', 'connect talk-captions', 'connect transformers']],
        ['the file cannot be shared', () => { files.share.mockRejectedValue(new Error('403')) }, 'share', ['check', 'connect talk-captions', 'create Budgetrunde, Dec 25, 2026, 10.00 AM', 'remove']],
        ['the editor does not open', () => { editorIsBroken = true }, 'document', ['check', 'connect talk-captions', 'create Budgetrunde, Dec 25, 2026, 10.00 AM', 'share', 'open 7', 'remove']],
    ])('%s', async (name, arrange, problem, expected) => {
        arrange()
        await start()
        expect(session.state.value).toBe('failed')
        expect(session.problem.value).toBe(problem)
        expect(steps).toEqual(expected)
        sources.forEach(source => expect(source.stop).toHaveBeenCalled())
    })

    it('another source takes over if the first one refuses', async () => {
        refused = ['talk-captions']
        await start()
        expect(session.state.value).toBe('recording')
        expect(session.provider.value).toBe('transformers')
    })

    it('another source takes over if the first one fails at the last moment', async () => {
        broken = ['talk-captions']
        await start()
        expect(session.state.value).toBe('recording')
        expect(session.provider.value).toBe('transformers')
        expect(files.share).toHaveBeenCalledOnce()
    })

    it('goes on trying if all of them fail at the last moment', async () => {
        broken = ['talk-captions', 'transformers']
        await start()
        expect(session.state.value).toBe('recording')
        expect(session.isSilent.value).toBe(true)
        broken = []
        await talk('s1', 11)
        expect(session.provider.value).toBe('talk-captions')
        say('s1', 'Da bin ich.', 1, 2)
        expect(session.isSilent.value).toBe(false)
    })

    it('learns the name of somebody who joins later as soon as they speak: their text may come after they have left', async () => {
        await start()
        call.loadPeople.mockClear()
        call.signal('s3')
        await settle()
        expect(call.loadPeople).toHaveBeenCalledOnce()
        call.signal('s3') // Not with every signal: a telephone may have no name
        await settle()
        expect(call.loadPeople).toHaveBeenCalledOnce()
        call.signal('s1')
        await settle()
        expect(call.loadPeople).toHaveBeenCalledOnce()
    })

    it('notices when the text falls behind the voices, and that the rest is missing at the end', async () => {
        await start()
        for (const id of ['s1', 's2']) {
            await talk(id, 4)
            call.signal(id, false)
        }
        say('s1', 'Guten Morgen.', 1, 5)
        await vi.advanceTimersByTimeAsync(1000)
        expect(session.notes.isLate.value).toBe(false)
        await vi.advanceTimersByTimeAsync(40_000)
        say('s1', 'Der Umbau ist fast fertig.', 48, 50)
        say('s2', 'Und die Lüftung?', 48, 50)
        await vi.advanceTimersByTimeAsync(1000)
        expect(session.notes.isLate.value).toBe(true)
        call.isRunning = false
        await vi.advanceTimersByTimeAsync(10_000)
        expect(session.state.value).toBe('done')
        expect(session.notes.isLate.value).toBe(true)
    })

    it('knows that the last sentence is old if people speak and nothing arrives', async () => {
        await start()
        say('s1', 'Guten Morgen.', 1, 2)
        await talk('s2', 7)
        expect(session.notes.isLate.value).toBe(false)
        await talk('s2', 3)
        expect(session.notes.isLate.value).toBe(true)
        say('s2', 'Da bin ich.', 10, 11)
        await vi.advanceTimersByTimeAsync(1000)
        expect(session.notes.isLate.value).toBe(false)
    })

    it('gives Whisper in the browser more time, but not for ever', async () => {
        await start({ sources: ['transformers'] })
        await talk('s1', 25)
        say('s1', 'Guten Morgen.', 2, 4)
        await vi.advanceTimersByTimeAsync(1000)
        expect(session.notes.isLate.value).toBe(false)
        await talk('s1', 30)
        say('s1', 'Wir haben vier Themen.', 5, 9)
        await vi.advanceTimersByTimeAsync(1000)
        expect(session.notes.isLate.value).toBe(true)
        call.isRunning = false
        await vi.advanceTimersByTimeAsync(10_000)
    })

    it('names the source it is waiting for', async () => {
        refused = ['talk-captions']
        await start()
        expect(waitingFor).toEqual(['talk-captions', 'transformers'])
    })

    it('leaves nothing behind when the user leaves the call meanwhile', async () => {
        files.share.mockImplementation(async () => { call.isRunning = false })
        await start()
        expect(session.state.value).toBe('idle')
        expect(files.remove).toHaveBeenCalled()
        expect(sources[0].stop).toHaveBeenCalled()
    })
})

describe('stopping early', () => {
    it('tells nobody if the user gives up while the calendar is asked', async () => {
        const get = http.get
        let answer
        http.get = (url, ...rest) => url.includes('/dav/') ? new Promise(resolve => { answer = () => resolve({ data: { ocs: { data: { events: [] } } } }) }) : get(url, ...rest)
        session.start({ call, sources: ['talk-captions'], language: 'de', container: document.createElement('div') })
        await settle()
        session.stop()
        answer()
        await settle()
        expect(files.create).not.toHaveBeenCalled()
        expect(files.share).not.toHaveBeenCalled()
    })

    it('tells nobody either if the file is just being made', async () => {
        let made
        files.create.mockImplementation(() => new Promise(resolve => { made = () => resolve({ fileId: 7, path: 'Scribe/x.md', title: 'x' }) }))
        session.start({ call, sources: ['talk-captions'], language: 'de', container: document.createElement('div') })
        await settle()
        session.stop()
        made()
        await settle()
        expect(files.share).not.toHaveBeenCalled()
        expect(files.remove).toHaveBeenCalled()
    })

    it('is possible at once, even while Whisper is loading', async () => {
        let loaded
        loading = new Promise(resolve => { loaded = resolve })
        session.start({ call, sources: ['transformers'], language: 'de', container: document.createElement('div') })
        await settle()
        const stopped = session.stop()
        expect(session.state.value).toBe('idle')
        // Starting again waits until the first attempt is cleaned up
        loading = undefined
        const again = start()
        expect(session.state.value).toBe('connecting')
        loaded()
        await stopped
        await again
        expect(sources[0].stop).toHaveBeenCalled()
        expect(files.create).toHaveBeenCalledOnce()
        expect(session.state.value).toBe('recording')
    })

    it('does not look for another source when a second attempt fails afterwards', async () => {
        await start()
        say('s1', 'Guten Morgen zusammen.', 1, 2)
        let answer
        sources[0].retry = () => new Promise(resolve => { answer = resolve })
        await talk('s1', 11)
        await session.stop()
        answer(false)
        await settle()
        expect(sources).toHaveLength(1)
        expect(session.state.value).toBe('done')
    })

    it('does not let another source begin afterwards', async () => {
        await start()
        say('s1', 'Guten Morgen zusammen.', 1, 2)
        let loaded
        loading = new Promise(resolve => { loaded = resolve })
        await talk('s1', 31)
        expect(sources.at(-1).provider).toBe('transformers')
        await session.stop()
        expect(session.state.value).toBe('done')
        loaded()
        await settle()
        expect(steps).not.toContain('begin transformers')
        expect(sources.at(-1).stop).toHaveBeenCalled()
    })

    it('counts even if the attempt has not begun yet', async () => {
        let cleanUp
        await start()
        files.remove = () => new Promise(resolve => { cleanUp = resolve })
        session.stop()
        await settle()
        steps = []
        session.state.value = 'done' // the next attempt waits for the end of this one
        session.start({ call, sources: ['talk-captions'], language: 'de', container: document.createElement('div') })
        session.stop()
        cleanUp()
        await settle()
        expect(steps).toEqual([])
    })

    it('waits until everything is cleaned up', async () => {
        let shared
        files.share.mockImplementation(() => new Promise(resolve => { shared = resolve }))
        session.start({ call, sources: ['talk-captions'], language: 'de', container: document.createElement('div') })
        await settle()
        const stopped = session.stop()
        shared()
        await stopped
        expect(session.state.value).toBe('idle')
        expect(files.remove).toHaveBeenCalled()
    })

    it('waits for the end that is under way', async () => {
        await start()
        say('s1', 'Guten Morgen.', 1, 2)
        let finished
        sources[0].finish = () => new Promise(resolve => { finished = resolve })
        session.stop()
        const second = session.stop()
        await settle()
        finished()
        await second
        expect(session.state.value).toBe('done')
    })
})

describe('during the call', () => {
    it('moves on when people speak and no text arrives', async () => {
        await start()
        say('s1', 'Guten Morgen zusammen.', 1, 2)
        await talk('s1', 11)
        expect(sources[0].retry).toHaveBeenCalledOnce()
        await talk('s1', 20)
        expect(sources[0].stop).toHaveBeenCalled()
        expect(session.provider.value).toBe('transformers')
        expect(session.switchedFrom.value).toBe('talk-captions')
        say('s1', 'Und weiter.', 32, 33)
        expect(lines()).toEqual(['@Anna Berger (00:00:01 - 00:00:02)', 'Guten Morgen zusammen.', '@Anna Berger (00:00:32 - 00:00:33)', 'Und weiter.'])
        // Whisper needs its time, and there is nothing better left
        await vi.advanceTimersByTimeAsync(60_000)
        expect(session.provider.value).toBe('transformers')
    })

    it('moves on at once if the source refuses to go on', async () => {
        await start()
        say('s1', 'Guten Morgen.', 1, 2)
        refused = ['talk-captions']
        await talk('s1', 11)
        expect(session.provider.value).toBe('transformers')
        expect(session.switchedFrom.value).toBe('talk-captions')
    })

    it('keeps the new source when a late answer from the old one arrives', async () => {
        await start()
        let answer
        sources[0].retry = () => new Promise(resolve => { answer = resolve })
        await talk('s1', 21)
        expect(session.provider.value).toBe('transformers')
        answer(false)
        await settle()
        expect(sources).toHaveLength(2)
        expect(sources[1].stop).not.toHaveBeenCalled()
    })

    it('does not take a microphone that only hums for speech', async () => {
        let shared
        files.share.mockImplementation(() => new Promise(resolve => { shared = resolve }))
        const started = start()
        await settle()
        call.signal('s1') // before the transcript begins …
        shared()
        await settle()
        await started
        call.signal('s2') // … and afterwards. Talk says it once, and nothing after it.
        await vi.advanceTimersByTimeAsync(300_000)
        expect(sources[0].retry).not.toHaveBeenCalled()
        expect(session.provider.value).toBe('talk-captions')
    })

    it('does not wait for somebody who left while speaking', async () => {
        await start()
        await talk('s2', 8)
        call.present = ['s1']
        await vi.advanceTimersByTimeAsync(40_000)
        expect(sources[0].retry).not.toHaveBeenCalled()
    })

    it('starts over with the best source if none delivers', async () => {
        await start({ sources: ['talk-captions'] })
        await talk('s1', 21)
        expect(sources.map(({ provider }) => provider)).toEqual(['talk-captions', 'talk-captions'])
        expect(session.isSilent.value).toBe(true)
        say('s1', 'Da bin ich.', 22, 23)
        expect(session.isSilent.value).toBe(false)
    })

    it('counts the time', async () => {
        await start()
        await vi.advanceTimersByTimeAsync(65_000)
        expect(session.time.value).toBe('01:05')
        await vi.advanceTimersByTimeAsync(3_600_000)
        expect(session.time.value).toBe('01:01:05')
    }, 30_000) // an hour, on a busy computer
})

describe('after another source has taken over', () => {
    async function loseCaptions() {
        refused = ['talk-captions']
        await talk('s1', 11)
        call.signal('s1', false)
        expect(session.provider.value).toBe('transformers')
        refused = []
    }
    const captionsDeliver = () => { call.caption({ session: 's1', text: 'Wieder da.', isFinal: true }); return settle() }

    it('returns to the captions as soon as they deliver again', async () => {
        await start()
        await loseCaptions()
        const [, whisper] = sources
        let finish
        whisper.finish = () => new Promise(resolve => { finish = resolve })
        await captionsDeliver()
        expect(session.provider.value).toBe('talk-captions')
        expect(session.switchedFrom.value).toBeNull()
        say('s2', 'Und das die Untertitel.', 43, 45)
        whisper.onSentence({ session: 's1', text: 'Das war noch Whisper.', start: 40, end: 42 })
        finish()
        await settle()
        // In the right order, although Whisper was late
        expect(lines()).toEqual(['@Anna Berger (00:00:40 - 00:00:42)', 'Das war noch Whisper.', 'Gerda (00:00:43 - 00:00:45)', 'Und das die Untertitel.'])
        say('s2', 'Weiter geht es.', 46, 47)
        expect(lines().at(-1)).toBe('Und das die Untertitel. Weiter geht es.')
    })

    it('returns as well if they refused at the start', async () => {
        refused = ['talk-captions']
        await start()
        expect(session.provider.value).toBe('transformers')
        refused = []
        await captionsDeliver()
        expect(session.provider.value).toBe('talk-captions')
    })

    it('keeps what works if the captions refuse after all, and goes on waiting', async () => {
        await start()
        await loseCaptions()
        refused = ['talk-captions']
        await captionsDeliver()
        expect(session.provider.value).toBe('transformers')
        expect(sources[1].finish).not.toHaveBeenCalled()
        refused = []
        await captionsDeliver()
        expect(session.provider.value).toBe('talk-captions')
    })

    it('does not go back and forth forever', async () => {
        await start()
        for (let i = 0; i < 3; i++) {
            await loseCaptions()
            await captionsDeliver()
            expect(session.provider.value).toBe('talk-captions')
        }
        await loseCaptions()
        await captionsDeliver()
        expect(session.provider.value).toBe('transformers')
    })

    it('writes the last words of both sources when the transcript ends meanwhile', async () => {
        await start()
        await loseCaptions()
        const [, whisper] = sources
        whisper.finish = async () => {
            await new Promise(resolve => setTimeout(resolve, 2000))
            whisper.onSentence({ session: 's1', text: 'Zuerst Whisper.', start: 40, end: 42 })
        }
        await captionsDeliver()
        sources[2].finish = async () => sources[2].onSentence({ session: 's2', text: 'Dann die Untertitel.', start: 43, end: 45 })
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(3000)
        await stopped
        expect(lines().filter((line, i) => i % 2)).toEqual(['Zuerst Whisper.', 'Dann die Untertitel.'])
        expect(session.state.value).toBe('done')
    })

    it('stops waiting at the end', async () => {
        await start()
        await loseCaptions()
        await session.stop()
        call.requestCaptions.mockClear()
        await captionsDeliver()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(call.requestCaptions).not.toHaveBeenCalled()
        expect(sources).toHaveLength(2)
    })

    it('does not wait for captions the user does not want or Talk does not have', async () => {
        await start({ sources: ['transformers'] })
        await vi.advanceTimersByTimeAsync(60_000)
        expect(call.requestCaptions).not.toHaveBeenCalled()
    })
})

describe('the end', () => {
    it('waits for the last words, saves and closes the document', async () => {
        await start()
        steps = []
        sources[0].finish = async () => say('s1', 'Danke euch.', 9, 10)
        await session.stop()
        expect(steps).toEqual(['save', 'close'])
        expect(lines().at(-1)).toBe('Danke euch.')
        expect(session.state.value).toBe('done')
        expect(session.file.value.fileId).toBe(7)
    })

    it('leaves people with their avatar, and the time of day', async () => {
        await start()
        say('s1', 'Guten Morgen.', 3, 5)
        say('s2', 'Hallo.', 6, 7)
        await vi.advanceTimersByTimeAsync(300_000)
        const stopped = session.stop()
        await settle()
        await stopped
        const mentions = []
        tiptap.state.doc.descendants(({ type, attrs }) => { if (type.name === 'mention') mentions.push(attrs) })
        expect(mentions).toEqual([{ id: 'anna', label: 'Anna Berger' }])
        expect(header()).toMatch(/^Scribe - 12\/25\/2026, 10:00:00 AM – 10:05:00 AM$/)
        expect(steps.slice(-2)).toEqual(['save', 'close'])
    })

    describe('mentions whoever is spoken to by name', () => {
        const made = () => { const all = []; tiptap.state.doc.forEach((node) => { if (!/\(\d\d:/.test(node.textContent)) node.descendants(({ type, attrs }) => { if (type.name === 'mention') all.push(`${attrs.label}=${attrs.id}`) }) }); return all }
        const end = async () => { const stopped = session.stop(); await settle(); await stopped }

        it('also somebody in the call who has said nothing', async () => {
            await start()
            say('s2', 'Anna, kannst du die Tische bestellen?', 3, 5)
            expect(made()).toEqual([])
            await end()
            expect(made()).toEqual(['Anna=anna'])
        })

        it('… but nobody if there is another Anna, who has said nothing either', async () => {
            call.people = { ...PEOPLE, s3: { key: 'guests/Anna Kern', name: 'Anna Kern', user: null } }
            await start()
            say('s2', 'Anna, kannst du die Tische bestellen?', 3, 5)
            await end()
            expect(made()).toEqual([])
        })
    })

    it('never gives the words of one person to another account', async () => {
        const account = (id, name) => ({ key: `users/${id}`, name, user: { id, displayName: name } })
        call.people = {
            s1: account('tm1', 'Thomas Müller'), s2: account('tm2', 'Thomas Müller'), s3: { key: 'guests/x', name: '@Ben Wolf', user: null }, s4: account('ben', 'Ben Wolf'),
            s5: account('cara', 'Cara Lind'), s6: account('cara2', 'Cara Lind'), // the other one says nothing
            s7: account('dora', 'Dora Fink'),
        }
        call.present = Object.keys(call.people)
        await start()
        call.present.filter(id => id !== 's6').forEach((id, i) => say(id, `Satz ${i}.`, i * 2, i * 2 + 1))
        const stopped = session.stop()
        await settle()
        await stopped
        const linked = []
        tiptap.state.doc.descendants(({ type, attrs }) => { if (type.name === 'mention') linked.push(attrs.id) })
        expect(linked).toEqual(['dora'])
        expect(lines()[0]).toMatch(/^@Thomas Müller \(/)
    })

    it('is known to the server before anybody looks at the list', async () => {
        await start()
        say('s1', 'Tschüss.', 1, 2)
        server.delayMs = 500
        session.stop()
        await vi.advanceTimersByTimeAsync(900) // there and back
        expect(session.state.value).toBe('finishing')
        await vi.advanceTimersByTimeAsync(200)
        expect(session.state.value).toBe('done')
        expect([...server.rows.values()][0].isRunning).toBe(false)
    })

    it('does not wait long for a server that does not answer', async () => {
        await start()
        say('s1', 'Tschüss.', 1, 2)
        server.delayMs = 60_000
        session.stop()
        await vi.advanceTimersByTimeAsync(2100)
        expect(session.state.value).toBe('done')
    })

    it('comes by itself when the user leaves the call', async () => {
        await start()
        say('s1', 'Tschüss.', 1, 2)
        call.isRunning = false
        await vi.advanceTimersByTimeAsync(1500)
        expect(session.state.value).toBe('done')
    })

    it('removes a transcript in which nobody said a word', async () => {
        await start()
        await session.stop()
        expect(files.remove).toHaveBeenCalled()
        expect(session.file.value).toBeNull()
    })
})

describe('after reloading the page', () => {
    const record = () => ({ file: { fileId: 7, path: 'Scribe/Budgetrunde.md', title: 'Budgetrunde' }, startedAt: Date.now() - 600_000 })

    it('goes on in the same document, with running times', async () => {
        await start({ record: record() })
        expect(steps).toEqual(['check', 'connect talk-captions', 'open 7', 'begin talk-captions'])
        expect(sources[0].now()).toBeGreaterThan(600)
        await session.stop()
        expect(files.remove).not.toHaveBeenCalled()
    })

    it('writes down the latest end', async () => {
        const create = window.OCA.Text.createEditor
        for (const [line, expected] of [
            ['Scribe - 25.12.2026, 09:50:00', 'Scribe - 25.12.2026, 09:50:00 – 10:01:00 AM'],
            ['Scribe - 25.12.2026, 09:50:00 – 09:55:00', 'Scribe - 25.12.2026, 09:50:00 – 10:01:00 AM'],
            ['Von mir geändert', 'Von mir geändert'],
        ]) {
            vi.setSystemTime(new Date(2026, 11, 25, 10))
            window.OCA.Text.createEditor = async (options) => { const api = await create(options); tiptap.commands.setContent(`<h1>Budgetrunde</h1><p><em>${line}</em></p><hr>`); return api }
            await start({ record: record() })
            await vi.advanceTimersByTimeAsync(59_800)
            const stopped = session.stop()
            await settle()
            await stopped
            expect(header()).toBe(expected)
        }
    })

    it('never throws the earlier text away, not even without access to the editor', async () => {
        const create = window.OCA.Text.createEditor
        window.OCA.Text.createEditor = async (options) => { const api = await create(options); options.el.innerHTML = ''; return api }
        const started = start({ record: record() })
        await vi.advanceTimersByTimeAsync(11_000)
        await started
        await session.stop()
        expect(files.remove).not.toHaveBeenCalled()
    })

    it('shares the document again if somebody ended that', async () => {
        files.isShared.mockResolvedValue(false)
        await start({ record: record() })
        expect(files.isShared).toHaveBeenCalledWith(expect.objectContaining({ fileId: 7 }), 'abc')
        expect(files.share).toHaveBeenCalledOnce()
        expect(session.state.value).toBe('recording')
    })

    it('can still be continued after pressing "Cancel"', async () => {
        await start()
        say('s1', 'Guten Morgen zusammen.', 1, 2)
        await session.stop()
        expect(stored.size).toBe(1)
        loading = new Promise(() => {})
        const create = window.OCA.Text.createEditor
        window.OCA.Text.createEditor = async (options) => { session.stop(); return create(options) }
        loading = undefined
        await start({ record: record() })
        expect(session.state.value).toBe('idle')
        expect(stored.size).toBe(1)
    })

    it('is possible as soon as it is running', async () => {
        await start()
        const saved = JSON.parse([...stored.values()][0])
        expect(saved).toMatchObject({ userId: 'anna', token: 'abc', callStartTime: 1000, file: { fileId: 7 }, language: 'de' })
    })

    it('starts anew if the document is gone', async () => {
        await start()
        editorIsBroken = true
        await session.stop()
        await start({ record: record() })
        expect(session.problem.value).toBe('document')
        expect(files.remove).toHaveBeenCalledOnce() // only the empty one of the first attempt
        expect(stored.size).toBe(0)
    })
})

describe('notes', () => {
    beforeEach(() => vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {} }))

    it('stand above what was said, and are still there for the chat after the call', async () => {
        await start()
        say('s1', 'Dann ist das so beschlossen.', 3, 5)
        const note = { ...session.notes.latest('decision'), text: 'Start im März' }
        session.notes.add(note)
        say('s2', 'Gut, weiter geht es.', 6, 8)
        await vi.advanceTimersByTimeAsync(1000)
        expect(note.at).toBe(3)
        expect(lines()).toEqual([
            'Overview', 'Decisions', 'Start im März (00:00:03)', 'Transcript',
            '@Anna Berger (00:00:03 - 00:00:05)', 'Dann ist das so beschlossen.', expect.stringContaining('(00:00:06 - 00:00:08)'), 'Gut, weiter geht es.',
        ])
        tiptap.type('März', 'April')
        await session.stop()
        expect(session.notes.unsent.value).toEqual([{ ...note, text: 'Start im April' }])
    })
})

describe('notes that are not in the chat yet', () => {
    const NOTE = { kind: 'decision', text: 'Start im März', person: '', at: 3 }
    let kept
    beforeEach(() => {
        kept = new Map()
        vi.stubGlobal('sessionStorage', { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key), key: i => [...kept.keys()][i] ?? null, get length() { return kept.size } })
    })
    const again = () => {
        app.unmount()
        app = createApp({ setup() { session = useCallSession({ getWsUrl: () => wsUrl, user: { uid: 'anna' }, files: null }); return () => null } })
        app.mount(document.createElement('div'))
        session.restore({ call, file: { fileId: 7, title: 'Budgetrunde' }, sharedId: findKeptNotes(7).sharedId, container: document.createElement('div') })
    }
    async function finish(options) {
        await start(options)
        say('s1', 'Dann ist das so beschlossen.', 3, 5)
        session.notes.add(NOTE)
        await settle()
        const stopped = session.stop()
        await settle()
        await stopped
    }

    it('are still there after the page was left', async () => {
        await finish()
        expect(findKeptNotes(7)).toEqual({ notes: [NOTE], sent: [], sharedId: null, suggestions: [], hasRest: false, changed: [] })
        again()
        expect(session.state.value).toBe('done')
        expect(session.notes.unsent.value).toEqual([NOTE])
        const { notes } = await session.notes.claim(session.notes.unsent.value)
        expect(notes).toEqual([NOTE])
        expect(session.notes.unsent.value).toEqual([])
        // The overview stays complete, whatever is in the chat
        expect(findKeptNotes(7)).toEqual({ notes: [NOTE], sent: [{ now: NOTE, then: NOTE }], sharedId: null, suggestions: [], hasRest: false, changed: [] })
    })

    it('are kept for every transcript of this browser tab', async () => {
        await finish()
        files.create.mockResolvedValue({ fileId: 8, path: 'Scribe/Zwei.md', title: 'Zwei' })
        await start()
        say('s1', 'Der nächste Termin.', 1, 2)
        await settle()
        expect(findKeptNotes(7)).toMatchObject({ notes: [NOTE] })
        expect(findKeptNotes(8)).toBeNull()
        // Later the user goes back to the first one
        const running = JSON.stringify([...kept].filter(([key]) => key.endsWith('8')))
        let old
        const other = createApp({ setup() { old = useCallSession({ getWsUrl: () => wsUrl, user: { uid: 'anna' }, files: null }); return () => null } })
        other.mount(document.createElement('div'))
        old.restore({ call, file: { fileId: 7, title: 'Budgetrunde' }, container: document.createElement('div') })
        await old.notes.claim(old.notes.unsent.value)
        other.unmount()
        expect(findKeptNotes(7).sent).toHaveLength(1)
        expect(JSON.stringify([...kept].filter(([key]) => key.endsWith('8')))).toBe(running)
    })

    it('are not kept forever', async () => {
        await finish()
        vi.setSystemTime(Date.now() + 21 * 3600_000)
        expect(findKeptNotes(7)).toBeNull() // the server has forgotten what others have posted
        files.create.mockResolvedValue({ fileId: 8, path: 'Scribe/Zwei.md', title: 'Zwei' })
        await start()
        expect([...kept.keys()].filter(key => key.endsWith('7'))).toEqual([])
    })

    it('are read from the document again first', async () => {
        await finish()
        const createEditor = window.OCA.Text.createEditor
        window.OCA.Text.createEditor = async (options) => {
            const opened = await createEditor(options)
            addNote(tiptap, { ...NOTE, text: 'Start im April' })
            return opened
        }
        again()
        const read = session.reread()
        await settle()
        await read
        expect(session.notes.unsent.value.map(({ text }) => text)).toEqual(['Start im April'])
    })

    /** From now on every editor shows the document as it was left */
    function keepDocument() {
        const written = tiptap
        const createEditor = window.OCA.Text.createEditor
        window.OCA.Text.createEditor = async (options) => {
            const opened = await createEditor(options)
            tiptap = options.el.firstChild.editor = written
            return opened
        }
        steps.length = 0
    }
    async function amend(...args) {
        const amended = session.amend(...args)
        await vi.advanceTimersByTimeAsync(6000)
        return amended
    }
    const CHANGED = { ...NOTE, text: 'Start im April' }

    it('can be corrected and removed after the end, with the document open only for that moment', async () => {
        await finish()
        keepDocument()
        expect(await amend(NOTE, CHANGED)).toBe(true)
        expect(steps).toEqual(['open 7', 'save', 'close'])
        expect(lines()).toContain('Start im April (00:00:03)')
        expect(session.notes.unsent.value).toEqual([CHANGED])
        expect(findKeptNotes(7).notes).toEqual([CHANGED])
        expect(await amend(CHANGED, null)).toBe(true)
        expect(lines()).not.toContain('Start im April (00:00:03)')
        expect(lines()).toContain('Dann ist das so beschlossen.')
        expect(findKeptNotes(7)).toBeNull()
        // That was the wrong one
        expect(await amend(null, CHANGED)).toBe(true)
        expect(lines()).toContain('Start im April (00:00:03)')
        expect(findKeptNotes(7).notes).toEqual([CHANGED])
    })

    it('are not stored completely if there is no room, and that is no secret either', async () => {
        isStorageFull = true
        await inTime(finish())
        expect(session.state.value).toBe('done')
        expect(session.hasSaveFailed.value).toBe(true)
        // Text still knows everything, and stores it the next time
        keepDocument()
        await inTime(amend(NOTE, CHANGED))
        expect(session.hasSaveFailed.value).toBe(true)
        isStorageFull = false
        await inTime(amend(CHANGED, NOTE))
        expect(session.hasSaveFailed.value).toBe(false)
        // Nothing was stored if the document did not even open
        isStorageFull = true
        await inTime(amend(NOTE, CHANGED))
        editorIsBroken = true
        await inTime(amend(CHANGED, NOTE))
        expect(session.hasSaveFailed.value).toBe(true)
        editorIsBroken = false
        // The next transcript does not take the place of the only version there is
        isStorageFull = true
        await inTime(amend(NOTE, CHANGED))
        await inTime(start())
        expect([session.state.value, session.hasSaveFailed.value]).toEqual(['done', true])
        isStorageFull = false
        await inTime(start())
        expect([session.state.value, session.hasSaveFailed.value]).toEqual(['recording', false])
    })

    it('can be completed after the end with what somebody was still typing', async () => {
        await finish()
        keepDocument()
        const typed = { kind: 'task', text: 'zwei Angebote einholen', person: 'Ben', at: 3 }
        expect(await amend(typed, { ...typed, text: 'drei Angebote einholen' })).toBe(true)
        expect(steps).toEqual(['open 7', 'save', 'close'])
        expect(lines()).toContain('Ben: drei Angebote einholen (00:00:03)')
        expect(findKeptNotes(7).notes.map(({ text }) => text)).toEqual([NOTE.text, 'drei Angebote einholen'])
    })

    describe('and what the AI has suggested', () => {
        const SAID = 'Der Umzug ist also im Mai, das machen wir so, und das Budget beträgt 45.000 Euro. '.repeat(3).trim()
        const FOUND = '### 1 Decisions\nDer Umzug ist im Mai [00:00:03]\n### 3 Key points\nDas Budget beträgt 45.000 Euro [00:00:03]'
        let answer
        const texts = () => session.notes.suggestions.value.map(({ text }) => text)
        const written = () => readNotes(tiptap).map(({ text }) => text)
        async function finishWithAi(options) {
            await start(options)
            session.notes.hasAi.value = true
            session.notes.setAi(true)
            say('s1', SAID, 3, 5)
            session.notes.add(NOTE)
            await settle()
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(3000)
            await stopped
        }
        const accept = async (...args) => {
            const accepted = session.accept(...args)
            await vi.advanceTimersByTimeAsync(9000)
            return accepted
        }
        beforeEach(() => { ai.run = vi.fn(() => new Promise((resolve) => { answer = resolve })) })

        it('comes after the end as well: the AI reads what was said last', async () => {
            await finishWithAi()
            expect(session.state.value).toBe('done')
            expect(steps.at(-1)).toBe('close')
            expect(ai.run).toHaveBeenCalledOnce()
            expect(ai.run.mock.calls[0][0]).toContain('Der Umzug ist also im Mai')
            expect(session.notes.hasRest.value).toBe(true)
            answer(FOUND)
            await settle()
            expect(texts()).toEqual(['Der Umzug ist im Mai', 'Das Budget beträgt 45.000 Euro'])
            expect(session.notes.hasRest.value).toBe(false)
        })

        it('is only offered later if the user goes to another conversation during the call', async () => {
            await start()
            session.notes.hasAi.value = true
            session.notes.setAi(true)
            say('s1', SAID, 3, 5)
            await settle()
            session.stop({ isLeaving: true })
            await vi.advanceTimersByTimeAsync(3000)
            expect(session.state.value).toBe('done')
            expect(ai.run).not.toHaveBeenCalled()
            expect(findKeptNotes(7).hasRest).toBe(true)
        })

        it('… also if they hang up first, and go while the last words are still written down', async () => {
            await start()
            session.notes.hasAi.value = true
            session.notes.setAi(true)
            say('s1', SAID, 3, 5)
            await settle()
            sources[0].finish = () => new Promise(resolve => setTimeout(resolve, 2000))
            session.stop()
            await vi.advanceTimersByTimeAsync(500)
            session.stop({ isLeaving: true })
            await vi.advanceTimersByTimeAsync(5000)
            expect(session.state.value).toBe('done')
            expect(ai.run).not.toHaveBeenCalled()
            // That counts only for this transcript
            await finishWithAi()
            expect(ai.run).toHaveBeenCalledOnce()
        })

        it('can be accepted, with the document open only for that moment', async () => {
            await finishWithAi()
            answer(FOUND)
            await settle()
            keepDocument()
            const [move, budget] = session.notes.suggestions.value
            expect(await accept(move)).toBe(true)
            expect(steps).toEqual(['open 7', 'save', 'close'])
            expect(written()).toEqual([NOTE.text, 'Der Umzug ist im Mai'])
            expect(await accept(budget, { ...budget, text: 'Das Budget beträgt 50.000 Euro' })).toBe(true)
            expect(written()).toEqual([NOTE.text, 'Der Umzug ist im Mai', 'Das Budget beträgt 50.000 Euro'])
            expect(texts()).toEqual([])
            expect(findKeptNotes(7)).toMatchObject({ suggestions: [], notes: expect.objectContaining({ length: 3 }) })
        })

        it('may say that something else was settled later than an entry says, and that takes its place, with the document open only for that moment', async () => {
            await start()
            session.notes.hasAi.value = true
            session.notes.setAi(true)
            say('s1', SAID, 3, 5)
            await settle()
            session.notes.add({ ...NOTE, text: 'Der Umzug ist im März', at: 3 })
            say('s2', 'Im Mai geht es doch besser, also ist der Umzug im Mai. '.repeat(4).trim(), 40, 45)
            await settle()
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(3000)
            await stopped
            answer('### 1 Decisions\n-') // the usual request, and then one of its own
            await settle()
            answer('### 1 Changed later\n1: Der Umzug ist im Mai [00:00:40]')
            await settle()
            const [note] = session.notes.notes.value
            expect(session.notes.changeOf(note)).toMatchObject({ now: 'Der Umzug ist im Mai' })
            keepDocument()
            const corrected = session.correct(note, { ...note, text: 'Der Umzug ist im Mai', at: 40 })
            await vi.advanceTimersByTimeAsync(9000)
            expect(await corrected).toBe(true)
            expect(steps).toEqual(['open 7', 'save', 'close'])
            expect(written()).toEqual(['Der Umzug ist im Mai'])
        })

        it('is not lost if somebody closes the page right after that: the browser asks', async () => {
            const leave = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }
            await start()
            expect(leave()).toBe(false)
            session.notes.add(NOTE)
            say('s1', SAID, 3, 5)
            const stopped = session.stop()
            expect(leave()).toBe(true) // the last words are being saved
            await vi.advanceTimersByTimeAsync(3000)
            await stopped
            expect(leave()).toBe(false)
            keepDocument()
            const amended = session.amend(NOTE, { ...NOTE, text: 'Start im April' })
            const accepted = session.accept({ id: 'a', kind: 'decision', text: 'Der Umzug ist im Mai', person: '', at: 3 })
            expect(leave()).toBe(true)
            await vi.advanceTimersByTimeAsync(9000)
            expect(await amended && await accepted).toBe(true)
            expect(leave()).toBe(false)
            session.reread() // changes nothing
            expect(leave()).toBe(false)
            app.unmount()
            expect(leave()).toBe(false)
        })

        it('stays if the document cannot be opened', async () => {
            await finishWithAi()
            answer(FOUND)
            await settle()
            keepDocument()
            editorIsBroken = true
            expect(await accept(session.notes.suggestions.value[0])).toBe(false)
            expect(texts()).toHaveLength(2)
        })

        it('is there after the page was left, and the rest can be read then', async () => {
            await finishWithAi()
            keepDocument()
            again()
            expect(session.notes.hasRest.value).toBe(true)
            expect(ai.run).toHaveBeenCalledOnce()
            const reading = session.readRest()
            expect(session.notes.aiState.value).toBe('working')
            await vi.advanceTimersByTimeAsync(1000)
            await reading
            // Only to read it
            expect(steps).toEqual(['open 7', 'close'])
            expect(ai.run).toHaveBeenCalledTimes(2)
            answer(FOUND)
            await settle()
            expect(texts()).toHaveLength(2)
            expect(findKeptNotes(7)).toMatchObject({ hasRest: false, suggestions: [{}, {}] })
            // The text is known now
            session.readRest()
            await settle()
            expect(steps).toEqual(['open 7', 'close'])
        })

        it('is left alone as soon as somebody else looks after it, and nothing is written over what they do', async () => {
            await finishWithAi({ audience: 'all' })
            const { signal } = ai.run.mock.calls[0][1]
            session.handOver()
            expect(signal.aborted).toBe(true)
            const kept = { ...JSON.parse(sessionStorage.getItem('scribe-notes-7')), suggestions: [], hasRest: false }
            sessionStorage.setItem('scribe-notes-7', JSON.stringify(kept))
            answer(FOUND)
            const [row] = server.rows.values()
            Object.assign(row, { version: row.version + 1, state: { ...row.state, handled: [[NOTE, NOTE]] } })
            steps = []
            await vi.advanceTimersByTimeAsync(20_000)
            expect(JSON.parse(sessionStorage.getItem('scribe-notes-7'))).toEqual(kept)
            expect(steps).toEqual([])
            // The next transcript is a new beginning
            await start()
            expect(session.state.value).toBe('recording')
            session.notes.add(NOTE)
            expect(written()).toEqual([NOTE.text])
        })

        it('is not lost if somebody else looks after it while the answer of the server is missing', async () => {
            await finishWithAi({ audience: 'all' })
            answer(FOUND)
            await settle()
            keepDocument()
            const [move] = session.notes.suggestions.value
            let lost = 0
            server.loses = (method) => method === 'put' && !lost++
            server.delayMs = 1000
            session.accept(move)
            await vi.advanceTimersByTimeAsync(700)
            expect(written()).toContain(move.text)
            session.handOver()
            await vi.advanceTimersByTimeAsync(20_000)
            expect(lost).toBeGreaterThan(0)
            expect(written()).toContain(move.text)
            const [row] = server.rows.values()
            expect(row.state.handled.flat().map(({ text }) => text)).toContain(move.text)
            // Then nobody asks any more
            const asked = server.calls.length
            await vi.advanceTimersByTimeAsync(20_000)
            expect(server.calls.length).toBe(asked)
        })

        describe('the AI looks through the whole transcript afterwards', () => {
            const look = callLook()
            const run = () => look.find(7)
            /** Nobody has switched on the suggestions during the call */
            async function finishWithoutAi(options) {
                await start(options)
                session.notes.hasAi.value = true
                say('s1', SAID, 3, 5)
                session.notes.add(NOTE)
                await settle()
                const stopped = session.stop()
                await vi.advanceTimersByTimeAsync(3000)
                await stopped
                keepDocument()
            }
            const press = async () => { session.lookThrough(); await vi.advanceTimersByTimeAsync(1000) }
            // One request for the text, one whether the entry still holds
            let waiting
            beforeEach(() => { waiting = []; ai.run = vi.fn(prompt => new Promise((resolve) => { waiting.push(() => resolve(prompt.includes('### 1') ? FOUND : '')) })) })
            const answerAll = async () => { for (const own of waiting.splice(0)) own(); await vi.advanceTimersByTimeAsync(2000) }
            afterEach(() => look.cancel(7))

            it('only when somebody has asked for it, with what was said and nothing else', async () => {
                await finishWithoutAi()
                expect([ai.run.mock.calls.length, run()]).toEqual([0, null])
                tiptap.commands.setContent(tiptap.getHTML().replace(/(<hr>)/, '$1<h2>Agenda</h2><ul><li><p>1. Geheimpunkt</p></li></ul>'))
                await press()
                const [[asked]] = ai.run.mock.calls
                expect(asked).toContain('Der Umzug ist also im Mai')
                expect(asked).not.toContain('Geheimpunkt')
                await answerAll()
                expect(texts()).toEqual(['Der Umzug ist im Mai', 'Das Budget beträgt 45.000 Euro'])
                expect([run().state, run().count]).toEqual(['done', 2])
                expect(written()).toEqual([NOTE.text]) // nothing by itself
                expect(steps.at(-1)).toBe('close')
                // It is no yes for the next call
                expect(session.notes.aiState.value).toBe('off')
            })
            it('does not bring back what was accepted or dismissed', async () => {
                await finishWithoutAi()
                await press()
                await answerAll()
                const [move, budget] = session.notes.suggestions.value
                await accept(move)
                await session.notes.dismiss(budget)
                await press()
                await answerAll()
                expect([texts(), run().count]).toEqual([[], 0])
            })
            it('goes on while the user is in another conversation, and its answers wait', async () => {
                await finishWithoutAi()
                await press()
                app.unmount()
                await answerAll()
                expect(run().state).toBe('ready')
                expect(showInfo.mock.lastCall[0]).toContain('The AI has read')
                again()
                await vi.advanceTimersByTimeAsync(2000)
                expect([texts().length, run().state, ai.run.mock.calls.length]).toEqual([2, 'done', 2])
            })
            it('goes on while the next transcript begins, and only whoever shows this one gets the answers', async () => {
                await finishWithoutAi()
                await press()
                session.handOver()
                await answerAll()
                expect([texts(), run().state]).toEqual([[], 'ready'])
            })
            it('waits if the document cannot be read', async () => {
                await finishWithoutAi()
                await press()
                again()
                editorIsBroken = true
                const { createEditor } = window.OCA.Text
                window.OCA.Text.createEditor = async () => { throw new Error('offline') }
                await answerAll()
                expect([texts(), run().state]).toEqual([[], 'ready'])
                window.OCA.Text.createEditor = createEditor
                editorIsBroken = false
                await vi.advanceTimersByTimeAsync(20_000)
                expect([texts().length, run().state]).toEqual([2, 'done'])
            })
            it('whoever helps reads what was found, as suggestions of the one who wrote', async () => {
                await finishWithoutAi({ audience: 'all' })
                await press()
                await answerAll()
                const [row] = server.rows.values()
                expect(row.state.suggestions.map(({ text }) => text)).toEqual(['Der Umzug ist im Mai', 'Das Budget beträgt 45.000 Euro'])
            })
            it('goes on with the same transcript meanwhile: the answers wait for its end, and come once', async () => {
                await finishWithoutAi()
                await press()
                session.handOver()
                files.isShared.mockResolvedValue(true)
                await start({ record: { file: { fileId: 7, title: 'Budgetrunde', path: 'Scribe/x.md' }, startedAt: Date.now() - 60_000 } })
                expect(session.state.value).toBe('recording')
                keepDocument()
                await answerAll()
                expect([texts(), run().state]).toEqual([[], 'ready'])
                say('s2', 'Und der Zaun wird gestrichen.', 70, 75)
                await settle()
                const stopped = session.stop()
                await vi.advanceTimersByTimeAsync(5000)
                await stopped
                await vi.advanceTimersByTimeAsync(20_000)
                expect([texts(), run().state, ai.run.mock.calls.length]).toEqual([['Der Umzug ist im Mai', 'Das Budget beträgt 45.000 Euro'], 'done', 2])
            })
            it('cancelled while the answers are being put in: nothing is said about it', async () => {
                const bad = []; const hear = err => bad.push(String(err)); process.on('unhandledRejection', hear)
                await finishWithoutAi()
                await press()
                const add = session.notes.addFound
                session.notes.addFound = async (...args) => { look.cancel(7); return add(...args) }
                await answerAll()
                vi.useRealTimers(); await new Promise(r => setTimeout(r, 20)); process.off('unhandledRejection', hear)
                expect([bad, run()]).toEqual([[], null])
            })
            it('tries again if the answers could not be put in', async () => {
                const bad = []; const hear = err => bad.push(String(err)); process.on('unhandledRejection', hear)
                await finishWithoutAi()
                await press()
                const add = session.notes.addFound
                session.notes.addFound = vi.fn(add).mockRejectedValueOnce(new Error('403'))
                await answerAll()
                await vi.advanceTimersByTimeAsync(40_000)
                const is = run()?.state
                vi.useRealTimers(); await new Promise(r => setTimeout(r, 20)); process.off('unhandledRejection', hear)
                expect([bad, is]).toEqual([[], 'done'])
            })
            it('… less and less often, because the document is opened each time', async () => {
                await finishWithoutAi()
                await press()
                session.notes.addFound = vi.fn(async () => { throw new Error('403') })
                await answerAll()
                await vi.advanceTimersByTimeAsync(600_000)
                expect(session.notes.addFound.mock.calls.length).toBe(6) // at once, after 15 s, 30 s, 1, 2 and 4 minutes
            })
            it('somebody writes into the document while it reads', async () => {
                await finishWithoutAi()
                await press()
                const html = tiptap.getHTML()
                tiptap.commands.setContent(html.replace('Der Umzug', 'Also, der Umzug') + '<p><strong>Eva</strong> <em>(00:01:00 - 00:01:05)</em></p><p>Ganz neu.</p>')
                await answerAll()
                expect([texts(), run().state]).toEqual([['Der Umzug ist im Mai', 'Das Budget beträgt 45.000 Euro'], 'done'])
                expect(tiptap.getText()).toContain('Ganz neu.')
            })
            it('two presses while the document is being opened ask once', async () => {
                await finishWithoutAi()
                session.lookThrough(); session.lookThrough()
                await vi.advanceTimersByTimeAsync(3000)
                expect(ai.run.mock.calls.length).toBe(2)
            })
            it('cancelled: nothing comes any more, and the task is deleted', async () => {
                await finishWithoutAi()
                await press()
                const { signal } = ai.run.mock.calls[0][1]
                look.cancel(7)
                await answerAll()
                expect([signal.aborted, run(), texts()]).toEqual([true, null, []])
            })
        })

        it('asks nobody if the user does not want to wait any more while the text is looked up', async () => {
            await finishWithAi()
            keepDocument()
            again()
            ai.run.mockClear()
            session.readRest()
            session.notes.skipRest()
            await vi.advanceTimersByTimeAsync(1000)
            expect(steps).toEqual(['open 7', 'close'])
            expect(ai.run).not.toHaveBeenCalled()
            expect(session.notes.hasRest.value).toBe(false)
            expect(findKeptNotes(7).hasRest).toBe(false)
        })

        it('says so if the text cannot be read', async () => {
            await finishWithAi()
            again()
            editorIsBroken = true
            session.readRest()
            await vi.advanceTimersByTimeAsync(1000)
            expect(session.notes.aiState.value).toBe('unreadable')
            expect(session.notes.hasRest.value).toBe(true)
            expect(ai.run).toHaveBeenCalledOnce() // before the page was left
            editorIsBroken = false
            keepDocument()
            session.readRest()
            await vi.advanceTimersByTimeAsync(1000)
            expect(session.notes.aiState.value).toBe('working')
        })

        it('does not claim that the transcript cannot be opened if others have removed what was said', async () => {
            await finishWithAi()
            tiptap.commands.setContent('<h1>Budgetrunde</h1><hr>')
            keepDocument()
            again()
            ai.run.mockClear()
            session.readRest()
            await vi.advanceTimersByTimeAsync(1000)
            expect(session.notes.aiState.value).toBe('waiting')
            expect(session.notes.hasRest.value).toBe(false)
            expect(ai.run).not.toHaveBeenCalled()
        })

        it('stands there once if two people accept it at the same time, whose text comes later', async () => {
            await finishWithAi({ audience: 'all' })
            answer(FOUND)
            await settle()
            keepDocument()
            const [move] = session.notes.suggestions.value
            // Ben was faster on the server, but his line needs a second to arrive in this document
            const [row] = server.rows.values()
            Object.assign(row, { version: row.version + 1, state: { ...row.state, suggestions: row.state.suggestions.slice(1), handled: [...row.state.handled, [move, move]] } })
            setTimeout(() => addNote(tiptap, move), 1500)
            await accept(move)
            expect(written()).toEqual([NOTE.text, 'Der Umzug ist im Mai'])
            // Saved after the own line was taken back
            expect(steps.slice(0, 3)).toEqual(['open 7', 'save', 'close'])
            expect(texts()).toEqual(['Das Budget beträgt 45.000 Euro'])
        })

        it('… also if both have corrected it before, with the same words', async () => {
            await finishWithAi({ audience: 'all' })
            answer(FOUND)
            await settle()
            keepDocument()
            const [move] = session.notes.suggestions.value
            const corrected = { ...move, text: 'Der Umzug ist im Juni' }
            const [row] = server.rows.values()
            Object.assign(row, { version: row.version + 1, state: { ...row.state, suggestions: row.state.suggestions.slice(1), handled: [...row.state.handled, [move, corrected]] } })
            setTimeout(() => addNote(tiptap, corrected), 1500)
            session.accept(move, corrected)
            await vi.advanceTimersByTimeAsync(12_000)
            expect(written()).toEqual([NOTE.text, 'Der Umzug ist im Juni'])
        })
    })

    describe('and what others do after the end', () => {
        const MOVE = { kind: 'decision', text: 'Der Umzug ist im Mai', person: '', at: 3 }
        const texts = () => session.notes.notes.value.map(({ text }) => text)
        /** Somebody else has changed the state on the server */
        const change = (values) => {
            const [row] = server.rows.values()
            Object.assign(row, { version: row.version + 1, state: { ...row.state, ...values(row.state) } })
        }
        const accept = (note, ...versions) => change(({ handled }) => ({ handled: [...handled, [note, ...versions]] }))
        beforeEach(async () => {
            await finish({ audience: 'all' })
            await vi.advanceTimersByTimeAsync(5000)
            keepDocument()
        })

        it('is shown, although the document is closed: what they accept', async () => {
            addNote(tiptap, MOVE)
            accept(MOVE, MOVE)
            await vi.advanceTimersByTimeAsync(5000)
            expect(texts()).toEqual([NOTE.text, MOVE.text])
            // Only to read it
            expect(steps).toEqual(['open 7', 'close'])
        })

        it('is shown also if their text comes later than the news about it', async () => {
            accept(MOVE, MOVE)
            setTimeout(() => addNote(tiptap, MOVE), 6000)
            await vi.advanceTimersByTimeAsync(10_000)
            expect(texts()).toEqual([NOTE.text, MOVE.text])
        })

        it('is shown as well if they correct something', async () => {
            changeNote(tiptap, NOTE, CHANGED)
            accept(NOTE, CHANGED)
            await vi.advanceTimersByTimeAsync(5000)
            expect(texts()).toEqual([CHANGED.text])
        })

        it('is shown as well if they remove something', async () => {
            removeNote(tiptap, NOTE)
            change(({ handled: [[written]] }) => ({ handled: [[written, NOTE]] }))
            await vi.advanceTimersByTimeAsync(5000)
            expect(texts()).toEqual([])
        })

        it('is no reason to open the document if nothing has changed there', async () => {
            const suggestion = { ...MOVE, id: 'a' }
            change(() => ({ sent: [{ now: NOTE, then: NOTE }], suggestions: [suggestion] }))
            await vi.advanceTimersByTimeAsync(4000)
            change(({ handled }) => ({ suggestions: [], handled: [...handled, [suggestion]] })) // dismissed
            await vi.advanceTimersByTimeAsync(12_000)
            expect(session.notes.unsent.value).toEqual([])
            expect(steps).toEqual([])
        })

        it('does not matter any more after the page was left', async () => {
            accept(MOVE, MOVE)
            await vi.advanceTimersByTimeAsync(3000)
            steps.length = 0
            app.unmount()
            await vi.advanceTimersByTimeAsync(9000)
            expect(steps).toEqual([])
        })
    })

    it('can be corrected as soon as Text takes changes', async () => {
        await finish()
        keepDocument()
        tiptap.isEditable = false
        setTimeout(() => { tiptap.isEditable = true }, 1500)
        expect(await amend(NOTE, CHANGED)).toBe(true)
        expect(lines()).toContain('Start im April (00:00:03)')
    })

    it.each([
        ['be opened', () => { editorIsBroken = true }],
        ['be edited', () => { tiptap.isEditable = false }],
    ])('stay as they are if the document cannot %s, and that is no secret', async (what, breakIt) => {
        await finish()
        keepDocument()
        breakIt()
        expect(await amend(NOTE, CHANGED)).toBe(false)
        expect(session.notes.unsent.value).toEqual([NOTE])
        expect(steps.at(-1)).toBe(what === 'be opened' ? 'open 7' : 'close')
    })

    it('are corrected even if the server does not answer, without an open document meanwhile', async () => {
        await finish({ audience: 'all' })
        keepDocument()
        tiptap.isEditable = false
        expect(await amend(NOTE, CHANGED)).toBe(false) // must not be mistaken for the result of the next one
        tiptap.isEditable = true
        steps.length = 0
        server.isDown = true
        const amended = session.amend(NOTE, CHANGED)
        await vi.advanceTimersByTimeAsync(1000)
        expect(steps).toEqual(['open 7', 'save', 'close'])
        await vi.advanceTimersByTimeAsync(5000)
        expect(await amended).toBe(true)
        expect(session.notes.unsent.value).toEqual([CHANGED])
    })

    it('do not count if somebody else has sent them meanwhile', async () => {
        await finish({ audience: 'all' })
        const [row] = server.rows.values()
        const note = findKeptNotes(7).notes[0]
        Object.assign(row, { state: { ...row.state, sent: [{ now: note, then: note }] }, version: row.version + 1 })
        again()
        await settle()
        expect(session.notes.unsent.value).toEqual([])
    })
})

describe('others work on it as well', () => {
    const decision = { kind: 'decision', text: 'Start im März', person: '', at: 3 }
    const row = () => server.rows.get(1)
    beforeEach(() => vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {} }))

    it('only if somebody wants that: until then the server just knows that it runs', async () => {
        await start()
        expect(row()).toMatchObject({ audience: 'none', fileId: 7, isRunning: true, state: null })
        expect(session.audience.value).toBe('none')
        const count = server.calls.length
        await vi.advanceTimersByTimeAsync(29_000)
        expect(server.calls).toHaveLength(count)
        await vi.advanceTimersByTimeAsync(2000)
        expect(server.calls.at(-1)).toEqual(['put', expect.stringContaining('/talk/abc/transcript'), { fileId: 7, elapsed: 30, audience: 'none', isFinished: false }])
        say('s1', 'Tschüss.', 1, 2)
        await session.stop()
        expect(row().isRunning).toBe(false)
        const end = server.calls.length
        await vi.advanceTimersByTimeAsync(60_000)
        expect(server.calls).toHaveLength(end)
    })

    /** Text stores slowly, and says so when `finish` is called */
    function storeSlowly() {
        const { createEditor } = window.OCA.Text
        const asked = { times: 0 }
        window.OCA.Text.createEditor = async options => Object.assign(await createEditor(options), { save: () => { asked.times++; return new Promise((resolve, reject) => Object.assign(asked, { finish: resolve, fail: reject })) } })
        return asked
    }
    it('others are invited only when the new document is stored, and the transcript does not wait for that', async () => {
        const store = storeSlowly()
        await start({ audience: 'moderators' })
        expect([session.state.value, store.times]).toEqual(['recording', 1])
        await vi.advanceTimersByTimeAsync(5000)
        expect(row()?.audience).not.toBe('moderators')
        store.finish()
        await settle()
        expect(row().audience).toBe('moderators')
    })
    it.each([['refuses', store => store.fail(new Error('507'))], ['never answers', () => vi.advanceTimersByTimeAsync(20_000)]])('… and they are invited all the same if Text %s', async (what, happen) => {
        const store = storeSlowly()
        await start({ audience: 'all' })
        expect(row()?.audience).not.toBe('all')
        await happen(store)
        await settle()
        expect([row().audience, session.hasAudienceFailed.value]).toEqual(['all', false])
    })
    it('… and everybody gets to know at once that it runs, so nobody begins a second one', async () => {
        storeSlowly()
        await start({ audience: 'all' })
        expect(row()).toMatchObject({ audience: 'none', fileId: 7, isRunning: true })
    })
    it.each([['8.0.0', 6000], ['9.0.0', 6000], ['9.0.3', 6000]])('… also on a slow server, where Text %s has no version for seconds', async (version, requestMs) => {
        const texts = new Map([[7, '']])
        const text = createFakeTextApp(version, texts, { requestMs })
        await inTime(session.start({ call, sources: ['talk-captions'], language: 'de', container: document.createElement('div'), audience: 'all' }))
        let invitedWith = null
        for (let i = 0; i < 400 && invitedWith === null; i++) {
            await vi.advanceTimersByTimeAsync(100)
            if (row()?.audience === 'all') invitedWith = texts.get(7)
        }
        expect(invitedWith).toContain('Budgetrunde')
        expect(text.problems).toEqual([])
    })
    it('… and the invitation of one transcript never counts for the next one', async () => {
        const first = storeSlowly()
        await start({ audience: 'all' })
        say('s1', 'Das Budget reicht.', 1, 3)
        const { finish } = first
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(5500)
        first.finish()
        await inTime(stopped)
        await start({ audience: 'all' })
        expect(session.state.value).toBe('recording')
        finish()
        await settle()
        expect(row()?.audience).not.toBe('all')
        expect([...server.rows.values()].filter(({ audience }) => audience === 'all')).toEqual([])
    })
    it('… and whoever changes their mind until then invites nobody', async () => {
        const store = storeSlowly()
        await start({ audience: 'all' })
        session.setAudience('none')
        store.finish()
        await settle()
        expect(row().audience).toBe('none')
        expect(server.calls.some(call => JSON.stringify(call).includes('"all"'))).toBe(false)
    })

    it('from the start, or later, or not any more', async () => {
        await start({ audience: 'moderators' })
        expect(row().audience).toBe('moderators')
        expect(row().state).toMatchObject({ suggestions: [], handled: [], sent: [] })
        session.notes.add(decision)
        await settle()
        const claimed = session.notes.claim([decision])
        await settle()
        await claimed
        expect(row().state.sent).toHaveLength(1)

        session.setAudience('all')
        await settle()
        expect(row().audience).toBe('all')
        expect(row().state.sent).toHaveLength(1)

        session.setAudience('none')
        await settle()
        expect(row()).toMatchObject({ audience: 'none', state: null })
        expect(session.notes.unsent.value).toEqual([])
        expect(session.audience.value).toBe('none')
    })

    it.each([['gets there, and only the answer is lost', 'loses'], ['does not even get there', 'isDown']])('whoever leaves while they accept a suggestion loses nothing, if it %s', async (what, fault) => {
        await start({ audience: 'all' })
        const suggestion = { ...decision, id: 'x1', text: 'Umzug im Mai' }
        Object.assign(row(), { state: { ...row().state, suggestions: [suggestion] }, version: row().version + 1 })
        await vi.advanceTimersByTimeAsync(5000)
        expect(session.notes.suggestions.value).toHaveLength(1)
        server[fault] = fault === 'loses' ? method => method === 'put' : true
        const accepted = session.notes.accept(session.notes.suggestions.value[0]).catch(() => {})
        await vi.advanceTimersByTimeAsync(500)
        session.notes.dispose()
        await vi.advanceTimersByTimeAsync(60_000)
        await accepted
        const isOpen = row().state.suggestions.length === 1
        expect(readNotes(tiptap).some(({ text }) => text === 'Umzug im Mai') || isOpen).toBe(true)
        // What was written stays, whatever the server knows about it
        expect(readNotes(tiptap).map(({ text }) => text)).toContain('Umzug im Mai')
    })

    it('nor does a helper who is not invited any more in that moment: the others have seen the line already', async () => {
        server.open(5, { token: 'abc', state: { version: 1, suggestions: [{ ...decision, id: 'x1', text: 'Umzug im Mai' }], handled: [], sent: [], writing: [], changes: [] } })
        session.join({ call, id: 5, container: document.createElement('div') })
        await vi.advanceTimersByTimeAsync(3000)
        expect(session.notes.suggestions.value).toHaveLength(1)
        server.rows.get(5).audience = 'none' // the server answers with 404
        const accepted = session.notes.accept(session.notes.suggestions.value[0]).catch(() => {})
        await vi.advanceTimersByTimeAsync(20_000)
        await accepted
        expect(readNotes(tiptap).map(({ text }) => text)).toContain('Umzug im Mai')
    })

    it('ends as chosen last, however fast somebody changes it', async () => {
        await start({ audience: 'all' })
        server.delayMs = 50
        for (const wanted of ['none', 'all', 'moderators', 'none', 'all']) {
            session.setAudience(wanted)
            await vi.advanceTimersByTimeAsync(30)
        }
        await vi.advanceTimersByTimeAsync(2000)
        expect(session.audience.value).toBe('all')
        expect(row().audience).toBe('all')
        server.delayMs = 0
        session.notes.add(decision)
        session.notes.claim([decision])
        await settle()
        expect(row().state.sent).toHaveLength(1)

        server.delayMs = 50
        for (const wanted of ['none', 'all', 'none']) {
            session.setAudience(wanted)
            await vi.advanceTimersByTimeAsync(70)
        }
        await vi.advanceTimersByTimeAsync(2000)
        expect(row()).toMatchObject({ audience: 'none', state: null })
        expect(session.notes.unsent.value).toEqual([])
        const count = server.calls.length
        await vi.advanceTimersByTimeAsync(9000)
        expect(server.calls).toHaveLength(count)
    })

    it('counts also if the transcript is finished right after it', async () => {
        await start({ audience: 'all' })
        say('s1', 'Tschüss.', 1, 2)
        server.delayMs = 700
        session.setAudience('none')
        await vi.advanceTimersByTimeAsync(300)
        session.stop()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(session.state.value).toBe('done')
        expect(row()).toMatchObject({ audience: 'none', state: null, isRunning: false })
    })

    it('has no effect on the next transcript if the server answers very late', async () => {
        await start()
        say('s1', 'Tschüss.', 1, 2)
        server.delayMs = 8000
        session.setAudience('all')
        session.stop()
        await vi.advanceTimersByTimeAsync(7500)
        expect(session.state.value).toBe('done')
        server.delayMs = 0
        files.create.mockResolvedValue({ fileId: 8, path: 'Scribe/Zwei.md', title: 'Zwei' })
        await start()
        await vi.advanceTimersByTimeAsync(20_000)
        expect(session.audience.value).toBe('none')
        expect([...server.rows.values()].find(({ fileId }) => fileId === 8)).toMatchObject({ audience: 'none', state: null })
    })

    it('brings back what the others have done until the last moment', async () => {
        await start({ audience: 'all' })
        session.notes.add(decision)
        await settle()
        // Somebody posts it a moment before the invitation is taken back
        const { state, version } = row()
        Object.assign(row(), { state: { ...state, sent: [{ now: decision, then: decision }] }, version: version + 1 })
        session.setAudience('none')
        await settle()
        expect(session.notes.unsent.value).toEqual([])
    })

    it('goes on if an answer gets lost', async () => {
        await start({ audience: 'all' })
        let isLost = false
        server.loses = (method, url, body) => body?.audience === 'none' && !isLost && (isLost = true)
        session.setAudience('none')
        await vi.advanceTimersByTimeAsync(3000)
        expect(session.audience.value).toBe('none')
        expect(session.hasAudienceFailed.value).toBe(false)
        expect(row().audience).toBe('none')
    })

    it('shows no old error after a later change has worked', async () => {
        await start()
        server.isDown = true
        session.setAudience('all')
        await vi.advanceTimersByTimeAsync(1500)
        session.setAudience('moderators')
        await vi.advanceTimersByTimeAsync(2000)
        server.isDown = false
        await vi.advanceTimersByTimeAsync(10_000)
        expect(session.audience.value).toBe('moderators')
        expect(session.hasAudienceFailed.value).toBe(false)
    })

    it('is no reason to stop if the server refuses', async () => {
        await start()
        server.isDown = true
        session.setAudience('all')
        expect(session.audience.value).toBe('all')
        await vi.advanceTimersByTimeAsync(5000)
        expect(session.audience.value).toBe('none')
        expect(session.hasAudienceFailed.value).toBe(true)
        expect(session.state.value).toBe('recording')
    })

    it('comes back if taking back fails', async () => {
        await start({ audience: 'all' })
        server.isDown = true
        session.setAudience('none')
        await vi.advanceTimersByTimeAsync(10_000)
        expect(session.audience.value).toBe('all')
        expect(session.hasAudienceFailed.value).toBe(true)
        server.isDown = false
        session.notes.add(decision)
        session.notes.claim([decision])
        await vi.advanceTimersByTimeAsync(3500)
        expect(row().state.sent).toHaveLength(1)
        // The sign that Scribe is writing does not depend on the server
        expect(session.notes.isRunning.value).toBe(true)
    })

    it('starts without others if the server does not answer, and says so', async () => {
        server.isDown = true
        await start({ audience: 'moderators' })
        expect(session.state.value).toBe('recording')
        await vi.advanceTimersByTimeAsync(5000)
        expect(session.audience.value).toBe('none')
        expect(session.hasAudienceFailed.value).toBe(true)
        server.isDown = false
        await vi.advanceTimersByTimeAsync(30_000)
        expect(row().audience).toBe('none')
    })

    it('leaves nothing on the server if nobody said a word', async () => {
        await start({ audience: 'all' })
        await session.stop()
        await settle()
        expect(server.rows.size).toBe(0)
        expect(session.file.value).toBeNull()
    })

    it('waits until the others have closed the empty document, and does not claim that it is gone', async () => {
        await start({ audience: 'all' })
        // Text keeps the file locked while somebody has it open; they close it when the server does not know it any more
        const lockedUntil = Date.now() + 5000
        const attempts = []
        files.remove = vi.fn(async () => {
            attempts.push(server.rows.size)
            await new Promise(resolve => setTimeout(resolve, 2800))
            if (Date.now() < lockedUntil) throw new Error('423')
        })
        session.stop()
        await vi.advanceTimersByTimeAsync(15_000)
        expect(attempts).toEqual([0, 0])
        expect(session.file.value).toBeNull()

        await start({ audience: 'all' })
        files.remove = async () => { throw new Error('423') }
        session.stop()
        await vi.advanceTimersByTimeAsync(15_000)
        expect(session.file.value.fileId).toBe(7)
    })

    it('reads the document again after the end, others may go on', async () => {
        await start({ audience: 'all' })
        say('s1', 'Dann ist das so beschlossen.', 3, 5)
        session.notes.add(decision)
        await settle()
        session.stop()
        await settle()
        steps = []
        const createEditor = window.OCA.Text.createEditor
        window.OCA.Text.createEditor = async (options) => {
            const opened = await createEditor(options)
            tiptap.commands.setContent('<h1>Budgetrunde</h1><hr>')
            addNote(tiptap, { ...decision, text: 'Start im April' })
            return opened
        }
        const read = session.reread()
        await settle()
        await read
        expect(session.notes.notes.value.map(({ text }) => text)).toEqual(['Start im April'])
        expect(steps).toEqual(['open 7', 'close'])
        expect(session.state.value).toBe('done')
    })
})

describe('helping somebody who writes down the call', () => {
    const suggestion = { kind: 'decision', text: 'Start im März', person: '', at: 3 }
    async function join() {
        const joined = session.join({ call, id: 5, container: document.createElement('div') })
        await settle()
        await joined
    }
    beforeEach(() => {
        vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {} })
        server.open(5, { token: 'abc', state: { suggestions: [suggestion], handled: [], sent: [] }, elapsed: 600 })
    })

    it('opens the document and the notes, and writes down nothing', async () => {
        await join()
        expect(steps).toEqual(['open 7'])
        expect(session.state.value).toBe('recording')
        expect(session.isHelping.value).toBe(true)
        expect(session.file.value).toEqual({ fileId: 7, title: 'Anruf' })
        expect(session.notes.suggestions.value).toEqual([suggestion])
        await vi.advanceTimersByTimeAsync(5000)
        expect(session.time.value).toBe('10:05')
        expect(sources).toEqual([])
        expect(stored.size).toBe(0)
        session.notes.accept(session.notes.suggestions.value[0])
        await settle()
        expect(session.notes.notes.value).toEqual([suggestion])
        expect(server.calls.some(([method, url]) => method === 'put' && url.includes('/talk/'))).toBe(false)
    })

    it('goes on after the other one has finished', async () => {
        await join()
        server.rows.get(5).isRunning = false
        await vi.advanceTimersByTimeAsync(4000)
        expect(session.state.value).toBe('recording')
        expect(session.notes.isRunning.value).toBe(false)
    })

    it('ends with the call, and keeps the document', async () => {
        await join()
        steps = []
        call.isRunning = false
        await vi.advanceTimersByTimeAsync(1500)
        expect(session.state.value).toBe('done')
        expect(steps).toEqual(['save', 'close'])
        expect(server.rows.get(5).isRunning).toBe(true)
    })

    it('ends when the other one does not want it any more', async () => {
        await join()
        server.rows.get(5).audience = 'none'
        await vi.advanceTimersByTimeAsync(4000)
        expect(session.state.value).toBe('idle')
        expect(session.isHelping.value).toBe(false)
        expect(steps.at(-1)).toBe('close')
    })

    it('says so if the administrators do not allow it', async () => {
        server.refusesHelp = true
        await join()
        expect(session.state.value).toBe('failed')
        expect(session.problem.value).toBe('rights')
        expect(steps).toEqual([])
    })

    it('says so if it does not work', async () => {
        server.rows.clear()
        await join()
        expect(session.state.value).toBe('failed')
        expect(session.problem.value).toBe('join')
        // An own transcript is still possible
        await start()
        expect(session.state.value).toBe('recording')
        expect(session.isHelping.value).toBe(false)
    })
})

describe('a document that Text has not stored, without a word about it', () => {
    let file // what stands on the server
    beforeEach(() => {
        file = 'Budgetrunde'
        files.look.mockImplementation(async () => ({ path: 'Scribe/x.md', content: file }))
    })
    const record = async () => {
        await start()
        say('s1', 'Das Budget beträgt 5000 Euro.', 1, 3)
        await settle()
    }

    it('stays open after the call, until everything is there', async () => {
        await record()
        await inTime(session.stop())
        expect([session.state.value, session.hasSaveFailed.value]).toEqual(['done', true])
        expect(steps).not.toContain('close')
        expect(session.getText()).toContain('5000 Euro')
        const leaving = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(leaving)
        expect(leaving.defaultPrevented).toBe(true)
        expect(await inTime(session.saveAgain())).toBe(false)
        file = tiptap.getText()
        expect(await inTime(session.saveAgain())).toBe(true)
        expect([session.hasSaveFailed.value, steps.at(-1)]).toEqual([false, 'close'])
    })

    it('… by itself', async () => {
        await record()
        await inTime(session.stop())
        file = tiptap.getText()
        await vi.advanceTimersByTimeAsync(16_000)
        expect([session.hasSaveFailed.value, steps.at(-1)]).toEqual([false, 'close'])
    })

    it('counts as stored if Text has done it although it reports an error', async () => {
        await record()
        isStorageFull = true
        files.look.mockImplementation(async () => ({ path: 'Scribe/x.md', content: tiptap.getText() }))
        await inTime(session.stop())
        expect(session.hasSaveFailed.value).toBe(false)
    })

    it('does not keep the end waiting if the server never answers', async () => {
        await record()
        files.look.mockImplementation(() => new Promise(() => {}))
        await inTime(session.stop())
        expect([session.state.value, session.hasSaveFailed.value]).toEqual(['done', true])
    })

    it('notices as well what was removed, but still stands in the file', async () => {
        files.look.mockImplementation(async () => ({ path: 'Scribe/x.md', content: file ?? tiptap.getText() }))
        file = null
        await record()
        await inTime(session.stop())
        expect(session.hasSaveFailed.value).toBe(false)
        const note = { kind: 'point', text: 'Der Parkplatz ist gesperrt', person: '', at: 3 }
        const keep = tiptap
        const { createEditor } = window.OCA.Text
        window.OCA.Text.createEditor = async (options) => {
            const editor = await createEditor(options)
            options.el.firstChild.editor = tiptap = keep
            return editor
        }
        addNote(tiptap, note)
        file = tiptap.getText()
        await inTime(session.amend(note, null))
        expect(session.hasSaveFailed.value).toBe(true)
    })

    it('is no reason to keep it open if somebody leaves while it is being stored', async () => {
        const { showError } = await import('@nextcloud/dialogs')
        files.look.mockImplementation(async () => ({ path: 'Scribe/x.md', content: tiptap.getText() }))
        await record()
        await inTime(session.stop())
        showError.mockClear()
        files.look.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 2000)); return { path: 'Scribe/x.md', content: tiptap.getText() } })
        steps.length = 0
        session.amend(null, { kind: 'point', text: 'Paul fehlt', person: '', at: 3 })
        await vi.advanceTimersByTimeAsync(1000)
        expect(steps).toEqual(['open 7', 'save'])
        app.unmount()
        await vi.advanceTimersByTimeAsync(30_000)
        expect(steps.filter(step => step === 'close').length).toBe(1)
        expect(showError).not.toHaveBeenCalled()
        app = createApp({ render: () => null }) // for afterEach()
        app.mount(document.createElement('div'))
    })

    it('is told to whoever goes to another conversation, because the page with it is gone then', async () => {
        const { showError } = await import('@nextcloud/dialogs')
        showError.mockClear()
        await record()
        await inTime(session.stop({ isLeaving: true }))
        expect(showError).toHaveBeenCalledWith(expect.stringContaining('could not be saved completely'))
        expect(steps).toContain('close')
    })

    describe('for somebody who helps, and has no path of the file', () => {
        const help = async () => {
            const joined = session.join({ call, id: 5, container: document.createElement('div') })
            await settle()
            await joined
            expect(session.state.value).toBe('recording')
        }
        beforeEach(() => {
            vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {} })
            server.open(5, { token: 'abc', state: { suggestions: [], handled: [], sent: [] }, elapsed: 600 })
        })
        it('is noticed as well', async () => {
            await help()
            addNote(tiptap, { kind: 'point', text: 'Der Parkplatz ist gesperrt', person: '', at: 3 })
            await inTime(session.stop())
            expect(session.hasSaveFailed.value).toBe(true)
        })
        it('… also if the server does not even tell where it lies', async () => {
            await help()
            files.look.mockRejectedValue(new Error('Network Error'))
            await inTime(session.stop())
            expect(session.hasSaveFailed.value).toBe(true)
        })
        it('is no reason to worry if the file is not among theirs', async () => {
            await help()
            files.look.mockResolvedValue(null)
            await inTime(session.stop())
            expect(session.hasSaveFailed.value).toBe(false)
        })
    })
})

describe('whoever helps is not needed any more, while something of theirs is not stored', () => {
    it('is told, or the document stays open', async () => {
        const { showError } = await import('@nextcloud/dialogs')
        showError.mockClear()
        vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {} })
        const row = server.open(5, { token: 'abc', state: { suggestions: [], handled: [], sent: [] }, elapsed: 600 })
        const joined = session.join({ call, id: 5, container: document.createElement('div') })
        await settle()
        await joined
        await settle()
        files.look.mockRejectedValue(new Error('Network Error'))
        addNote(tiptap, { kind: 'point', text: 'Der Parkplatz ist gesperrt', person: '', at: 3 })
        row.audience = 'none' // the other one has taken the invitation back
        await vi.advanceTimersByTimeAsync(200_000)
        expect({ isTold: showError.mock.calls.length > 0 || session.hasSaveFailed.value, state: session.state.value }).toEqual({ isTold: true, state: expect.any(String) })
    })
    it('leaves no editor behind', async () => {
        vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {} })
        const row = server.open(5, { token: 'abc', state: { suggestions: [], handled: [], sent: [] }, elapsed: 600 })
        const joined = session.join({ call, id: 5, container: document.createElement('div') })
        await settle()
        await joined
        files.look.mockRejectedValue(new Error('Network Error'))
        row.audience = 'none'
        await vi.advanceTimersByTimeAsync(200_000)
        expect([session.state.value, steps.includes('close')]).not.toEqual(['idle', false])
    })
})

it('what is changed while the page looks into the file after the end is stored as well', async () => {
    await start()
    say('s1', 'Das Budget reicht.', 1, 3)
    let content = ''
    files.look.mockImplementation(async () => {
        content = tiptap.getText()
        await new Promise(resolve => setTimeout(resolve, 500))
        return { path: 'Scribe/x.md', etag: 'e', content }
    })
    const stopped = session.stop()
    await vi.advanceTimersByTimeAsync(300)
    addNote(tiptap, { kind: 'point', text: 'Paul fehlt', person: '', at: 3 })
    await inTime(stopped)
    expect(content).toContain('Paul fehlt')
    expect([session.hasSaveFailed.value, steps.at(-1)]).toEqual([false, 'close'])
})

describe('WhisperLiveKit that never answers', () => {
    const sockets = []
    let opensAfter
    beforeEach(() => {
        sockets.length = 0
        opensAfter = Infinity
        usesRealServer = true
        vi.stubGlobal('WebSocket', class extends EventTarget {
            constructor() {
                super()
                this.readyState = 0
                this.sent = []
                sockets.push(this)
                setTimeout(() => this.end(), 75_000) // the browser gives up
                if (opensAfter < Infinity) setTimeout(() => { if (!this.readyState) { this.readyState = 1; this.onopen?.() } }, opensAfter)
            }

            send(data) { this.sent.push(data) }
            close() { setTimeout(() => this.end()) }
            end() { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.() } }
        })
    })
    const container = () => document.createElement('div')
    /** … because the captions fail: after ten seconds they are asked once more, and refuse */
    async function loseCaptions(sources) {
        await start({ sources })
        refused = ['talk-captions']
        await talk('s1', 10)
        expect(steps.at(-1)).toBe('connect whisperlivekit')
    }

    it('gives way to the next source after ten seconds', async () => {
        await loseCaptions(['talk-captions', 'whisperlivekit', 'transformers'])
        await talk('s1', 9)
        expect(steps.at(-1)).toBe('connect whisperlivekit')
        await talk('s1', 2)
        expect(steps.slice(-2)).toEqual(['connect transformers', 'begin transformers'])
        expect(session.provider.value).toBe('transformers')
        say('s1', 'Weiter geht es.', 21, 23)
        expect(lines()).toEqual(['@Anna Berger (00:00:21 - 00:00:23)', 'Weiter geht es.'])
    })

    it('does no harm if it answers when the next one is working', async () => {
        await loseCaptions(['talk-captions', 'whisperlivekit', 'transformers'])
        await talk('s1', 11)
        say('s1', 'Weiter geht es.', 21, 23)
        sockets[0].onopen?.()
        sockets[0].onmessage?.({ data: JSON.stringify({ status: 'active_transcription', lines: [{ speaker: 1, text: ' Zu spät.' }] }) })
        await vi.advanceTimersByTimeAsync(20_000)
        expect(session.provider.value).toBe('transformers')
        expect(lines()).toHaveLength(2)
        expect(sockets).toHaveLength(1)
        expect(sockets[0]).toMatchObject({ readyState: 3, sent: [] })
        expect(files.create).toHaveBeenCalledOnce()
    })

    it('does not keep the captions away for long once they are back', async () => {
        await loseCaptions(['talk-captions', 'whisperlivekit'])
        refused = []
        // Ten seconds for the server, and ten of speech until all are tried again
        await talk('s1', 22)
        expect(session.provider.value).toBe('talk-captions')
        say('s1', 'Wir sind wieder da.', 33, 35)
        expect(lines()).toEqual(['@Anna Berger (00:00:33 - 00:00:35)', 'Wir sind wieder da.'])
    })

    it('does not hold up the end', async () => {
        await loseCaptions(['talk-captions', 'whisperlivekit', 'transformers'])
        await talk('s1', 3)
        await inTime(session.stop())
        expect(session.state.value).toBe('done')
        await vi.advanceTimersByTimeAsync(100_000)
        expect(steps).not.toContain('connect transformers')
        expect(sockets).toHaveLength(1)
        expect(sockets[0].readyState).toBe(3)
    })

    it('does not hold up the beginning', async () => {
        session.start({ call, sources: ['whisperlivekit', 'transformers'], language: 'de', container: container() })
        await vi.advanceTimersByTimeAsync(11_000)
        expect(session.state.value).toBe('recording')
        expect(session.provider.value).toBe('transformers')
    })

    it('begins nothing after somebody has cancelled', async () => {
        session.start({ call, sources: ['whisperlivekit', 'transformers'], language: 'de', container: container() })
        await vi.advanceTimersByTimeAsync(3000)
        session.stop()
        await vi.advanceTimersByTimeAsync(100_000)
        expect(session.state.value).toBe('idle')
        expect(steps).not.toContain('connect transformers')
        expect(files.create).not.toHaveBeenCalled()
        expect(sockets[0].readyState).toBe(3)
    })
})

describe('the administrators have changed something since the page was opened', () => {
    afterEach(() => { wsUrl = 'wss://speech.example.org/asr' })
    it('the sound goes to the server of now', async () => {
        wsUrl = 'wss://new.example.org/asr'
        await start({ sources: ['whisperlivekit', 'transformers'] })
        expect(made).toEqual([['whisperlivekit', 'wss://new.example.org/asr']])
    })
    it('and to none if there is none any more', async () => {
        wsUrl = ''
        await start({ sources: ['whisperlivekit', 'transformers'] })
        expect(made.map(([provider]) => provider)).toEqual(['transformers'])
    })
})

describe('“Only on this device”, chosen since the page was opened', () => {
    /** The page asks with the click, and the answer takes a while */
    const answerIn = (ms) => {
        http.get = (url, ...rest) => url.endsWith('/api/settings') ? new Promise(resolve => setTimeout(() => { isOffline = true; resolve({ data: {} }) }, ms)) : server.axios.get(url, ...rest)
        askSettings()
    }
    const captionsDeliver = () => { call.caption({ session: 's1', text: 'Wieder da.', isFinal: true }); return settle() }
    afterEach(() => { http.get = async () => ({ data: {} }); askSettings() })
    it('neither the captions nor the server hear anything, and everybody sees at once that it begins', async () => {
        answerIn(500)
        const started = session.start({ call, sources: ['talk-captions', 'whisperlivekit', 'transformers'], language: 'de', container: document.createElement('div') })
        expect(session.state.value).toBe('connecting')
        await vi.advanceTimersByTimeAsync(1000)
        await started
        expect(made.map(([provider]) => provider)).toEqual(['transformers'])
        expect(session.state.value).toBe('recording')
        await vi.advanceTimersByTimeAsync(60_000)
        expect(call.requestCaptions).not.toHaveBeenCalled()
    })
    it('takes what is there now, if the page had wanted only a server', async () => {
        answerIn(100)
        findSources = async () => ['transformers']
        await start({ sources: ['talk-captions'] })
        expect([made.map(([provider]) => provider), session.state.value]).toEqual([['transformers'], 'recording'])
    })
    it('if the answer comes late, it counts for whatever takes over', async () => {
        await start({ sources: ['transformers', 'talk-captions', 'whisperlivekit'] })
        isOffline = true
        refused = ['transformers']
        call.requestCaptions.mockClear()
        await talk('s1', 40)
        await vi.advanceTimersByTimeAsync(60_000)
        expect(made.filter(([provider]) => provider !== 'transformers')).toEqual([])
        expect(call.requestCaptions).not.toHaveBeenCalled()
    })
    it('… and nobody goes back to the captions', async () => {
        await start()
        refused = ['talk-captions']
        await talk('s1', 11)
        call.signal('s1', false)
        expect(session.provider.value).toBe('transformers')
        refused = []
        isOffline = true
        call.requestCaptions.mockClear()
        await vi.advanceTimersByTimeAsync(60_000)
        await captionsDeliver()
        expect([session.provider.value, call.requestCaptions.mock.calls.length]).toEqual(['transformers', 0])
    })
    it('a server that does not answer holds up nobody for long: then as the page knows it', async () => {
        http.get = (url, ...rest) => url.endsWith('/api/settings') ? new Promise(() => {}) : server.axios.get(url, ...rest)
        askSettings()
        const started = session.start({ call, sources: ['talk-captions'], language: 'de', container: document.createElement('div') })
        // Not two seconds for each look
        await vi.advanceTimersByTimeAsync(2200)
        await started
        expect([session.provider.value, session.state.value]).toEqual(['talk-captions', 'recording'])
    })
    it('only servers were known, the answer came late, and the captions fail: the browser goes on', async () => {
        await start({ sources: ['talk-captions'] })
        isOffline = true
        findSources = async () => ['transformers']
        await talk('s1', 40)
        await vi.advanceTimersByTimeAsync(5000)
        expect(session.provider.value).toBe('transformers')
    })
    it('can be cancelled meanwhile', async () => {
        answerIn(1500)
        const started = session.start({ call, sources: ['talk-captions'], language: 'de', container: document.createElement('div') })
        await vi.advanceTimersByTimeAsync(300)
        session.stop()
        await vi.advanceTimersByTimeAsync(3000)
        await started
        expect([session.state.value, made]).toEqual(['idle', []])
    })
})
