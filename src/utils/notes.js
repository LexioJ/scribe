/**
 * Notes made during a call: what was decided, who does what, what it was about.
 *
 * A note is { kind, text, person, at }, and { userId } if the person is an account, see accounts.js. That one is never compared: the same
 * note may have it here and not there. `at` is the beginning of the passage it
 * comes from, in seconds; a passage is { name, start, end, text }.
 */
import { dropDays } from './days.js'
import { dateTask, findNextWeekdays, takeDeadline } from './deadline.js'
import { splitDue, withoutDue } from './due.js'
import { noteSections, parseAnswer, splitText } from './minutes.js'
import { withDigits } from './phrase.js'
import { isUnnamed } from './overview.js'
import { splitSentences } from './sections.js'
import { isAcceptance, isAnnouncement, isDecision, isPromise, isRefusal, isRequest, splitAtRequest, takesOver } from './spoken.js'
import { findSpokenTo } from './spokenTo.js'
import { timeRange } from './transcriptDocument.js'
import { dropWeeks, nameWeeks } from './weeks.js'

/** About 15 minutes of speech. Reading only the latest minutes mixed up topics and people. */
const MAX_WINDOW = 12_000
/** Two minutes; a longer speech has too few times to find a place again */
const MAX_PASSAGE = 1500
/** The AI sometimes names the passage before or after the right one */
const SAME_PLACE_SECONDS = 60
/** The same passage, or one right next to it */
const HERE_SECONDS = 10
/** "Start im März [00:12:31]"; models sometimes write several of them in one line */
const NOTE_WITH_TIME = /(.+?)[\s([,;]*(\d\d):(\d\d):(\d\d)[)\]\s.,;]*/g
/**
 * So many of its longer words, and this part of them, have to stand in one passage if a suggestion has no exact
 * time. Measured with a local model: 42 of 43 pass, all at the right place, but only 16 of 191 in another conversation.
 */
const MIN_SAID = 2
const MIN_SHARE_SAID = 1 / 3
/** What models add if nobody mentioned a date */
const NO_DATE = /[.,;\s(]+((kein|ohne) (Datum|Termin)|no date)\b[^,;)]*\)?$/i

/** What it is about. Many entries have the same date or the same week, and that is half of the words of a short one. */
const withoutTime = (text) => dropWeeks(dropDays(withoutDue(text)))
const wordsOf = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])

/** Words of the first text that are in the other one, too */
function countCommon(text, other, minLength = 1) {
    const words = wordsOf(other)
    return [...wordsOf(text)].filter(word => word.length >= minLength && words.has(word)).length
}
/** Little words like "der" or "wir" tell nothing about a topic */
const countTopics = (text, other) => countCommon(text, other, 4)

/** How much of the shorter text is in the other one, 0 to 1 */
function overlap(a, b) {
    const size = Math.min(wordsOf(a).size, wordsOf(b).size)
    return size ? countCommon(a, b) / size : 0
}

/** Whether a line of the AI says nothing that does not stand in one of these texts already */
export function isRepeatedFrom(texts, line) {
    const { size } = wordsOf(withoutTime(line))
    return size > 0 && texts.some(text => countCommon(withoutTime(line), text) >= size * 0.9)
}

/**
 * Cut long speeches between sentences; the times in between are estimated by the length of the text
 *
 * @param {number} longest how many characters one passage has at most
 */
export function cutPassages(passages, longest = MAX_PASSAGE) {
    return passages.flatMap((passage) => {
        const { start, end, text } = passage
        if (text.length <= longest) return [passage]
        const parts = []
        for (const piece of splitSentences(text).flatMap(sentence => splitText(sentence, longest))) {
            const longer = `${parts.at(-1) ?? ''} ${piece}`.trim()
            if (parts.length && longer.length <= longest) parts[parts.length - 1] = longer
            else parts.push(piece)
        }
        let position = 0
        const timeAt = (length) => Math.round(start + (end - start) * Math.min(1, length / text.length))
        return parts.map((part, i) => {
            const from = position
            position += part.length + 1
            return { ...passage, start: timeAt(from), end: i === parts.length - 1 ? end : timeAt(position), text: part }
        })
    })
}

const isNear = (a, b) => a.at === null || b.at === null || Math.abs(a.at - b.at) <= SAME_PLACE_SECONDS

