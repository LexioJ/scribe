import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { useWhisperLiveKitAdapter } from '../../src/composables/engines/WhisperLiveKitAdapter.js'

let sockets
let events // what the adapter reports, in order
let adapter
let isServerUp

class Socket extends EventTarget {
    static OPEN = 1
    constructor() {
        super()
        this.readyState = 0
        this.sent = []
        sockets.push(this)
        queueMicrotask(() => {
            if (!isServerUp) return this.die()
            this.readyState = 1
            this.onopen?.()
        })
    }

    send(data) { this.sent.push(data) }
    close() { this.readyState = 3 }
    die() {
        this.readyState = 3
        this.onerror?.(new Event('error'))
        this.onclose?.()
        this.dispatchEvent(new Event('close'))
    }

    receive(message) { this.onmessage?.({ data: JSON.stringify(message) }) }
}

const line = (speaker, text) => ({ speaker, text, start: '0:00:00', end: '0:00:03' })
const say = (lines, more = {}) => sockets.at(-1).receive({ status: 'active_transcription', lines, buffer_transcription: '', buffer_diarization: '', remaining_time_transcription: 0, ...more })
const latest = () => events.findLast(([type]) => type === 'text')[1].map(({ type, speaker, text }) => type === 'silence' ? '…' : `${speaker}:${text}`)

