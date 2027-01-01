import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

const speech = vi.hoisted(() => ({ status: 'available', install: null, model: 'missing' }))
vi.mock('../../src/utils/modelCache.js', () => ({ findModel: async () => speech.model }))
vi.mock('../../src/utils/webSpeech.js', () => ({ hearsTracks: () => true,
    checkWebSpeechAvailability: async () => speech.status,
    installWebSpeechLanguage: (...args) => speech.install(...args),
    mapToBcp47: language => `${language}-DE`,
}))

import { createSoundSource } from '../../src/talk/soundSource.js'
import { createSpeakingTimes } from '../../src/talk/speakingTimes.js'
import { forgetPacks } from '../../src/utils/languagePack.js'

let seconds
let sentences
let live
let speaking
let engine
let capture
let sound
const pass = (duration) => { seconds += duration; return vi.advanceTimersByTimeAsync(duration * 1000) }
const texts = () => sentences.map(({ session, text }) => `${session}: ${text}`)

async function open(provider, options = {}) {
    engine = {
        connect: vi.fn(async (callbacks) => { engine.callbacks = callbacks }),
        finish: vi.fn(async () => engine.lastWords?.()),
        disconnect: vi.fn(),
        sendAudio: vi.fn(),
        transcriptionLag: { value: 0 },
        endWindow: vi.fn(() => true),
        skipSilence: vi.fn(),
    }
    capture = { isRecording: { value: false }, startCapture: vi.fn(async () => { capture.isRecording.value = true }), stopCapture: vi.fn(() => { capture.isRecording.value = false }) }
    sound = { stream: { getAudioTracks: () => ['track'] }, stop: vi.fn() }
    const createEngine = vi.fn(() => engine)
    const source = createSoundSource({
        provider, call: { getTracks: () => [] }, language: 'de', wsUrl: 'ws://host/asr', capture, speaking,
        now: () => seconds, onSentence: s => sentences.push(s), onLive: l => live.push(l),
        mix: () => sound, createEngine, ...options,
    })
    options.onSource?.(source)
    await source.connect()
    expect(capture.startCapture).not.toHaveBeenCalled() // No sound before everybody was told
    await source.begin()
    return Object.assign(source, { createEngine })
}

beforeEach(() => {
    vi.useFakeTimers()
    seconds = 100
    sentences = []
    live = []
    speaking = createSpeakingTimes()
})
afterEach(() => vi.useRealTimers())

describe('Whisper in the browser', () => {
    it('gets the sound of the call and gives sentences their speaker', async () => {
        await open('transformers')
        expect(capture.startCapture).toHaveBeenCalledWith('stream', engine.sendAudio, 'transcribe', 'transformers', sound.stream)
        speaking.start('anna', 100)
        speaking.stop('anna', 105.5)
        speaking.start('ben', 104)
        engine.callbacks.onSegment({ text: 'Wer macht das? Ich mache das.', start: 0, end: 8, words: [
            { text: 'Wer', start: 1, end: 1.5 }, { text: 'macht', start: 1.5, end: 2 }, { text: 'das?', start: 2, end: 3 },
            { text: 'Ich', start: 5, end: 5.5 }, { text: 'mache', start: 5.5, end: 6 }, { text: 'das.', start: 6, end: 7 },
        ] })
        expect(sentences).toEqual([
            { session: 'anna', text: 'Wer macht das?', start: 101, end: 103 },
            { session: 'ben', text: 'Ich mache das.', start: 105, end: 107 },
        ])
    })

    it('estimates the times if Whisper has none', async () => {
        await open('transformers')
        speaking.start('anna', 100)
        engine.callbacks.onSegment({ text: 'Das ist gut.', start: 0, end: 6, words: null })
        expect(sentences).toEqual([{ session: 'anna', text: 'Das ist gut.', start: 100, end: 106 }])
    })

    it('waits for the next window before it writes half a sentence', async () => {
        await open('transformers')
        speaking.start('anna', 100)
        engine.callbacks.onSegment({ text: 'Wir machen das', start: 0, end: 7, words: null })
        await pass(9)
        expect(sentences).toEqual([])
        engine.callbacks.onSegment({ text: 'bis Freitag.', start: 7, end: 14, words: null })
        expect(texts()).toEqual(['anna: Wir machen das bis Freitag.'])
    })
})

