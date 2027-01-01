/**
 * "Then let's take Tuesday after all": what these people have written down may no longer hold some time later. Only the AI finds that
 * in a useful way: it gets the entries so far and what was said since the last time, in a request of its own. In conversations others had
 * invented, it found about 90 of 100 changes. Rules without AI found a third at most.
 *
 * Which entry it is, whether the place comes later and whether it says something else is checked here, without AI: of 48 decisions that
 * stay, none was marked. Measure with `usability-150/changed-later/final.mjs` in the maintainer's test
 * folder before you change something, and the quotes with `quotes.mjs`.
 */
import { dropDays } from './days.js'
import { findNewNumbers, isValueIn, listValues } from './draftCheck.js'
import { withoutDue } from './due.js'
import { isKin, renameIn, similarity, splitPerson } from './notes.js'
import { joinNumbers, numberOf, plainNumbers } from './phrase.js'
import { listTopics, isRelated } from './topicWords.js'
import { timeRange } from './transcriptDocument.js'
import { splitSentences } from './sections.js'
import { isGoodbye } from './spoken.js'
import { dropWeeks } from './weeks.js'

/** The list makes every request longer. Of more entries the latest ones. */
const MAX_ENTRIES = 60
const MAX_LENGTH = 4000
/** The AI may name a place nearby */
const NEARBY_S = 180
/** It is no change if the AI only repeats what stands beside the entry */
const LATER_S = 5

const NAMES = { German: 'Später geändert', English: 'Changed later' }
const INSTRUCTION = 'Above the transcript stands what these people have written down so far, each entry with its number. List the entries that no longer hold after this transcript, because the people themselves settle something else later or drop it. One per line: the number of the entry, a colon, and the entry as it holds now, as one complete line. If it was dropped, write "dropped" instead. End each line with the start time of the passage where this was settled, in square brackets, like 4: The fair is on May 8 [00:12:31]. Not if somebody only proposes or asks for something else, if the others say no, if it is about another matter, or if only something is added. Mostly nothing has changed: then leave the section empty.'
/** @param {'German'|'English'|null} language of the conversation */
export const changedSection = (language) => ({ kind: 'changed', name: NAMES[language] ?? NAMES.English, instruction: INSTRUCTION })

const time = (seconds) => new Date(seconds * 1000).toISOString().slice(11, 19)
const lineFor = ({ person, text, at }, i) => `${i + 1}: ${person ? `${person}: ` : ''}${text} [${time(at)}]`

/**
 * @param {Array} entries what people have written down
 * @param {Array} passages of the conversation
 * @param {Array} suggestions nobody has looked at. If there are too many, these go first.
 * @returns {Array} what something in these passages may have changed, in the order of the conversation
 */
export function listChangeable(entries, passages, suggestions = []) {
    const end = passages.at(-1)?.end ?? 0
    const fits = list => list.filter(({ kind, at }) => ['decision', 'task'].includes(kind) && at !== null && at < end).sort((a, b) => a.at - b.at)
    const list = [...fits(suggestions), ...fits(entries)].slice(-MAX_ENTRIES)
    while (list.map(lineFor).join('\n').length > MAX_LENGTH) list.shift()
    return list.sort((a, b) => a.at - b.at)
}

/** As in the usual request, see windowFrom() */
const MAX_PART = 12_000
/** … of this, what was said right before: often only that tells what somebody means */
const OVERLAP = 1500
/** During a recording it waits for so much new text, about six minutes. That is every second request at most. */
const LONG = 8000
const write = (passages) => passages.map(({ name, start, end, text }) => `${name} ${timeRange({ startTime: start, endTime: end })}\n${text}`).join('\n')

/**
 * What the AI reads next.
 *
 * @param {Array} passages of the conversation, see cutPassages()
 * @param {number} until it has read before that
 * @returns {{text: string, passages: Array, until: number, isLong: boolean}|null} null if nothing was said since
 */
