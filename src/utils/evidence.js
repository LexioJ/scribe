/**
 * What was said about a line of the minutes, so that whoever checks the draft of the AI need not look for it.
 *
 * Without AI: that would take minutes, and it could make the passage up. In conversations somebody else had invented for
 * this, the right place stood below 57 of 60 entries, and below 54 of 61 lines of a real model. Before you change a rule,
 * measure with `minutes-bench/evidence-lines.mjs check` and `evidence-fresh.mjs truth` in the maintainer's test folder, and afterwards
 * with new conversations: what the rules were made with always looks better.
 */
import { findNewNumbers, isValueIn, listValues } from './draftCheck.js'
import { ANSWER_SECONDS, isKin, splitPerson } from './notes.js'
import { splitSentences } from './sections.js'
import { asQuestion, isAnnouncement, isDecision, isPlan, isPromise, isTold, isUnsettled } from './spoken.js'
import { plainNumbers } from './phrase.js'
import { findDigits } from './spokenDigits.js'
import { findTimes } from './spokenTimes.js'
import { isRelated, listTopics } from './topicWords.js'
import { parseHeading } from './transcriptDocument.js'

/** Without punctuation, a whole speech looks like one sentence, and in two hundred words there is something about everything */
const MAX_WORDS = 25
const STEP = 5
/** Somebody proposes something, and it is decided a while later */
const TOGETHER_SECONDS = 60
/** Dictations have no times. And where all times are the same, nobody says so many sentences in a minute. */
const TOGETHER_SENTENCES = 5
const MOST_SENTENCES = 40
/** "Passt, bis nächste Woche" is an answer, a longer speech only if it is a promise */
const MAX_ANSWER_WORDS = 8
/** The beginning of a longer speech says too little about where something is */
const LONG_SPEECH_SECONDS = 60
/** Request and answer, and what was changed later. More nobody reads. */
const MAX_PLACES = 4
/** What a second place has to add, compared to a word that occurs only once */
const MIN_GAIN = 0.7
/** Of what a line is about, so much must have been said, and for what only comes closest so much */
const MIN_SHARE = 0.4
const MIN_NEAR = 0.25
/** What is shown around a quote: so many speeches before and after it, more of them until it is settled, and of each only a line. More is a wall of text. */
const AROUND = 2
const MOST_AFTER = 6
const WORDS_AROUND = 15
/** Of the speech it stands in, so many letters before and after the quote */
const MAX_AROUND = 120
/** The AI likes to choose other verbs, but hardly ever other nouns */
const NO_NOUN = 0.5
/** So much of what a line is about has to stand where another day or amount was named for it, and so little where its own one was */
const SAME_MATTER = 0.3
const OTHER_MATTER = 0.35
/** Sentences of a dictation in which somebody may still correct what was said */
const CORRECTED_WITHIN = 2

/**
 * Who has said what, and the sentences or parts of them a passage may consist of. `speech` is the place of the speech in the list.
 *
 * @returns {{speeches: Array<{name: string, start: number|null, end: number|null, blocks: string[]}>,
 *   units: Array<{name: string, at: number|null, text: string, speech: number, sentence: number, words: string[], from: number,
 *   to: number, isAnnouncement: boolean}>}} words: of the whole sentence, from and to: which of them these are
 */
function readBody(body) {
    const speeches = []
    for (const block of body.split('\n')) {
        const heading = parseHeading(block)
        if (heading) speeches.push({ ...heading, blocks: [] })
        else if (!speeches.length) speeches.push({ name: '', start: null, end: null, blocks: [] })
        if (!heading && block.trim()) speeches.at(-1).blocks.push(block.trim().replace(/\s+/g, ' '))
    }
    const units = []
    let sentence = 0
    speeches.forEach(({ name, start, end, blocks }, speech) => {
        const { length } = blocks.join(' ')
        let position = 0
        for (const whole of blocks.flatMap(splitSentences)) {
            sentence++
            const words = whole.split(' ')
            const last = Math.max(0, words.length - MAX_WORDS)
            let before = position
            for (let from = 0; ;) {
                const at = end - start > LONG_SPEECH_SECONDS ? Math.floor(start + (end - start) * before / length) : start
                const part = { words, from, to: Math.min(from + MAX_WORDS, words.length) }
                const text = write([part])
                units.push({ name, at, text, speech, sentence, ...part, isAnnouncement: isAnnouncement(text) })
                if (from === last) break
                const next = Math.min(from + STEP, last)
                before += words.slice(from, next).reduce((sum, word) => sum + word.length + 1, 0)
                from = next
            }
            position += whole.length + 1
        }
    })
    return { speeches, units }
}

