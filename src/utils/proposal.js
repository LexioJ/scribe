import { takeDeadline } from './deadline.js'
import { ANSWER_SECONDS, findAsked, findTaker, listNamed } from './notes.js'
import { withDigits } from './phrase.js'
import { splitSentences } from './sections.js'
import { asQuestion, COURTESY, isAgreement, isDecision, isGoodbye, isPromise, isRefusal, isRequest, isSearch, isUnsettled, soundsSettled, withoutAsking, withoutGoodbye } from './spoken.js'
import { findSpokenTo } from './spokenTo.js'

/**
 * What the buttons to write something down propose. People press them some seconds after the sentence they mean, and
 * by then somebody else is speaking. So it is the last sentence that sounds like a decision, a task or a question, and for
 * a note the last fact.
 *
 * Measured with 55 sentences of three invented meetings: pressed at once, all of them are proposed, after six seconds
 * 43. The last sentence of all was the right one in 46 and 13 cases.
 *
 * A passage is { name, start, end, text }, with `isOver: false` as long as somebody is still speaking.
 */

/** Whatever was said before has been settled, or forgotten */
const RECENT_SECONDS = 45
const countWords = (text) => text.split(/\s+/).filter(Boolean).length
/** "Ja, das mache ich" does not say what */
const countTopics = (text) => (text.match(/\p{L}{5,}/gu) ?? []).length
const MIN_TOPICS = 2
/** "Ja." alone tells nothing */
const listLong = (text) => splitSentences(text).filter(sentence => countWords(sentence) > 3)
const longestOf = (sentences) => sentences.reduce((longest, sentence) => sentence.length > longest.length ? sentence : longest, '')
const findLongest = (text) => longestOf(listLong(text))

const from = ({ name, start }, text) => text ? { text, person: name, at: start } : null

/** The last sentence somebody finished */
export function latestSentence(passages) {
    for (const passage of [...passages].reverse()) {
        const text = listLong(passage.text).at(-1)
        if (text) return from(passage, text)
    }
    return { text: '', person: '', at: 0 }
}

/** Speech recognition corrects a sentence before it is finished */
export function isSameSentence(a, b) {
    const [words, others] = [a, b].map(text => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []))
    const size = Math.min(words.size, others.size)
    return size > 0 && [...words].filter(word => others.has(word)).length >= size / 2
}

/** "Wer informiert die Presse?" – "Sofia, übernimmst du das?" – "Ja, ich schreibe …", or "Können wir …?" – "Nein, …" */
function isSettledBy(passages, i) {
    const isNear = (next, last) => next && next.start - last.end <= ANSWER_SECONDS
    const [asked, answer, next] = passages.slice(i, i + 3)
    if (!isNear(answer, asked) || answer.name === asked.name || isUnsettled(asked.text) || isUnsettled(answer.text)) return false
    if (isPromise(answer.text) || /^(?:ja|nein|doch|yes|no)(?!\p{L})/iu.test(answer.text)) return true
    return isRequest(answer.text) && isNear(next, answer) && next.name !== answer.name && isPromise(next.text)
}

/** Only the answer shows that a question is open: "Das klären wir beim nächsten Mal." So it is the question before that. */
function findQuestion(passages, i) {
    const question = splitSentences(passages[i].text).map(asQuestion).findLast(Boolean)
    return question && !isSettledBy(passages, i) ? from(passages[i], question) : null
}

/** It only goes into a form, and there stands what it may mean as well */
const LOOKED_AT = { takesGuesses: true }
const hasDeadline = (sentence) => takeDeadline(sentence, new Date(), LOOKED_AT).due !== ''

/** "Das geht sich bis Freitag aus", "bis Mittwoch hast du das", but not "die Anmeldungen laufen noch bis Freitag" */
const IS_ABOUT_IT = /(?<!\p{L})(?:ich|wir|du|ihr|sie|i|we|you)(?!\p{L})/iu
/** "Kannst du drei Angebote einholen?" – "Ja, bis Mittwoch.": the request says what, and the answer until when */
function answeredDue(passages, i, today) {
    const [asked, answer] = [passages[i], passages[i + 1]]
    if (!answer || answer.name === asked.name || answer.start - asked.end > ANSWER_SECONDS) return {}
    const deadlines = splitSentences(answer.text).map(sentence => takeDeadline(sentence, today, LOOKED_AT))
    const { due } = deadlines.find(({ due, text }) => due && (IS_ABOUT_IT.test(text) || countTopics(text) === 0)) ?? {}
    return due ? { due } : {}
}

