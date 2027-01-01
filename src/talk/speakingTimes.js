// Measured on Talk 25: the start is right within 0.3 s, the end is reported late
const LATE_END_S = 1.5
const KEEP_S = 300
// Talk repeats its signal after every short pause. Measured: with 5 s, three quarters of real speech count.
const FRESH_S = 5

/**
 * Who spoke when, as signalled by Talk. This only serves to find the name for a
 * sentence: it stays in memory, for the last few minutes.
 *
 * All times are seconds since the transcript began.
 */
export function createSpeakingTimes() {
    let spans = [] // { who, from, to, signalled }, `to` is null while the person speaks

    const current = (who) => spans.find(span => span.who === who && span.to === null)

    /** Somebody left the call; there is no late signal to correct */
    function leave(who, at) {
        const span = current(who)
        if (span) span.to = Math.max(span.from, at)
    }

    return {
        start(who, at) {
            const span = current(who)
            if (span) {
                span.signalled = at
                return
            }
            spans = spans.filter(({ to }) => to === null || at - to < KEEP_S)
            spans.push({ who, from: at, to: null, signalled: at })
        },

        stop: (who, at) => leave(who, at - LATE_END_S),
        leave,

        /** The transcript begins: forget the past, but not who is speaking right now */
        startOver(at) {
            spans = spans.filter(({ to }) => to === null).map(({ who }) => ({ who, from: at, to: null, signalled: -Infinity }))
        },

        /** For how many seconds somebody has said nothing: 0 while they speak, null if nobody knows */
        quietFor(who, at) {
            const own = spans.filter(span => span.who === who)
            if (!own.length) return null
            return own.some(({ to }) => to === null) ? 0 : at - Math.max(...own.map(({ to }) => to))
        },

        /** Everybody who is speaking right now */
        speakers: () => spans.filter(({ to }) => to === null).map(({ who }) => who),

        /**
         * Is this really speech? A microphone in a noisy room counts as speaking all the time,
         * but Talk says so only once.
         */
        isAnyoneTalking: (at) => spans.some(({ to, signalled }) => to === null && at - signalled < FRESH_S),

        /** Whether anybody has spoken between two points in time. A noisy microphone counts as well: then nobody can tell. */
        hasSpoken: (from, until) => spans.some(span => span.from < until && (span.to ?? Infinity) > from),

        /** Who began to speak after a point in time, and when, the last time each of them did */
        beganAfter: (at) => [...new Map(spans.filter(({ from }) => from > at).map(({ who, from }) => [who, from]))],

        /**
         * The person who spoke longest between two points in time. While several
         * seem to speak, the time counts for the one who started last: the others
         * have often finished, and the late signal is still to come.
         *
         * If nobody spoke, the signal came late or was missed: then the one who
         * spoke closest to it.
         */
        main(from, to) {
            const seconds = new Map()
            const started = spans.filter(span => span.from <= to).sort((a, b) => b.from - a.from)
            let free = [[from, to]] // not given to anybody yet
            for (const span of started) {
                const end = span.to ?? to
                let shared = 0
                free = free.flatMap(([a, b]) => {
                    shared += Math.max(0, Math.min(b, end) - Math.max(a, span.from))
                    return [[a, Math.min(b, span.from)], [Math.max(a, end), b]].filter(([c, d]) => d > c)
                })
                if (shared > 0) seconds.set(span.who, (seconds.get(span.who) ?? 0) + shared)
            }
            const [longest] = [...seconds].sort((a, b) => b[1] - a[1])
            if (longest) return longest[0]
            const distance = (span) => Math.max(span.from - to, from - (span.to ?? to))
            const [closest] = [...spans].sort((a, b) => distance(a) - distance(b))
            return closest?.who ?? null
        },
    }
}
