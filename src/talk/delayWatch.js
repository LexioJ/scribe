/** Finished text comes two to six seconds after the voice */
const LATE_S = 10
/** So many of the latest texts tell how it is now. The slower everything is, the longer that takes. */
const RECENT_TEXTS = 8
/** So many seconds of speech without any text at all. With captions, the first words come after one or two. */
const PATIENCE_S = 8
/** Letters per second of speech, and so few that it cannot be the person who is slow */
const USUAL = 12
const TOO_SLOW = 4

/**
 * Notices when the text comes much later than the voice, because the server for the captions has too much to do.
 * What has not arrived when the call ends is lost: in a test, a busy computer fell three minutes behind within seven.
 *
 * Messages carry no time. But there are two signs:
 * - Text of somebody who has been quiet for a while. Whoever has spoken again meanwhile seems to be in time.
 * - A short sentence that takes very long to arrive.
 *
 * A signal may get lost, and somebody may stop in the middle of a sentence. So two people have to agree, or the
 * second sign has to come three times. As long as nothing arrives at all, there is no doubt.
 *
 * @param {object} options
 * @param {number} options.patience how many seconds of speech this source may need for its first words
 */
export function createDelayWatch({ patience = PATIENCE_S } = {}) {
    let texts = [] // the latest: { who, isLate, isSlow }; isLate is null if nobody knows
    let unheard = 0 // seconds of speech since any text arrived
    let measured = 0 // how far the last text was behind, if the source knows

    const note = (text) => { texts = [...texts, text].slice(-RECENT_TEXTS) }

    return {
        /** Call this once a second as long as somebody is speaking */
        wait() {
            unheard++
        },
        /** Some text has arrived, maybe unfinished */
        arrive() {
            if (unheard >= patience) note({ who: null, isLate: true, isSlow: false })
            unheard = 0
        },
        /**
         * A finished text has arrived.
         *
         * @param {string} who has said it
         * @param {object} options
         * @param {number|null} options.quietFor how long they have said nothing, see createSpeakingTimes()
         * @param {number} options.from when its first words arrived …
         * @param {number} options.to … and its last ones
         * @param {string} options.text
         */
        heard(who, { quietFor, from, to, text }) {
            const took = to - from
            const isSlow = text.length < TOO_SLOW * took && took - text.length / USUAL >= LATE_S
            const isLate = isSlow || quietFor >= LATE_S || (quietFor > 0 ? false : null)
            note({ who, isLate, isSlow })
        },
        /** The other sources know when it was said. @param {number} seconds since then */
        measure(seconds) {
            measured = seconds
        },
        /** Silence changes nothing: what is missing stays missing. */
        isLate() {
            if (unheard >= patience || measured >= patience + LATE_S) return true
            const latest = new Map(texts.filter(({ isLate }) => isLate !== null).map(({ who, isLate }) => [who, isLate]))
            return [...latest.values()].filter(Boolean).length > 1 || texts.filter(({ isSlow }) => isSlow).length > 2
        },
    }
}
