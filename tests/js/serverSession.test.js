import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, watch } from 'vue'

vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ provider: 'whisperlivekit', wsUrl: 'ws://host/asr', language: 'de' }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (match, key) => vars[key] ?? match) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
const upload = vi.hoisted(() => ({ pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), finish: vi.fn(), cancel: vi.fn() }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: () => upload }))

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
        setTimeout(() => this.emit({ type: 'ready' }))
    }

    emit(data) { this.dispatchEvent(new MessageEvent('message', { data })) }
    terminate() {}
    postMessage({ type, data }) {
        if (type === 'init') setTimeout(() => this.emit({ type: 'initialized', data: {} }))
        if (type === 'transcribe') {
            setTimeout(() => this.emit({ type: 'segment', data: { text: 'Jetzt hört Whisper zu.', start: data.startTime, end: data.startTime + 12, speaker: null } }))
            setTimeout(() => this.emit({ type: 'transcription_complete' }))
        }
        if (type === 'flush') setTimeout(() => this.emit({ type: 'flushed' }))
    }
}

beforeEach(async () => {
    vi.useFakeTimers()
    isServerUp = true
    ownWords = []
    const node = () => ({ connect() {}, disconnect() {}, frequencyBinCount: 8, getByteTimeDomainData() {} })
    vi.stubGlobal('AudioContext', class {
        state = 'running'
        sampleRate = 16000
        createMediaStreamSource = node
        createAnalyser = node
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
    const track = { stop() {} }
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }) } })
    tiptap = createFakeTiptap()
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        setTimeout(onLoaded)
        return { save: async () => {}, destroy() {} }
    } } }
    const files = { create: async title => ({ fileId: 7, title }), remove: vi.fn(), look: async () => ({ path: 'x.md', content: tiptap.getText() }) }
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
            'Person 2: Jetzt hört Whisper zu.',
        ])
        // What was said while the server was away is gone
        expect(session.isTextIncomplete.value).toBe(true)
        // Not from the beginning again
        expect(tiptap.getText()).toMatch(/Person 2 \(00:01:\d\d - 00:01:\d\d\)\s+Jetzt/)
        expect(session.speakers.value).toHaveLength(2)
    })
})
