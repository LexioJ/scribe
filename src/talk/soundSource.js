import { useBetterTranscription } from '../composables/useBetterTranscription.js'
import { useClientSideTranscription } from '../composables/useClientSideTranscription.js'
import { useWebSpeechAdapter } from '../composables/engines/WebSpeechAdapter.js'
import { useWhisperLiveKitAdapter } from '../composables/engines/WhisperLiveKitAdapter.js'
import { isBetterReady } from '../utils/betterChoice.js'
import { Provider } from '../utils/engineChoice.js'
import { warn } from '../utils/logger.js'
import { dropRepeatedStart } from '../utils/sections.js'
import { createServerText } from '../utils/serverText.js'
import { NoEngine } from '../utils/engineProblem.js'
import { isThere, prepareRecognizer, whenKnown } from '../utils/languagePack.js'
import { findModel } from '../utils/modelCache.js'
import { mapToBcp47 } from '../utils/webSpeech.js'
import { spread, spreadBefore } from '../utils/whisperWords.js'
import { mixSound } from './callSound.js'
import { assignWords, createSentences } from './sentences.js'

// Upper bound for the last results after the end (slow computers)
const FINISH_TIMEOUT_MS = 30_000
/**
 * A word of Chrome appears this long after it was spoken. Measured against Talk's
 * signals: names were right with 0 to 0.4 s, even 0.2 s apart; 0.5 s was too much.
 */
const WORD_DELAY_S = 0.3
// Whisper gets a new window every 7 seconds, and needs time for it
const WHISPER_WAIT_MS = 15_000
// Times of Whisper differ by less. Whoever says the same word twice says it later.
const AGAIN_S = 1
// The others end a text themselves, this is only a safety net
const WAIT_MS = 6000
const LOOK_MS = 250
/** Chrome corrects the last words of an utterance; those before are safe to write down */
const CHANGING_WORDS = 30

async function createDefaultEngine(provider, { language, track, wsUrl }) {
    // Names follow from the moment at which the text arrives, so nothing may be caught up later
    if (provider === Provider.WHISPERLIVEKIT) return useWhisperLiveKitAdapter(wsUrl, { catchesUp: false })
    if (provider === Provider.WEBSPEECH) return useWebSpeechAdapter({ language, track })
    return await isBetterReady(language) ? useBetterTranscription() : useClientSideTranscription()
}

const split = (text) => text.split(/\s+/).filter(Boolean)

/**
 * Times for a text that grows and carries none: each word gets the time at which
 * it appeared, less the delay of the recognizer.
 */
function createWordClock() {
    let times = []
    return {
        /** @returns {Array<{text: string, start: number, end: number}>} */
        read(words, at) {
            times.length = Math.min(times.length, words.length)
            times.push(...spreadBefore(words.slice(times.length), at, times.at(-1)?.end))
            return words.map((text, i) => ({ ...times[i], text }))
        },
        reset() { times = [] },
    }
}

/**
 * Recognizes the mixed sound of a call, for servers without captions in Talk.
 * The names come from Talk's speaking signals.
 *
 * @param {object} options
 * @param {string} options.provider
 * @param {ReturnType<import('./talkCall.js').openCall>} options.call
 * @param {string} options.language
 * @param {string} options.wsUrl
 * @param {ReturnType<import('../composables/useAudioCapture.js').useAudioCapture>} options.capture
 * @param {ReturnType<import('./speakingTimes.js').createSpeakingTimes>} options.speaking
 * @param {() => number} options.now seconds since the transcript began
 * @param {(sentence: {session: string|null, text: string, start: number, end: number}) => void} options.onSentence
 * @param {(live: {session: string|null, text: string}) => void} options.onLive
 * @param {(step: 'language-pack'|'language-pack-other') => void} options.onStep what somebody has to wait for. 'other': Whisper is
 *   ready, and skip() goes on with it
 * @param {() => boolean} options.canWait false while the transcript is running
 * @param {() => boolean} options.hasWhisper whether it comes next
 * @param {() => number[]} options.listTopics seconds at which a topic has begun
 */