/** How well two notes fit together: 0 for different things, 1 for the same words, 2 for exactly the same note */
export function similarity(a, b) {
    if (a.kind !== b.kind) return 0
    if (a.text === b.text && a.person === b.person && a.at === b.at) return 2
    const share = overlap(withoutTime(a.text), withoutTime(b.text))
    return share > 0.5 && isNear(a, b) ? share : 0
}

/** The same thing in other words. For lists use pairUp(): two notes may be similar and still different */
export const isSameNote = (a, b) => similarity(a, b) > 0

/**
 * Find out which entries of two lists belong together. The best pairs come first
 * and each entry is used once, so "offer for the printer" and "offer for the
 * server" stay two notes.
 *
 * @returns {Array<[any, any]>}
 */
export function pairUp(left, right, fit = similarity) {
    const candidates = left
        .flatMap(a => right.map(b => ({ a, b, value: fit(a, b) })))
        .filter(({ value }) => value > 0)
        .sort((x, y) => y.value - x.value)
    const used = new Set()
    const pairs = []
    for (const { a, b } of candidates) {
        if (used.has(a) || used.has(b)) continue
        used.add(a).add(b)
        pairs.push([a, b])
    }
    return pairs
}

/** A group holds all versions of one note: as suggested, as accepted, as changed */
export const fitGroup = (versions, note) => Math.max(...versions.map(version => similarity(version, note)))

/** Only a task has a person. Under another heading the name is a part of the text. */
export const lineOf = ({ person, text }) => person ? `${person}: ${text}` : text

const escapePattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Where a name stands in a line that has to change with it, see renameIn() */
export const nameInLine = (name) => new RegExp(isUnnamed(name) ? `(?<![\\p{L}\\p{N}])${escapePattern(name)}(?![\\p{L}\\p{N}])` : `^${escapePattern(name)}(?=: )`, 'gu')

/**
 * Somebody has said who a voice is. "Person 2" is nobody else, so it goes wherever it stands. Any other name only where it
 * says whose task it is, or who has said something: in the middle of a sentence somebody else may be meant.
 *
 * @returns {object} the same note if nothing changes
 */
export function renameIn(note, from, to) {
    const text = note.text.replace(nameInLine(from), () => to)
    const person = note.person === from ? to : note.person
    if (text === note.text && person === note.person) return note
    // The account was that of the other name
    const { userId, ...rest } = note
    return { ...rest, text, person, ...(person === note.person && userId !== undefined ? { userId } : {}) }
}

/** The same line, maybe under another heading */
export const hasSameWords = (a, b) => isNear(a, b) && (a.text === b.text || lineOf(a) === lineOf(b))

/**
 * As similarity(), but the note may stand under another heading by now: somebody has made a task of
 * a decision. That only counts for the very same words, because a task often sounds like its decision.
 * They count more than similar ones under the same heading.
 */
export function fitLater(older, note) {
    const value = similarity(older, note)
    if (value === 2 || !hasSameWords(older, note)) return value
    return older.kind === note.kind ? 1.7 : 1.4
}

/**
 * The rows of a list, as { key, note }. A note keeps its key, whatever happens to its words or its place: then it stays the
 * same element of the page, with the focus and under the mouse. Otherwise a click would hit the note that has moved there.
 */
export function keepRows(rows, notes, newKey) {
    const older = new Map(pairUp(rows.map(({ note }) => note), notes, fitLater).map(([before, note]) => [note, before]))
    const keys = new Map(rows.map(({ key, note }) => [note, key]))
    return notes.map(note => ({ key: keys.get(older.get(note)) ?? newKey(), note }))
}

/**
 * What somebody has removed. Nothing if it stands there in other words or once more, or if several things have
 * changed at once: then nobody can tell.
 *
 * @returns {object|null}
 */
export function findLost(before, now) {
    const paired = new Map(pairUp(before, now, fitLater))
    const gone = before.filter(note => !paired.has(note))
    return gone.length === 1 && paired.size === now.length && !now.some(note => isSameNote(note, gone[0])) ? gone[0] : null
}

/** An entry for the chat is { now, then }: a note as it stands in the document, and as it was sent */
export const fitEntry = ({ now }, note) => fitLater(now, note)