/** "Ja, das mache ich", "ich kümmere mich darum": it does not say what */
const ONLY_YES = /^(?:(?:ja|gut|okay|ok|klar|gerne?|natürlich|yes|sure)[,.!]? )*(?:(?:das|es) \p{L}+ ich|ich \p{L}+ (?:das|es|mich darum)|mach[e]? ich|i(?:['’]ll| will| can) do (?:it|that|this))(?: (?:gerne?|dann|schon|gleich|noch|heute|morgen))*[.!]?$/iu

/** Whoever is asked, or has taken it on instead, see findTaker() */
function whoIsAsked(request, passages, i, people) {
    const { name } = passages[i]
    const [spokenTo, ...others] = new Set(findSpokenTo(request, name, [...new Set([...people, name])]).map(({ person }) => person))
    const asked = (others.length ? null : spokenTo) ?? findAsked(request, people) ?? ''
    const taker = asked && findTaker(asked, passages[i], passages, request)
    return taker === undefined ? '' : taker ?? asked
}

/** The person who has promised it, or somebody who was named. Nobody is better than whoever only talks about it. */
function findTask(passages, i, people, today) {
    const passage = passages[i]
    const sentences = splitSentences(passage.text)
    // "Das schaffe ich nicht" sounds like one
    const promise = isRefusal(passage.text) ? undefined : sentences.findLast(isPromise)
    const before = passages[i - 1]
    const isAnswer = before && before.name !== passage.name && passage.start - before.end <= ANSWER_SECONDS
    const asked = isAnswer && (splitSentences(before.text).findLast(sentence => isRequest(sentence) || isSearch(sentence))
        // Speech recognition has spoiled the request: "Lukas Cleo mit der Technik …"
        ?? (promise && ONLY_YES.test(promise) ? findLongest(before.text) : ''))
    const accepted = () => ({ ...from(before, asked), person: passage.name, ...answeredDue(passages, i - 1, today) })
    if (promise) {
        if (asked && (countTopics(asked) >= countTopics(promise) || ONLY_YES.test(promise))) return accepted()
        if (countWords(promise) > 3) return from(passage, promise)
    }
    const request = sentences.findLast(isRequest)
    if (request) return { ...from(passage, request), person: whoIsAsked(request, passages, i, people), ...answeredDue(passages, i, today) }
    const dated = listLong(passage.text).findLast(hasDeadline)
    // "Gerne. Das geht sich bis Freitag aus."
    if (dated && asked && countTopics(takeDeadline(dated, today, LOOKED_AT).text) === 0) return accepted()
    return dated && !isGoodbye(dated, people) ? { ...from(passage, dated), person: listNamed(dated, people)[0] ?? '' } : null
}

/** "Das ist hiermit beschlossen": only that they have decided it */
const THAT_IT_IS = /hier ?mit|besch\p{L}+|entschieden|einverstanden|genehmigt|abgemacht|decided|agreed|approved/giu

/** "Gut, dann beschließen wir:" What comes now is the decision. "Dann beschließen wir das" is about something before. */
const ANNOUNCEMENT = /(?:beschlie(?:ß|ss)en wir|wir beschlie(?:ß|ss)en|we (?:have )?decided?)(?: (?:also|hiermit|jetzt|nun|so|then|now))*(?:,? (?:dass|that))?[\s,:.…]*$/iu

/**
 * "Der Eintritt ist frei, da sind wir uns einig, oder?" – "Ja, auf jeden Fall." – "Einverstanden.": nobody has said a word
 * that sounds like a decision. So it is what somebody has said before two others agree. One yes is not enough: it answers
 * anything.
 */
function findAgreed(passages, i) {
    const isAnswer = (answer, before) => answer && isAgreement(answer.text) && answer.start - before.end <= ANSWER_SECONDS
    const [said, first, second] = passages.slice(i, i + 3)
    if (!isAnswer(first, said) || !isAnswer(second, first) || new Set([said, first, second].map(({ name }) => name)).size < 3) return null
    const text = withoutAsking(listLong(said.text).at(-1) ?? '')
    const isOther = [isPromise, isRequest, isSearch, isUnsettled, asQuestion].some(test => test(text))
    return isOther || countTopics(text) === 0 ? null : from(said, text)
}

/** The sentence that says what they have decided */
function findDecision(passages, i) {
    const passage = passages[i]
    if (!isDecision(passage.text)) return findAgreed(passages, i)
    // "Den geben wir zurück. Das ist hiermit beschlossen."
    const telling = listLong(passage.text).filter(sentence => countTopics(sentence.replace(THAT_IT_IS, '')) >= MIN_TOPICS)
    // Somebody may have said something else in the same breath, and longer
    const saysWhat = longestOf(telling.filter(sentence => isDecision(sentence) && NAMES_SOMETHING.test(sentence))) || longestOf(telling)
    const text = saysWhat || findLongest(passage.text)
    // Whoever is still speaking is about to say what
    if (countTopics(text) >= MIN_TOPICS || passage.isOver === false || ANNOUNCEMENT.test(passage.text)) return from(passage, text)
    if (!text) return null // "Einverstanden."
    const earlier = passages.slice(0, i).filter(({ end, text }) => passage.start - end <= RECENT_SECONDS && countTopics(findLongest(text)) >= MIN_TOPICS)
    const what = earlier.findLast(({ text }) => isDecision(text)) ?? earlier.at(-1)
    return what ? from(what, findLongest(what.text)) : from(passage, text)
}

/** A noun in the middle of a German sentence: "Der Saal ist da noch frei" */
const NAMES_SOMETHING = /[\p{L},] \p{Lu}\p{Ll}{2,}/u
/** "Wir machen das so" does not */
export const tellsWhat = (text) => countTopics(text) >= MIN_TOPICS || NAMES_SOMETHING.test(text)
const hasNumber = (text) => /\d/.test(withDigits(text))

/**
 * A note is a fact. Requests and promises, questions and decisions have buttons of their own. With several facts in a row
 * the one with the number: "5.000 Euro sind reserviert. Das sollte reichen."
 */
function findPoint(passages, i) {
    if (isDecision(passages[i].text)) return null
    const facts = listLong(passages[i].text).filter(sentence => tellsWhat(sentence)
        && ![isPromise, isRequest, isSearch, asQuestion].some(test => test(sentence)) && !COURTESY.test(sentence))
    return from(passages[i], facts.findLast(hasNumber) ?? facts.at(-1))
}

const FINDERS = { question: findQuestion, task: findTask, decision: findDecision, point: findPoint }

/**
 * @returns {{text: string, person: string, at: number, due: string|undefined}|null} the latest that sounds like this kind, null if
 *   nothing does. due: only if a task has to be done until then, and its text does not say so.
 * @param {(found: {text: string, person: string, at: number}) => boolean} isSettled whether this one is written down already
 */
export function findMeant(kind, passages, people = [], today = new Date(), isSettled = () => false) {
    const find = FINDERS[kind]
    const now = passages.at(-1)?.end
    // "Danke euch, bis Samstag" is no task that has to be done until then
    const about = kind === 'point' ? passages : passages.map(passage => ({ ...passage, text: splitSentences(passage.text).filter(sentence => !isGoodbye(sentence, people, { isAnswer: true })).map(withoutGoodbye).join(' ') }))
    for (let i = passages.length - 1; find && i >= 0 && now - passages[i].end <= RECENT_SECONDS; i--) {
        const found = find(about, i, people, today)
        if (found && !isSettled(found)) return found
    }
    return null
}

/** What the last sentence has to sound like at least. "Das wissen wir noch nicht" is about a question. */
const NONE = {
    decision: text => !isDecision(text) && !soundsSettled(text),
    question: text => asQuestion(text) === '' && !isUnsettled(text),
    // Somebody may still be about to say who does it. "Na dann kauft's die Tore" settles it as well.
    task: (text, isOver) => isOver !== false && !isPromise(text) && !isRequest(text) && !isDecision(text) && !soundsSettled(text),
}

/**
 * … otherwise the last sentence. Whoever has said it is probably not the one who does it. But a finished question is
 * surely no decision and no task: then nothing is better. The same for any other sentence that does not sound as if something
 * was settled with it: when people only agree ("Ja, auf jeden Fall."), "Der Bezirk sagt, der Verein." stood there as a decision,
 * and "Anna Berger bestellt die Unterlagen" as an open question.
 */
export function withoutHint(kind, { text, at, isOver }) {
    const isQuestion = ['decision', 'task'].includes(kind) && isOver !== false && !isRequest(text) && asQuestion(text) !== ''
    // "Das ist hiermit beschlossen": what?
    const rest = text.replace(THAT_IT_IS, '')
    const saysNothing = rest !== text && countTopics(rest) === 0
    const isNone = kind !== 'point' && (isGoodbye(text) || (NONE[kind]?.(text, isOver) ?? false))
    return { text: isQuestion || saysNothing || isNone ? '' : text, person: '', at }
}
export const latestFor = (kind, passages, people, today) => findMeant(kind, passages, people, today) ?? withoutHint(kind, latestSentence(passages))

/**
 * What was said last, for whoever has meant another sentence.
 *
 * @returns {Array<{text: string, person: string, at: number, by: string}>} the newest first; for a task with whoever has promised it or was asked
 */
export function listRecent(kind, passages, people = [], count = 4) {
    const personOf = (text, name) => isPromise(text) ? name : isRequest(text) ? findAsked(text, people) ?? '' : ''
    return passages.toReversed()
        .flatMap(({ name, start, text }) => listLong(text).reverse().map(sentence => ({ text: sentence, person: kind === 'task' ? personOf(sentence, name) : '', at: start, by: name })))
        .slice(0, count)
}

const TESTS = { question: text => asQuestion(text) !== '', task: text => isPromise(text) || isRequest(text), decision: isDecision }
export const soundsLike = (kind, text) => TESTS[kind]?.(text) ?? false
