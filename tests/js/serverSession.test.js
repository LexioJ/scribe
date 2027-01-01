import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, watch } from 'vue'

vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de' }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (match, key) => vars[key] ?? match) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => 'ready', canCacheModels: () => false }))
const upload = vi.hoisted(() => ({ pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), finish: vi.fn(), cancel: vi.fn(), hasEndedEarly: vi.fn(() => false), duration: () => 60 }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: () => upload }))

import { showInfo } from '@nextcloud/dialogs'
import { createFakeTiptap } from './fakeTiptap.js'
import { answersOf, WITH_SPEAKERS, WITHOUT_SPEAKERS } from './serverRecordings.js'
import { useSession } from '../../src/composables/useSession.js'

let app
let session
let socket
let tiptap
let began
let samples // where Whisper in the browser gets its sound
let isServerUp
let whisperHears
let whisper
let micTrack
let ownWords // see utils/words.js

class Socket extends EventTarget {
    static OPEN = 1
    constructor() {
        super()
        this.readyState = 1
        this.sent = []
        socket = this
        queueMicrotask(() => isServerUp ? this.onopen?.() : this.die())
    }

    send(data) { this.sent.push(data) }
    close() { this.readyState = 3 }
    die() {
        this.readyState = 3
        this.onclose?.()
    }
}

/** Whisper in the browser */
class Whisper extends EventTarget {
    constructor() {
        super()
        whisper = this
        setTimeout(() => this.emit({ type: 'ready' }))
    }

    emit(data) { this.dispatchEvent(new MessageEvent('message', { data })) }
    terminate() {}
    postMessage({ type, data }) {
        if (type === 'init') setTimeout(() => this.emit({ type: 'initialized', data: {} }))
        if (type === 'transcribe') {
            setTimeout(() => this.emit({ type: 'segment', data: { text: whisperHears, start: data.startTime, end: data.startTime + 12, speaker: null } }))
            setTimeout(() => this.emit({ type: 'transcription_complete' }))
        }
        if (type === 'flush') setTimeout(() => this.emit({ type: 'flushed' }))
    }
}