/** Whether the chat has it just like this */
export const isPosted = ({ then }, note) => ['kind', 'text', 'person'].every(key => then[key] === note[key])
    // Somebody else with the same name has got the message
    && (!then.userId || !note.userId || then.userId === note.userId)

/** @returns {Map<object, 'sent'|'outdated'>} the notes that are in the chat; outdated: in an older version */
export function findInChat(notes, sent) {
    return new Map(pairUp(sent, notes, fitEntry).map(([entry, note]) => [note, isPosted(entry, note) ? 'sent' : 'outdated']))
}

/** "Jonas" or "jonas wolf" → "Jonas Wolf"; null if nobody has that name, or several people do */
export function findPerson(name, people) {
    const wanted = name.trim().toLowerCase()
    const exact = people.find(person => person.toLowerCase() === wanted)
    const similar = people.filter(person => person.toLowerCase().split(/\s+/).includes(wanted))
    return exact ?? (similar.length === 1 ? similar[0] : null)
}

/** "Jonas: Räume buchen" → { person: 'Jonas Wolf', text: 'Räume buchen' }. Other words with a colon stay in the text. */
export function splitPerson(text, people) {
    const [, prefix, rest] = text.match(/^([^:]{1,60}):\s+(.+)$/s) ?? []
    const person = prefix ? findPerson(prefix, people) : null
    return person ? { person, text: rest } : { person: '', text }
}

/**
 * What the AI suggests. Without an existing passage it may be invented, so
 * nobody gets to see it.
 *
 * @param {string} answer
 * @param {Array} passages the AI has read
 * @param {string[]} others in the call, who may have a task without having said anything
 * @param {Date|null} today what "bis Mittwoch" and "nächste Woche" refer to; null if nobody knows, then the words stay as they are
 */
export function readSuggestions(answer, passages, others = [], today = new Date()) {
    const sections = noteSections()
    const people = [...new Set([...passages.map(({ name }) => name), ...others])]
    return parseAnswer(answer, sections, people).flatMap((section, i) => [...section.matchAll(NOTE_WITH_TIME)].flatMap(([, found, hours, minutes, seconds]) => {
        const text = withDigits(found.replace(NO_DATE, ''))
        // "(00:00:14 - 00:00:19)": models copy the time as it stands in the request, and "-" is no suggestion
        if (!/\p{L}/u.test(text)) return []
        const at = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
        const { kind } = sections[i]
        const isTask = kind === 'task'
        const { person, text: words } = isTask ? splitPerson(text, people) : { person: '', text }
        const place = findPlace(words, at, passages)
        return place ? [{ kind, text: nameWeeks(isTask && today ? dateSuggested(words, place, passages, today) : words, today), person: isTask ? whoDoesIt(person, words, place, passages, people) : '', at: place.start }] : []
    }))
}

/** What was said a little earlier or later belongs to it: often only the answer says until when */
const MEANING_SECONDS = 30
/**
 * "Nächsten Freitag" may be two days, and a wrong date without a hint is worse than none.
 *
 * @param {string} due the date of a task
 * @returns {{said: string, due: string, other: string}|null} what was said, and both of them; null if the date comes from
 *   something else
 */
export function findOtherMeaning(due, at, passages, today) {
    if (!due || at === null) return null
    // Somebody may speak for a minute before the other one answers
    const until = Math.max(at, passages.findLast(({ start }) => start <= at)?.end ?? at)
    const isNear = ({ start, end }) => start <= until + MEANING_SECONDS && end >= at - MEANING_SECONDS
    return passages.filter(isNear).flatMap(({ text }) => findNextWeekdays(text, today)).find(found => [found.due, found.other].includes(due)) ?? null
}

/** The AI writes "bis nächsten Freitag" as well where nobody has said it like this. Then nobody could tell why it is that day. */
function dateSuggested(words, place, passages, today) {
    const guessed = dateTask(words, today, { takesGuesses: true })
    const certain = dateTask(words, today)
    return guessed === certain || findOtherMeaning(splitDue(guessed).due, place.start, passages, today) ? guessed : certain
}

/** Everybody somebody mentions, in this order */
export const listNamed = (text, people) => (text.match(/\p{L}+/gu) ?? []).map(word => findPerson(word, people)).filter(Boolean)