describe('Whisper only listens while somebody speaks', () => {
    it('skips silence and recognizes at a pause', async () => {
        const source = await open('transformers')
        await pass(1)
        expect(engine.skipSilence).toHaveBeenCalled()
        engine.skipSilence.mockClear()
        speaking.start('anna', 101)
        await pass(3)
        expect(engine.endWindow).not.toHaveBeenCalled()
        speaking.stop('anna', 104)
        await pass(1)
        expect(engine.endWindow).toHaveBeenCalledOnce()
        expect(engine.skipSilence).toHaveBeenCalled()
        source.stop()
        engine.skipSilence.mockClear()
        await pass(2)
        expect(engine.skipSilence).not.toHaveBeenCalled()
    })

    it('tries again as long as the recognizer is busy', async () => {
        await open('transformers')
        speaking.start('anna', 100)
        await pass(1)
        engine.endWindow.mockReturnValue(false)
        engine.skipSilence.mockClear()
        speaking.stop('anna', 101)
        await pass(1)
        expect(engine.endWindow.mock.calls.length).toBeGreaterThan(1)
        expect(engine.skipSilence).not.toHaveBeenCalled()
    })

    it('does not make up text from the silence at the end', async () => {
        const source = await open('transformers')
        await pass(1)
        await source.finish()
        expect(engine.skipSilence).toHaveBeenLastCalledWith(0)
    })

    it('does not write words twice that Whisper heard in two windows', async () => {
        await open('transformers')
        speaking.start('anna', 100)
        engine.callbacks.onSegment({ text: 'Das Budget für das nächste Jahr.', start: 0, end: 12, words: null })
        engine.callbacks.onSegment({ text: 'das nächste Jahr. Und danach?', start: 12, end: 19, words: null })
        expect(texts()).toEqual(['anna: Das Budget für das nächste Jahr.', 'anna: Und danach?'])
    })
})