beforeEach(async () => {
    vi.useFakeTimers()
    isServerUp = true
    whisperHears = 'Jetzt hört Whisper zu.'
    ownWords = []
    const node = () => ({ connect() {}, disconnect() {}, frequencyBinCount: 8, getByteTimeDomainData() {} })
    vi.stubGlobal('AudioContext', class {
        state = 'running'
        sampleRate = 16000
        createMediaStreamSource = node
        createAnalyser = node
        createMediaStreamDestination = () => ({ ...node(), stream: { getTracks: () => [] } })
        createGain = () => ({ ...node(), gain: {} })
        createScriptProcessor = () => { samples = node(); return samples }
        close() {}
    })
    vi.stubGlobal('MediaRecorder', class {
        state = 'inactive'
        start(every) {
            this.state = 'recording'
            this.timer = setInterval(() => { if (this.state === 'recording') this.deliver() }, every)
        }

        deliver() { this.ondataavailable({ data: new Blob(['sound']) }) }
        pause() { this.state = 'paused' }
        resume() { this.state = 'recording' }
        stop() {
            this.state = 'inactive'
            clearInterval(this.timer)
            setTimeout(() => this.deliver()) // the last piece comes a moment later
        }
    })
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.stubGlobal('WebSocket', Socket)
    vi.stubGlobal('Worker', Whisper)
    const track = micTrack = Object.assign(new EventTarget(), { stop() {} })
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } })
    tiptap = createFakeTiptap()
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        setTimeout(onLoaded)
        return { save: async () => {}, destroy() {} }
    } } }
    const files = { create: async title => ({ fileId: 7, title }), remove: vi.fn(), whenUnlocked: change => change(), look: async () => ({ path: 'x.md', content: tiptap.getText() }) }
    app = createApp({ setup() { session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files, improves: true, getWords: () => ownWords }); return () => null } })
    app.mount(document.createElement('div'))
})
afterEach(() => {
    app.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

async function start(options = {}) {
    const started = session.start({ purpose: 'meeting', source: 'microphone', keep: 'text', language: 'de', container: document.createElement('div'), ...options })
    await vi.advanceTimersByTimeAsync(500)
    await started
    expect(session.state.value).toBe('recording')
    began = Date.now()
}
const until = (seconds) => vi.advanceTimersByTimeAsync(Math.max(0, seconds * 1000 - (Date.now() - began)))

/** The server's answers, each at its time; stops the recording where it was stopped */
async function replay(answers, { to = Infinity } = {}) {
    let stopped
    for (const { at, stop, data } of answers) {
        if (at > to) break
        await until(at)
        if (stop) stopped = session.stop()
        else socket.onmessage({ data: JSON.stringify(data) })
    }
    if (stopped) {
        await vi.advanceTimersByTimeAsync(1000)
        await stopped
        expect(session.state.value).toBe('done')
    }
}

/** What the document says: "name: text" for each section */
function written() {
    const blocks = tiptap.getText().split('\n\n')
    return blocks.flatMap((block, i) => {
        const name = block.match(/^(.+) \(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)$/)?.[1]
        return name ? [`${name}: ${blocks[i + 1]}`] : []
    })
}

describe('the microphone goes away in the middle of a recording', () => {
    /** What the browser says about the permission: before, and when it ends */
    const lose = async (...states) => {
        const query = vi.fn(async () => ({ state: states.length > 1 ? states.shift() : states[0] }))
        Object.defineProperty(navigator, 'permissions', { configurable: true, value: states.length ? { query } : undefined })
        return async () => {
            micTrack.dispatchEvent(new Event('ended'))
            await vi.advanceTimersByTimeAsync(600)
        }
    }
    beforeEach(() => { vi.clearAllMocks() })
    afterEach(() => { delete navigator.permissions })

    it('the page says so at once, and nothing listens any more', async () => {
        const end = await lose('granted')
        await start()
        await until(5)
        await end()
        expect(session.state.value).toBe('recording')
        expect(session.lostMicrophone.value).toEqual({ isForbidden: false, hearsCall: false })
        const time = session.time.value
        // Neither the button nor the space bar begins anything again
        session.pause()
        session.resume()
        await vi.advanceTimersByTimeAsync(10_000)
        expect([session.state.value, session.time.value]).toEqual(['recording', time])
    })

    it('whatever was recorded until then is stored, and gets its better text', async () => {
        const end = await lose('granted')
        await start()
        await replay(answersOf(WITHOUT_SPEAKERS), { to: 10 })
        await end()
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(1000)
        socket.onmessage({ data: JSON.stringify({ type: 'ready_to_stop' }) })
        await vi.advanceTimersByTimeAsync(1000)
        await stopped
        expect(session.state.value).toBe('done')
        expect(written().join()).toContain('Guten Morgen zusammen')
        expect(upload.finish).toHaveBeenCalledOnce()
        // The next one begins afresh
        await start()
        expect(session.lostMicrophone.value).toBeNull()
    })

    it.each([
        [['granted', 'denied'], true],
        [['granted', 'prompt'], true],
        [['granted', 'granted'], false],
        // Firefox says so all the time if it was allowed only for now
        [['prompt', 'prompt'], false],
        [[], false],
    ])('a permission that was taken away has its own sentence: %j → %s', async (states, isForbidden) => {
        const end = await lose(...states)
        await start()
        await end()
        expect(session.lostMicrophone.value.isForbidden).toBe(isForbidden)
    })

    it('the video call is still recorded', async () => {
        const track = () => ({ stop() {} })
        const [sound, picture] = [track(), track()]
        vi.stubGlobal('MediaStream', class { getTracks() { return [] } })
        navigator.mediaDevices.getDisplayMedia = async () => ({ getTracks: () => [sound, picture], getAudioTracks: () => [sound], getVideoTracks: () => [picture] })
        const end = await lose('granted')
        await start({ source: 'both' })
        await end()
        expect(session.lostMicrophone.value).toEqual({ isForbidden: false, hearsCall: true })
        const sent = socket.sent.length
        await vi.advanceTimersByTimeAsync(2000)
        expect(socket.sent.length).toBeGreaterThan(sent)
        session.pause()
        expect(session.state.value).toBe('paused')
    })

    describe('sharing ends in the middle', () => {
        function share(state = 'live') {
            const sound = Object.assign(new EventTarget(), { stop() {}, readyState: state })
            const picture = { stop() {} }
            vi.stubGlobal('MediaStream', class { constructor(tracks = []) { this.tracks = tracks } getTracks() { return this.tracks } getAudioTracks() { return this.tracks } })
            navigator.mediaDevices.getDisplayMedia = async () => ({ getTracks: () => [sound, picture], getAudioTracks: () => [sound], getVideoTracks: () => [picture] })
            return async () => { sound.dispatchEvent(new Event('ended')); await vi.advanceTimersByTimeAsync(600) }
        }
        it('nothing listens any more, and nothing is missing', async () => {
            const end = share()
            await start({ source: 'tab' })
            await until(5)
            await end()
            expect(session.lostShare.value).toEqual({ hearsMicrophone: false })
            const time = session.time.value
            session.pause()
            session.resume()
            await vi.advanceTimersByTimeAsync(10_000)
            expect([session.state.value, session.time.value]).toEqual(['recording', time])
            await session.cancel?.()
        })
        it('it had ended before the recording began', async () => {
            share('ended')
            await start({ source: 'tab' })
            expect(session.lostShare.value).toEqual({ hearsMicrophone: false })
        })
        it('the microphone goes on, until that is gone as well', async () => {
            const end = share()
            const endMicrophone = await lose('granted')
            await start({ source: 'both' })
            await end()
            expect(session.lostShare.value).toEqual({ hearsMicrophone: true })
            session.pause()
            expect(session.state.value).toBe('paused')
            session.resume()
            await endMicrophone()
            expect(session.lostMicrophone.value).toEqual({ isForbidden: false, hearsCall: false })
            session.pause()
            expect(session.state.value).toBe('recording')
        })
    })

    it('nobody hears about it if Scribe ends it itself', async () => {
        const end = await lose('granted')
        await start()
        const stopped = session.stop()
        await end()
        await vi.advanceTimersByTimeAsync(40_000)
        await stopped
        expect(session.lostMicrophone.value).toBeNull()
    })
})

describe('a recording with WhisperLiveKit', () => {
    it.each(['0.2.17', '0.2.29'])('writes every sentence once, with the right voice (version %s)', async (version) => {
        await start()
        await replay(answersOf(WITH_SPEAKERS, { version }))
        expect(written()).toEqual([
            'Person 1: Guten Morgen zusammen. Wir beginnen mit dem Büdreh für das nächste Jahr.',
            'Person 2: Ich habe die Zahlen gestern noch einmal geprüft. Es fehlen noch zwei Angebote.',
            'Person 1: Bis wann brauchen wir die Angebote?',
            'Person 2: Bätestens bis Freitag',
            'Person 1: Gut, dann kümmere ich mich darum, danach sprechen wir über die neuen Räume.',
            'Person 3: Gibt es dazu noch Fragen?',
            'Person 2: Ja, wer übernimmt eigentlich die Planung? Das mache',
        ])
    })

    it('writes every sentence once without voices', async () => {
        await start()
        await replay(answersOf(WITHOUT_SPEAKERS))
        expect(written()).toEqual([
            'Person 1: Guten Morgen zusammen. Wir beginnen mit dem Büdreh für das nächste Jahr. Ich habe die Zahlen gestern noch einmal geprüft. Es fehlen noch zwei Angebote. Bis wann brauchen wir die Angebote? Bätestens bis Freitag',
            'Person 1: Gut, dann kümmere ich mich darum. Danach sprechen wir über die neuen Räume. Gibt es dazu noch Fragen? Ja, wir übernehmen eigentlich die Planung. Was mache ich gern?',
        ])
    })

    it('goes on after an outage of the server', async () => {
        await start()
        await replay(answersOf(WITHOUT_SPEAKERS), { to: 10 })
        expect(session.isServerAway.value).toBe(false)
        const before = socket
        socket.die()
        await vi.advanceTimersByTimeAsync(1100)
        expect(socket).not.toBe(before)
        // The server knows nothing of the text before
        began = Date.now()
        await replay(answersOf({ text: ' Wir sind wieder da. Es geht weiter.', changes: [[0, 0, []], [2, 0.5, [[1, 28]]], [3, 0.5, [[1, 36]]], [8, 'stop'], [8.5, 'ready']] }))
        expect(written()).toEqual([
            'Person 1: Guten Morgen zusammen. Wir beginnen mit dem Büdreh für das nächste Jahr. Ich habe die Zahlen gestern noch einmal gep Wir sind wieder da. Es geht weiter.',
        ])
        expect(session.isTextIncomplete.value).toBe(false)
    })

    it('takes people for new voices after an outage, the server counts them anew', async () => {
        await start()
        const say = (...lines) => socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: lines.map(([speaker, text]) => ({ speaker, text })), remaining_time_diarization: 2 }) })
        say([1, ' Hier spricht Anna, guten Morgen.'], [2, ' Und hier ist Bernd, hallo.'])
        await vi.advanceTimersByTimeAsync(5000)
        session.renameSpeaker('A', 'Anna')
        session.renameSpeaker('B', 'Bernd')
        socket.die()
        await vi.advanceTimersByTimeAsync(1100)
        say([1, ' Ich bin es wieder, Bernd.'])
        await vi.advanceTimersByTimeAsync(5000)
        expect(written()).toEqual(['Anna: Hier spricht Anna, guten Morgen.', 'Bernd: Und hier ist Bernd, hallo.', 'Person 3: Ich bin es wieder, Bernd.'])
    })

    it('tells what every voice has said first, so that people know which one it is, and never something else in its place', async () => {
        await start()
        socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: [
            [1, ' Guten Morgen zusammen, wir beginnen. Passt das? Ja.'], [2, ' Gern.'],
        ].map(([speaker, text]) => ({ speaker, text })), remaining_time_diarization: 2 }) })
        await vi.advanceTimersByTimeAsync(4000)
        expect(session.saidBy.value).toEqual({ A: ['Guten Morgen zusammen, wir beginnen.', 'Passt das?', 'Ja.'], B: ['Gern.'] })
        const more = ['eins', 'zwei', 'drei', 'vier', 'fünf'].map(number => ` Jetzt kommt der Punkt ${number}.`)
        socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: [
            [1, ' Guten Morgen zusammen, wir beginnen. Passt das? Ja.'], [2, ' Gern.'], [1, more.join('')],
        ].map(([speaker, text]) => ({ speaker, text })), remaining_time_diarization: 2 }) })
        await vi.advanceTimersByTimeAsync(4000)
        // Three sentences that tell something are enough
        expect(session.saidBy.value.A).toEqual(['Guten Morgen zusammen, wir beginnen.', 'Passt das?', 'Ja.', ...more.slice(0, 2).map(text => text.trim())])
    })

    it('a name corrected in the middle of the recording stays, also when this voice goes on, and the next one is somebody else', async () => {
        await start()
        const lines = []
        const say = async (speaker, text, seconds = 4) => {
            if (lines.at(-1)?.speaker === speaker) lines.at(-1).text += text
            else lines.push({ speaker, text })
            socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines, remaining_time_diarization: 2 }) })
            await vi.advanceTimersByTimeAsync(seconds * 1000)
        }
        await say(1, ' Noch kurz zum Geld.', 3.2)
        const [section] = session.getSections()
        expect(session.namePerson(section.key, { name: 'Anna', userId: null }, section)).toBeTruthy()
        await say(1, ' Es sind fünftausend Euro.')
        await say(2, ' Das sollte reichen.')
        expect(written()).toEqual(['Anna: Noch kurz zum Geld. Es sind fünftausend Euro.', 'Person 2: Das sollte reichen.'])
        // Nothing was changed, and nobody is told so
        expect(session.namePerson('name:Nobody', { name: 'Ben', userId: null }, section)).toBeNull()
    })

    describe('names given in the text during the recording', () => {
        let lines
        const say = async (speaker, text, seconds = 4) => {
            if (lines.at(-1)?.speaker === speaker) lines.at(-1).text += text
            else lines.push({ speaker, text })
            socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines, remaining_time_diarization: 2 }) })
            await vi.advanceTimersByTimeAsync(seconds * 1000)
        }
        /** What the server gets for the more accurate text */
        async function finish() {
            upload.finish.mockClear()
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(31_000)
            await stopped
            const { turns, ...details } = upload.finish.mock.calls[0][0]
            return { ...details, turns, speakerAt: time => turns.findLast(({ from }) => from <= time)?.name }
        }
        const ANNA = { name: 'Anna', userId: null }
        beforeEach(async () => { lines = []; await start() })

        it('belong to the voice, also for what it says later, if they count everywhere', async () => {
            await say(1, ' Guten Morgen zusammen.')
            await say(2, ' Hallo in die Runde.')
            expect(session.namePerson('name:Person 1', ANNA)).toBeTruthy()
            expect(session.speakers.value.map(({ name, isNew }) => [name, isNew])).toEqual([['Anna', false], ['Person 2', true]])
            await say(1, ' Dann fangen wir mit dem Budget an.')
            expect(written()).toEqual(['Anna: Guten Morgen zusammen.', 'Person 2: Hallo in die Runde.', 'Anna: Dann fangen wir mit dem Budget an.'])
            // Also what somebody has given to Anna before by hand
            expect(session.namePerson('name:Person 2', ANNA, session.getSections()[1])).toBeTruthy()
            expect(session.namePerson('name:Anna', { name: 'Berta', userId: null })).toBeTruthy()
            expect(session.getSections().map(({ name }) => name)).toEqual(['Berta', 'Berta', 'Berta'])
            expect(session.speakers.value.map(({ name }) => name)).toEqual(['Berta', 'Person 2'])
            // The text is the same: then it can be replaced
            const { isEdited, speakerAt } = await finish()
            expect(isEdited).toBe(false)
            expect([2, 5, 10].map(speakerAt)).toEqual(['Berta', 'Berta', 'Berta'])
        })

        it('do not keep the more accurate text out if they only count there, and stand in it as well', async () => {
            await say(1, ' Guten Morgen zusammen.')
            await say(2, ' Hallo in die Runde.')
            await say(1, ' Dann fangen wir an. Das Budget ist gut. Die Räume sind es auch.')
            await say(2, ' Das finde ich auch.')
            const [, , third] = session.getSections()
            expect(session.namePerson('name:Person 1', { name: 'Ben Wolf', userId: 'ben' }, third)).toBeTruthy()
            const [cut] = session.getCuts(session.getSections()[2])
            const [, , now] = session.getSections()
            expect(session.namePerson(now.key, ANNA, { ...now, rest: cut.rest })).toBeTruthy()
            expect(session.getSections().map(({ name, text }) => `${name}: ${text}`)).toEqual(['Person 1: Guten Morgen zusammen.', 'Person 2: Hallo in die Runde.', 'Ben Wolf: Dann fangen wir an.', 'Anna: Das Budget ist gut. Die Räume sind es auch.', 'Person 2: Das finde ich auch.'])
            const middles = session.getSections().map(({ start, end }) => (start + end) / 2 + 0.5)
            const { isEdited, speakerAt, accounts, turns } = await finish()
            expect(isEdited).toBe(false)
            expect(accounts).toEqual({ '@Ben Wolf': 'ben' })
            expect(middles.map(speakerAt)).toEqual(['Person 1', 'Person 2', '@Ben Wolf', 'Anna', 'Person 2'])
            expect(turns.every(({ from }, i) => i === 0 || from >= turns[i - 1].from)).toBe(true)
        })

        it('mention whoever is spoken to after the end, and that is no edit', async () => {
            await say(1, ' Anna, kannst du die Tische bestellen?')
            await say(2, ' Ja, das mache ich.')
            session.namePerson('name:Person 2', { name: 'Anna Berger', userId: 'anna' })
            const listMade = () => { const made = []; tiptap.state.doc.forEach((node) => { if (!/\(\d\d:/.test(node.textContent)) node.descendants((child) => { if (child.type.name === 'mention') made.push(`${child.attrs.label}=${child.attrs.id}`) }) }); return made }
            expect(listMade()).toEqual([])
            const { isEdited, people } = await finish()
            expect(listMade()).toEqual(['Anna=anna'])
            expect([isEdited, people]).toEqual([false, ['Person 1', 'Anna Berger']])
            expect(session.getText()).toContain('\n\nAnna, kannst du die Tische bestellen?')
            expect(session.getText()).toContain('@Anna Berger (')
        })

        it('… but one that somebody has made is an edit', async () => {
            await say(1, ' Anna, kannst du die Tische bestellen?')
            let at
            tiptap.state.doc.descendants((node, pos) => { if (node.isTextblock && node.textContent.includes('Tische')) at = pos + 1 + node.textContent.indexOf('Anna') })
            tiptap.view.dispatch(tiptap.state.tr.replaceWith(at, at + 4, tiptap.state.schema.nodes.mention.create({ id: 'anna', label: 'Anna' })))
            expect((await finish()).isEdited).toBe(true)
        })

        it('… but other words do', async () => {
            await say(1, ' Guten Morgen zusammen.')
            tiptap.type('Morgen', 'Abend')
            expect((await finish()).isEdited).toBe(true)
        })

        it('reach both halves of a section if the voice gets its name in the list afterwards', async () => {
            for (const sentence of [' Guten Morgen zusammen.', ' Das Budget ist gut.', ' Die Räume sind es auch.']) await say(1, sentence)
            const [section] = session.getSections()
            expect(section.end - section.start).toBeGreaterThan(5)
            const [cut] = session.getCuts(section)
            session.namePerson(section.key, { name: 'Ben', userId: null }, { ...section, rest: cut.rest })
            session.renameSpeaker('A', 'Anna')
            expect(session.getSections().map(({ name }) => name)).toEqual(['Anna', 'Ben'])
        })
    })

    describe('two people with the very same name', () => {
        const EVA = { name: 'Eva Lindner', userId: 'eva' }
        const EVA2 = { name: 'Eva Lindner', userId: 'eva2' }
        const TYPED = { name: 'Eva Lindner', userId: null }
        let lines
        const say = async (speaker, text) => {
            lines.push({ speaker, text })
            socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines, remaining_time_diarization: 2 }) })
            await vi.advanceTimersByTimeAsync(4000)
        }
        const call = (id, { name, userId }) => session.renameSpeaker(id, name, userId && { id: userId, displayName: name })
        const people = () => session.getSections().map(({ name, userId }) => userId ?? name)
        async function talk(first, second) {
            lines = []
            await start()
            await say(1, ' Ich bin die Eva aus der Buchhaltung.')
            await say(2, ' Und ich bin die Eva aus dem Lager.')
            call('A', first)
            call('B', second)
            await say(1, ' Die Zahlen sind fertig.')
            await say(2, ' Das Lager ist voll.')
        }
        async function finish() {
            upload.finish.mockClear()
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(31_000)
            await stopped
            return upload.finish.mock.calls[0][0]
        }

        it('both from the list: each has the own account, in the text and for the more accurate one', async () => {
            await talk(EVA, EVA2)
            const { turns, accounts, labels, isEdited } = await finish()
            expect(people()).toEqual(['eva', 'eva2', 'eva', 'eva2'])
            expect(session.getSections().map(session.countTheirs)).toEqual([2, 2, 2, 2])
            expect(turns.map(({ name }) => name)).toEqual(['@Eva Lindner (eva)', '@Eva Lindner (eva2)', '@Eva Lindner (eva)', '@Eva Lindner (eva2)'])
            expect(accounts).toEqual({ '@Eva Lindner (eva)': 'eva', '@Eva Lindner (eva2)': 'eva2' })
            expect(labels).toEqual({ '@Eva Lindner (eva)': '@Eva Lindner', '@Eva Lindner (eva2)': '@Eva Lindner' })
            expect(isEdited).toBe(false)
        })

        it('one from the list, the other one typed: as before', async () => {
            await talk(EVA, TYPED)
            const details = await finish()
            expect(people()).toEqual(['eva', 'Eva Lindner', 'eva', 'Eva Lindner'])
            expect(details.turns.map(({ name }) => name)).toEqual(['@Eva Lindner', 'Eva Lindner', '@Eva Lindner', 'Eva Lindner'])
            expect(details.accounts).toEqual({ '@Eva Lindner': 'eva' })
            expect(details).not.toHaveProperty('labels')
        })

        it.each([['two accounts', EVA2], ['one of them typed', TYPED]])('another name everywhere is only for the one who was clicked: %s', async (_, second) => {
            await talk(EVA, second)
            const [first, section] = session.getSections()
            expect([first, section].map(session.countTheirs)).toEqual([2, 2])
            // Nobody has said which one
            expect(session.namePerson(section.key, { name: 'Clara', userId: null })).toBeNull()
            expect(session.namePerson(section.key, { name: 'Clara', userId: null }, null, section)).toBeTruthy()
            await say(2, ' Noch etwas.')
            expect(session.speakers.value.map(({ name }) => name)).toEqual(['Eva Lindner', 'Clara'])
            const { labels } = await finish()
            expect(people()).toEqual(['eva', 'Clara', 'eva', 'Clara'])
            expect(labels).toBeUndefined()
        })

        it.each([['the other account', EVA, EVA2, 'eva2', '@Eva Lindner (eva2)'], ['somebody typed', EVA, TYPED, 'Eva Lindner', 'Eva Lindner'], ['an account in place of a typed name', TYPED, EVA, 'eva', '@Eva Lindner']])('only this section is for %s', async (_, voice, other, shown, sent) => {
            lines = []
            await start()
            await say(1, ' Guten Morgen zusammen.')
            await say(2, ' Hallo in die Runde.')
            await say(1, ' Fangen wir an.')
            call('A', voice)
            const [, , section] = session.getSections()
            expect(session.namePerson(section.key, other, section)).toBeTruthy()
            const { turns } = await finish()
            expect(people()).toEqual([voice.userId ?? voice.name, 'Person 2', shown])
            expect(turns.at(-1)).toMatchObject({ name: sent, kind: 'given' })
        })

        it('somebody chosen anew keeps nothing of the one before', async () => {
            await talk(EVA, EVA2)
            call('A', EVA2)
            const details = await finish()
            expect(people()).toEqual(['eva2', 'eva2', 'eva2', 'eva2'])
            expect(details.accounts).toEqual({ '@Eva Lindner': 'eva2' })
            expect(details).not.toHaveProperty('labels')
        })

        it('and without them the server gets the very same as ever, letter by letter', async () => {
            await talk({ name: 'Anna Berger', userId: 'anna' }, { name: 'Ben', userId: null })
            const details = await finish()
            expect(JSON.stringify(details)).toBe('{"fileId":7,"turns":[{"from":0,"name":"@Anna Berger","kind":"heard"},{"from":0.7999999999999998,"name":"Ben","kind":"heard"},{"from":6.4,"name":"@Anna Berger","kind":"heard"},{"from":10.4,"name":"Ben","kind":"heard"}],"accounts":{"@Anna Berger":"anna"},"people":["Anna Berger","Ben"],"live":[{"start":0,"end":0,"text":"Ich bin die Eva aus der Buchhaltung."},{"start":0.7999999999999998,"end":4,"text":"Und ich bin die Eva aus dem Lager."},{"start":6.4,"end":8,"text":"Die Zahlen sind fertig."},{"start":10.4,"end":12,"text":"Das Lager ist voll."}],"hasHeadings":true,"isEdited":false,"tail":0,"language":"de"}')
        })
    })

    describe('people entered before anybody has heard them', () => {
        const say = async (...lines) => {
            socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: lines.map(([speaker, text]) => ({ speaker, text })), remaining_time_diarization: 2 }) })
            await vi.advanceTimersByTimeAsync(4000)
        }
        const list = () => session.speakers.value.map(({ name, isExpected }) => `${name}${isExpected ? ' …' : ''}`)
        beforeEach(async () => {
            await start()
            await say([1, ' Guten Morgen.'])
            session.renameSpeaker('A', 'Gerda')
            session.addSpeaker({ name: 'Jonas Wolf' })
            session.addSpeaker({ name: 'Miriam Kaya' })
        })

        it('do not take the place of the next voice: it may be anybody', async () => {
            await say([1, ' Guten Morgen.'], [2, ' Hier spricht Miriam.'])
            expect(written()).toEqual(['Gerda: Guten Morgen.', 'Person 2: Hier spricht Miriam.'])
            expect(session.speakers.value.filter(({ isNew }) => isNew).map(({ id }) => id)).toEqual(['B'])
            // Once somebody has said who it is, they stand there only once
            session.renameSpeaker('B', 'Miriam Kaya')
            expect(written().at(-1)).toBe('Miriam Kaya: Hier spricht Miriam.')
            expect(list()).toEqual(['Gerda', 'Jonas Wolf …', 'Miriam Kaya'])
        })

        it('have been heard once somebody gives them a section, although the server takes them for somebody else', async () => {
            const unheard = () => session.speakers.value.filter(({ isExpected, hasText }) => isExpected && !hasText).map(({ name }) => name)
            expect(unheard()).toEqual(['Jonas Wolf', 'Miriam Kaya'])
            const [section] = session.getSections()
            expect(session.namePerson(section.key, { name: 'Miriam Kaya', userId: null }, section)).toBeTruthy()
            expect(unheard()).toEqual(['Jonas Wolf'])
            // Their own voice may still come, and then they stand there only once
            await say([1, ' Guten Morgen.'], [2, ' Hier spricht Miriam.'])
            session.renameSpeaker('B', 'Miriam Kaya')
            expect(list()).toEqual(['Gerda', 'Jonas Wolf …', 'Miriam Kaya'])
        })

        it('whoever was chosen by hand stays, their sentences belong to them', async () => {
            session.selectSpeaker(session.speakers.value[1].id)
            await vi.advanceTimersByTimeAsync(3000)
            await say([1, ' Guten Morgen.'], [2, ' Hier spricht Jonas.'])
            session.selectSpeaker(session.speakers.value[1].id) // hands control back
            expect(written()).toEqual(['Gerda: Guten Morgen.', 'Jonas Wolf: Hier spricht Jonas.'])
            await say([1, ' Guten Morgen.'], [2, ' Hier spricht Jonas. Und noch einmal.'])
            session.renameSpeaker(session.speakers.value.at(-1).id, 'Jonas Wolf')
            expect(list()).toEqual(['Gerda', 'Jonas Wolf', 'Miriam Kaya …', 'Jonas Wolf'])
        })
    })

    it('corrects own words, also in the running text, and comes to an end', async () => {
        ownWords = [{ word: 'Beratungsstelle', heard: ['Beratungs Stelle'] }]
        await start()
        const say = (data) => socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: [], ...data }) })
        await until(2)
        say({ buffer_transcription: ' Die Beratungs Stelle zieht um' })
        expect(session.liveText.value.trim()).toBe('Die Beratungsstelle zieht um')
        await until(4)
        say({ lines: [{ speaker: 1, text: ' Die Beratungs Stelle zieht um.' }] })
        await vi.advanceTimersByTimeAsync(4000)
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(1000)
        socket.onmessage({ data: JSON.stringify({ type: 'ready_to_stop' }) })
        await vi.advanceTimersByTimeAsync(1000)
        await stopped
        expect(session.state.value).toBe('done')
        expect(written()).toEqual(['Person 1: Die Beratungsstelle zieht um.'])
    })

    it('comes to an end whatever fails on the way: nobody could do anything else in the app', async () => {
        await start()
        await until(2)
        socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: [{ speaker: 1, text: ' Guten Morgen zusammen.' }] }) })
        await vi.advanceTimersByTimeAsync(4000)
        socket.close = () => { throw new Error('broken') }
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(1000)
        socket.onmessage({ data: JSON.stringify({ type: 'ready_to_stop' }) })
        await vi.advanceTimersByTimeAsync(40_000)
        await stopped
        expect(session.state.value).toBe('done')
        expect(written()).toEqual(['Person 1: Guten Morgen zusammen.'])
        // … and the next recording begins without what was left over
        expect(session.liveText.value).toBe('')
    })

    it('gives words to the person who was chosen when they were spoken', async () => {
        await start()
        const say = (text, lag) => socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: [{ speaker: 1, text }], remaining_time_transcription: lag }) })
        const [anna, ben] = [session.addSpeaker({ name: 'Anna' }), session.addSpeaker({ name: 'Ben' })]
        session.selectSpeaker(anna.id)
        await until(6)
        say(' Wer macht', 3)
        await until(8)
        session.selectSpeaker(ben.id) // Ben has just begun to speak
        await until(9)
        say(' Wer macht das bis Freitag?', 3) // spoken until second 6
        await until(12)
        say(' Wer macht das bis Freitag? Das mache ich.', 3)
        await vi.advanceTimersByTimeAsync(8000)
        expect(written()).toEqual(['Anna: Wer macht das bis Freitag?', 'Ben: Das mache ich.'])
    })

    it('shows no warning during a pause, some servers hang up then', async () => {
        await start()
        session.pause()
        socket.die()
        const before = socket
        const warnings = []
        const stop = watch(session.isServerAway, isAway => warnings.push(isAway))
        await vi.advanceTimersByTimeAsync(120_000)
        expect(socket).toBe(before)
        session.resume()
        await vi.advanceTimersByTimeAsync(30_000)
        expect(socket).not.toBe(before)
        expect(warnings).toEqual([])
        stop()
    })

    it('warns if the server is away for longer, until it says something again', async () => {
        await start()
        await replay(answersOf(WITHOUT_SPEAKERS), { to: 10 })
        isServerUp = false
        socket.die()
        await vi.advanceTimersByTimeAsync(2000)
        expect(session.isServerAway.value).toBe(false)
        await vi.advanceTimersByTimeAsync(2000)
        expect(session.isServerAway.value).toBe(true)
        isServerUp = true
        await vi.advanceTimersByTimeAsync(3000)
        expect(session.isServerAway.value).toBe(true)
        socket.onmessage({ data: JSON.stringify({ status: 'active_transcription', lines: [{ speaker: 1, text: ' Ja' }], buffer_transcription: '' }) })
        await vi.advanceTimersByTimeAsync(10)
        expect(session.isServerAway.value).toBe(false)
    })

    it('says so if the server is still away at the end', async () => {
        await start()
        await replay(answersOf(WITHOUT_SPEAKERS), { to: 10 })
        isServerUp = false
        socket.die()
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(31_000)
        await stopped
        expect(session.state.value).toBe('done')
        expect(session.isTextIncomplete.value).toBe(true)
        expect(written()[0]).toContain('noch einmal gep')
        await session.close()
        isServerUp = true
        await start()
        expect(session.isTextIncomplete.value).toBe(false)
    })

    it('goes on with Whisper if the server accepts every connection, but closes it at once', async () => {
        await start()
        await replay(answersOf(WITH_SPEAKERS), { to: 12 })
        let attempts = 0
        vi.stubGlobal('WebSocket', class extends Socket {
            constructor() {
                super()
                attempts++
                setTimeout(() => this.onmessage?.({ data: JSON.stringify({ status: 'error', error: 'no model', lines: [] }) }), 250)
                setTimeout(() => this.die(), 300)
            }
        })
        socket.die()
        await until(20)
        expect(session.isServerAway.value).toBe(true)
        await until(100)
        expect(session.isServerAway.value).toBe(false)
        expect(session.detectsSpeakers.value).toBe(false)
        const before = attempts
        await until(130)
        expect(attempts).toBe(before)
    })

    it('tells for the more accurate text who was speaking, also after another engine has taken over', async () => {
        upload.finish.mockClear()
        await start()
        await replay(answersOf(WITH_SPEAKERS), { to: 12 })
        const [first, second] = session.speakers.value
        session.selectSpeaker(first.id)
        await until(13)
        isServerUp = false
        socket.die()
        await until(100)
        session.selectSpeaker(second.id)
        await until(110)
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(31_000)
        await stopped
        const { turns } = upload.finish.mock.calls[0][0]
        const speakerAt = time => turns.findLast(({ from }) => from <= time)?.name
        expect([1, 8, 80, 99, 101].map(speakerAt)).toEqual(['Person 1', 'Person 2', 'Person 1', 'Person 1', 'Person 2'])
        expect(turns.every(({ from }, i) => i === 0 || from >= turns[i - 1].from)).toBe(true)
        expect([1, 8, 101].map(time => turns.findLast(({ from }) => from <= time).kind)).toEqual(['heard', 'heard', 'clicked'])
    })

    describe('after an outage the more accurate text', () => {
        const outage = async (options) => {
            await start(options)
            await replay(answersOf(WITH_SPEAKERS), { to: 12 })
            isServerUp = false
            socket.die()
            await until(100)
        }
        const end = async () => {
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(31_000)
            await stopped
            expect(session.isTextIncomplete.value).toBe(true)
        }
        const replace = async (isReplaced) => {
            const replaced = session.replaceText(async () => ({ data: { isReplaced } }))
            await vi.advanceTimersByTimeAsync(3000)
            await replaced
            return session.isTextIncomplete.value
        }
        afterEach(() => { upload.hasEndedEarly.mockReturnValue(false) })

        it('takes the place of the text with the gap, and the warning goes', async () => {
            await outage()
            await end()
            expect(await replace(true)).toBe(false)
        })
        it('is a file of its own: the text here still has its gap', async () => {
            await outage()
            await end()
            expect(await replace(false)).toBe(true)
        })
        it('comes from sound that has a gap itself, because the recorder ended by itself', async () => {
            upload.hasEndedEarly.mockReturnValue(true)
            await outage()
            await end()
            expect(await replace(true)).toBe(true)
        })
        it('comes from sound without the microphone, because it went away', async () => {
            await outage()
            micTrack.dispatchEvent(new Event('ended'))
            await vi.advanceTimersByTimeAsync(600)
            await end()
            expect(await replace(true)).toBe(true)
        })
    })

    describe('when Whisper takes over from the server', () => {
        const news = async (recording, options = {}, prepare = () => {}) => {
            showInfo.mockClear()
            await start(options)
            await replay(answersOf(recording), { to: 12 })
            prepare()
            isServerUp = false
            socket.die()
            await until(100)
            return showInfo.mock.calls.map(([text]) => text)
        }
        const CHANGE = 'Switching to Whisper (browser)...'

        it('says that voices are not told apart, and what to do', async () => {
            expect(await news(WITH_SPEAKERS)).toEqual([`${CHANGE} Voices are not told apart now: choose who is speaking.`])
        })
        it('says it beside the people as well, until the next recording', async () => {
            await start()
            expect(session.hasLostVoices.value).toBe(false)
            await replay(answersOf(WITH_SPEAKERS), { to: 12 })
            isServerUp = false
            socket.die()
            await until(100)
            expect(session.hasLostVoices.value).toBe(true)
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(31_000)
            await stopped
            isServerUp = true
            await start()
            expect(session.hasLostVoices.value).toBe(false)
        })
        it('names the better text only if that will tell voices apart: not with two people', async () => {
            expect(await news(WITHOUT_SPEAKERS)).toEqual([`${CHANGE} Voices are not told apart now: choose who is speaking, or let Scribe try it after the recording.`])
        })
        it('says nothing of it if somebody was chosen already, or if there is nobody to choose', async () => {
            expect(await news(WITH_SPEAKERS, {}, () => session.selectSpeaker(session.speakers.value[0].id))).toEqual([CHANGE])
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(31_000)
            await stopped
            isServerUp = true
            expect(await news(WITHOUT_SPEAKERS, { purpose: 'dictation' })).toEqual([CHANGE])
        })
    })

    describe('what is said when nobody tells the voices apart any more', () => {
        const hear = async () => {
            for (let i = 0; i < 48; i++) {
                samples.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4000).fill(0.1) } })
                await vi.advanceTimersByTimeAsync(250)
            }
            await vi.advanceTimersByTimeAsync(4000)
        }
        // Whisper counts its time by the sound, so that has to begin as soon as it is there
        const outage = async (recording, to = 100) => {
            await start()
            await replay(answersOf(recording), { to: 12 })
            isServerUp = false
            socket.die()
            await until(to)
        }
        const end = async () => {
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(31_000)
            await stopped
        }
        const names = () => written().map(section => section.split(':')[0])

        it('goes to somebody only once they are chosen, and what stood there before can still be named', async () => {
            upload.finish.mockClear()
            await outage(WITH_SPEAKERS, 75)
            await hear()
            const chosenAt = (Date.now() - began) / 1000
            session.selectSpeaker(session.speakers.value[0].id)
            await hear()
            whisperHears = 'Danach spricht jemand anderer.'
            await hear()
            expect(names()).toEqual(['Person 1', 'Person 2', 'Person 3', 'Person 1'])
            expect(session.renameSpeaker(session.speakers.value[2].id, 'Eva')).toBe(true)
            await end()
            expect(names().slice(0, 4)).toEqual(['Person 1', 'Person 2', 'Eva', 'Person 1'])
            // The more accurate text gets the same names
            const { turns } = upload.finish.mock.calls[0][0]
            expect([...new Set(turns.map(({ name }) => name))]).toEqual(['Person 1', 'Person 2', 'Eva'])
            expect([-1, 1].map(s => turns.findLast(({ from }) => from <= chosenAt + s).name)).toEqual(['Eva', 'Person 1'])
        })
        it('can be named with one step after the end as well', async () => {
            await outage(WITH_SPEAKERS)
            await hear()
            await end()
            const section = session.getSections().find(({ name }) => name === 'Person 3')
            expect(session.namePerson(section.key, { name: 'Eva', userId: null })).toBeTruthy()
            expect(new Set(names())).toEqual(new Set(['Person 1', 'Person 2', 'Eva']))
        })
        it('what was said during the outage belongs to nobody known either: only the more accurate text has it', async () => {
            upload.finish.mockClear()
            await outage(WITH_SPEAKERS)
            await hear()
            await end()
            const { turns } = upload.finish.mock.calls[0][0]
            const nameAt = time => turns.findLast(({ from }) => from <= time).name
            // Heard by the server, then a minute nobody has listened to, then Whisper
            expect(nameAt(8)).toBe('Person 2')
            expect(nameAt(110)).toBe('Person 3')
            expect([25, 45, 65].map(nameAt)).toEqual(['Person 3', 'Person 3', 'Person 3'])
        })
        it('two people are known as well if somebody has given a section to the second one in the text', async () => {
            showInfo.mockClear()
            upload.finish.mockClear()
            await start()
            await replay(answersOf(WITHOUT_SPEAKERS), { to: 12 })
            const [section] = session.getSections()
            expect(session.namePerson(section.key, { name: 'Eva', userId: null }, section)).toBeTruthy()
            isServerUp = false
            socket.die()
            await until(100)
            const told = showInfo.mock.calls.at(-1)[0]
            await hear()
            await end()
            expect(names()).toEqual(['Eva', 'Person 2'])
            // With two names, the server does not tell the voices apart: see TranscriptWriter::assignNames()
            const { turns } = upload.finish.mock.calls[0][0]
            const known = new Set(turns.map(({ name }) => name))
            expect(told.includes('or let Scribe try it after the recording')).toBe(known.size < 2)
            expect(turns.findLast(({ from }) => from <= 45).name).toBe('Person 2')
        })
        it('and the same if somebody finishes while the server is still away', async () => {
            upload.finish.mockClear()
            await outage(WITH_SPEAKERS, 40)
            const [, second] = session.getSections()
            expect(session.namePerson(second.key, { name: 'Bernd', userId: null }, second)).toBeTruthy()
            await end()
            const { turns } = upload.finish.mock.calls[0][0]
            expect([8, 30].map(time => turns.findLast(({ from }) => from <= time).name)).toEqual(['Bernd', 'Person 3'])
            expect(names()).toEqual(['Person 1', 'Bernd'])
        })
        it('somebody chosen during the outage counts from then on', async () => {
            upload.finish.mockClear()
            await outage(WITH_SPEAKERS, 40)
            session.selectSpeaker(session.speakers.value[0].id)
            await until(100)
            await end()
            const { turns } = upload.finish.mock.calls[0][0]
            expect([45, 65, 90].map(time => turns.findLast(({ from }) => from <= time).name)).toEqual(['Person 1', 'Person 1', 'Person 1'])
        })
        describe('and in the very moment of the change', () => {
            /** Whisper needs a while to start: the server is given up, but still in use */
            const change = async (act) => {
                await start()
                await replay(answersOf(WITH_SPEAKERS), { to: 12 })
                isServerUp = false
                socket.die()
                for (let i = 0; !showInfo.mock.calls.length && i < 2000; i++) await vi.advanceTimersByTimeAsync(i < 60 ? 1000 : 10)
                await act()
                await vi.advanceTimersByTimeAsync(20)
            }
            beforeEach(() => { showInfo.mockClear() })
            const chosen = () => session.speakers.value.find(({ id }) => id === session.selectedSpeakerId.value)?.name

            it('somebody is chosen', async () => {
                await change(() => session.selectSpeaker(session.speakers.value[0].id))
                await hear()
                expect([chosen(), names().at(-1), session.speakers.value.length]).toEqual(['Person 1', 'Person 1', 2])
            })
            it('somebody is named', async () => {
                await change(() => session.renameSpeaker(session.speakers.value[1].id, 'Eva'))
                await hear()
                expect(names()).toEqual(['Person 1', 'Eva', 'Person 3'])
            })
            it('a person is added', async () => {
                await change(() => session.addSpeaker({ name: 'Eva' }))
                await hear()
                expect([chosen(), names().at(-1)]).toEqual(['Person 3', 'Person 3'])
                session.selectSpeaker(session.speakers.value.find(({ name }) => name === 'Eva').id)
                // Whisper is late, and its windows overlap: the first one still belongs to the time before
                for (const text of ['Danach spricht jemand anderer.', 'Das ist jetzt wirklich Eva.', 'Und sie redet weiter.']) {
                    whisperHears = text
                    await hear()
                }
                expect(names()).toEqual(['Person 1', 'Person 2', 'Person 3', 'Eva'])
            })
            it('the recording is paused', async () => {
                await change(() => session.pause())
                await vi.advanceTimersByTimeAsync(30_000)
                expect(names()).toEqual(['Person 1', 'Person 2'])
                session.resume()
                await vi.advanceTimersByTimeAsync(500)
                await hear()
                expect([chosen(), names().at(-1)]).toEqual(['Person 3', 'Person 3'])
            })
        })
        it('goes on below the same name if only one voice was heard, or if somebody was chosen before', async () => {
            await outage(WITHOUT_SPEAKERS)
            expect(session.speakers.value).toHaveLength(1)
            await end()
            isServerUp = true
            await start()
            await replay(answersOf(WITH_SPEAKERS), { to: 12 })
            session.selectSpeaker(session.speakers.value[1].id)
            isServerUp = false
            socket.die()
            await until(100)
            expect([session.speakers.value.length, session.selectedSpeakerId.value]).toEqual([2, session.speakers.value[1].id])
        })
    })

    it('goes on with Whisper in the browser if the server does not come back', async () => {
        await start()
        await replay(answersOf(WITH_SPEAKERS), { to: 12 })
        isServerUp = false
        socket.die()
        await until(100)
        expect(session.isServerAway.value).toBe(false)
        expect(session.detectsSpeakers.value).toBe(false)
        for (let i = 0; i < 48; i++) {
            samples.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(4000).fill(0.1) } })
            await vi.advanceTimersByTimeAsync(250)
        }
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(2000)
        await stopped
        expect(written()).toEqual([
            'Person 1: Guten Morgen zusammen. Wir beginnen mit dem Büdreh für das nächste Jahr.',
            'Person 2: Ich habe die Zahlen gestern noch einmal geprüft. Es fehlen',
            // Nobody knows who that was, so not below the name of whoever spoke last
            'Person 3: Jetzt hört Whisper zu.',
        ])
        // What was said while the server was away is gone
        expect(session.isTextIncomplete.value).toBe(true)
        // Not from the beginning again
        expect(tiptap.getText()).toMatch(/Person 3 \(00:01:\d\d - 00:01:\d\d\)\s+Jetzt/)
        expect(session.speakers.value).toHaveLength(3)
    })
})