/** Whoever is asked for something answers right away */
export const ANSWER_SECONDS = 10

/** "Danke Jonas, Lukas, klärst du das?": the last name before the request, otherwise one after it */
export function findAsked(request, people) {
    const [before, after] = splitAtRequest(request)
    // "Kannst du Jonas anrufen?" does not ask Jonas
    const last = after.replace(/[\s.,!?…]+$/u, '').match(/(?<!(?:mit|von|für|bei|an|auf|with|for|from|to|of|at) )(?<=[\s,])\p{L}+(?: \p{L}+)?$/u)?.[0] ?? ''
    return listNamed(before, people).at(-1) ?? listNamed(last, people)[0]
}

/** "Ich notiere, dass du das machst" */
const TO_SOMEBODY = /(?<!\p{L})(?:[Dd]u|[Ii]hr|(?<=\p{L},? )Sie|[Yy]ou)(?!\p{L})/u

/** How close to what is meant somebody has to be spoken to: "Go for it, Rosie." stands behind it */
const isBeside = (i, j) => Math.abs(i - j) <= 1

/** "Danke, Miriam." stands beside the next request and has nothing to do with it */
const IS_COURTESY = /(?<!\p{L})(?:danke|dank|thanks|thank you|hallo|hello|hi|willkommen|welcome|guten (?:morgen|tag|abend)|good (?:morning|afternoon|evening))(?!\p{L})/iu

/**
 * The one person who is spoken to by name where the task was given, see spokenTo.js.
 *
 * @returns {{person: string, words: string}|null} words: what was said there. null if nobody is spoken to, or several people
 */
function findSpokenToAbout(task, { name, text }, people) {
    const sentences = splitSentences(text)
    const fits = sentences.map(sentence => countTopics(task, sentence))
    const best = fits.indexOf(Math.max(...fits))
    const near = sentences.flatMap((sentence, i) => isBeside(i, best) && (i === best || !IS_COURTESY.test(sentence))
        ? findSpokenTo(sentence, name, people).map(({ person }) => ({ person, i }))
        : [])
    const meant = near.some(({ i }) => i === best) ? near.filter(({ i }) => i === best) : near
    const [first] = meant
    // "Den Text an Frau Huber schicken" is nothing for her
    if (!first || meant.some(({ person }) => person !== first.person) || listNamed(task, people).includes(first.person)) return null
    return { person: first.person, words: sentences.slice(Math.min(first.i, best), Math.max(first.i, best) + 1).join(' ') }
}

const MAX_ANSWERS = 5
/** Who says what right after a passage, as long as nobody pauses or asks for something else */
function listAnswers(place, passages) {
    const answers = []
    for (const next of passages.slice(passages.indexOf(place) + 1, passages.indexOf(place) + 1 + MAX_ANSWERS)) {
        if (next.start - (answers.at(-1) ?? place).end > ANSWER_SECONDS || isRequest(next.text)) break
        answers.push(next)
    }
    return answers
}

/**
 * What becomes of a request to somebody. A task in the chat notifies its person, so a wrong one counts far more than an empty field:
 * the task goes to whoever takes it on, and in case of doubt to nobody.
 *
 * @param {string} asked
 * @param {object} place the passage with the request
 * @param {string} task what it is about, as far as anybody knows
 * @returns {string|null|undefined} '' nobody, somebody has said no; null: nobody has said anything about it; undefined: that is unclear
 */
export function findTaker(asked, place, passages, task) {
    const answers = listAnswers(place, passages)
    const own = answers.findIndex(({ name }) => name === asked)
    const others = (list) => list.filter(({ name }) => name !== asked && name !== place.name)
    // "Ich schreibe das auf" is a promise as well, but about something else
    const takes = ({ text }) => !isRefusal(text) && (takesOver(text) || (isPromise(text) && countTopics(task, text) > 0))
    const before = others(own < 0 ? answers : answers.slice(0, own))
    const taker = before.find(takes)
    if (own < 0) {
        if (taker) return taker.name
        // "Nein, Anna ist auf Urlaub"
        if (before.length && isRefusal(before[0].text)) return ''
        return before.length && !isAnnouncement(before[0].text) ? undefined : null
    }
    const { text } = answers[own]
    if (taker) return isAcceptance(text) ? undefined : taker.name
    // "Anna ist da in Wien." – "Ja, die ganze Woche.": this yes is for somebody else
    if (before.length ? takes(answers[own]) : isAcceptance(text)) return asked
    // "Nein, da kann ich nicht." – "Dann mache ich es."
    if (!isRefusal(text)) return undefined
    return answers.slice(own + 1).find(answer => answer.name !== asked && takesOver(answer.text))?.name ?? ''
}