describe('WhisperLiveKit', () => {
    const line = (text) => ({ type: 'segment', text, start: 0, end: 0, speaker: 'A' })
    const silence = { type: 'silence', start: 11, end: 12 }
    /** The server sends its whole text every time, and says how far it is behind */
    async function receive(at, lag, ...lines) {
        await pass(at - (seconds - 100))
        engine.transcriptionLag.value = lag
        engine.callbacks.onSegments(lines)
    }

    it('after a window without times, the next one has its end once more, now with times', async () => {
        await open('transformers')
        const said = (text, from) => text.split(' ').map((word, i) => ({ text: word, start: from + i * 0.4, end: from + i * 0.4 + 0.3 }))
        engine.callbacks.onSegment({ text: 'Das Budget für das nächste Jahr.', start: 0, end: 12, words: null })
        engine.callbacks.onSegment({ text: 'das nächste Jahr. Und danach?', start: 12, end: 19, words: said('das nächste Jahr. Und danach?', 9) })
        // Said twice, one after the other: that is no repetition of the window
        engine.callbacks.onSegment({ text: 'Und danach? Ferien.', start: 19, end: 26, words: said('Und danach? Ferien.', 19.5) })
        expect(sentences.map(({ text }) => text).join(' ')).toBe('Das Budget für das nächste Jahr. Und danach? Und danach? Ferien.')
    })

    it('shows the words that may still change once, also when somebody else goes on speaking', async () => {
        await open('whisperlivekit')
        speaking.start('anna', 99)
        engine.callbacks.onBuffer({ text: 'Ich über' })
        speaking.leave('anna', 100)
        speaking.start('ben', 100)
        await pass(3)
        engine.callbacks.onBuffer({ text: 'Ich übernehme das' })
        const onScreen = new Map(live.map(({ session, text }) => [session, text]))
        expect([...onScreen].filter(([, text]) => text)).toEqual([['ben', 'Ich übernehme das']])
    })

    it('delivers words bit by bit, as recorded with version 0.2.17', async () => {
        const source = await open('whisperlivekit')
        expect(source.createEngine).toHaveBeenCalledWith('whisperlivekit', { language: 'de', wsUrl: 'ws://host/asr' })
        speaking.start('anna', 100.2)
        await receive(2.0, 0.3, line(' Guten Morgen'))
        await receive(4.0, 0.7, line(' Guten Morgen zusammen. Wir beginnen heute'))
        await receive(4.6, 0.6, line(' Guten Morgen zusammen. Wir beginnen heute mit dem Bud'))
        speaking.stop('anna', 106.4)
        await receive(6.3, 1.3, line(' Guten Morgen zusammen. Wir beginnen heute mit dem Budget'), silence)
        speaking.start('ben', 106.2)
        await receive(7.3, 0.9, line(' Guten Morgen zusammen. Wir beginnen heute mit dem Budget. Ich'))
        await receive(8.6, 1.0, line(' Guten Morgen zusammen. Wir beginnen heute mit dem Budget. Ich übernehme die Abst'))
        await receive(8.9, 1.1, line(' Guten Morgen zusammen. Wir beginnen heute mit dem Budget. Ich übernehme die Abstimmung'))
        expect(texts()).toEqual(['anna: Guten Morgen zusammen.', 'anna: Wir beginnen heute mit dem Budget.'])
        await pass(3.1)
        expect(texts().at(-1)).toBe('ben: Ich übernehme die Abstimmung')
        // Nothing twice when it goes on, and the full stop that comes late is not lost
        await receive(13, 1.0, line(' Guten Morgen zusammen. Wir beginnen heute mit dem Budget. Ich übernehme die Abstimmung. Danke.'), line(' Gern'))
        await pass(3.1)
        expect(texts().slice(3)).toEqual(['ben: .', 'ben: Danke.', 'ben: Gern'])
        expect(sentences[3].start).toBe(sentences[2].end)
    })

    it('names whoever was speaking then, if the server is behind: a task would go to the wrong person', async () => {
        const source = await open('whisperlivekit')
        speaking.start('anna', 100)
        speaking.stop('anna', 104)
        speaking.start('ben', 104.5)
        await receive(7, 4, line(' Ich bestelle die'))
        expect(live.at(-1)).toEqual({ session: 'anna', text: 'Ich bestelle die' })
        expect(source.delay()).toBe(4)
        await receive(7.8, 4, line(' Ich bestelle die Tische.'))
        await receive(11, 4, line(' Ich bestelle die Tische. Ja'))
        expect(live.at(-1)).toEqual({ session: 'ben', text: 'Ja' })
        expect(texts()).toEqual(['anna: Ich bestelle die Tische.'])
    })

    it('writes the last sentence although the server repeats itself several times a second', async () => {
        await open('whisperlivekit')
        speaking.start('anna', 99)
        for (let i = 0; i < 40; i++) {
            engine.callbacks.onSegments([line('Wir beginnen heute mit dem Budget'), silence])
            await pass(0.1)
        }
        expect(texts()).toEqual(['anna: Wir beginnen heute mit dem Budget'])
    })

    it('shows what is not written yet', async () => {
        await open('whisperlivekit')
        speaking.start('anna', 99)
        await receive(3, 0.5, line('Guten Morgen. Wir begin'))
        expect(live.at(-1)).toEqual({ session: 'anna', text: 'Wir begin' })
        engine.callbacks.onBuffer({ text: 'nen heute' })
        expect(live.at(-1).text).toBe('Wir begin nen heute')
        await pass(3.1)
        expect(live.at(-1).text).toBe('nen heute')
        engine.callbacks.onBuffer({ text: '' })
        expect(live.at(-1).text).toBe('')
    })

    it('neither loses nor repeats words if the server cuts the same text differently later', async () => {
        await open('whisperlivekit')
        speaking.start('anna', 99)
        await receive(3, 0.5, line(' Das kostet 3.500 Euro. Und'))
        expect(texts()).toEqual(['anna: Das kostet 3.500 Euro.'])
        await receive(5, 0.5, line(' Das kostet 3.'), line('500 Euro. Und zwar heute. Gut'))
        await receive(6, 0.5, line(' Das kostet 3.500 Euro. Und zwar heute. Gut so.'))
        await pass(3.1)
        expect(texts()).toEqual(['anna: Das kostet 3.500 Euro.', 'anna: Und zwar heute.', 'anna: Gut so.'])
    })

    it('goes on if the server forgets its oldest text, as 0.2.20 does after five minutes', async () => {
        await open('whisperlivekit')
        speaking.start('anna', 99)
        await receive(3, 0.5, line(' Guten Morgen. Wir beginnen. Zuerst'))
        await receive(5, 0.5, line(' Wir beginnen. Zuerst das Budget. Dann'))
        await receive(7, 0.5, line(' Zuerst das Budget. Dann die Räume. Gut'))
        expect(sentences.map(({ text }) => text).join(' ')).toBe('Guten Morgen. Wir beginnen. Zuerst das Budget. Dann die Räume.')
    })

    it('does not tear words apart if the server is slow', async () => {
        await open('whisperlivekit')
        speaking.start('anna', 99)
        await receive(12, 7, line(' Ich übernehme die Abst'))
        await receive(17, 7, line(' Ich übernehme die Abstimmung. Gut'))
        expect(texts()).toEqual(['anna: Ich übernehme die Abstimmung.'])
    })

    it('starts counting again after the connection was lost', async () => {
        await open('whisperlivekit')
        speaking.start('anna', 99)
        await receive(3, 0.5, line('Guten Morgen zusammen. Wir'))
        engine.callbacks.onReconnected()
        await receive(9, 0.5, line('Neuer Anfang. Und'))
        expect(texts()).toEqual(['anna: Guten Morgen zusammen.', 'anna: Wir', 'anna: Neuer Anfang.'])
    })
})