export function partSince(passages, until) {
    const first = passages.findIndex(({ end }) => end > until)
    if (first < 0) return null
    const before = []
    for (const passage of passages.slice(0, first).toReversed()) {
        if (write([passage, ...before]).length > OVERLAP) break
        before.unshift(passage)
    }
    const part = [...before, passages[first]]
    for (const passage of passages.slice(first + 1)) {
        if (write([...part, passage]).length > MAX_PART) break
        part.push(passage)
    }
    return { text: write(part), passages: part, until: part.at(-1).end, isLong: write(part.slice(before.length)).length >= LONG }
}
/** What stands in front of the transcript in the request */
export const entryList = (entries) => entries.length ? `=== Entries so far ===\n${entries.map(lineFor).join('\n')}\n=== End of entries ===\n\n` : ''

const LINE = /^\W*(\d+)\s*(?::|→|->|\.|\))\s*(.+?)\s*[[(](\d\d):(\d\d):(\d\d)[^\])]*[\])]\W*$/
const DROPPED = /(?:^|[:,;(–-] ?)\W*(?:dropped|gestrichen|entfällt|fallen gelassen|verworfen)\W*$/i
const STAYS = /(?<!\p{L})(?:stays?|bleibt|bleiben|remains?|proposed|vorgeschlagen)(?!\p{L})/iu

/** "Im Mai" and "May" are short, and tell everything */
const LITTLE = new Set('der die das den dem des ein und ist war wir ihr sie ich uns mit von vom zum zur bei auf aus für als wie was wer the and for are was has had not our you can its who how all any but out one'.split(' '))
/** A number is a word like any other, however long the line is: only one of ten words differs between 20 and 15 percent */
const wordsOf = (text) => (dropWeeks(dropDays(text)).toLowerCase().replace(/(?<=\d)[.,](?=\d{3}(?!\d))/g, '')
    // "19.30 Uhr" is another time than "19 Uhr", but "19:00" is not
    .replace(/(?<=\d)[.:]00(?!\d)/g, '').replace(/(?<=\d)[.:](?=\d\d(?!\d))/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => /\d/.test(word) || (word.length > 2 && !LITTLE.has(word)))
const isWithin = (words, others) => words.every(word => others.some(other => word === other || (!/\d/.test(word) && isKin(word, other))))
/** Nothing of the entry is gone, or nothing new has come: it was only said again, or made more exact */
function saysTheSame(entry, now) {
    const [before, after] = [entry, now].map(wordsOf)
    return isWithin(before, after) || isWithin(after, before) || (STAYS.test(now) && !after.some(word => /\d/.test(word) && !before.includes(word)))
}

const matterOf = (text) => [...listTopics(text, new Set())].filter(([word, { isTime }]) => !isTime && !/^\d/.test(word)).map(([word]) => word)
const isAboutTheSame = (entry, now) => {
    const matter = matterOf(now)
    return matterOf(entry).some(word => matter.some(other => isRelated(word, other)))
}

/** Longer, nobody reads it. Without full stops (the recognizer of Chrome writes none) a whole speech is one sentence. */
const MAX_QUOTE = 200
/** "Then we won't have one", "Das lassen wir bleiben": often nobody names what is dropped */
const DROPS = /(?<!\p{L})(?:nicht|kein\p{L}*|ohne|weg|lass|lassen|gestrichen|streich\p{L}*|vergessen|vergiss|entfällt|spar\p{L}*|not|no|\p{L}+n['’]t|without|drop\p{L}*|forget|cancel\p{L}*|skip\p{L}*|scrap\p{L}*|leave)(?!\p{L})/iu
/** The words of the entry were said when it was settled first as well, so all of them together count less than what is new */
const MOST_OLD = 2
const has = word => text => wordsOf(text).some(other => word === other || (!/\d/.test(word) && isKin(word, other)))
/** "Dreißig", "thirty", "am dreißigsten" and "the thirtieth" are 30 as well */
const hasNumber = word => text => has(word)(text) || listSpoken(text).includes(Number(word))
const listSpoken = (text) => (joinNumbers(plainNumbers(text)).toLowerCase().match(/\d+|\p{L}+/gu) ?? []).flatMap((word) => {
    if (/\d/.test(word)) return [Number(word)]
    if (/^(?:dritt|siebt)e[nrs]?$/.test(word)) return [word.startsWith('d') ? 3 : 7]
    // "Einen" is no number
    return [word, ...[/ste[nrs]?$/, /te[nrs]?$/, /e[nrs]?$/].map(end => word.replace(end, ''))].map(numberOf).filter(number => number > 1)
})
const listNewWords = (entry, now) => {
    const words = wordsOf(entry)
    return wordsOf(now).filter(word => !words.includes(word))
}
const listNewValues = (entry, now) => {
    const known = listValues(entry).map(({ type, key }) => type + key)
    return listValues(now).filter(({ type, key }) => !known.includes(type + key))
}
/** @returns {(text: string) => number} how much of what people look for stands in a text: above all the day, the amount or the word that is new */
function weighFor(entry, now) {
    const old = wordsOf(entry).filter(word => now === null || wordsOf(now).includes(word)).map(has)
    const wanted = now === null ? [[1.5, text => DROPS.test(text)]] : [
        ...listNewValues(entry, now).map(value => [4, text => isValueIn(value, text)]),
        ...listNewWords(entry, now).map(word => /\d/.test(word) ? [3, hasNumber(word)] : [2, has(word)]),
    ]
    return text => wanted.reduce((sum, [weight, isThere]) => sum + (isThere(text) ? weight : 0), Math.min(MOST_OLD, old.filter(isThere => isThere(text)).length))
}

/** Whether a quote is about an entry */
export const namesIt = (entry, quote) => wordsOf(entry).some(word => has(word)(quote))
/** In a call people take turns within seconds. After a longer break something else begins. */
const BREAK_S = 15
/** The speech right before or after one (step -1 or 1), if it belongs to the same talk */
function besides(passages, index, step) {
    const [one, other] = [passages[index], passages[index + step]]
    if (!other) return null
    const silence = step > 0 ? other.start - one.end : one.start - other.end
    return silence > BREAK_S || !other.text.trim() || isGoodbye(other.text, [one.name, other.name]) ? null : other
}
/**
 * People decide by the quote, and trust the button beside it. "Darauf verzichten wir" may be about anything, so for what was dropped it only
 * counts with a word of the entry: of 1,120 invented ones, all wrong quotes had none. Without a text there is no button to remove it.
 *
 * A new version is never taken over with one click: the same day or amount is often said about something else, and no rule knew which one
 * it was. So `around` is for the form of the entry, where people read it before they save anything.
 *
 * @param {number} index of the speech the AI has named
 * @returns {{name: string, at: number, text: string, around?: Array<{name: string, text: string, isIt?: true}>}} isIt: the speech the AI has named
 */
function readQuote(passages, index, note, now) {
    const quote = quoteOf(passages[index], now, note.text)
    if (now !== null) return { ...quote, text: '', around: listAround(passages, index, quote.text.replace(/^… | …$/g, '')) }
    return namesIt(note.text, quote.text) ? quote : { ...quote, text: '' }
}
/** Longer, the form would be a wall of text */
const MAX_AROUND = 400
/** Of a speech cut down to a few words nobody learns anything */
const MIN_CUT = 40
/** So many speeches before it and after it */
const MOST_BESIDE = 2
/** The speech with those before and after it, in a call often one short sentence each: "The 26th works for me." does not say what was settled */
function listAround(passages, index, quote) {
    const { name, text } = passages[index]
    const list = [{ name, text: partOf(text, quote), isIt: true }]
    const sizeOf = speech => speech.name.length + speech.text.length
    let room = MAX_AROUND - sizeOf(list[0])
    const ways = [{ step: -1, at: index }, { step: 1, at: index }]
    for (let round = 0; round < MOST_BESIDE; round++) {
        const found = ways.map(way => way.at === null ? null : besides(passages, way.at, way.step))
        // Half of the room for each side, and what one of them does not need for the other one
        const needs = found.map(other => other ? sizeOf(other) : 0)
        const shares = needs.map((_, i) => Math.max(room / 2, room - needs[1 - i]))
        found.forEach((other, i) => {
            const way = ways[i]
            const cut = other && cutFar(other.text, shares[i] - other.name.length, way.step)
            // Behind one that is cut or missing nothing else stands
            way.at = cut === other?.text && other ? way.at + way.step : null
            if (!cut) return
            const speech = { name: other.name, text: cut }
            room -= sizeOf(speech)
            if (way.step > 0) list.push(speech)
            else list.unshift(speech)
        })
    }
    return list
}
/** What is next to the speech in the middle stays: the end of the one before, the beginning of the one after. '' if there is no room. */
function cutFar(text, longest, step) {
    if (text.length <= longest) return text
    if (longest < MIN_CUT) return ''
    const words = text.split(' ')
    const part = step > 0 ? widen(words, 0, 1, longest - 2) : widen(words, words.length - 1, words.length, longest - 2)
    if (part.length <= longest) return part
    // Where nobody writes spaces, all of it is one word
    const signs = [...text]
    return step > 0 ? `${signs.slice(0, longest - 2).join('')} …` : `… ${signs.slice(2 - longest).join('')}`
}
/** All of a speech if there is room, otherwise the words before and after the quote */
function partOf(whole, quote) {
    const [text, part] = [whole, quote].map(words => words.trim().split(/\s+/).join(' '))
    const words = text.split(' ')
    const from = text.slice(0, Math.max(0, text.indexOf(part))).split(' ').length - 1
    return widen(words, from, from + part.split(' ').length, MAX_AROUND)
}

/** The sentence that says it, with the one before if there is room: "Am 3. Mai ist der Saal weg. Dann nehmen wir doch den 4. Mai." Of a long one only the words around it. */
function quoteOf(passage, now, entry) {
    const weigh = weighFor(entry, now)
    const best = (texts) => {
        const weights = texts.map(weigh)
        return weights.lastIndexOf(Math.max(...weights))
    }
    const sentences = splitSentences(passage.text)
    // Two sentences may say it together: "Wir machen es am vierten. Im Mai."
    const pairs = sentences.map((sentence, i) => i && sentence.length + sentences[i - 1].length < MAX_QUOTE ? `${sentences[i - 1]} ${sentence}` : sentence)
    const [one, two] = [best(sentences), best(pairs)]
    const last = weigh(pairs[two]) > weigh(sentences[one]) ? two : one
    return { name: passage.name, at: passage.start, text: pairs[last].length <= MAX_QUOTE ? pairs[last] : cutAround(sentences[last], weigh) }
}

/** Some words of a long sentence: the part that says it stands in the middle */
function cutAround(sentence, weigh) {
    const words = sentence.split(/\s+/)
    const write = (from, to) => words.slice(from, to).join(' ')
    const endOf = (from) => {
        let to = from + 1
        while (to < words.length && write(from, to + 1).length <= MAX_QUOTE) to++
        return to
    }
    let [from, to, most] = [0, 1, -1]
    for (let i = 0; ; i++) {
        const weight = weigh(write(i, endOf(i)))
        if (weight >= most) [from, to, most] = [i, endOf(i), weight]
        if (endOf(i) === words.length) break
    }
    while (to - from > 1 && weigh(write(from + 1, to)) >= most) from++
    while (to - from > 1 && weigh(write(from, to - 1)) >= most) to--
    return widen(words, from, to, MAX_QUOTE)
}
/** As many words before and after it as there is room for */
function widen(words, from, to, longest) {
    const write = (from, to) => words.slice(from, to).join(' ')
    for (let hasRoom = true; hasRoom;) {
        hasRoom = false
        if (from && write(from - 1, to).length <= longest) { from--; hasRoom = true }
        if (to < words.length && write(from, to + 1).length <= longest) { to++; hasRoom = true }
    }
    return `${from ? '… ' : ''}${write(from, to)}${to < words.length ? ' …' : ''}`
}

/**
 * @param {string} answer
 * @param {Array} passages the AI has read
 * @param {Array} entries as in the request, see listChangeable()
 * @param {object} [options]
 * @param {number} [options.place] which section of the answer it is
 * @param {string[]} [options.people] who may have a task
 * @returns {Array<{note: object, now: string|null, person?: string, at: number, quote: object}>} one for each
 *   entry at most. now: the entry as it holds now, null if it was dropped.
 *   For the quote see readQuote().
 */
export function readChanged(answer, passages, entries, { place = 1, people = passages.map(({ name }) => name) } = {}) {
    const said = answer.replace(/<think>[\s\S]*?<\/think>/g, '')
    // A single section needs no heading
    const [, section = place === 1 ? said : ''] = said.split(new RegExp(`^[*\\s]*#{1,4}\\s*${place}\\b[^\\n]*$`, 'm'))
    const found = section.split(/^[*\s]*#{1,4}\s*\d+\b/m)[0].split('\n').flatMap((line) => {
        const [, number, text, hours, minutes, seconds] = line.match(LINE) ?? []
        const note = entries[number - 1]
        if (!note) return []
        const at = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
        const near = passages.filter(({ start, end }) => end >= at - NEARBY_S && start <= at + NEARBY_S)
        if (at <= note.at + LATER_S || !near.length) return []
        const index = Math.max(passages.findLastIndex(({ start }) => start <= at), passages.indexOf(near[0]))
        const passage = passages[index]
        if (DROPPED.test(text)) return [{ note, now: null, at: passage.start, quote: readQuote(passages, index, note, null) }]
        const { person, text: now } = note.kind === 'task' ? splitPerson(text, people) : { person: '', text }
        const spoken = passages.filter(({ end }) => end >= note.at).map(passage => passage.text).join(' ')
        const isOther = person !== '' && note.person && person !== note.person
        const isNothing = findNewNumbers(now, `${spoken} ${note.text}`).length > 0 || !isAboutTheSame(withoutDue(note.text), now) || (!isOther && saysTheSame(note.text, now))
        return isNothing ? [] : [{ note, now, ...(isOther && { person }), at: passage.start, quote: readQuote(passages, index, note, now) }]
    })
    return found.filter(({ note }, i) => !found.slice(i + 1).some(other => other.note === note))
}

/** @returns {boolean} whether an entry says what another one says as well, in whatever words */
export const isSameChange = (note, wanted) => note.kind === wanted.kind && note.at !== null && Math.abs(note.at - wanted.at) <= NEARBY_S && isAboutTheSame(note.text, wanted.text)
    && hasSameValues(note.text, wanted.text) && saysTheSame(note.text, wanted.text)
const hasSameValues = (a, b) => [a, b].map(text => wordsOf(text).filter(word => /\d/.test(word)).sort().join()).every((values, i, all) => values === all[0])

/** @returns {boolean} whether nothing of what somebody has typed is missing in an entry */
export const saysAll = (entry, typed) => isWithin(wordsOf(typed), wordsOf(entry))

/** The entry as it holds now, for its form */
export function versionOf({ userId, ...note }, { now, person, at }) {
    // The account is that of whoever had the task before
    const isSame = person === undefined || person === note.person
    return { ...note, text: now, person: person ?? note.person, at, ...(isSame && userId !== undefined ? { userId } : {}) }
}

const MAX_CHANGES = 200
const isFor = (change, note) => note.id !== undefined ? change.note.id === note.id : similarity(change.note, note) === 2
/** @returns {object|null} what was settled later about this entry or suggestion, as long as nobody has decided what becomes of it */
export const changeFor = (changed, note) => changed.find(change => !change.isLeft && isFor(change, note)) ?? null
const saysItAgain = (known, change) => known.now === change.now || (known.now !== null && change.now !== null && hasSameValues(known.now, change.now) && saysTheSame(known.now, change.now))
/** What the AI has found now, beside what is known. If somebody wants to leave an entry as it is, only another change is news. */
export function followChanges(known = [], found) {
    const news = found.filter(change => !known.some(other => isFor(other, change.note) && saysItAgain(other, change)))
    return [...known.filter(other => !news.some(change => isFor(other, change.note))), ...news].slice(-MAX_CHANGES)
}

/** A voice has got its name, see renameIn() */
export function renameChange(change, from, to) {
    const { note, now, person, quote } = change
    const swap = name => name === from ? to : name
    return {
        ...change,
        note: renameIn(note, from, to),
        now: now === null ? null : renameIn({ text: now }, from, to).text,
        ...(person !== undefined && { person: swap(person) }),
        quote: { ...quote, name: swap(quote.name), ...(quote.around && { around: quote.around.map(speech => ({ ...speech, name: swap(speech.name) })) }) },
    }
}