/**
 * "Jonas, kannst du drei Angebote einholen?" – "Ja, ich hole sie ein.": the AI often takes whoever asks for the one who does it.
 * If nobody is asked by name, it stays as the AI has said.
 */
function whoDoesIt(person, task, place, passages, people) {
    const found = findDoer(person, task, place, passages, people)
    // "Die Bestätigung an Frau Vogt weiterleiten" is nothing for her, unless the AI says so
    return found !== person && found && listNamed(task, people).includes(found) ? person : found
}

function findDoer(person, task, place, passages, people) {
    const { person: asked, words } = findSpokenToAbout(task, place, people) ?? {}
    const taken = person && whoTakesIt(person, task, place, passages, people, asked)
    if (!asked || (taken && taken !== asked && taken !== place.name)) return taken
    // Whoever says at once that they do it themselves only tells it to somebody
    if (isPromise(words) && taken !== asked) return taken
    const isGiven = isRequest(words) || GIVEN.test(words)
    const taker = findTaker(asked, place, passages, task)
    // "Mit einer Gruppe schon, Herr Steindl": maybe nobody asks him for anything, so only his own yes counts
    if (!isGiven && taken !== asked) return taker === asked || (taker && taken && !isPromise(place.text)) ? taker : taken
    // The AI has read more of it than these rules
    if (taker === undefined) return taken === asked ? asked : ''
    if (taker !== null) return taker
    // Whoever says nothing does not object
    return asked
}

/** "Machen Sie bitte den Aushang", "Tamara, ich brauch von dir …" */
const GIVEN = /(?<!\p{L})(?:\p{L}{3,}en sie (?:bitte|das|den|die|dann|noch)|ich br(?:a|ä)uch\p{L}*|bitte|please|go for it|i need)(?!\p{L})/iu

function whoTakesIt(person, task, place, passages, people, asked) {
    // Whoever speaks for a while may ask for one thing and tell about another
    const [meant] = splitSentences(place.text)
        .map(sentence => ({ sentence, fit: countTopics(task, sentence), isRequest: isRequest(sentence) }))
        .sort((a, b) => b.fit - a.fit || b.isRequest - a.isRequest)
    if (person !== place.name) {
        const isOwn = meant?.fit > 0 && isPromise(meant.sentence) && !TO_SOMEBODY.test(meant.sentence) && !listNamed(meant.sentence, people).includes(person)
        if (isOwn) return place.name
        // The passage may be the answer: "Thomas, geht das?" – "Mache ich."
        const before = passages[passages.indexOf(place) - 1]
        const isAnswer = before?.name === person && place.start - before.end <= ANSWER_SECONDS && isPromise(place.text) && !isRefusal(place.text)
        return isAnswer && findSpokenToAbout(task, before, people)?.person === place.name ? place.name : person
    }
    if (isPromise(place.text) || !meant?.isRequest) return person
    const answer = passages[passages.indexOf(place) + 1]
    const hasAnswered = answer && answer.name !== person && answer.start - place.end <= ANSWER_SECONDS
    if (asked) return person
    const named = findAsked(meant.sentence, people.filter(name => name !== person))
    if (named) {
        const taker = findTaker(named, place, passages, task)
        return taker === undefined ? '' : taker ?? named
    }
    return (hasAnswered && isAcceptance(answer.text) ? answer.name : '')
}

/** @returns {object|undefined} the passage a suggestion comes from */
function findPlace(text, at, passages) {
    const findBest = (candidates) => {
        const hits = candidates.map(passage => countTopics(text, passage.text))
        const most = Math.max(...hits)
        return { passage: candidates[hits.indexOf(most)], most }
    }
    const named = passages.findIndex(({ start }) => start === at)
    // The AI sometimes names the passage next to the right one …
    if (named >= 0) return findBest([named, named - 1, named + 1].map(i => passages[i]).filter(Boolean)).passage
    // … or its end, and small models now and then just some time in between. Then only the words can tell. Where as many of them stand
    // near that time it is there: what was decided in the end stands earlier as well, with another day.
    const inside = passages.findIndex(({ start, end }) => start < at && at <= end)
    const near = inside < 0 ? [] : [inside, inside - 1, inside + 1].map(i => passages[i]).filter(Boolean)
    const { passage, most } = findBest([...near, ...passages])
    return most >= MIN_SAID && most >= countTopics(text, text) * MIN_SHARE_SAID ? passage : undefined
}