/** "… dann verschieben wir den Umzug … auf April": parts of what somebody has said, with dots where something is missing */
function write(parts) {
    return parts.map(({ words, from, to }, i) => {
        const next = parts[i + 1]
        const isCut = to < words.length || (next && next.from > 0) || next?.isLater
        return `${!i && from ? '… ' : ''}${words.slice(from, to).join(' ')}${isCut ? ' …' : ''}`
    }).join(' ')
}

/** "Half past two", "2:30 p.m." and "14:30" are the same, and so are "fourteen fifty" and "$1,450". Not in German: "um sechs statt um dreiviertel sechs" is about six. */
function withPlainNumbers(text) {
    const times = findTimes(text).filter(({ minutes, text: said }) => minutes % 60 && !/halb|viertel|vor|nach|uhr/i.test(said))
    const timed = times.reduceRight((left, { minutes, text: said, index }) => `${left.slice(0, index)}${Math.floor(minutes / 60) || 12}${String(minutes % 60).padStart(2, '0')}${left.slice(index + said.length)}`, text)
    return findDigits(plainNumbers(timed), 2).reduceRight((left, { text: said, digits, index }) => digits.length > 4 ? left : left.slice(0, index) + digits + left.slice(index + said.length), plainNumbers(timed))
}

/** Of several sentences about the same matter, one that settles it */
const SOUNDS = {
    decision: ({ text }) => isDecision(text) ? 1 : isPlan(text) ? 0.4 : 0,
    question: ({ text }) => asQuestion(text) ? 0.5 : 0,
    task: ({ name, text }, person) => !name || name !== person ? 0 : isPromise(text) || text.split(' ').length <= MAX_ANSWER_WORDS ? 1 : 0.6,
}

/**
 * @param {string} body the transcript without its title, see readTranscript()
 * @returns {{find: Function, findOtherValue: Function, findNearest: Function, findNumbers: Function, listAround: Function, isReliable: boolean}}
 *   find: (line, kind) => [{ name, at, text }], what was said about a line: mostly one or two places, or none. `kind` as in noteKinds.js, if
 *   the section has one. No name and time in dictations.
 *   findNearest: the same where nothing was found: what comes closest. For 10 of 11 right lines it was the right place, only said in other words.
 *   findOtherValue: (line, kind) => a day, time or amount of the line that was named for something else, and the one that was named for this
 *   findNumbers: (text) => the same for the days and amounts in a summary
 *   listAround: (passages) => [{ name, at, parts: [{ text, isQuote }] } | null], what was said before and after. null: something is left out
 *   isReliable: if nothing is found, it probably was not said. Not so in Chinese, Korean or Hindi, where words cannot be told apart like this.
 */
