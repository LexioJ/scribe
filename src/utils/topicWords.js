/**
 * Which words tell what a sentence is about, and which of them belong together: for finding out whether two sentences are
 * about the same matter. German and English, whatever the language of the interface is.
 */
import { isKin } from './notes.js'
import { joinNumbers, numberOf, withDigits } from './phrase.js'

/** They say nothing about the matter. Shorter words do not count anyway. */
const LITTLE_WORDS = new Set(`
    wird werden wurde wurden worden sind sein seine seinen seiner waren wäre habe haben hatte hatten hätte hätten kann können könnte könnten soll sollen
    sollte sollten muss müssen müsste darf dürfen will wollen würde würden eine einen einem einer eines kein keine keinen keiner dass damit dazu dafür
    darüber daran davon dabei nach noch nicht auch oder aber sowie über unter ohne gegen durch wegen beim diese dieser dieses diesen jede jeder jedes alle
    allen aller alles welche welcher welches welchen sich ihre ihren ihrer unser unsere mehr sehr viel viele bereits statt sondern inklusive etwa wenn weil
    denn dann doch schon hier dort also bitte zwischen immer wieder jetzt eigentlich einfach vielleicht halt genau ganz etwas niemand jemand
    passiert passieren gibt geht gehen macht machen kommt kommen findet finden sagt sagen gesagt nehmen nimmt genommen lassen bleibt bleiben
    beschlossen beschließen beschluss entschieden vereinbart festgelegt einverstanden decided agreed
    will would could should shall have been were with from that this these those they their them which what when where into about also than then there here must
    each some more only over under after before because does done being till until very just like well okay yeah want need make made take said says know going
    come much many most other another same such again always never every still even back down`.trim().split(/\s+/))
/** Two things that take place on the same day have nothing else in common */
const TIME = /^(?:\d+|j[äa]nner|januar\p{L}*|februar\p{L}*|feber|märz|march|april|ma[iy]|jun[ie]|jul[iy]|august|september|o[kc]tober|november|de[zc]ember|(?:mon|diens|donners|frei|sams|sonn)tags?|mittwochs?|(?:mon|tues|wednes|thurs|fri|satur|sun)day|heute|morgen|übermorgen|today|tomorrow|wochen?|weeks?|monat\p{L}*|months?|jahr\p{L}*|years?|tage?n?|days?|uhr|euro|prozent|percent|ende|anfang|mitte|nächste\p{L}*|next|spätestens)$/u

/** "EDV" and "PV" are short, but they say what it is about */
const ABBREVIATION = /^\p{Lu}{2,3}$/u

/** Up to twelve, people count things: "drei Angebote" */
const COUNTING = 12

/** "Räume" → "raum", "gekündigt" → "kundig": what the forms of a word have in common, much like the algorithm CISTEM for German */
function stemOf(word) {
    let stem = word.replace(/[äöü]/g, letter => ({ ä: 'a', ö: 'o', ü: 'u' })[letter])
    if (stem.length > 6) stem = stem.replace(/^ge/, '')
    for (let before = ''; stem !== before && stem.length > 4;) {
        before = stem
        stem = stem.length > 5 && /(?:em|er|nd)$/.test(stem) ? stem.slice(0, -2) : stem.replace(/[tesn]$/, '')
    }
    return stem
}

/** "Stand" is a part of "Messestand", and "Filter" of "Filterstation" */
const isPartOf = (part, whole) => part.length >= 4 && whole.length >= part.length + 4 && (whole.endsWith(part) || whole.startsWith(part))
export const isRelated = (a, b) => isKin(a, b) || isPartOf(a, b) || isPartOf(b, a)

const SHORT_ORDINALS = { er: 1, drit: 3, sieb: 7, ach: 8 }
const ENGLISH = new Map(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
    .flatMap((word, i) => [[word, i + 1], [`${word}th`, i + 1]]).concat(Object.entries({ first: 1, second: 2, third: 3, fifth: 5, eighth: 8, ninth: 9, twelfth: 12, twentieth: 20, thirty: 30, thirtieth: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 })))
/** "Twenty seventh" */
const ENGLISH_PAIR = /(?<!\p{L})(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[ -](\p{L}+)/giu
const joinPairs = (text) => text.replace(ENGLISH_PAIR, (both, tens, ones) => {
    const value = ENGLISH.get(ones.toLowerCase())
    return value < 10 ? ENGLISH.get(tens.toLowerCase()) + value : both
})
/** "fünfzehn", "zwanzigster", "16th" and "sixteenth" as numbers, null for all other words */
function valueOf(word) {
    const [, digits] = word.match(/^(\d+)(?:st|nd|rd|th)?$/) ?? []
    if (digits) return Number(digits)
    if (word === 'ein') return null
    const [, ordinal] = word.match(/^(\p{L}+?)(?:st|t)e[nrsm]?$/u) ?? []
    return (ordinal && (SHORT_ORDINALS[ordinal] ?? numberOf(ordinal))) || numberOf(word) || ENGLISH.get(word) || null
}

/**
 * The words that tell what a text is about, in the form they have in common with others: "10. und 18. Februar" and "am zehnten
 * und achtzehnten Februar" are the same.
 *
 * @param {string} text
 * @param {Set<string>} names of the people in the conversation, in small letters: they say nothing about the matter
 * @returns {Map<string, {isNoun: boolean, isTime: boolean, isFirst: boolean, isCount: boolean}>} isFirst: it has a capital letter, but
 *   so has every first word. isCount: "drei Angebote", and neither an amount nor a day
 */
export function listTopics(text, names) {
    const topics = new Map()
    // "14:00" is 14, "19:30" is one number and so are "4.000" and "4 000"
    const digits = withDigits(joinNumbers(joinPairs(text))).replace(/(?<=\d):00(?!\d)/g, '').replace(/(?<=\d):(?=\d\d(?!\d))|(?<=\d)[., '’\u00a0\u202f](?=\d{3}(?!\d))/g, '')
    const words = digits.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
    words.forEach((spelled, i) => {
        const value = valueOf(spelled.toLowerCase())
        const isNumber = value !== null
        const word = isNumber ? String(value) : spelled.toLowerCase().replace(/^j[äa]nner/, 'januar').replace(/^feber/, 'februar')
        const isTime = TIME.test(word)
        if (!isNumber && (LITTLE_WORDS.has(word) || names.has(word) || (word.length < 4 && !/^ma[iy]$/.test(word) && !ABBREVIATION.test(spelled)))) return
        const topic = isNumber ? word : stemOf(word)
        const isCapital = /^\p{Lu}/u.test(spelled)
        const isCount = isNumber && value <= COUNTING && ![words[i - 1], words[i + 1]].some(other => other && !/^\d/.test(other) && TIME.test(other.toLowerCase()))
        const unit = isNumber && words[i + 1] ? stemOf(words[i + 1].toLowerCase()) : null
        topics.set(topic, { isNoun: topics.get(topic)?.isNoun || (isCapital && i > 0), isTime, isFirst: isCapital && i === 0, isCount, unit })
    })
    return topics
}