/** "bestellt" and "Bestellung", "Budget" and "Budgetfrage" */
export function isKin(a, b) {
    const shorter = Math.min(a.length, b.length)
    let same = 0
    while (same < shorter && a[same] === b[same]) same++
    return a === b || (same >= 5 && same >= Math.min(6, shorter))
}

/** What a note is about, with "12.000" as one number */
function topicsOf({ text }) {
    const words = wordsOf(withoutTime(text).replace(/(\d)[.,](?=\d{3}(?!\d))/g, '$1'))
    return [...words].filter(word => word.length >= 4 || /^\d+$/.test(word))
}
const countKin = (words, others) => words.filter(word => others.some(other => isKin(word, other))).length

/**
 * People write down in their own words what the AI suggests later: "Presseaussendung schreiben". So one word out of
 * two is enough here, and close by even one of three, or a single one if it is a task of the same person.
 *
 * Only together with pairUp(), and only for what stands in the document: what was dismissed may have been wrong.
 * Measured with 20 answers of a local model about three conversations: 287 of 359 repetitions go, 175 with
 * similarity() alone. When one of the notes was left out, what the AI suggested about it was still there, except
 * once in 266 cases, and that stood in another note as well.
 */
function fitWritten(note, suggestion) {
    const exact = similarity(note, suggestion)
    if (exact || note.kind !== suggestion.kind || !isNear(note, suggestion)) return exact
    const [written, suggested] = [topicsOf(note), topicsOf(suggestion)]
    const share = Math.min(countKin(written, suggested), countKin(suggested, written)) / (Math.min(written.length, suggested.length) || 1)
    const isHere = note.at !== null && suggestion.at !== null && Math.abs(note.at - suggestion.at) <= HERE_SECONDS
    const isSamePerson = note.person && note.person === suggestion.person
    if (isHere && isSamePerson) return share
    return share >= (isHere ? 1 / 3 : 1 / 2) ? share : 0
}

/** Nobody writes down later what was said before that */
const LOOK_BACK_SECONDS = 180

/**
 * When it was said what somebody has typed. A new note begins with the time of the proposed sentence, but many people
 * replace that sentence with something else, and then the time would lead to the wrong place.
 */
export function findTimeOf(note, passages) {
    if (note.at === null) return null
    const topics = topicsOf(note)
    const score = (passage) => {
        const hits = passage ? countKin(topics, topicsOf(passage)) : 0
        // Whoever has a task has usually said something about it
        return hits && note.kind === 'task' && passage.name === note.person ? hits + 1 : hits
    }
    const recent = passages.filter(({ start }) => Math.abs(start - note.at) <= LOOK_BACK_SECONDS)
    const best = recent.reduce((a, b) => score(b) >= score(a) ? b : a, null)
    return score(best) >= MIN_TOPICS && score(best) > score(passages.findLast(({ start }) => start <= note.at)) ? best.start : note.at
}

/** One word may be anything */
const MIN_TOPICS = 2
/** Of what somebody is typing, so much has to stand in the other note */
const MIN_SHARE_TYPED = 1 / 2

/**
 * Whether somebody is about to write down what stands there already, for a hint: two people often do that in the same moment.
 *
 * @param {object} note as it stands in the form
 * @param {Array} notes in the document
 * @returns {object|null} that note
 */
export function findTwin(note, notes) {
    const topics = topicsOf(note)
    if (topics.length < MIN_TOPICS) return null
    const fits = notes.map(other => ({ other, fit: countKin(topics, topicsOf(other)) >= topics.length * MIN_SHARE_TYPED ? fitWritten(other, note) : 0 }))
    const best = fits.reduce((a, b) => b.fit > a.fit ? b : a, { fit: 0 })
    return best.other ?? null
}

