import { endsSentence, splitSentences } from './sections.js'
import { spokenFrom } from './whisperJoint.js'

/** Whisper hears a word that much before it was said: half a second in all nine measured recordings */
const EARLY_S = 0.5
/** People choose somebody when they hear the voice, so the click comes later than it. Everybody has their own pace, which shows after a few clicks. */
const REACTIONS_S = [1.1, 1.7, 2.3]
const USUAL_S = 1.1
/** … or earlier, because they know who is next, or much later. Outside of this it is about something else. */
const SPREAD_S = 0.7
const EARLIEST_S = 1
const LATEST_S = 4
/** From here on it is a pause. Inside a sentence, hardly any is as long. */
const PAUSE_S = 0.3
/** … and after this one, a word does not belong to the number before it any more */
const LONG_PAUSE_S = 3

/** What a place without it costs. The logarithm of how much rarer it is where the person changes, see the measurement. */
const NO_SENTENCE = 2.5
const NO_PAUSE = 2.5
const NOTHING_SAID = 3
/** The words behind the piece may have a good place as well */
const NOT_KNOWN = 2
const CLEARLY = 4
/** So many words tell how fast somebody is, about five minutes */
const MEMORY = 600
/** Only if there is no other way, because the clicks have an order */
const FAR = 100

const hasDigit = (word) => /\d/.test(word)
/** With "Nähner" and the like, see utils/words.js */
const MONTH = /^(?:jan|jän|jenn|näh|jäh|feb|mär|mar|apr|mai|may|jun|jul|aug|sep|o[kc]t|nov|de[zc])/iu
/** Something always follows a bare number: "240 Stühle", "15 %", "13.000 714". The full stop of "am 3. März" ends nothing. */
function mayBelong(number, next, hasPause) {
    if (!hasDigit(number)) return false
    if (hasDigit(next) || /(?:[\d%€$£°]|\d(?:st|nd|rd|th))$/.test(number)) return true
    return number.endsWith('.') && (!hasPause || /^\p{Ll}/u.test(next) || MONTH.test(next))
}

/**
 * What a place in front of each word would cost: 0 behind the end of a sentence and a pause. Infinity: never there.
 * One more place at the end, behind all words.
 */
function listPlaces(words, last) {
    const ends = new Set()
    splitSentences(words.map(({ text }) => text).join(' ')).reduce((count, sentence) => {
        const end = count + sentence.split(/\s+/).length
        ends.add(end)
        return end
    }, 0)
    return [...words, null].map((word, i) => {
        const before = words[i - 1] ?? last
        const from = word ? spokenFrom(word) : before.end
        // At the very beginning, whoever is chosen already has said nothing yet
        const isSentence = i > 0 && i < words.length ? ends.has(i) : Boolean(before) && endsSentence(before.text)
        const hasPause = !word || !before || from - before.end >= PAUSE_S
        const isImpossible = word && before && !isSentence && from - before.end < LONG_PAUSE_S && mayBelong(before.text, word.text, hasPause)
        // "Wir fangen um 7. an" has no pause there, "um 7. Geht es …" has
        const isEnd = isSentence || (word && before && hasPause && !isImpossible && /\d\.$/.test(before.text))
        return { silentFrom: Math.min(from, before?.end ?? from) + EARLY_S, at: from + EARLY_S, cost: isImpossible ? Infinity : (isEnd ? 0 : NO_SENTENCE) + (hasPause ? 0 : NO_PAUSE) }
    })
}

/** The best places for all clicks together. The one behind all words: this click waits for the next piece. */
function findCuts(places, clicks, reaction) {
    // For each place, what it costs if the click lies there, with the best places for those before it
    let paths = places.map((_, i) => ({ cost: i ? Infinity : 0, i: 0, before: null }))
    for (const click of clicks) {
        const costs = costsOf(click, places, reaction)
        let best = { cost: Infinity }
        paths = paths.map((path, i) => {
            // Nobody presses for somebody who says nothing
            const here = path.cost + (path.before && i < places.length - 1 ? NOTHING_SAID : 0)
            const isHere = here < best.cost
            const next = { cost: (isHere ? here : best.cost) + costs[i], i, before: isHere ? path : best }
            if (path.cost < best.cost) best = path
            return next
        })
    }
    const cuts = []
    const best = paths.reduce((one, other) => other.cost < one.cost ? other : one)
    for (let path = best; path.before; path = path.before) cuts.unshift(path.i)
    return { cost: best.cost, cuts }
}

/** What each place costs for this click */
function costsOf({ from }, places, reaction) {
    const off = (late) => ((late - reaction) / SPREAD_S) ** 2 / 2
    const cost = (place, late) => place.cost + (late < -EARLIEST_S || late > LATEST_S ? FAR + Math.abs(late) : off(late))
    const end = places.at(-1)
    const costs = places.map(place => {
        const { silentFrom, at } = place
        // Nobody knows the next words yet. If the click comes after these, a good place may still follow.
        if (place === end && from > at) return NOT_KNOWN + off(Math.min(reaction, from - at))
        // Whoever chooses somebody in the silence before them is neither late nor early
        return cost(place, from >= at ? from - at : Math.min(0, from - silentFrom))
    })
    if (costs.some(one => one < FAR)) return costs
    // Nothing is close to it: they have begun with the first words behind the click
    const next = places.findIndex(({ at, cost }) => at > from && cost < Infinity)
    return places.map((_, i) => i === next ? 0 : FAR)
}

/**
 * Divides what Whisper delivers among the people who were chosen meanwhile.
 *
 * It delivers about seven seconds at once. Before, all of it went to whoever was chosen in its middle, and with quick changes
 * about 40 of 100 words stood below the wrong person.
 */
export function createDivider() {
    let last = null // the last word of the piece before
    let heard = [] // the places of the latest words, and the clicks among them
    let chosen = []

    /** Another pace than the usual one has to fit clearly better: a late click looks much like an early one for whoever comes next */
    function findPace() {
        const misfit = (reaction) => findCuts(heard, chosen, reaction).cost + (reaction === USUAL_S ? 0 : CLEARLY)
        return heard.length ? REACTIONS_S.map(reaction => ({ reaction, cost: misfit(reaction) })).reduce((best, way) => way.cost < best.cost ? way : best).reaction : USUAL_S
    }

    /**
     * @param {Array<{text: string, start: number, end: number}>} words in the time of the recording
     * @param {{id: string}} current who has said the words before
     * @param {Array<{id: string, from: number}>} clicks those that are not settled yet, in their order
     * @returns {{runs: Array<{id: string, words: Array, from: number|null}>, settled: number[]}} from: when this person began, null for
     *   the first one. settled: the same for the first clicks. The others wait for the next words.
     */
    return function divide(words, current, clicks) {
        const places = listPlaces(words, last)
        last = words.at(-1)
        const cuts = findCuts(places, clicks, findPace()).cuts.filter(i => i < words.length)
        heard = [...heard.slice(0, -1), ...places].slice(-MEMORY)
        chosen = [...chosen, ...clicks.slice(0, cuts.length)].filter(({ from }) => from > heard[0].at)
        const runs = [current, ...clicks].slice(0, cuts.length + 1).map(({ id }, k) => ({ id, words: words.slice(cuts[k - 1] ?? 0, cuts[k] ?? words.length), from: k ? places[cuts[k - 1]].at : null }))
        return { runs: runs.filter(run => run.words.length), settled: cuts.map(i => places[i].at) }
    }
}
