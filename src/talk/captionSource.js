import { warn } from '../utils/logger.js'
import { dropWrittenStart } from '../utils/sections.js'

// Measured with live_transcription 3.0.0, on Talk 25
const DELAY_S = 1.5
/** Without a change for this long, the finished text will not come any more */
const SETTLED_MS = 3000
/** The server may be slower at the end. Text for what was said this long before does not come any more. */
const LATE_MS = 6000
const LATE_S = 12
const POLL_MS = 200

/**
 * The captions of Talk as a source of text. Talk names the speaker of every
 * sentence, but some things have to be put right:
 *
 * - The finished text sometimes never comes, or comes late.
 * - It can be shorter than the last interim text. The rest then starts a new one.
 * - Messages carry no time.
 *
 * @param {object} options
 * @param {ReturnType<import('./talkCall.js').openCall>} options.call
 * @param {string} options.language
 * @param {string} options.currentLanguage of the captions in this conversation, '' if Talk guesses
 * @param {() => number} options.now seconds since the transcript began
 * @param {ReturnType<import('./speakingTimes.js').createSpeakingTimes>} options.speaking
 * @param {(sentence: {session: string, text: string, start: number, end: number}) => void} options.onSentence
 * @param {(live: {session: string, text: string}) => void} options.onLive
 */
export function createCaptionSource({ call, language, currentLanguage, now, speaking, onSentence, onLive }) {
    const utterances = new Map() // session → { text, written, start, timer }
    const heardAt = new Map() // session → when its latest text arrived
    const spokenLanguages = new Set([language])
    let stops = []
    let requestedBy = null
    let isRequested = false

    const spokenAt = () => Math.max(0, now() - DELAY_S)

    async function request() {
        requestedBy = call.ownSession()
        await call.requestCaptions()
        isRequested = true
    }

    /** Otherwise the caption app goes on working for nobody until the call ends */
    async function release() {
        if (!isRequested || !call.isActive()) return
        isRequested = false
        await call.releaseCaptions().catch(err => warn('Could not switch off the captions', err))
    }

    /** @returns {Promise<boolean>} false if Talk refuses */
    async function retry() {
        try {
            await request()
            return true
        } catch (err) {
            warn('Captions were refused', err)
            return false
        }
    }

    /** The caption app needs a moment to join the call, so ask before anything else */
    async function connect() {
        if (language !== currentLanguage) await call.setCaptionLanguage(language)
        await request()
    }

    /** From now on the text counts */
    function begin() {
        const timer = setInterval(() => {
            // Talk reconnected and is somebody else for the server now
            if (call.ownSession() !== requestedBy) retry()
        }, 1000)
        stops = [
            call.onCaption(receive),
            // The button also ends the captions for Scribe
            call.onCaptionButton(retry),
            () => clearInterval(timer),
        ]
    }

    function receive({ session, text, isFinal, language: spoken }) {
        // Those who read a translation get it in addition, always as finished text
        if (!isFinal) spokenLanguages.add(spoken)
        else if (!spokenLanguages.has(spoken)) return

        const words = (text ?? '').replace(/\s+/g, ' ').trim()
        if (!words) return
        heardAt.set(session, now())
        const utterance = utterances.get(session) ?? { text: '', written: '', start: null }
        utterances.set(session, utterance)
        clearTimeout(utterance.timer)
        const added = utterance.written ? dropWrittenStart(utterance.written, words) : words
        if (added === null) utterance.written = ''
        const isLonger = utterance.text.length > (added ?? words).length + 1
        utterance.text = added ?? words
        if (utterance.text) utterance.start ??= spokenAt()

        if (isFinal) {
            utterance.written = ''
            handOver(session, isLonger)
        } else {
            onLive({ session, text: utterance.text })
            utterance.timer = setTimeout(() => {
                const { written, text: settled } = utterance
                handOver(session)
                utterance.written = `${written} ${settled}`.trim()
            }, SETTLED_MS)
        }
    }

    function handOver(session, hasRest = false) {
        const utterance = utterances.get(session)
        const { text, start: from } = utterance
        const end = Math.max(from, spokenAt())
        Object.assign(utterance, { text: '', start: hasRest ? end : null })
        onLive({ session, text: '' })
        if (text) onSentence({ session, text, start: from, end })
    }

    const open = () => [...utterances].filter(([, { text }]) => text)

    /** Wait for the last words, they come a little later */
    async function finish() {
        // Talk says that somebody has begun to speak, but no text has come since then
        const latest = speaking.beganAfter(now() - LATE_S)
        const isMissing = () => latest.some(([session, from]) => !(heardAt.get(session) > from))
        let arrived = 0 // from here on nothing was missing
        for (let waited = 0; call.isActive(); waited += POLL_MS) {
            if (isMissing() && waited < LATE_MS) arrived = waited
            else if (!open().length || waited - arrived >= SETTLED_MS) break
            await new Promise(resolve => setTimeout(resolve, POLL_MS))
        }
        open().forEach(([session]) => handOver(session))
        await release()
        stop()
    }

    function stop() {
        stops.forEach(end => end())
        stops = []
        utterances.forEach(({ timer }) => clearTimeout(timer))
        utterances.clear()
        release()
    }

    return { connect, begin, retry, finish, stop }
}