/** Sentence by sentence has its own time, but captions may still correct it a little */
const SAME_MOMENT_SECONDS = 2

/** Whether somebody has written down this sentence already. Then the same button is meant for something else. */
export function isWrittenDown({ kind, text, person = '', at }, notes) {
    const topics = topicsOf({ text })
    const isAbout = note => note.kind === kind && note.at !== null && Math.abs(note.at - at) <= SAME_MOMENT_SECONDS && countKin(topics, topicsOf(note)) > 0
    return notes.some(isAbout) || findTwin({ kind, text, person, at }, notes) !== null
}

/** A key point that says hardly more than another note, whatever kind that one has. For decisions and tasks the kind is worth something. */
export function isToldBy(note, suggestion) {
    if (suggestion.kind !== 'point' || !isNear(note, suggestion)) return false
    const topics = topicsOf(suggestion)
    const known = countKin(topics, topicsOf(note))
    return known > 0 && known >= topics.length * 0.75
}

/**
 * The AI often writes down a task as a decision or a key point as well: "Miriam bestellt die Kartons bis Montag".
 * Such a one says who does it, or until when, and at least half of its words are in the task. "Die alten Lizenzen
 * werden gekündigt" stays a decision, whoever has to do it. The place alone is not enough: people often decide
 * something and say at once who does it. Measured with a local model: 42 of 51 repeated decisions go, but none
 * of 44 real ones, and none of 76 key points of a real conversation.
 */
function isRepeated(note, task, today) {
    if (!isNear(note, task)) return false
    const { text, due } = takeDeadline(note.text, today ?? new Date())
    const names = [...wordsOf(task.person)].filter(word => /^\p{L}{3,}$/u.test(word))
    const isNamed = names.some(name => wordsOf(text).has(name))
    if (!isNamed && (!due || due !== splitDue(task.text).due)) return false
    const topics = topicsOf({ text }).filter(word => !names.includes(word))
    const repeated = countKin(topics, topicsOf(task))
    return repeated > 0 && repeated >= topics.length / 2
}

/** So that a suggestion is still the same one after the AI has found other words for it */
export const newId = () => Math.random().toString(36).slice(2, 12)

/** The same task, once from the request and once from the answer. "An offer for the printer" and "for the server" are two. */
function isAskedAndAnswered(a, b) {
    if (a.kind !== 'task' || b.kind !== 'task' || !a.person || a.person !== b.person || a.at === b.at || Math.abs(a.at - b.at) > HERE_SECONDS) return false
    const [some, others] = [topicsOf(a), topicsOf(b)]
    const size = Math.min(some.length, others.length)
    return size > 0 && Math.min(countKin(some, others), countKin(others, some)) >= size * 0.75
}

/**
 * The newer answer replaces what nobody has touched in the part the AI has read.
 *
 * @param {object} options
 * @param {Array} options.suggestions shown so far
 * @param {Array} options.found in the new answer, each with an `id` of its own. This may run several
 *   times for one answer, see createSharedNotes(), so it must not make them up.
 * @param {Array<Array>} options.handled dismissed or removed, as groups of versions, see
 *   fitGroup(); these never come back
 * @param {Array<Array>} options.written what stands in the document, also as groups of versions;
 *   the same thing in other words is not suggested either
 * @param {{from: number, to: number}} options.range what the AI has read
 * @param {Array} options.passages the AI has read
 * @param {Date|null} options.today what "bis Mittwoch" refers to; null if nobody knows
 * @returns {Array} with an `id` for each
 */
