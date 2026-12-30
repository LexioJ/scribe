/**
 * Where a line of the AI does not fit to what was said about it. People go by what is marked: in a test, all five said they
 * would have sent the mistakes if they had not read every quote.
 *
 * Rules, no AI. They find only about a third of what is wrong, but they must not mark what is right, otherwise nobody looks
 * at them any more: 1 of 152 right lines in twelve conversations somebody else had invented, and 74 of 4,299 of 14 models,
 * nearly all of them where the speech server had mixed up the voices. Measure with `minutes-bench/evidence-marks.mjs` in the maintainer's
 * test folder before you change something. German and English.
 */
import { translate as t } from '@nextcloud/l10n'
import { MONTHS, SHORT_MONTHS, WEEKDAYS, oneOf, placeIn } from './deadline.js'
import { findNewNumbers, listDates } from './draftCheck.js'
import { splitPerson } from './notes.js'
import { withSuffix } from './phrase.js'
import { isDecision, isPlan, isPromise, isTold, isUnsettled } from './spoken.js'
import { languageOf } from './tidyText.js'
import { isRelated, listTopics } from './topicWords.js'
import { wholeSpan } from './wholeNumber.js'

const anyOf = (words, flags = 'iu') => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, flags)

const PROPOSAL = anyOf('könnt(?:e|en|est)|sollten|vielleicht|eventuell|vorschlag|schlage vor|was wäre?|wäre?|würden?|ich hätte?|could|might|maybe|perhaps|suggest|what if|what about|would')
/** Then the line already says so itself */
const LIMITED = anyOf('kein(?:e[nrms]?)?|nein|nichts?|ohne|(?:an)?statt|offen|geklärt|vertagt|nie|weder|erst|nur|verworfen|abgelehnt|no|not|without|instead|never|none|nothing|only')
/** "Kein neuer Drucker", but not "no, it stays up" without its comma */
const DENIED = anyOf('(?:kein(?:e[nrms]?)?|no(?! (?:i|we|you|he|she|it|they|the|this|that|there|let|not|but|so|just|wait|sorry|problem|worries|longer|more than)(?!\\p{L}))) (\\p{L}+(?: \\p{L}+)?)', 'giu')
/** "Ja, mach ich" */
const MAX_ANSWER_WORDS = 8

const ALL_MONTHS = MONTHS.map((names, i) => `${names} ${SHORT_MONTHS[i]}`)
const DAY_BEFORE = /(?<!\d)\d{1,2}(?:\.|st|nd|rd|th)?(?: of)? $/iu
/** "20th of June 15 people": nobody knows which of them is the day. In "20. Juni 15 Uhr" it is clear. */
const DAY_ON_BOTH_SIDES = new RegExp(`\\d(?:st|nd|rd|th)?(?: of)? (?:${oneOf(MONTHS, SHORT_MONTHS)})\\.? (?:the )?\\d{1,2}(?!\\d{2})`, 'iu')
const DAY_AFTER = /^ (?:the )?\d{1,2}(?:st|nd|rd|th)?(?!\d|[.:]\d|,\d{3})/iu
/** @returns {Map<number, string>} which of them a text names, with the word that stands there */
function listNamed(list, text) {
    const found = new Map()
    for (const [word] of text.matchAll(/\p{L}+/gu)) {
        if (word === 'may' || word.length < 3) continue // "we may do that", and "let's"
        const place = placeIn(list, word.replace(/s$/, '')) // "freitags"
        if (place >= 0 && !found.has(place)) found.set(place, word)
    }
    return found
}

/** Behind its month, a day stands only in English: "Feb 7", but "7. Feb." */
const ENGLISH_ORDER = anyOf(`(?<!\\d\\. ?)(?:${oneOf(SHORT_MONTHS)})\\.? \\d{1,2}`)
/** As people write it: "märz", "freitags" and "Jenner" are how somebody has said it, or what speech recognition has made of it. context: the line and what was said */
function properName(list, place, spoken, written, context) {
    const isIn = (language) => [written, spoken].some(word => language.test(word))
    const isEnglish = isIn(/^(?:january|february|march|may|june|july|october|december|\p{L}+day)$/iu)
        || (!isIn(/^(?:jänner|januar|feber|februar|märz|mär|mai|juni|juli|okt|oktober|dez|dezember|\p{L}+(?:tag|woch))$/iu) && (ENGLISH_ORDER.test(context) || languageOf(context) === 'English'))
    if (list === WEEKDAYS) return new Intl.DateTimeFormat(isEnglish ? 'en' : 'de', { weekday: 'long' }).format(new Date(2026, 0, 5 + place)) // a Monday
    // "Feb" may be both, and nothing says which one
    if (!isEnglish && placeIn(SHORT_MONTHS, spoken) >= 0 && placeIn(SHORT_MONTHS, written) >= 0 && languageOf(context) !== 'German') return `${spoken[0].toUpperCase()}${spoken.slice(1).toLowerCase()}`
    return new Intl.DateTimeFormat(isEnglish ? 'en' : place === 0 && !/^januar/i.test(spoken) ? 'de-AT' : 'de', { month: 'long' }).format(new Date(2026, place, 1))
}