describe('speech recognition of the browser', () => {
    // Chrome loads its pack without a question
    beforeEach(() => Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { brands: [{ brand: 'Google Chrome', version: '159' }] } }))
    afterEach(() => { speech.status = 'available'; speech.model = 'missing'; forgetPacks(); delete navigator.userAgentData })

    it('loads its language pack first', async () => {
        speech.status = 'downloadable'
        speech.install = vi.fn(async () => { speech.status = 'available' })
        await open('webspeech')
        expect(speech.install).toHaveBeenCalledWith('de-DE', expect.any(Number))
    })

    it('gives way to another source without the language', async () => {
        speech.status = 'downloadable'
        speech.install = async () => false
        await expect(open('webspeech')).rejects.toMatchObject({ problem: 'no-pack' })
    })

    it('waits for no language pack while the transcript is running, but the browser loads it', async () => {
        speech.status = 'downloadable'
        speech.install = vi.fn(() => new Promise(() => {}))
        await expect(open('webspeech', { canWait: () => false })).rejects.toMatchObject({ problem: 'pack-late' })
        expect(speech.install).toHaveBeenCalledOnce()
    })

    it('offers Whisper meanwhile if it is ready and comes next', async () => {
        Object.assign(speech, { status: 'downloadable', model: 'ready', install: () => new Promise(() => {}) })
        const steps = []
        let source
        const opening = open('webspeech', { onStep: step => steps.push(step), onSource: is => { source = is } }).catch(err => err.problem)
        await pass(0.1)
        expect(steps).toEqual(['language-pack', 'language-pack-other'])
        source.skip()
        expect(await opening).toBe('pack-late')
        steps.length = 0
        open('webspeech', { onStep: step => steps.push(step), hasWhisper: () => false, onSource: is => { source = is } }).catch(() => {})
        await pass(0.1)
        expect(steps).toEqual(['language-pack'])
        source.stop()
    })

    it('does not wait for a browser that asks somebody first, if Whisper is ready', async () => {
        delete navigator.userAgentData
        Object.assign(speech, { status: 'downloadable', model: 'ready', install: vi.fn(() => new Promise(() => {})) })
        const steps = []
        await expect(open('webspeech', { onStep: step => steps.push(step) })).rejects.toMatchObject({ problem: 'pack-late' })
        expect([steps, speech.install.mock.calls.length]).toEqual([[], 1])
    })

    it('… also if the server says only later that Whisper is there', async () => {
        delete navigator.userAgentData
        Object.assign(speech, { status: 'downloadable', model: 'unknown', install: () => new Promise(() => {}) })
        const steps = []
        let problem = null
        open('webspeech', { onStep: step => steps.push(step) }).catch((err) => { problem = err.problem })
        await pass(8)
        expect([steps, problem]).toEqual([['language-pack'], null])
        speech.model = 'ready'
        await pass(8)
        expect(problem).toBe('pack-late')
    })

    it('listens to the call and needs no capture', async () => {
        const source = await open('webspeech')
        expect(source.createEngine).toHaveBeenCalledWith('webspeech', { language: 'de', track: 'track' })
        expect(engine.connect).toHaveBeenCalledOnce()
        expect(capture.startCapture).not.toHaveBeenCalled()
    })

    it('finds the change of speaker in one long utterance', async () => {
        // Recorded in a call: Ben starts 0.2 s after Anna. Seconds, and who starts or stops or what Chrome has heard so far
        await open('webspeech')
        const first = 'guten Morgen zusammen wir beginnen heute mit dem Budget für das nächste Jahr'
        for (const [at, what, isSpeaking] of [
            [3.5, 'anna', true], [3.7, 'guten'], [4.3, 'guten Morgen zusammen'], [5.6, 'guten Morgen zusammen wir beginnen heute'],
            [6.7, 'guten Morgen zusammen wir beginnen heute mit dem Budget für'], [7.2, 'guten Morgen zusammen wir beginnen heute mit dem Budget für das nächste'],
            [7.5, 'ben', true], [7.6, first], [8.2, `${first} ich`], [8.3, first], [8.5, `${first} ich übernehme`], [8.8, `${first} ich übernehme die`],
            [8.9, 'anna', false], [9.5, `${first} ich übernehme die Abstimmung mit`], [9.7, `${first} ich übernehme die Abstimmung mit der`],
            [11.3, `${first} ich übernehme die Abstimmung mit der personalabteilung bis`], [11.4, `${first} ich übernehme die Abstimmung mit der personalabteilung bis Freitag`],
        ]) {
            await pass(at - (seconds - 100))
            if (isSpeaking === true) speaking.start(what, seconds)
            else if (isSpeaking === false) speaking.stop(what, seconds)
            else engine.callbacks.onBuffer({ text: what })
        }
        expect(sentences).toEqual([])
        expect(live.at(-1).text).toBe(`${first} ich übernehme die Abstimmung mit der personalabteilung bis Freitag`)
        engine.callbacks.onSegment({ text: `${first} ich übernehme die Abstimmung mit der personalabteilung bis Freitag` })
        expect(texts()).toEqual([`anna: ${first}`, 'ben: ich übernehme die Abstimmung mit der personalabteilung bis Freitag'])
        expect(live.at(-1).text).toBe('')
    })

    it('writes down a speech without pauses before it ends', async () => {
        await open('webspeech')
        speaking.start('anna', 100)
        const speech = Array.from({ length: 100 }, (_, i) => `wort${i}`)
        for (let count = 10; count <= 100; count += 10) {
            await pass(4)
            engine.callbacks.onBuffer({ text: speech.slice(0, count).join(' ') })
        }
        expect(sentences.length).toBeGreaterThan(0)
        engine.callbacks.onSegment({ text: speech.join(' ') })
        expect(sentences.map(({ text }) => text).join(' ')).toBe(speech.join(' '))
    })
})