export function updateSuggestions({ suggestions, found, handled, written = [], range, passages = [], today = new Date() }) {
    const isRead = ({ at }) => at >= range.from && at <= range.to
    const kept = suggestions.filter(note => !isRead(note))
    const tasks = [...found, ...kept, ...handled.flat(), ...written.flat()].filter(({ kind }) => kind === 'task')
    // Then it stays a decision, also if it sounds just like the task
    const isDecided = ({ at }) => isDecision(passages.find(({ start }) => start === at)?.text ?? '')
    // The AI sometimes says the same thing twice. With a date it says more. Two people who do the same are two tasks.
    const isSaidTwice = (a, b) => (similarity(a, b) >= 1 && (a.person === b.person || !a.person || !b.person)) || isAskedAndAnswered(a, b)
    const hasDue = ({ text }) => Boolean(splitDue(text).due)
    const distinct = found
        .filter((note, i) => !found.some((other, j) => other !== note && isSaidTwice(other, note) && (hasDue(other) === hasDue(note) ? j < i : hasDue(other))))
        .filter(note => note.kind === 'task' || isDecided(note) || !tasks.some(task => isRepeated(note, task, today)))
    const fit = (group, note) => written.includes(group) ? Math.max(...group.map(version => fitWritten(version, note))) : fitGroup(group, note)
    const known = pairUp([...handled, ...written, ...kept.map(note => [note])], distinct, fit).map(([, note]) => note)
    const latest = distinct.filter(note => !known.includes(note) && !written.flat().some(version => isToldBy(version, note)))
    // Somebody may be about to accept the older version
    const ids = new Map(pairUp(suggestions.filter(isRead), latest).map(([older, note]) => [note, older.id]))
    return [...kept, ...latest.map(note => ({ ...note, id: ids.get(note) ?? note.id }))]
}

/** The more accurate text has other sections, and some of them begin a little earlier or later */
const NEAR_SECONDS = 30
/** Text appears a moment after the voice */
const TOLERANCE_SECONDS = 3

/**
 * Where a note comes from. Its time leads to the right place, or close to it: then the words decide.
 *
 * @param {{text: string, at: number|null}} note without a time if somebody has removed it in the document
 * @returns {number} index in the passages, -1 if there is no such place
 */
export function findPassage(note, passages) {
    const { at } = note
    if (at === null) return -1
    const exact = passages.findLastIndex(({ start }) => start === at)
    if (exact >= 0) return exact
    const usual = passages.findLastIndex(({ start }) => start <= at + TOLERANCE_SECONDS)
    const score = ({ start, end, text }) => start - NEAR_SECONDS <= at && end + NEAR_SECONDS >= at ? countSaid(note, text) : 0
    return passages.reduce((best, passage, i) => score(passage) > (passages[best] ? score(passages[best]) : 0) ? i : best, usual)
}

/** How many of the words of a note were said there */
export const countSaid = (note, text) => countKin(topicsOf(note), topicsOf({ text }))

/** @returns {string} who said what a note is about, '' if nobody knows */
export const speakerFor = (note, passages) => passages[findPassage(note, passages)]?.name ?? ''

/** What was said at the place of a note: the sentence that fits best, and one next to it */
export function quoteFor(note, passages) {
    const passage = passages[findPassage(note, passages)]
    const { text } = note
    if (!passage) return ''
    const sentences = splitSentences(passage.text)
    const hits = sentences.map(sentence => countTopics(text, sentence))
    const best = hits.indexOf(Math.max(...hits))
    const isBeforeBetter = (hits[best - 1] ?? -1) > (hits[best + 1] ?? -1)
    return sentences.slice(isBeforeBetter ? best - 1 : best, isBeforeBetter ? best + 1 : best + 2).join(' ')
}

/**
 * What was said about a note that somebody is typing. Nothing if nobody has said that: the words that were proposed
 * before would stand below something else.
 *
 * @returns {{at: number|null, quote: string}}
 */
export function findSaid(note, passages) {
    const at = findTimeOf(note, passages)
    const quote = quoteFor({ text: note.text, at }, passages)
    return { at, quote: countKin(topicsOf(note), topicsOf({ text: quote })) ? quote : '' }
}

/**
 * The part of the transcript the AI reads now.
 *
 * @param {Array} passages of the whole transcript, see cutPassages()
 * @param {number} since where the current part begins
 * @returns {{text: string, passages: Array, next: number|null}} next: where to go
 *   on if there is more text than fits
 */
export function windowFrom(passages, since) {
    const within = []
    let text = ''
    for (const passage of passages.filter(({ start }) => start >= since)) {
        const { name, start, end } = passage
        const added = `${text && '\n'}${name} ${timeRange({ startTime: start, endTime: end })}\n${passage.text}`
        if (text.length + added.length > MAX_WINDOW) {
            // Half of it is read again: what the AI overlooks once, it may find the second time
            return { text, passages: within, next: within[Math.ceil(within.length / 2)].start }
        }
        text += added
        within.push(passage)
    }
    return { text, passages: within, next: null }
}