describe('Whisper in the browser, and somebody clicks along', () => {
    const [ANNA, BEN, EVA] = [0, 1, 2]
    const id = (n) => session.speakers.value[n].id
    /** A piece of Whisper: [text, start, end] for each word, as it arrives some seconds later */
    const hear = async (words, segment = {}) => {
        whisper.emit({ type: 'segment', data: { text: words.map(([text]) => text).join(' '), start: words[0][1], end: words.at(-1)[2], speaker: null, words: words.map(([text, start, end]) => ({ text, start, end })), ...segment } })
        await vi.advanceTimersByTimeAsync(10)
    }
    const talk = [['Wer', 1, 1.2], ['holt', 1.2, 1.5], ['die', 1.5, 1.6], ['Tische?', 1.6, 2.1], ['Das', 2.9, 3.1], ['mache', 3.1, 3.4], ['ich.', 3.4, 3.7], ['Sehr', 4.6, 4.8], ['gut,', 4.8, 5.1], ['danke.', 5.1, 5.5]]
    const click = async (seconds, n) => { await until(seconds); session.selectSpeaker(id(n)) }
    beforeEach(async () => {
        upload.finish.mockClear()
        isServerUp = false
        await start()
        expect(session.detectsSpeakers.value).toBe(false)
        session.addSpeaker({ name: 'Ben' })
        session.addSpeaker({ name: 'Eva' })
    })
    const finish = async () => {
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(31_000)
        await stopped
        return upload.finish.mock.calls[0]?.[0]
    }

    it('three people in one piece: each of them gets their own words', async () => {
        await click(4.4, BEN)
        await click(6.1, EVA)
        await until(12)
        await hear(talk)
        await vi.advanceTimersByTimeAsync(4000)
        expect(written()).toEqual(['@Anna: Wer holt die Tische?', 'Ben: Das mache ich.', 'Eva: Sehr gut, danke.'])
        // The more accurate text gets the moment at which they began to speak, and not that of the click
        const { turns } = await finish()
        const at = (time) => turns.findLast(({ from }) => from <= time).name
        expect([2, 3.6, 4, 5.2].map(at)).toEqual(['@Anna', 'Ben', 'Ben', 'Eva'])
        expect(turns.map(({ kind }) => kind)).toEqual(['added', 'clicked', 'clicked'])
    })
    it('a section ends with its words, and not with the click that came later', async () => {
        await click(4.4, BEN)
        await click(9, EVA)
        await until(12)
        await hear(talk.slice(0, 7))
        await vi.advanceTimersByTimeAsync(4000)
        const times = [...tiptap.getText().matchAll(/\(00:00:(\d\d) - 00:00:(\d\d)\)/g)].map(m => [+m[1], +m[2]])
        expect(times).toEqual([[1, 2], [3, 3]])
    })
    it('own words are still corrected', async () => {
        ownWords = [{ word: 'Tischerl', heard: ['Tische'] }]
        await finish()
        isServerUp = false
        await start()
        session.addSpeaker({ name: 'Ben' })
        await click(4.4, BEN)
        await until(12)
        await hear(talk.slice(0, 7))
        await vi.advanceTimersByTimeAsync(4000)
        expect(written().slice(-2)).toEqual(['@Anna: Wer holt die Tischerl?', 'Ben: Das mache ich.'])
    })
    it('a click for the same person changes nothing', async () => {
        await click(4.4, BEN)
        await click(5.6, BEN)
        await click(6.2, EVA)
        await until(12)
        await hear(talk)
        await vi.advanceTimersByTimeAsync(4000)
        expect(written()).toEqual(['@Anna: Wer holt die Tische?', 'Ben: Das mache ich.', 'Eva: Sehr gut, danke.'])
        // Eva has begun before that second click
        const { turns } = await finish()
        expect(turns.findLast(({ from }) => from <= 5.8).name).toBe('Eva')
        expect(turns.at(-1).name).toBe('Eva')
    })
    it('a click whose words have not come has its whole second for the more accurate text, as with the recognizer of the browser', async () => {
        await until(12)
        await hear(talk)
        await click(21.4, BEN)
        const { from, name } = (await finish()).turns.at(-1)
        expect([name, Number.isInteger(from)]).toEqual(['Ben', true])
    })
    it('a wrong key that is put right at once does not count', async () => {
        await click(3.9, EVA)
        await click(4.4, BEN)
        await until(12)
        await hear(talk)
        await vi.advanceTimersByTimeAsync(4000)
        expect(written()).toEqual(['@Anna: Wer holt die Tische?', 'Ben: Das mache ich. Sehr gut, danke.'])
        expect((await finish()).turns.map(({ name }) => name)).toEqual(['@Anna', 'Ben'])
    })
    it('… also if somebody goes back to whoever is speaking', async () => {
        await click(3, EVA)
        await click(3.5, ANNA)
        await until(12)
        await hear(talk)
        await vi.advanceTimersByTimeAsync(4000)
        expect(written()).toEqual(['@Anna: Wer holt die Tische? Das mache ich. Sehr gut, danke.'])
    })
    it('two people who really take turns within a second and a half both count', async () => {
        await click(3.9, BEN)
        await click(5.4, EVA)
        await until(12)
        await hear(talk)
        await vi.advanceTimersByTimeAsync(4000)
        expect(written()).toEqual(['@Anna: Wer holt die Tische?', 'Ben: Das mache ich.', 'Eva: Sehr gut, danke.'])
    })
    it('without times for the words, the end of a sentence close to the click decides', async () => {
        await click(8, BEN)
        await until(14)
        await hear(talk, { words: null, start: 1, end: 11, text: 'Wer holt am Samstag in der Früh die Tische aus dem Lager? Das mache ich gern, aber nur mit einem Auto.' })
        await vi.advanceTimersByTimeAsync(4000)
        expect(written()).toEqual(['@Anna: Wer holt am Samstag in der Früh die Tische aus dem Lager?', 'Ben: Das mache ich gern, aber nur mit einem Auto.'])
    })
    it('a section that was given to somebody by hand keeps its name', async () => {
        await until(12)
        await hear(talk.slice(0, 4))
        await vi.advanceTimersByTimeAsync(4000)
        const [section] = session.getSections?.() ?? []
        expect(session.namePerson(section?.key ?? 'name:Anna', { name: 'Eva', userId: null }, section)).toBeTruthy()
        await click(17, BEN)
        await until(24)
        await hear([['Das', 15.5, 15.7], ['mache', 15.7, 16], ['ich.', 16, 16.4]])
        await vi.advanceTimersByTimeAsync(4000)
        expect(written()).toEqual(['Eva: Wer holt die Tische?', 'Ben: Das mache ich.'])
    })
    it('on a busy computer the page says that words may be missing, for a while and at the end', async () => {
        await until(5)
        expect(session.isOverloaded.value).toBe(false)
        whisper.emit({ type: 'dropped' })
        expect(session.isOverloaded.value).toBe(true)
        await until(50)
        whisper.emit({ type: 'dropped' })
        await until(100)
        expect(session.isOverloaded.value).toBe(true)
        await until(111)
        expect(session.isOverloaded.value).toBe(false)
        await hear(talk)
        await finish()
        expect(session.isTextIncomplete.value).toBe(true)
        // The next recording begins afresh
        await start()
        expect(session.isOverloaded.value).toBe(false)
    })
})