/** "Sophia" is Sofia, and "Lucas" is Lukas: speech recognition does not know how people spell their names */
function isSameName(word, name) {
    const [a, b] = [word, name].map(text => text.toLowerCase().replace(/ph/g, 'f').replace(/c/g, 'k'))
    return a === b || (Math.min(a.length, b.length) > 3 && a.slice(0, 4) === b.slice(0, 4))
}

/** "neuer" and "neuen" */
const bare = (word) => word.toLowerCase().replace(/e[nrms]?$/, '')
const isInLine = (word, line) => (line.match(/\p{L}+/gu) ?? []).some(other => bare(other) === bare(word) || isRelated(word.toLowerCase(), other.toLowerCase()))

/** "Lena Mai", "Frau Mai" and "Jan" are no days, but "bis Freitag" is one, also if somebody has that name */
const namesOf = (people) => anyOf(people.flatMap((name) => {
    const parts = name.match(/\p{L}+/gu) ?? []
    return parts.length ? [parts.join('\\P{L}+'), `(?:herrn?|frau|mrs?|ms)\\P{L}+${parts.at(-1)}`, parts[0]] : []
}).join('|') || '(?!)', 'giu')

/**
 * @param {string} line as the AI has written it
 * @param {string|undefined} kind as in noteKinds.js
 * @param {Array<{name: string, text: string}>} passages what stands below it, see createEvidence()
 * @param {string[]} people everybody who speaks in the conversation
 * @returns {{type: 'date'|'person'|'absent'|'told'|'no'|'open'|'proposal', written?: string, said?: string}|null}
 */
export function findContradiction(line, kind, passages, people) {
    if (!passages.length) return null
    const names = namesOf(people)
    const said = passages.map(({ text }) => text).join(' ')
    const { person, text } = kind === 'task' ? splitPerson(line, people) : { person: '', text: line }
    for (const list of [ALL_MONTHS, WEEKDAYS]) {
        const [written, spoken] = [text, said].map(words => listNamed(list, words.replace(names, '')))
        if (written.size && spoken.size && ![...written.keys()].some(place => spoken.has(place))) {
            const [[place, heard]] = spoken
            const [wrong] = written.values()
            return { type: 'date', written: wrong, said: properName(list, place, heard, wrong, `${text} ${said}`) }
        }
    }
    if (kind === 'task') return person ? checkPerson(person, passages, said) : null
    return kind === 'decision' ? checkDecision(line, passages) : null
}

function checkPerson(person, passages, said) {
    const own = passages.filter(({ name }) => name === person)
    const first = person.split(' ')[0]
    const isAsked = (said.match(/\p{L}+/gu) ?? []).some(word => isSameName(word, first))
    if (isAsked || own.some(({ text }) => isPromise(text) || text.split(' ').length <= MAX_ANSWER_WORDS)) return null
    const promise = passages.find(({ name, text }) => name && name !== person && isPromise(text))
    if (promise) return { type: 'person', written: person, said: promise.name }
    return own.length || !passages[0].name ? null : { type: 'absent', written: person }
}

function checkDecision(line, passages) {
    const isOpen = ({ text }) => PROPOSAL.test(text) || text.endsWith('?')
    if (passages.some(({ text }) => isTold(text)) && passages.every(passage => isTold(passage.text) || isOpen(passage))) return { type: 'told' }
    if (LIMITED.test(line)) return null
    // The last word counts: "das günstigere kann keine Erinnerungen verschicken", but then "wir nehmen das mit den Erinnerungen"
    const last = passages.findLast(({ text }) => isDecision(text) || isPlan(text) || text.search(DENIED) >= 0)?.text ?? ''
    // Everything that was refused has to stand in the line: "kein neuer Drucker" says nothing against repairing the printer
    const refusals = [...last.matchAll(DENIED)].map(([, words]) => [...listTopics(words, new Set())].length ? words.split(' ').filter(word => word.length > 3) : [])
    if (refusals.some(words => words.length && words.every(word => isInLine(word, line)))) return { type: 'no' }
    if (passages.some(({ text }) => isDecision(text) || isPlan(text))) return null
    if (isUnsettled(passages.at(-1).text)) return { type: 'open' }
    return passages.some(({ text }) => PROPOSAL.test(text)) && passages.every(isOpen) ? { type: 'proposal' } : null
}

