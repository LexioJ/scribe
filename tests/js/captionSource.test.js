import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createCaptionSource } from '../../src/talk/captionSource.js'
import { createSpeakingTimes } from '../../src/talk/speakingTimes.js'

let seconds
let call
let sentences
let live
let source
let speaking

/** Let time pass: the clock of the transcript and all timers */
function pass(duration) {
    seconds += duration
    return vi.advanceTimersByTimeAsync(duration * 1000)
}

function fakeCall() {
    let onCaption = () => {}
    let onButton = () => {}
    return {
        session: 'me',
        isRunning: true,
        requestCaptions: vi.fn(async () => {}),
        releaseCaptions: vi.fn(async () => {}),
        setCaptionLanguage: vi.fn(async () => {}),
        ownSession() { return this.session },
        isActive() { return this.isRunning },
        onCaption(callback) { onCaption = callback; return () => { onCaption = () => {} } },
        onCaptionButton(callback) { onButton = callback; return () => { onButton = () => {} } },
        says: (session, text, isFinal = false, language = 'de') => onCaption({ session, text, isFinal, language }),
        pressButton: () => onButton(),
    }
}

beforeEach(async () => {
    vi.useFakeTimers()
    seconds = 10
    call = fakeCall()
    sentences = []
    live = []
    speaking = createSpeakingTimes()
    source = createCaptionSource({
        call, language: 'de', currentLanguage: '', now: () => seconds, speaking,
        onSentence: sentence => sentences.push(sentence), onLive: text => live.push(text),
    })
    await source.connect()
    source.begin()
})
afterEach(() => {
    source.stop()
    vi.useRealTimers()
})
const texts = () => sentences.map(({ session, text }) => `${session}: ${text}`)

describe('captions of Talk as a source', () => {
    it('count only from the moment everybody was told', async () => {
        const other = fakeCall()
        const heard = []
        const second = createCaptionSource({ call: other, language: 'de', currentLanguage: 'de', now: () => 0, onSentence: s => heard.push(s.text), onLive() {} })
        await second.connect()
        other.says('anna', 'Nur unter uns.', true)
        second.begin()
        other.says('anna', 'Guten Morgen.', true)
        second.stop()
        expect(heard).toEqual(['Guten Morgen.'])
    })

    it('are requested in the wanted language', () => {
        expect(call.setCaptionLanguage).toHaveBeenCalledWith('de')
        expect(call.requestCaptions).toHaveBeenCalledOnce()
    })

    it('leave the language alone if it is already right', async () => {
        const other = fakeCall()
        const second = createCaptionSource({ call: other, language: 'de', currentLanguage: 'de', now: () => 0, onSentence() {}, onLive() {} })
        await second.connect()
        second.stop()
        expect(other.setCaptionLanguage).not.toHaveBeenCalled()
    })

    it('show the growing text and hand over the finished one', async () => {
        call.says('anna', 'Guten')
        await pass(1)
        call.says('anna', 'Guten  Morgen')
        await pass(1)
        call.says('anna', 'Guten Morgen.', true)
        expect(live).toEqual([{ session: 'anna', text: 'Guten' }, { session: 'anna', text: 'Guten Morgen' }, { session: 'anna', text: '' }])
        // Text arrives 1.5 seconds after it was spoken
        expect(sentences).toEqual([{ session: 'anna', text: 'Guten Morgen.', start: 8.5, end: 10.5 }])
    })

    it('keep people apart who talk at the same time', async () => {
        call.says('anna', 'Ich glaube')
        call.says('ben', 'Nein')
        call.says('anna', 'Ich glaube das')
        call.says('ben', 'Nein.', true)
        call.says('anna', 'Ich glaube das nicht.', true)
        expect(texts()).toEqual(['ben: Nein.', 'anna: Ich glaube das nicht.'])
    })

    it('continue after a finished text that ends earlier than the last interim one', async () => {
        call.says('anna', 'Da sind wir uns einig. Die Frage ist')
        await pass(1)
        call.says('anna', 'Da sind wir uns einig.', true)
        await pass(0.3)
        call.says('anna', 'Die Frage ist wie')
        await pass(1)
        call.says('anna', 'Die Frage ist wie.', true)
        expect(texts()).toEqual(['anna: Da sind wir uns einig.', 'anna: Die Frage ist wie.'])
        expect(sentences[1].start).toBe(sentences[0].end)
    })

    it('take over the last text if the finished one never comes', async () => {
        call.says('anna', 'Bis Freitag')
        await pass(2.9)
        expect(sentences).toEqual([])
        await pass(0.2)
        expect(texts()).toEqual(['anna: Bis Freitag'])
        expect(live.at(-1)).toEqual({ session: 'anna', text: '' })
    })

    it('do not repeat such a text when the finished one comes late', async () => {
        call.says('anna', 'Wir machen das bis Freitag')
        await pass(3.1)
        call.says('anna', 'Wir machen das bis Freitag und dann')
        call.says('anna', 'Wir machen das bis Freitag und dann weiter.', true)
        expect(texts()).toEqual(['anna: Wir machen das bis Freitag', 'anna: und dann weiter.'])
        expect(live.at(-2)).toEqual({ session: 'anna', text: 'und dann' })
        await pass(5)
        call.says('anna', 'Etwas ganz anderes', true)
        expect(texts().at(-1)).toBe('anna: Etwas ganz anderes')
    })

    it('take the time from new words, not from repetitions during a pause', async () => {
        call.says('anna', 'Bis Freitag')
        await pass(3.1)
        for (let i = 0; i < 10; i++) {
            call.says('anna', 'Bis Freitag')
            await pass(1)
        }
        call.says('anna', 'Bis Freitag und dann weiter')
        call.says('anna', 'Bis Freitag und dann weiter.', true)
        expect(sentences[1]).toMatchObject({ text: 'und dann weiter.', start: 10 + 13.1 - 1.5 })
    })

    it('leave out the translation somebody ordered for themselves', () => {
        // Talk sends both; a translation is always final
        call.says('anna', 'Guten Morgen')
        call.says('anna', 'Guten Morgen.', true)
        call.says('anna', 'Good morning.', true, 'en')
        expect(texts()).toEqual(['anna: Guten Morgen.'])
    })

    it('follow when somebody changes the language of the conversation', () => {
        call.says('anna', 'Good', false, 'en')
        call.says('anna', 'Good morning.', true, 'en')
        expect(texts()).toEqual(['anna: Good morning.'])
    })

    it('ignore empty messages', () => {
        call.says('anna', ' ', true)
        call.says('anna', undefined)
        expect(sentences).toEqual([])
    })

    it('are requested again after somebody used the caption button of Talk', async () => {
        call.pressButton()
        expect(call.requestCaptions).toHaveBeenCalledTimes(2)
    })

    it('are requested again after Talk had to reconnect', async () => {
        call.session = 'me again'
        await pass(1.1)
        expect(call.requestCaptions).toHaveBeenCalledTimes(2)
        await pass(3)
        expect(call.requestCaptions).toHaveBeenCalledTimes(2)
    })

    it('tell whether a repetition was accepted', async () => {
        expect(await source.retry()).toBe(true)
        call.requestCaptions.mockRejectedValueOnce(new Error('500'))
        const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
        expect(await source.retry()).toBe(false)
        expect(log).toHaveBeenCalled()
        log.mockRestore()
    })
})