export function createEvidence(body) {
    const { speeches, units } = readBody(body)
    const people = [...new Set(units.map(({ name }) => name).filter(Boolean))]
    const names = new Set(people.flatMap(name => name.toLowerCase().split(/[^\p{L}]+/u)))
    // Where each word was said. "Woche" has nothing to do with the "Projektwoche", so times have a list of their own.
    const [matters, times] = [new Map(), new Map()]
    const nouns = new Set()
    /** Days and amounts, but not "drei Angebote" */
    const numbersAt = units.map(() => [])
    units.forEach(({ text }, i) => {
        for (const [word, { isNoun, isTime, isCount, unit }] of listTopics(withPlainNumbers(text), names)) {
            const placesOf = isTime ? times : matters
            if (!placesOf.has(word)) placesOf.set(word, [])
            placesOf.get(word).push(i)
            if (isNoun) nouns.add(word)
            if (/^\d/.test(word) && !isCount) numbersAt[i].push({ word, unit })
        }
    })
    const placesWith = (placesOf, belongs) => remember(word => new Set([...placesOf].flatMap(([other, places]) => belongs(word, other) ? places : [])))
    const [findMatter, findTime] = [matters, times].map(placesOf => placesWith(placesOf, isRelated))
    // Where little fits, a part of another word leads astray: rooms for a training have nothing to do with the "Serverraum"
    const findKin = placesWith(matters, isKin)
    const isKnownNoun = remember(word => [...nouns].some(noun => isRelated(word, noun)))
    /** 1 for a word that was said once. The agenda names every topic, but only words that are used all the time. */
    const rarityOf = (places) => Math.min(1, Math.max(0.1, Math.log((units.length + 1) / (places.size + 0.5)) / Math.log(units.length + 1))) ** 1.5

    /** What a text is about, where that was said, and how much it tells */
    function readTopics(text, isNear = false) {
        const topics = [...listTopics(withPlainNumbers(text), names)].map(([word, { isNoun, isFirst, isTime, isCount, unit }]) => (
            { word, unit, isNoun: isNoun || (isFirst && isKnownNoun(word)), isTime, isNumber: /^\d/.test(word), isCount, places: (isTime ? findTime : isNear ? findKin : findMatter)(word) }
        ))
        const hasNouns = topics.some(({ isNoun, isTime }) => isNoun && !isTime) // English has only names
        for (const topic of topics) topic.weight = rarityOf(topic.places) * (hasNouns && !topic.isNoun && !topic.isTime ? NO_NOUN : 1)
        return { topics, hasNouns }
    }
    const weigh = (some) => some.reduce((sum, { weight }) => sum + weight, 0)

    /** A summary puts several places together, but a day or an amount was said in one. That is what people check first in it. */
    function findNumbers(text) {
        const places = new Set(splitSentences(text).flatMap((sentence) => {
            const { topics } = readTopics(sentence)
            const topicsAt = (i) => topics.filter(({ places }) => places.has(i))
            return topics.filter(({ isNumber, isCount }) => isNumber && !isCount).flatMap(({ word, unit, places: said }) => {
                // Alone, a number may be anything, unless it was said only once
                const isOnly = new Set([...said].map(i => units[i].sentence)).size === 1
                const candidates = [...said].filter(i => !units[i].isAnnouncement && (isOnly || topicsAt(i).length > 1))
                // "Vor drei Jahren" has nothing to do with "drei Gäste"
                const fit = (i) => weigh(topicsAt(i)) + Number(numbersAt[i].some(other => other.word === word && other.unit === unit))
                return candidates.length ? [candidates.reduce((a, b) => fit(b) >= fit(a) ? b : a)] : []
            })
        }))
        return tell([...places].sort((a, b) => a - b).map(i => units[i]))
    }

    /** @returns {number[]} which units stand below a line */
    function findPlaces(line, kind, minShare = MIN_SHARE) {
        const { person, text } = kind === 'task' ? splitPerson(line, people) : { person: '', text: line }
        const { topics, hasNouns } = readTopics(text, minShare < MIN_SHARE)
        const soundOf = (i) => SOUNDS[kind]?.(units[i], person) ?? 0
        const isTopical = (i) => !units[i].isAnnouncement && topics.some(({ places }) => places.has(i))
        const isSameMatter = (i) => topics.some(({ isTime, places }) => !isTime && places.has(i))
        /** By a noun: "Können wir den März halten?" has nothing to do with "Wer hält die Rede?" */
        const isSameThing = (i) => topics.some(({ isNoun, isTime, places }) => !isTime && (isNoun || !hasNouns) && places.has(i))
        /** Nobody has asked about something else meanwhile: "Und die Ratenzahlung?" But whoever takes a task may ask by when. */
        const isReply = (i, to) => kind === 'task' || !units.slice(to + 1, i).some(({ text: said }, n) => said.endsWith('?') && !isSameMatter(to + 1 + n))
        /** "Ja, das mache ich" and "Den geben wir zurück" do not say what it is about. "Die Kammer hat beschlossen, dass …" does. */
        const isAnswer = (i, to) => i - to <= 4 && units[i].at - speeches[units[to].speech].end <= ANSWER_SECONDS && soundOf(i) && isReply(i, to)
            && !(isTold(units[i].text) && /(?<!\p{L})(?:dass|that)(?!\p{L})/iu.test(units[i].text))
            && (kind !== 'task' || isPromise(units[i].text) || units[i].text.split(' ').length <= MAX_ANSWER_WORDS)
        /** The AI likes to make a decision of a proposal. Then the last word on the same matter has to stand below it. */
        const findOutcome = (from) => {
            let outcome = []
            for (let i = from + 1; i < units.length && areClose(units[from], units[i]) && !units[i].isAnnouncement; i++) {
                if (isSameMatter(i) && settles(units[i])) outcome = [i]
            }
            return outcome
        }

        const topicsAt = (i) => topics.filter(({ places }) => places.has(i))
        const weighAt = (i) => weigh(topicsAt(i))
        /**
         * Numbers are what people check first, and often the last word on them is said much later: "25 Euro statt 35". Without
         * that place, somebody would correct what is right.
         *
         * @returns {number[]} where the numbers of the line were said that are not in these places
         */
        const findMissing = (places) => {
            const added = []
            for (const { isNumber, isCount, places: said } of topics) {
                if (!isNumber || [...places, ...added].some(i => said.has(i))) continue
                // "Dann den sechsundzwanzigsten" is about it if it is said soon after the rest. Elsewhere, a number alone may be anything, and
                // "drei" is only about it together with the offers.
                const isNear = (i) => places.some(place => place < i && areClose(units[place], units[i]))
                const isAboutIt = (i) => isCount ? isSameMatter(i) : topicsAt(i).length > 1 || isNear(i)
                const candidates = [...said].filter(i => !units[i].isAnnouncement && isAboutIt(i))
                if (candidates.length) added.push(candidates.reduce((a, b) => weighAt(b) > weighAt(a) || (weighAt(b) === weighAt(a) && b > a) ? b : a))
            }
            return added
        }
        /** Days and amounts change, and the second time nobody calls it a decision: "Die Feier im Garten ist doch erst am vierundzwanzigsten" */
        const findLater = (places) => {
            const numbers = topics.filter(({ isNumber, isCount }) => isNumber && !isCount).map(({ word }) => word)
            if (!numbers.length) return []
            const mattersAt = (i) => topicsAt(i).filter(({ isTime }) => !isTime)
            const all = Math.max(...places.map(i => weigh(mattersAt(i))))
            for (let i = units.length - 1; i > Math.max(...places); i--) {
                const isOther = !units[i].isAnnouncement && numbersAt[i].some(({ word }) => !numbers.includes(word))
                if (isOther && mattersAt(i).length > 1 && weigh(mattersAt(i)) >= all * 0.9) return [i]
            }
            return []
        }

        let best = null
        const consider = (...places) => {
            const found = topics.filter(topic => places.some(i => topic.places.has(i)))
            // The same day alone tells nothing
            if (found.every(({ isTime }) => isTime) && found.filter(({ isNumber }) => isNumber).length < 2) return
            const said = weigh(found)
            const sound = Math.max(...places.map((i, n) => isSameThing(i) || (n && isAnswer(i, places[0])) ? soundOf(i) : 0))
            if (said < weigh(topics) * minShare) return
            // How it sounds counts as much as a word that was said once, and decisions may change later
            const score = said + sound - MIN_GAIN * (places.length - 1) + 0.1 * places[0] / units.length
            if (!best || score > best.score) best = { places, sound, score }
        }
        units.forEach((unit, i) => {
            if (!isTopical(i)) return
            consider(i)
            for (let j = i + 1; j < units.length && areClose(unit, units[j]); j++) {
                if (units[j].sentence !== unit.sentence && (isTopical(j) || isAnswer(j, i))) consider(i, j)
            }
        })
        if (!best) return []
        const more = findMissing(best.places)
        // With the number in a place of its own, the second one only stays if it is the answer or has a number as well
        const main = best.places.reduce((a, b) => weighAt(b) >= weighAt(a) ? b : a)
        const isNeeded = (i) => !more.length || i === main || soundOf(i) || topicsAt(i).some(({ isNumber }) => isNumber)
        const places = [...best.places.filter(isNeeded), ...more]
        if (kind === 'decision') {
            if (!best.sound && !more.length) places.push(...findOutcome(Math.max(...places)))
            places.push(...findLater(places))
        }
        return [...new Set(places)].sort((a, b) => a - b).slice(-MAX_PLACES)
    }
    const find = (line, kind, minShare) => tell(findPlaces(line, kind, minShare).map(i => units[i]))

    /** Values of a part, without those that may be cut off at its edges */
    const valuesAt = remember(i => {
        const { words, from, to } = units[i]
        const text = words.slice(from, to).join(' ')
        return listValues(text).filter(({ index, written }) => (index || !from) && (index + written.length < text.length || to === words.length))
    })
    /**
     * "Reserve the truck (by March 30)" where they said "by March 26": the day was named, but for something else. In case of doubt
     * null: only if a single other one was named for this matter, and its own one nowhere near it and only together with other things.
     *
     * There is no button for it: in 15 of 220 lines, what was named for this matter was not right either ("ab ersten März", and
     * then April).
     *
     * @returns {{type: 'value', written: string, index: number, said: string}|null} written and index: where it stands in the
     *   line, said: what was named for this matter
     */
    function findOtherValue(line, kind) {
        const values = listValues(line)
        const { person } = kind === 'task' ? splitPerson(line, people) : { person: '' }
        for (const { index, written, type, key } of values) {
            // "From May 18 to May 27", "$12 for adults and $6 for children": nobody knows which one belongs to what
            const alike = values.filter(other => other.type === type)
            if (alike.some(other => other.key !== key)) continue
            const matter = alike.reduceRight((left, other) => `${left.slice(0, other.index)} ${left.slice(other.index + other.written.length)}`, line)
            const { topics: named, hasNouns } = readTopics(kind === 'task' ? splitPerson(matter, people).text : matter)
            const topics = named.filter(({ isTime }) => !isTime)
            const all = weigh(topics)
            const weighAt = (i) => weigh(topics.filter(({ places }) => places.has(i)))
            const places = findPlaces(matter, kind)
            if (!places.length || !findNewNumbers(written, places.map(i => units[i].text).join('\n')).length) continue
            const sources = places.filter(i => valuesAt(i).some(other => other.type === type))
            const others = new Map(sources.flatMap(i => valuesAt(i).filter(other => other.type === type).map(other => [other.key, other])))
            if (others.size !== 1 || !sources.some(i => weighAt(i) >= all * SAME_MATTER)) continue
            const elsewhere = [...units.keys()].filter(i => isValueIn({ type, key }, units[i].text))
            const last = Math.max(...sources)
            /** By a noun, if there are any: "Geht das auch später?" and "Dann eben am neunzehnten" are about the same */
            const isOtherMatter = (i) => !weighAt(i) && [...listTopics(units[i].text, names)].some(([word, { isNoun, isFirst, isTime, isCount }]) => (
                !isTime && !isCount && !/^\d/.test(word) && (!hasNouns || isNoun || (isFirst && isKnownNoun(word)))))
            /** "No, make it the 30th" follows soon, unless somebody has asked about something else meanwhile */
            const isCorrection = (i) => units[i].sentence === units[last].sentence || (i > last && (units[i].at === null ? units[i].sentence - units[last].sentence <= CORRECTED_WITHIN
                : areClose(units[last], units[i]) && !units.slice(last + 1, i).some(({ text }, n) => text.endsWith('?') && isOtherMatter(last + 1 + n))))
            const isBeside = (one, other) => one.at === null ? one.sentence === other.sentence : one.speech === other.speech || (one.speech === other.speech - 1 && areClose(one, other))
            const isAboutIt = (i) => units.some((unit, n) => isBeside(unit, units[i]) && weighAt(n) > all * OTHER_MATTER)
            /** "Yes, I'll have it in by the 30th" */
            const isOwnPromise = (i) => person && units[i].name === person && isPromise(units[i].text)
            if (!elsewhere.length || elsewhere.some(i => !isOtherMatter(i) || isCorrection(i) || isAboutIt(i) || isOwnPromise(i))) continue
            return { type: 'value', written, index, said: [...others.values()][0].written }
        }
        return null
    }

    /** What stands below a line was made of these: [{ speech, words, from, to }] */
    const partsOf = new WeakMap()
    /** Sentences of one speech together, and all in the order in which they were said: of two people who speak at the same time, the later one may stand first */
    function tell(found) {
        const bySpeech = new Map()
        for (const unit of found) bySpeech.set(unit.speech, [...bySpeech.get(unit.speech) ?? [], unit])
        return [...bySpeech.values()].map((own) => {
            const parts = []
            for (const { speech, sentence, words, from, to } of own.sort((a, b) => a.sentence - b.sentence || a.from - b.from)) {
                const last = parts.at(-1)
                if (last?.sentence === sentence && from <= last.to) last.to = Math.max(last.to, to)
                else parts.push({ speech, sentence, words, from, to, isLater: Boolean(last) && sentence - last.sentence > 1 })
            }
            const passage = { name: own[0].name, at: own[0].at, text: write(parts) }
            partsOf.set(passage, parts)
            return passage
        }).sort((a, b) => a.at - b.at)
    }

    const settlesIn = (speech) => units.filter(unit => unit.speech === speech && settles(unit))
    const isSoon = (speech, after, seconds) => speeches[speech]?.start - speeches[after].end <= seconds
    /** The answer that settles it often comes after some talk, and then somebody agrees */
    function countAfter(speech) {
        for (let i = 1; i <= MOST_AFTER && isSoon(speech + i, speech, TOGETHER_SECONDS); i++) {
            if (settlesIn(speech + i).length) return Math.max(AROUND, isSoon(speech + i + 1, speech + i, ANSWER_SECONDS) ? i + 1 : i)
        }
        return AROUND
    }
    /** One line of a speech, the one nearest to the quote, or what settles it */
    function shorten(speech, isBefore) {
        const words = speeches[speech].blocks.join(' ').split(' ')
        if (words.length <= MAX_WORDS) return words.join(' ')
        const [first, ...others] = settlesIn(speech)
        if (!first) return isBefore ? `… ${words.slice(-WORDS_AROUND).join(' ')}` : `${words.slice(0, WORDS_AROUND).join(' ')} …`
        // Of several parts of one long sentence the one in the middle, otherwise it ends with "das lassen wir"
        const same = [first, ...others.filter(({ sentence }) => sentence === first.sentence)]
        return `… ${same[same.length >> 1].text} …`.replace(/^… …|… …$/g, '…')
    }
    function listAround(passages) {
        const quoted = passages.flatMap(passage => partsOf.get(passage) ?? [])
        const places = [...new Set(quoted.flatMap(({ speech }) => Array.from({ length: AROUND + 1 + countAfter(speech) }, (_, i) => speech - AROUND + i)))]
            .filter(place => speeches[place]).sort((a, b) => a - b)
        return places.flatMap((place, i) => {
            const { name, start, blocks } = speeches[place]
            const quotes = quoted.filter(part => part.speech === place).map(({ words, from, to }) => words.slice(from, to).join(' '))
            const isBefore = quoted.some(part => part.speech > place && part.speech - place <= AROUND)
            const speech = { name, at: start, parts: quotes.length ? markQuotes(blocks.join(' '), quotes) : [{ text: shorten(place, isBefore), isQuote: false }] }
            return i && place - places[i - 1] > 1 ? [null, speech] : [speech]
        })
    }

    const spoken = speeches.map(({ blocks }) => blocks.join(' ')).join(' ')
    const count = (letters) => spoken.match(letters)?.length ?? 0
    return { find, findOtherValue, findNearest: (line, kind) => find(line, kind, MIN_NEAR), findNumbers, listAround, isReliable: count(/\p{Script=Latin}/gu) * 2 >= count(/\p{L}/gu) }
}