beforeEach(async () => {
    sockets = []
    events = []
    isServerUp = true
    vi.stubGlobal('WebSocket', Socket)
    adapter = useWhisperLiveKitAdapter('ws://host/asr')
    await adapter.connect({
        onSegments: segments => events.push(['text', segments]),
        onBuffer: ({ text }) => events.push(['unconfirmed', text]),
        onReconnected: () => events.push(['back']),
        onConnectionLost: () => events.push(['given up']),
    })
})
afterEach(() => {
    adapter.disconnect()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('what the server says', () => {
    it('is reported with letters for the speakers', () => {
        say([line(1, ' Wer?'), line(2, ' Ich.'), { speaker: -2, text: '', start: '0:00:03', end: '0:00:09' }, line(28, ' Gut.'), line(1, '')])
        expect(latest()).toEqual(['A: Wer?', 'B: Ich.', '…', 'AB: Gut.'])
    })

    it('has no speaker while the server does not know who spoke (0.2.17: in the lines, as speaker 1)', () => {
        say([line(1, ' Bis wann?'), line(1, ' Bis'), { speaker: -2, text: '' }], { buffer_diarization: ' Bis' })
        expect(latest()).toEqual(['A: Bis wann?', 'null: Bis', '…'])
        say([line(1, ' Bis wann?'), line(1, ' Ja.'), { speaker: -2, text: null }, line(1, ' Bis')], { buffer_diarization: ' Ja. Bis' })
        expect(latest()).toEqual(['A: Bis wann?', 'null: Ja.', '…', 'null: Bis'])
    })

    it('has no speaker while the server does not know who spoke (0.2.29: only beside the lines)', () => {
        say([line(1, ' Bis wann?')], { buffer_diarization: ' Bis Freitag' })
        expect(latest()).toEqual(['A: Bis wann?', 'null: Bis Freitag'])
        // The same word at the end of a line is another one
        say([line(1, ' Gut. Ja.')], { buffer_diarization: ' Ja.' })
        expect(latest()).toEqual(['A: Gut. Ja.', 'null: Ja.'])
    })

    it('has no speaker in lines the server is still working on (0.2.9: speaker 0)', () => {
        say([line(1, ' Bis wann?'), line(0, ' Bis')])
        expect(latest()).toEqual(['A: Bis wann?', 'null: Bis'])
    })

    it('is reported if only the text before a silence changed', () => {
        const pause = { speaker: -2, text: '', start: '0:00:03', end: '0:00:04' }
        say([line(1, ' Wer?'), line(2, ' Ich mach'), pause])
        say([line(1, ' Wer?'), line(2, ' Ich mache das.'), pause])
        expect(latest()).toEqual(['A: Wer?', 'B: Ich mache das.', '…'])
    })

    it('shows words that are not confirmed yet, until they are', () => {
        say([], { buffer_transcription: 'Guten' })
        say([line(1, ' Guten')], { buffer_transcription: '' })
        expect(events.map(([type, value]) => type === 'text' ? `text ${value.length}` : `unconfirmed "${value}"`))
            .toEqual(['unconfirmed "Guten"', 'text 0', 'unconfirmed ""', 'text 1'])
    })

    it('stays when the server reports an error', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        say([line(1, ' Wer macht das')])
        sockets[0].receive({ status: 'error', error: 'FFmpeg error', lines: [] })
        expect(latest()).toEqual(['A: Wer macht das'])
        expect(console.error).toHaveBeenCalled()
        console.error.mockRestore()
    })

    it('counts at the end even if the server never confirmed it', async () => {
        say([line(1, ' Wir sehen uns')], { buffer_transcription: 'am Freitag' })
        const finished = adapter.finish()
        await vi.waitFor(() => expect(sockets[0].sent).toHaveLength(1))
        sockets[0].receive({ type: 'ready_to_stop' })
        await finished
        expect(latest()).toEqual(['A: Wir sehen uns', 'null:am Freitag'])
    })
})

it('does not take a pause for a delay', () => {
    vi.useFakeTimers()
    say([line(1, ' Ja')], { remaining_time_transcription: 1.5 })
    expect(adapter.transcriptionLag.value).toBe(1.5)
    adapter.pause()
    vi.advanceTimersByTime(60_000)
    say([line(1, ' Ja gut')], { remaining_time_transcription: 61.5 })
    expect(adapter.transcriptionLag.value).toBeCloseTo(1.5)
    adapter.resume()
    vi.advanceTimersByTime(5_000)
    // The server measures by the clock, so the pause stays in there
    say([line(1, ' Ja gut')], { remaining_time_transcription: 61.2 })
    expect(adapter.transcriptionLag.value).toBeCloseTo(1.2)
    say([line(1, ' Ja gut so')], { remaining_time_transcription: 0.4 })
    expect(adapter.transcriptionLag.value).toBe(0)
})

describe('when the server is gone', () => {
    const pass = (seconds) => vi.advanceTimersByTimeAsync(seconds * 1000)
    const news = () => events.map(([type]) => type).filter(type => type !== 'text')
    const current = () => sockets.at(-1)
    beforeEach(() => vi.useFakeTimers())

    it('sends everything said meanwhile, after the beginning that tells the format', async () => {
        adapter.sendAudio('beginning')
        adapter.sendAudio('one')
        say([line(1, ' Ja')])
        isServerUp = false
        sockets[0].die()
        expect(adapter.connectionState.value).toBe('reconnecting')
        adapter.sendAudio('two')
        await pass(20)
        adapter.sendAudio('three')
        expect(news()).toEqual([])
        isServerUp = true
        await pass(16)
        expect(news()).toEqual(['back'])
        expect(current().sent).toEqual(['beginning', 'two', 'three'])
        expect(adapter.connectionState.value).toBe('connected')
        adapter.sendAudio('four')
        expect(current().sent.at(-1)).toBe('four')
    })

    it('sends again what the server never answered', async () => {
        adapter.sendAudio('beginning')
        say([line(1, ' Ja')])
        // A hanging connection looks open for minutes
        for (let i = 0; i < 5; i++) adapter.sendAudio(i)
        expect(sockets[0].sent).toEqual(['beginning', 0, 1, 2, 3, 4])
        sockets[0].die()
        await pass(2)
        expect(current().sent).toEqual(['beginning', 0, 1, 2, 3, 4])
    })

    describe('without telling', () => {
        /** A microphone goes on while time passes */
        async function speak(seconds, answer = () => {}) {
            for (let i = 0; i < seconds * 10; i++) {
                adapter.sendAudio(`${current().sent.length}`)
                answer()
                await pass(0.1)
            }
        }
        const same = () => say([line(1, ' Ja')])

        it('notices that no answers come any more, and sends the sound again', async () => {
            adapter.sendAudio('beginning')
            same()
            await speak(19)
            expect(adapter.connectionState.value).toBe('connected')
            const heard = sockets[0].sent.length
            await speak(3)
            expect(sockets).toHaveLength(2)
            expect(sockets[0].readyState).toBe(3)
            expect(news()).toEqual(['back'])
            await pass(3)
            expect(current().sent.length).toBeGreaterThan(heard)
            expect(current().sent.slice(0, heard)).toEqual(sockets[0].sent.slice(0, heard))
            // Whatever comes from the old connection now does not count
            const count = events.length
            sockets[0].receive({ status: 'active_transcription', lines: [line(1, ' Ja und nein')] })
            sockets[0].die()
            await pass(3)
            expect(events).toHaveLength(count)
            expect(sockets).toHaveLength(2)
        })

        it('does not mistake silence, a pause or the time before the first words for that', async () => {
            await speak(60)
            await speak(60, same) // it always answers, also when nobody speaks
            adapter.pause()
            await pass(300)
            adapter.resume()
            await speak(10)
            expect(sockets).toHaveLength(1)
            expect(news()).toEqual([])
        })
    })

    it('sends the beginning once if the server never got it', async () => {
        sockets[0].die()
        adapter.sendAudio('beginning')
        adapter.sendAudio('one')
        await pass(2)
        expect(current().sent).toEqual(['beginning', 'one'])
    })

    it('sends a lot of sound in portions, and new sound after it', async () => {
        adapter.sendAudio('beginning')
        sockets[0].die()
        for (let i = 0; i < 35; i++) adapter.sendAudio(i)
        await pass(1)
        expect(current().sent).toHaveLength(10)
        adapter.sendAudio('new')
        expect(current().sent).toHaveLength(10)
        await pass(1)
        expect(current().sent).toEqual(['beginning', ...Array.from({ length: 35 }, (_, i) => i), 'new'])
    })

    it('catches up in a page nobody sees as well, where a timer takes a minute', async () => {
        adapter.sendAudio('beginning')
        sockets[0].die()
        for (let i = 0; i < 600; i++) adapter.sendAudio(i)
        await pass(1)
        const wait = setTimeout
        vi.stubGlobal('setTimeout', (work, ms) => wait(work, Math.max(ms, 60_000)))
        await pass(1)
        // The microphone goes on: a minute of sound is there after some seconds
        for (let i = 600; i < 700; i++) {
            adapter.sendAudio(i)
            await pass(0.1)
        }
        expect(current().sent).toEqual(['beginning', ...Array.from({ length: 700 }, (_, i) => i)])
    })

    it('new sound does not make the portions faster', async () => {
        adapter.sendAudio('beginning')
        sockets[0].die()
        for (let i = 0; i < 200; i++) adapter.sendAudio(i)
        await pass(1)
        for (let i = 0; i < 20; i++) adapter.sendAudio('new')
        await pass(0.04)
        expect(current().sent).toHaveLength(10)
    })

    it('can also go on without the sound of the outage', async () => {
        const other = useWhisperLiveKitAdapter('ws://host/asr', { catchesUp: false })
        await other.connect({})
        other.sendAudio('beginning')
        current().die()
        other.sendAudio('lost')
        await pass(2)
        other.sendAudio('new')
        expect(current().sent).toEqual(['beginning', 'new'])
        other.disconnect()
    })

    it('says so after a minute, and still goes on trying', async () => {
        isServerUp = false
        sockets[0].die()
        await pass(55)
        expect(news()).toEqual([])
        await pass(30)
        expect(news()).toEqual(['given up'])
        // Maybe nobody could take over the first time
        await pass(60)
        expect(news()).toEqual(['given up', 'given up'])
        isServerUp = true
        await pass(16)
        expect(news()).toEqual(['given up', 'given up', 'back'])
    })

    it('also gives up a server that closes every connection at once', async () => {
        adapter.sendAudio('beginning')
        const failing = setInterval(() => {
            const socket = current()
            if (socket.readyState !== 1) return
            socket.receive({ status: 'no_audio_detected', lines: [], buffer_transcription: '', buffer_diarization: '' })
            socket.die()
        }, 300)
        for (let i = 0; i < 70; i++) {
            adapter.sendAudio(i)
            await pass(1)
        }
        expect(news()).toContain('given up')
        clearInterval(failing)
        await pass(20)
        // Nothing of it is lost
        expect(current().sent).toEqual(['beginning', ...Array.from({ length: 70 }, (_, i) => i)])
    })

    it('counts as back when the server says something, or stays for a while', async () => {
        sockets[0].die()
        await pass(2)
        expect(adapter.isConnected.value).toBe(true)
        expect(adapter.connectionState.value).toBe('reconnecting')
        say([])
        expect(adapter.connectionState.value).toBe('reconnecting')
        say([line(1, ' Ja')])
        expect(adapter.connectionState.value).toBe('connected')
        current().die()
        await pass(2)
        expect(adapter.connectionState.value).toBe('reconnecting')
        await pass(10)
        expect(adapter.connectionState.value).toBe('connected')
    })

    it('keeps the words the server was not sure of yet', () => {
        say([line(1, ' Wir sehen uns')], { buffer_transcription: 'am Freitag' })
        sockets[0].die()
        expect(latest()).toEqual(['A: Wir sehen uns', 'null:am Freitag'])
        expect(events.findLast(([type]) => type === 'unconfirmed')[1]).toBe('')
    })

    it('does not mix up the voices, the server counts them from the beginning again', async () => {
        say([line(1, ' Hier ist Anna.'), line(2, ' Hier ist Ben.')], { remaining_time_diarization: 3 })
        sockets[0].die()
        await pass(2)
        say([line(1, ' Ich bin es, Ben.')], { remaining_time_diarization: 1 })
        expect(latest()).toEqual(['C: Ich bin es, Ben.'])
        current().die()
        await pass(2)
        say([line(1, ' Und jetzt?')], { remaining_time_diarization: 1 })
        expect(latest()).toEqual(['D: Und jetzt?'])
    })

    it('still has one voice if the server does not tell them apart', async () => {
        say([line(1, ' Hier ist Anna.')])
        sockets[0].die()
        await pass(2)
        say([line(1, ' Weiter geht es.')])
        expect(latest()).toEqual(['A: Weiter geht es.'])
    })

    it('waits for the end of a pause, some servers hang up after a minute of silence', async () => {
        adapter.pause()
        sockets[0].die()
        await pass(300)
        expect(sockets).toHaveLength(1)
        expect(news()).toEqual([])
        adapter.resume()
        await pass(0.1)
        expect(news()).toEqual(['back'])
        expect(adapter.connectionState.value).toBe('connected') // That was no outage

        // But this is one
        isServerUp = false
        adapter.pause()
        current().die()
        await pass(300)
        const count = sockets.length
        adapter.resume()
        await pass(55)
        expect(sockets.length - count).toBeLessThan(12)
        expect(adapter.connectionState.value).toBe('reconnecting')
        expect(news()).toEqual(['back'])
        await pass(20)
        expect(news()).toEqual(['back', 'given up'])
    })

    it('keeps only the latest minutes of a long outage', async () => {
        adapter.sendAudio('beginning')
        isServerUp = false
        sockets[0].die()
        for (let i = 0; i < 4000; i++) adapter.sendAudio(i)
        isServerUp = true
        await pass(40)
        const { sent } = current()
        expect(sent[0]).toBe('beginning')
        expect(sent.slice(1)).toHaveLength(3000)
        expect(sent.at(-1)).toBe(3999)
        const finished = adapter.finish()
        await pass(1)
        current().receive({ type: 'ready_to_stop' })
        expect(await finished).toBe(false) // Something is missing
    })

    it('stops trying when the recording is over', async () => {
        isServerUp = false
        sockets[0].die()
        await pass(3)
        const count = sockets.length
        adapter.disconnect()
        await pass(120)
        expect(sockets).toHaveLength(count)
        expect(news()).toEqual([])
        expect(adapter.connectionState.value).toBe('disconnected')
    })

    it('makes no new connection when another engine takes over', async () => {
        isServerUp = false
        const other = useWhisperLiveKitAdapter('ws://host/asr')
        isServerUp = true
        await other.connect({ onConnectionLost: () => other.disconnect() })
        isServerUp = false
        current().die()
        await pass(80)
        const count = sockets.length
        isServerUp = true
        await pass(60)
        expect(sockets).toHaveLength(count)
    })

    it('waits for the last words until the server is back', async () => {
        adapter.sendAudio('beginning')
        sockets[0].die()
        adapter.sendAudio('last words')
        let isComplete = null
        adapter.finish().then((result) => { isComplete = result })
        await pass(2)
        expect(isComplete).toBeNull()
        expect(current().sent.slice(0, 2)).toEqual(['beginning', 'last words'])
        expect(current().sent.at(-1).size).toBe(0) // end of the sound
        current().receive({ type: 'ready_to_stop' })
        await pass(0)
        expect(isComplete).toBe(true)
        // The server closes the connection now, that is no loss
        const count = sockets.length
        current().die()
        await pass(5)
        expect(sockets).toHaveLength(count)
        expect(news()).toEqual(['back'])
    })

    it('needs no server at the end if everything was answered before a pause', async () => {
        adapter.sendAudio('beginning')
        say([line(1, ' Alles gesagt.')])
        adapter.pause()
        isServerUp = false
        sockets[0].die()
        await pass(90)
        const finished = adapter.finish()
        await pass(1)
        expect(await finished).toBe(true)
        expect(sockets).toHaveLength(1)
    })

    it('tells if the server dies before its last answer, and keeps what could be seen', async () => {
        say([line(1, ' Wir sehen uns')], { buffer_transcription: 'am Freitag' })
        const finished = adapter.finish()
        await pass(1)
        sockets[0].die()
        expect(await finished).toBe(false)
        expect(latest()).toEqual(['A: Wir sehen uns', 'null:am Freitag'])
    })

    it('only fails if it was not there from the beginning', async () => {
        isServerUp = false
        sockets = []
        const other = useWhisperLiveKitAdapter('ws://host/asr')
        const lost = vi.fn()
        await expect(other.connect({ onConnectionLost: lost })).rejects.toThrow()
        expect(other.connectionState.value).toBe('failed')
        await pass(120)
        expect(sockets).toHaveLength(1)
        expect(lost).not.toHaveBeenCalled()
    })
})

describe('a server that does not answer at all', () => {
    /** Switched off, or behind a firewall: the browser itself gives up after 75 s here, and on some computers after two minutes */
    class Silent extends EventTarget {
        static opensAfter = Infinity
        constructor() {
            super()
            this.readyState = 0
            this.sent = []
            sockets.push(this)
            this.timers = [setTimeout(() => this.end(), 75_000)]
            if (Silent.opensAfter < Infinity) this.timers.push(setTimeout(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.() } }, Silent.opensAfter))
        }

        send(data) { this.sent.push(data) }
        close() { if (this.readyState < 2) { this.readyState = 2; setTimeout(() => this.end()) } }
        end() {
            if (this.readyState === 3) return
            this.readyState = 3
            this.timers.forEach(clearTimeout)
            this.onerror?.(new Event('error'))
            this.onclose?.()
        }
    }
    const pass = (seconds) => vi.advanceTimersByTimeAsync(seconds * 1000)
    let other
    let result
    const callbacks = { onSegments: vi.fn(), onReconnected: vi.fn(), onConnectionLost: vi.fn() }

    beforeEach(() => {
        vi.useFakeTimers()
        vi.stubGlobal('WebSocket', Silent)
        sockets = []
        Silent.opensAfter = Infinity
        vi.clearAllMocks()
        result = null
        other = useWhisperLiveKitAdapter('ws://host/asr')
    })
    afterEach(() => other.disconnect())
    const connect = () => { other.connect(callbacks).then(() => { result = 'there' }, () => { result = 'not there' }) }

    it('is given up after ten seconds', async () => {
        connect()
        await pass(9.5)
        expect(result).toBeNull()
        await pass(1)
        expect(result).toBe('not there')
        expect(other.connectionState.value).toBe('failed')
        expect(other.isConnecting.value).toBe(false)
        await pass(200)
        expect(sockets).toHaveLength(1)
        expect(callbacks.onConnectionLost).not.toHaveBeenCalled()
    })

    it('does no harm if it answers after that', async () => {
        Silent.opensAfter = 11_000
        connect()
        await pass(10.5)
        expect(result).toBe('not there')
        const [socket] = sockets
        expect(socket.readyState).toBe(3)
        // As if the answer had been on its way already
        socket.onopen?.()
        socket.onmessage?.({ data: JSON.stringify({ status: 'active_transcription', lines: [line(1, ' Zu spät')] }) })
        other.sendAudio('sound')
        await pass(100)
        expect(other.isConnected.value).toBe(false)
        expect(callbacks.onSegments).not.toHaveBeenCalled()
        expect(callbacks.onReconnected).not.toHaveBeenCalled()
        expect(socket.sent).toEqual([])
        expect(sockets).toHaveLength(1)
    })

    it('is used if it answers just before that, and stays', async () => {
        Silent.opensAfter = 9500
        connect()
        await pass(9.6)
        expect(result).toBe('there')
        await pass(30)
        expect(other.connectionState.value).toBe('connected')
        other.sendAudio('sound')
        expect(sockets[0].sent).toEqual(['sound'])
        expect(sockets).toHaveLength(1)
    })

    it('is not waited for any more once somebody has stopped', async () => {
        Silent.opensAfter = 5000
        connect()
        await pass(3)
        other.disconnect()
        await pass(100)
        expect(result).toBe('not there')
        expect(sockets).toHaveLength(1)
        expect(sockets[0].readyState).toBe(3)
        expect(other.isConnected.value).toBe(false)
    })

    it('that was there before gets all the time the browser gives it, as before', async () => {
        Silent.opensAfter = 0
        connect()
        await pass(20)
        Silent.opensAfter = 30_000
        sockets[0].end()
        await pass(40)
        expect(sockets).toHaveLength(2)
        expect(callbacks.onReconnected).toHaveBeenCalledOnce()
        expect(other.isConnected.value).toBe(true)
    })
})