it('does not listen any more if it was stopped while it started again', async () => {
    const source = await open('whisperlivekit')
    let connected
    engine.connect.mockImplementationOnce(() => new Promise(resolve => { connected = resolve }))
    capture.startCapture.mockClear()
    const retried = source.retry()
    await pass(1)
    source.stop()
    connected()
    expect(await retried).toBe(false)
    expect(capture.startCapture).not.toHaveBeenCalled()
    expect(engine.disconnect).toHaveBeenCalled()
})

it('is quiet after it was stopped', async () => {
    const source = await open('transformers')
    speaking.start('anna', 99)
    engine.callbacks.onSegment({ text: 'Ein halber', start: 0, end: 2, words: null })
    source.stop()
    await pass(20)
    expect(sentences).toEqual([])
})

it('tells if it could not start again', async () => {
    const source = await open('whisperlivekit')
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    engine.connect.mockRejectedValueOnce(new Error('gone'))
    expect(await source.retry()).toBe(false)
    expect(log).toHaveBeenCalled()
    log.mockRestore()
})

describe('the end', () => {
    it('collects the last words before everything is closed', async () => {
        const source = await open('transformers')
        speaking.start('anna', 100)
        engine.lastWords = () => engine.callbacks.onSegment({ text: 'Bis dann', start: 0, end: 2, words: null })
        await source.finish()
        expect(texts()).toEqual(['anna: Bis dann'])
        expect(capture.stopCapture).toHaveBeenCalledBefore(engine.finish)
        expect(engine.disconnect).toHaveBeenCalled()
        expect(sound.stop).toHaveBeenCalled()
    })

    it('includes the word that could still have grown', async () => {
        const source = await open('whisperlivekit')
        speaking.start('anna', 98)
        engine.lastWords = () => engine.callbacks.onSegments([{ type: 'segment', text: 'Bis nächsten Freitag' }])
        await source.finish()
        expect(texts()).toEqual(['anna: Bis nächsten Freitag'])
    })

    it('Whisper: what it holds back is written if it is too slow at the end, or is started anew', async () => {
        for (const end of ['finish', 'retry']) {
            sentences = []
            const source = await open('transformers')
            const { callbacks } = engine
            engine.writeHeld = vi.fn(() => callbacks.onSegment({ text: '900 Euro.', start: 1, end: 2, words: [{ text: '900', start: 1, end: 1.5 }, { text: 'Euro.', start: 1.5, end: 2 }] }))
            if (end === 'finish') engine.finish = () => new Promise(() => {})
            const done = source[end]()
            await pass(31)
            await done
            expect(sentences.map(({ text }) => text), end).toEqual(['900 Euro.'])
        }
    })

    it('does not wait forever for an engine that hangs', async () => {
        const source = await open('transformers')
        engine.finish = () => new Promise(() => {})
        const finished = source.finish()
        await pass(31)
        await finished
        expect(engine.disconnect).toHaveBeenCalled()
    })

    it('can start again after it got stuck', async () => {
        const source = await open('whisperlivekit')
        speaking.start('anna', 100)
        engine.callbacks.onSegments([{ type: 'segment', text: 'Eins zwei drei. Vier' }])
        await pass(20)
        expect(await source.retry()).toBe(true)
        expect(engine.connect).toHaveBeenCalledTimes(2)
        engine.callbacks.onSegments([{ type: 'segment', text: 'Fünf. Sechs' }])
        expect(texts()).toEqual(['anna: Eins zwei drei.', 'anna: Vier', 'anna: Fünf.'])
    })
})