/** "Nein, wir lassen den Drucker reparieren", "Dann halt Wasser", "Na dann, Werkraum für die Filter", "Pump only, then." */
const CONCLUSION = /^(?:nein|no)(?!\p{L})|^(?:(?:na|gut|okay|ok|ja|passt|also|und|well|right|all right|so)[,.!]? )*(?:dann|then)(?!\p{L})|[, ](?:dann|then)[.!]?$/iu
const settles = ({ text }) => isDecision(text) || isPlan(text) || isUnsettled(text) || CONCLUSION.test(text)

const areClose = (one, other) => one.at === null
    ? other.sentence - one.sentence <= TOGETHER_SENTENCES
    : Math.abs(other.at - one.at) <= TOGETHER_SECONDS && other.sentence - one.sentence <= MOST_SENTENCES

/** @returns {Array<{text: string, isQuote: boolean}>} a speech in parts. What lies far from the quotes is left out. */
function markQuotes(text, quotes) {
    const parts = []
    let end = 0
    for (const quote of quotes) {
        const start = text.indexOf(quote, end)
        if (start < 0) continue
        parts.push({ text: text.slice(end, start), isQuote: false }, { text: quote, isQuote: true })
        end = start + quote.length
    }
    parts.push({ text: text.slice(end), isQuote: false })
    // Between two quotes, both ends are shown
    const isLong = (part, i) => !part.isQuote && part.text.length > MAX_AROUND * (i && i < parts.length - 1 ? 2 : 1)
    return parts.map((part, i) => !isLong(part, i) ? part : { isQuote: false, text: [
        i ? `${part.text.slice(0, MAX_AROUND).replace(/\s\S*$/, '')} …` : '',
        i < parts.length - 1 ? `… ${part.text.slice(-MAX_AROUND).replace(/^\S*\s/, '')}` : '',
    ].join('') || `${part.text.slice(0, 2 * MAX_AROUND).replace(/\s\S*$/, '')} …` }).filter(part => part.text)
}

function remember(find) {
    const known = new Map()
    return (key) => {
        if (!known.has(key)) known.set(key, find(key))
        return known.get(key)
    }
}