/**
 * The line with what was said in the place of what the AI has written, to be taken over with one click.
 *
 * @returns {string|null} null if it is not certain what has to stand there
 */
export function correctLine(line, contradiction, passages, people) {
    const { type, written, said } = contradiction ?? {}
    if (type === 'person') return `${said}: ${splitPerson(line, people).text}`
    if (type !== 'date') return null
    const source = passages.map(({ text }) => text).join('\n').replace(namesOf(people), '')
    const isMonth = placeIn(ALL_MONTHS, written) >= 0
    const list = isMonth ? ALL_MONTHS : WEEKDAYS
    // Two in the line or in the quote: nobody knows which one belongs to which
    if (listNamed(list, source).size > 1 || listNamed(list, line.replace(namesOf(people), '')).size > 1) return null
    const isShort = isMonth && placeIn(SHORT_MONTHS, written) >= 0
    if (isMonth && [line, source].some(text => DAY_ON_BOTH_SIDES.test(text))) return null
    const [found, ...others] = line.matchAll(new RegExp(`(?<!\\p{L})${written}(?!\\p{L})${isShort ? '\\.?' : ''}`, 'gu'))
    if (!found || others.length) return null
    // The day belongs to its month
    const before = isMonth ? line.slice(0, found.index).match(DAY_BEFORE)?.[0] ?? '' : ''
    const behind = isMonth && !before ? line.slice(found.index + found[0].length).match(DAY_AFTER)?.[0] ?? '' : ''
    const [from, to] = [found.index - before.length, found.index + found[0].length + behind.length]
    const [start, end] = wholeSpan(line, from, to)
    const beside = line.slice(start, from) + line.slice(to, end)
    if (before || behind ? beside : /\d/.test(beside)) return null
    // Only this place changes, and what stands there then has to fit to what was said
    const putIn = (date) => `${line.slice(0, from)}${date}${line.slice(to)}`
    const isRight = (corrected) => !findNewNumbers(corrected, source).length && [ALL_MONTHS, WEEKDAYS].every((names) => {
        const [now, spoken] = [corrected.replace(namesOf(people), ''), source].map(text => listNamed(names, text))
        return !now.size || !spoken.size || [...now.keys()].some(place => spoken.has(place))
    })
    const writtenDay = Number(`${before}${behind}`.match(/\d+/)?.[0])
    const replaced = putIn(`${before}${said}${behind}`)
    // The day has to be the one of this month, and not only a number that was said as well
    const days = [...new Set(listDates(source).filter(({ month }) => month === placeIn(ALL_MONTHS, said)).map(({ day }) => day))]
    if (!writtenDay || !days.length || days.includes(writtenDay)) return isRight(replaced) ? replaced : null
    if (days.length > 1) return null
    const withDay = (text) => text.replace(/\d{1,2}(st|nd|rd|th)?/i, (all, suffix) => suffix ? withSuffix(days[0]) : String(days[0]))
    const dated = putIn(`${withDay(before)}${said}${withDay(behind)}`)
    return isRight(dated) ? dated : null
}

/** What people read about it, behind "Please check:". It says what stands there and what was said, and not that somebody has made a mistake. */
export function contradictionText({ type, written, said }) {
    const plain = { escape: false, sanitize: false }
    switch (type) {
    case 'value': // see findOtherValue() in evidence.js
    case 'date': return t('scribe', 'It says “{written}” here, but they said “{said}”.', { said, written }, undefined, plain)
    case 'person': return t('scribe', 'It says “{written}” here, but it was {name} who promised this.', { written, name: said }, undefined, plain)
    case 'absent': return t('scribe', 'It says “{written}” here, but this name does not appear in the quote.', { written }, undefined, plain)
    case 'told': return t('scribe', 'In the quote, it sounds as if others had decided this before.')
    case 'no': return t('scribe', 'In the quote, this rather sounds like a no.')
    case 'open': return t('scribe', 'In the quote, this sounds as if it was still open.')
    default: return t('scribe', 'In the quote, this rather sounds like a proposal.')
    }
}