describe('the end', () => {
    it('waits for the last words', async () => {
        call.says('anna', 'Danke')
        const finished = source.finish()
        await pass(1)
        call.says('anna', 'Danke euch allen.', true)
        await pass(0.5)
        await finished
        expect(texts()).toEqual(['anna: Danke euch allen.'])
        expect(call.releaseCaptions).toHaveBeenCalledOnce()
    })

    it('waits for somebody of whom nothing has arrived yet, the server may be slow', async () => {
        speaking.start('anna', 10)
        call.says('anna', 'Dann bis Freitag.', true)
        await pass(3)
        speaking.stop('anna', 13)
        speaking.start('anna', 14)
        await pass(4)
        const finished = source.finish()
        await pass(4)
        call.says('anna', 'Danke')
        await pass(1)
        call.says('anna', 'Danke euch allen.', true)
        await pass(0.5)
        await finished
        expect(texts()).toEqual(['anna: Dann bis Freitag.', 'anna: Danke euch allen.'])
    })

    it.each([
        ['a few seconds at most if it was only a cough', () => speaking.start('anna', 9), 6.5],
        ['not at all for what never came a while ago', () => speaking.start('anna', -20), 0.3],
        ['not at all if everything has arrived', () => { speaking.start('anna', 9); call.says('anna', 'Danke.', true) }, 0.3],
    ])('waits %s', async (name, arrange, duration) => {
        arrange()
        let isOver = false
        source.finish().then(() => { isOver = true })
        await pass(duration / 2)
        expect(isOver).toBe(duration < 1)
        await pass(duration / 2)
        expect(isOver).toBe(true)
    })

    it('does not wait once the call is over', async () => {
        call.says('anna', 'Danke')
        call.isRunning = false
        await source.finish()
        expect(texts()).toEqual(['anna: Danke'])
        expect(call.releaseCaptions).not.toHaveBeenCalled()
    })

    it('switches the captions off in any case', async () => {
        source.stop()
        expect(call.releaseCaptions).toHaveBeenCalledOnce()
        source.stop()
        expect(call.releaseCaptions).toHaveBeenCalledOnce()
    })

    it('has nothing to switch off if Talk refused', async () => {
        const other = fakeCall()
        other.requestCaptions.mockRejectedValue(new Error('400'))
        const second = createCaptionSource({ call: other, language: 'de', currentLanguage: 'de', now: () => 0, onSentence() {}, onLive() {} })
        await expect(second.connect()).rejects.toThrow('400')
        second.stop()
        expect(other.releaseCaptions).not.toHaveBeenCalled()
    })

    it('is quiet afterwards', async () => {
        call.says('anna', 'Danke')
        source.stop()
        await pass(5)
        call.says('anna', 'Danke euch', true)
        expect(sentences).toEqual([])
    })
})