export function createSoundSource({
    provider, call, language, wsUrl, capture, speaking, now, onSentence, onLive, onStep = () => {}, canWait = () => true, hasWhisper = () => true, listTopics = () => [],
    mix = mixSound, createEngine = createDefaultEngine,
}) {
    let engine = null
    let sound = null
    let guide = null
    let serverText = null
    let startedAt = 0 // Whisper in the browser counts from its first sound
    let isOver = false
    /** Seconds the server is behind. The others tell nothing about it. */
    const delay = () => engine?.transcriptionLag?.value ?? 0

    // Recognized but not written yet: complete words of an open sentence, and what may still change
    let waitingText = ''
    let changingText = ''
    const sentences = createSentences({
        mainSpeaker: speaking.main,
        listTopics,
        onSentence,
        onWaiting(text) {
            waitingText = text
            showLive()
        },
        waitMs: provider === Provider.TRANSFORMERS ? WHISPER_WAIT_MS : WAIT_MS,
    })

    let shownFor = null
    function showLive() {
        const at = now() - delay() - WORD_DELAY_S
        const session = speaking.main(at - 1, at)
        // One text for the whole call: it moves on to the next speaker
        if (session !== shownFor) onLive({ session: shownFor, text: '' })
        shownFor = session
        onLive({ session, text: [waitingText, changingText].filter(Boolean).join(' ') })
    }

    /** Whisper in the browser: a window at a time */
    function listenToWhisper() {
        let before = ''
        let heardUntil = 0
        return {
            onSegment({ text, start, end, words }) {
                // Without times, words from the overlap of two windows are in both, and the window behind has them once more
                const isAgain = !words || words[0]?.start < heardUntil - AGAIN_S
                const rest = split(isAgain ? dropRepeatedStart(before, text) : text)
                const timed = words ? words.slice(split(text).length - rest.length) : spread(rest, start, end)
                before = text
                heardUntil = words?.at(-1)?.end ?? end
                sentences.add(timed.map(word => ({ text: word.text, start: word.start + startedAt, end: word.end + startedAt })))
            },
        }
    }

    /**
     * Whisper is slow and makes up text for silence. Talk knows when somebody
     * speaks, so only let it listen then, and end its windows at pauses.
     */
    function guideWhisper() {
        let hasSpeech = false
        guide = setInterval(() => {
            if (speaking.speakers().length) hasSpeech = true
            else if (!hasSpeech) engine.skipSilence()
            else hasSpeech = !engine.endWindow()
        }, LOOK_MS)
    }

    /** WhisperLiveKit: everything said so far, many times a second */
    function listenToServer() {
        let written = null // the latest sentence
        const write = (sentence) => {
            written = sentence
            onSentence(sentence)
        }
        serverText = createServerText({
            now: () => Math.max(0, now() - delay()),
            delay,
            onText({ words }) {
                const [first, ...others] = words
                // A full stop often comes only with the next sentence
                if (first.isRest) write({ ...written, text: first.text, start: written.end })
                assignWords(first.isRest ? others : words, speaking.main, listTopics()).forEach(write)
            },
            onLive({ text }) {
                changingText = text
                showLive()
            },
        })
        return {
            // Talk knows better who is speaking than a server that tells voices apart
            onSegments: segments => serverText.read(segments.map(segment => ({ ...segment, speaker: 'A' }))),
            onBuffer: ({ text }) => serverText.preview(text),
            onReconnected: serverText.restart,
        }
    }

    // Chrome: the current utterance, corrected again and again until it is final
    const clock = createWordClock()
    let words = []
    let taken = 0 // handed over to `sentences`

    /** @param {number} changing words at the end that are not certain yet */
    function grow(text, changing) {
        words = clock.read(split(text), Math.max(0, now() - WORD_DELAY_S))
        const certain = Math.max(taken, words.length - changing)
        const added = words.slice(taken, certain)
        taken = certain
        changingText = words.slice(taken).map(word => word.text).join(' ')
        sentences.add(added)
    }

    const listenToBrowser = () => ({
        onBuffer: ({ text }) => grow(text, CHANGING_WORDS),
        onSegment({ text }) {
            grow(text, 0)
            settle()
        },
    })

    /** Nothing will change any more */
    function settle() {
        serverText?.finish()
        const rest = words.slice(taken)
        words = []
        taken = 0
        clock.reset()
        changingText = ''
        sentences.add(rest)
        sentences.flush()
    }

    let stopWaiting = () => {}
    const skip = () => stopWaiting('skipped')

    /** Loading the model can take a minute. No sound is touched yet. */
    async function connect() {
        if (provider === Provider.WEBSPEECH) {
            // It listens as soon as it is connected, so only see to it that it can
            const lookForWhisper = () => findModel().then(isThere)
            const hasOther = hasWhisper() && lookForWhisper()
            let isDone = false
            const knownOther = hasOther && whenKnown(lookForWhisper, hasOther, () => isDone || isOver)
            let isWaiting = false
            const problem = await prepareRecognizer(mapToBcp47(language), {
                onLoading() {
                    isWaiting = true
                    onStep('language-pack')
                    Promise.resolve(knownOther).then((is) => { if (is && isWaiting) onStep('language-pack-other') })
                },
                canWait: canWait(),
                hasOther,
                knownOther,
                until: new Promise((resolve) => { stopWaiting = resolve }),
            }).finally(() => { isDone = true })
            isWaiting = false
            if (problem) throw new NoEngine(problem)
            return
        }
        const created = await createEngine(provider, { language, wsUrl })
        checkNotOver()
        engine = created
        await engine.connect({ language, ...(provider === Provider.WHISPERLIVEKIT ? listenToServer() : listenToWhisper()) })
    }

    /** Stopped while something was loading: it must not listen any more */
    function checkNotOver() {
        if (!isOver) return
        letGo()
        throw new Error('Stopped in the meantime')
    }

    /** From now on the sound of the call counts */
    async function begin() {
        checkNotOver()
        sound = mix(call.getTracks)
        if (provider === Provider.WEBSPEECH) {
            engine = await createEngine(provider, { language, track: sound.stream.getAudioTracks()[0] })
            await engine.connect(listenToBrowser())
            checkNotOver()
            return
        }
        startedAt = now()
        checkNotOver()
        const format = provider === Provider.WHISPERLIVEKIT ? 'whisperlivekit' : 'transformers'
        await capture.startCapture('stream', engine.sendAudio, 'transcribe', format, sound.stream)
        if (provider === Provider.TRANSFORMERS) guideWhisper()
    }

    function letGo() {
        clearInterval(guide)
        serverText?.clear()
        serverText = null
        sentences.clear()
        if (capture.isRecording.value) capture.stopCapture()
        engine?.disconnect()
        sound?.stop()
        engine = null
        sound = null
    }

    function stop() {
        isOver = true
        stopWaiting('cancelled')
        letGo()
    }

    /** @returns {Promise<boolean>} false if it does not start again */
    async function retry() {
        engine?.writeHeld?.()
        settle()
        letGo()
        try {
            await connect()
            await begin()
            return true
        } catch (err) {
            warn('Speech recognition did not start again', err)
            return false
        }
    }

    async function finish() {
        clearInterval(guide)
        // Ends the sound, so the engine knows that nothing more will come
        if (capture.isRecording.value) capture.stopCapture()
        if (provider === Provider.TRANSFORMERS) engine?.skipSilence(0)
        let timer
        const timeout = new Promise(resolve => { timer = setTimeout(resolve, FINISH_TIMEOUT_MS) })
        await Promise.race([engine?.finish(), timeout]).catch(err => warn('The last words may be missing', err))
        clearTimeout(timer)
        engine?.writeHeld?.()
        settle()
        stop()
    }

    return { connect, begin, retry, finish, stop, skip, delay }
}
