import { DAYS, MONTHS, oneOf, placeIn, WEEKDAYS } from './deadline.js'
import { splitSentences } from './sections.js'
import { dropWeeks } from './weeks.js'

/**
 * "Am Samstag" → "am Samstag (3. Okt.)": whoever reads a task weeks later does not know which Saturday it was. As nameWeeks()
 * does it for "nächste Woche (KW 41)": the words stay, and what they mean stands behind them. It does not say that this is
 * the deadline, "the poster for the market on Saturday" may be due before. takeDeadline() has read "bis Mittwoch" already.
 *
 * A wrong date is worse than none, because nobody doubts it later. So it is not enough that the words look like a day: whatever stands
 * around them must leave no other meaning. In case of doubt they stay as they are. Only for tasks: what people tell may be over.
 */

const COUNTS = ['', 'ein einem einer one a', 'zwei two', 'drei three', 'vier four', 'fünf five', 'sechs six', 'sieben seven', 'acht eight', 'neun nine', 'zehn ten', 'elf eleven', 'zwölf twelve', 'dreizehn thirteen', 'vierzehn fourteen']
const COUNT = `(\\d{1,2}|${oneOf(COUNTS)})`
/** "Samstagvormittag" and "Saturday morning" are that day as well */
const PART = '(?:[ -]?(?:früh|morgen|vormittag|mittag|nachmittag|abend)| (?:morning|afternoon|evening|night))?'
const DAY = `(${oneOf(WEEKDAYS)})${PART}`
const NEXT = '(?:nächsten|next)'
const NEXT_WEEK = '(?:nächste|kommende)[nr]? woche'

const count = (word) => /^\d+$/.test(word) ? Number(word) : placeIn(COUNTS, word)
/** Monday is 0 */
const weekdayOf = (date) => (date.getDay() + 6) % 7
const inDays = (today, days) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
const ahead = (today, day) => (placeIn(WEEKDAYS, day) - weekdayOf(today) + 6) % 7 + 1
const isThisWeek = (today, day) => weekdayOf(today) + ahead(today, day) < 7
const inNextWeek = (today, day) => 7 - weekdayOf(today) + placeIn(WEEKDAYS, day)
/** On Monday, "next Friday" is in this week for some people and in the next one for others */
const nextOne = (today, day) => isThisWeek(today, day) ? null : ahead(today, day)
/** On Thursday, "Mittwoch in einer Woche" is in six days for some people and in thirteen for others */
const weeksLater = (today, day, weeks) => isThisWeek(today, day) ? ahead(today, day) + 7 * weeks : null
/** On a Tuesday, "on Tuesday" is today for some people and in a week for others */
const comingOne = (today, day) => ahead(today, day) === 7 ? null : ahead(today, day)
/** "Am zwölften": the next day with this number. Not today, and not in the next month if that is far: then it may be over, unless this month has no such day. */
const FAR = 21
function dayOfMonth(today, number) {
    for (let days = 1; days <= 31; days++) {
        const date = inDays(today, days)
        if (date.getDate() === number) return date.getMonth() === today.getMonth() || days <= FAR || number > today.getDate() ? days : null
    }
    return null
}

/** "Zum dritten Angebot", "on the third floor": what is counted follows, and nobody can list all of it. So only what cannot be counted may. */
const END = '(?=\\s*(?:$|[.,;:!?)–]))'
const NOT_COUNTED = `(?:${END}|(?= (?:um|ab|bis|mit|bei|beim|im|in|ins|zu|zur|für|den|dem|das|die|ein|eine|einen|noch|wieder|früh|vormittags?|mittags?|nachmittags?|abends?)(?!\\p{L}))|(?= \\p{Ll}+en[.!]?$))`
const NOT_COUNTED_ENGLISH = `(?:${END}|(?= (?:at|if|when|with|because|unless|in the (?:morning|afternoon|evening))(?!\\p{L})))`
/** "Am zweiten weiterarbeiten", "zum ersten, zum zweiten": the small ones are hardly ever days without their month */
const NUMBER = `(${oneOf(DAYS.slice(5))})`
/** "In acht Tagen" is a week for many people */
const EIGHT = 8
/** "Das Dach in drei Tagen decken" may be how long it takes */
const SHORT = 7
/** What nameWeeks() has added */
const WEEK_LABEL = '(?: \\((?:KW \\d+|week of [^)]*)\\))?'

/** The first one that fits counts, so the longer ones come first. Each says how many days later that is, null if nobody can tell. */
const RULES = [
    [`übernächsten ${DAY}`, (today, day) => isThisWeek(today, day) ? null : ahead(today, day) + 7],
    [`${DAY},? in ${COUNT} wochen?`, (today, day, n) => weeksLater(today, day, count(n))],
    [`a week (?:from|on) ${DAY}`, (today, day) => ahead(today, day) + 7],
    [`(?:on |by )?${DAY} week`, (today, day) => ahead(today, day) + 7],
    [`${NEXT_WEEK}${WEEK_LABEL},? (?:am )?${DAY}`, inNextWeek],
    [`${DAY},? (?:${NEXT_WEEK}|(?:of )?next week)${WEEK_LABEL}`, inNextWeek],
    [`in ${COUNT} (tag|woche|day|week)(?:en|e|n|s)?(?:['’] time)?`, (today, n, unit) => /woche|week/i.test(unit) ? count(n) * 7 : (count(n) === EIGHT && /tag/i.test(unit)) || count(n) < SHORT ? null : count(n)],
    [`${COUNT} (weeks|days) from (?:now|today)`, (today, n, unit) => count(n) * (/week/i.test(unit) ? 7 : 1)],
    ['(?:übermorgen|(?:the )?day after tomorrow)', () => 2],
    [`(?:tomorrow|(?<!(?:guten|jeden|am|zu|nächsten|heute|${oneOf(WEEKDAYS)}) )morgen)${PART}`, () => 1],
    [`(?:heute|today)${PART}|tonight`, () => 0],
    [`(?:(?:am|bis|bis zum|zum|auf|für|on|by|for|this coming) )?${NEXT} ${DAY}`, nextOne],
    [`(?:diesen|an diesem|this) ${DAY}`, (today, day) => isThisWeek(today, day) ? ahead(today, day) : null],
    [`(?:am|ab|bis|bis zum|zum|auf|für|on|by|before|until|for)(?: (?:kommenden|this coming|coming))? ${DAY}|(?:kommenden|this coming|coming) ${DAY}`, (today, one, other) => comingOne(today, one ?? other)],
    [`(?:am|bis zum|ab dem) ${NUMBER}${NOT_COUNTED}`, (today, day) => dayOfMonth(today, placeIn(DAYS, day))],
    [`(?:am|bis zum|ab dem|zum) (\\d{1,2})\\.${NOT_COUNTED}`, (today, day) => dayOfMonth(today, Number(day))],
    [`(?:on|by|before|until) the ${NUMBER}${NOT_COUNTED_ENGLISH}`, (today, day) => dayOfMonth(today, placeIn(DAYS, day))],
    [`(?:on|by|before|until) the (\\d{1,2})(?:st|nd|rd|th)${NOT_COUNTED_ENGLISH}`, (today, day) => dayOfMonth(today, Number(day))],
].map(([form, read]) => [new RegExp(`(?<![\\p{L}\\p{N}])(?:${form})(?![\\p{L}\\p{N}])`, 'iu'), read])

const words = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu')
/** Nothing in such a line gets a date */
const NEVER = [
    // A day stands there already
    /\((?:bis|by) |\d{1,2}\. ?(?:\d{1,2}\.|(?:jan|jän|feb|mär|apr|mai|jun|jul|aug|sep|okt|nov|dez))|(?<!\p{L})(?:(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?|may) \d|\d(?:st|nd|rd|th)? (?:of )?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/iu,
    words(`(?:${oneOf(DAYS)}) (?:of )?(?:${oneOf(MONTHS)})|(?:${oneOf(MONTHS)}) (?:the )?(?:${oneOf(DAYS)})`),
    // Again and again
    words(`jede[nrsm]?|immer|alle|täglich|wöchentlich|monatlich|regelmäßig|\\p{L}*mal|every|each|always|daily|weekly|monthly|fortnightly|regularly|once|twice|times|mornings|afternoons|evenings|nights|weekends|${WEEKDAYS.map(names => names.split(' ')).flatMap(names => [`${names[0]}s`, `${names.find(name => name.endsWith('day'))}s`]).join('|')}`),
    // Over
    words('letzte[nrs]?|letztens|vorige[nrs]?|vergangene[nrs]?|gestern|vorgestern|neulich|vorhin|war|waren|wurden?|worden|gewesen|hatten?|hat|habe|haben|habt|bereits|gab|kam|kamen|already|last|yesterday|the past|previous|ago|was|were|had|did|came|went|happened|missed'),
    // Somebody’s
    new RegExp(`(?<!\\p{L})(?:${oneOf(WEEKDAYS)}|today|tomorrow|tonight)['’]s(?!\\p{L})`, 'iu'),
]
/** Beside the words themselves: then they belong to another time */
const OTHER_TIME = words('tage[ns]?|wochen?|monate?[ns]?|quartal|kw|days|weeks?|months?|fortnight|after next|tag (?:vor|nach|davor|danach)|day (?:before|after)')
/** "Fotos der Feier am Samstag", "the invoice for the job on Tuesday", "the chairs borrowed on Saturday": right before the words */
/** Not "the report by Friday": that is about the report itself */
const IS_LIMIT = /^(?:bis|ab|by|before|until)(?!\p{L})/iu
const IS_ABOUT_PAST = [
    words('(?:fotos?|bilder|video|aufnahmen?|protokoll|rechnung|beleg|belege|bericht|mitschrift|unterlagen|photos?|pictures|minutes|invoice|receipts?|report|recording|footage|notes)(?: [^ ]+){1,8}$'),
    words('(?:vom|von|seit|from|of|since)(?: [^ ]+){0,4}$'),
    /(?<!\p{L})\p{L}{3,}ed(?: [^ ]+){0,2} ?$/iu,
    words('(?:nacht|midnight|mitternacht)$'),
    /„[^“”]*$|“[^”]*$|"[^"]*$|«[^»]*$/u, // a title
    words('(?:etwa|ungefähr|circa|ca\\.|around|about)$'),
]
/** "Am Freitag vor Weihnachten", "am Montag oder Dienstag", "am Samstag geliehenen Stühle", "in zwei Tagen Arbeit": right behind them */
const IS_NAMED = new RegExp(`^,? (?:(?:dem|den|the) )?(?:\\d|(?:${oneOf(DAYS, MONTHS)})(?!\\p{L}))`, 'iu')
const GOES_ON = /^,? (?:oder|or|vor|nach|before|after|davor|danach|drauf|darauf|of|bzw\.?|to)(?!\p{L})|^ \p{Ll}+(?:enen?|tene?[nr]?|te[nrs]?) \p{Lu}|^[/-]/u
/** "Am Samstag im Advent", "am Montag in der Karwoche", "am Freitag des Umzugs": which one it is stands behind it */
const FEASTS = 'advent|ostern|pfingsten|weihnachten|fasching|karneval|easter|christmas|lent|holidays|vacation|half-term'
const SAYS_WHICH = new RegExp(`^,? (?:des(?!\\p{L})|(?:im|in|zu|an|at|during|während) (?:(?:de[mnr]|the) )?(?:\\p{L}+ )?(?:${oneOf(MONTHS)}|${FEASTS}|week|\\p{L}*(?:woche|wochen|ferien|zeit|monat))(?!\\p{L}))`, 'iu')
const IS_COUNT = /^in .*(?:tag|woche|day|week)/iu
/** "Morgen in einer Woche", "on Monday in two weeks": the count begins there */
const HAS_START = words(`${oneOf(WEEKDAYS)}|morgen|übermorgen|heute|today|tomorrow`)
/** "Für den Morgen": as a noun it is no day, unless the line begins with it */
const isNoun = (match) => /^Morgen/.test(match[0]) && /[^.:!?(]\s$/.test(match.input.slice(0, match.index))

const IS_GERMAN = new RegExp(`(?<!\\p{L})(?:${WEEKDAYS.map(names => `${names.split(' ')[0]}\\p{L}*`).join('|')}|am|zum|bis|ab|tage?n?|wochen?|heute|morgen|übermorgen)(?!\\p{L})`, 'iu')

/** In the language of the words, not of the page. With the year only if it is another one. */
function labelFor(date, today, isEnglish) {
    const { lang } = document.documentElement
    const own = isEnglish ? /^en/i.test(lang) && lang : /^de/i.test(lang) && lang
    return new Intl.DateTimeFormat(own || (isEnglish ? 'en' : 'de'), { day: 'numeric', month: 'short', ...(date.getFullYear() !== today.getFullYear() && { year: 'numeric' }) }).format(date)
}

const WEEKDAY = new RegExp(`(?<!\\p{L})(${oneOf(WEEKDAYS)})`, 'iu')
const TOMORROW = words('morgen|tomorrow')
/** Not "in der ersten Reihe" */
const NUMBERS = new RegExp(`(?<![\\p{L}\\p{N}])(?:(${oneOf(DAYS.slice(3))})|(\\d{1,2})(?:\\.(?!\\d)|st|nd|rd|th))(?![\\p{L}\\p{N}])`, 'giu')
const LATER = words('drauf|darauf|danach|davor|nächste[nr]?|übernächste[nr]?|vor de[mnr]|nach de[mnr]|before|after|next|following')
/** "schließen" and "schließe": what a line and a sentence have in common, without the day */
const stemsOf = (text) => new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter(word => !WEEKDAY.test(word)).map(word => word.slice(0, 5)))
/**
 * The AI shortens "am Donnerstag drauf, also dem fünfzehnten" to "am Donnerstag". Then only what was said shows that it is another
 * one. A number beside that day is enough for a doubt, wherever it stands. Another week only counts where they speak about this task:
 * a minute has room for two matters.
 */
function isAnotherDay(phrase, date, text, said) {
    const weekday = phrase.match(WEEKDAY)?.[1]
    if (!weekday && !TOMORROW.test(phrase)) return false
    const isMeant = weekday ? sentence => placeIn(WEEKDAYS, sentence.match(WEEKDAY)?.[1] ?? '-') === placeIn(WEEKDAYS, weekday) : sentence => TOMORROW.test(sentence)
    const sentences = said.flatMap(speech => splitSentences(speech)).filter(isMeant)
    const numbers = weekday ? sentences.flatMap(sentence => [...sentence.matchAll(NUMBERS)].map(([, word, digits]) => word ? placeIn(DAYS, word) : Number(digits))) : []
    if (numbers.length) return !numbers.includes(date.getDate())
    const own = stemsOf(text)
    const shared = sentences.map(sentence => [...stemsOf(sentence)].filter(stem => own.has(stem)).length)
    const isOther = (sentence) => [OTHER_TIME, LATER].some(form => form.test(sentence) && !form.test(phrase))
    const most = Math.max(...shared)
    // If none of them speaks about it, one that says nothing else is enough
    return most ? sentences.some((sentence, i) => shared[i] === most && isOther(sentence)) : sentences.length > 0 && sentences.every(isOther)
}

/**
 * @param {string} text of a task
 * @param {Date|null} today when it was said, null if nobody knows
 * @param {string[]} said around the place it comes from, one for each speech
 * @returns {string}
 */
export function nameDays(text, today, said = []) {
    if (!today || NEVER.some(form => form.test(dropWeeks(text)))) return text
    const match = RULES.map(([form, read]) => ({ found: text.match(form), read })).find(({ found }) => found)
    if (!match) return text
    const { found, read } = match
    const end = found.index + found[0].length
    const [before, after] = [text.slice(0, found.index), text.slice(end)]
    const isCertain = !OTHER_TIME.test(before) && !OTHER_TIME.test(after) && !IS_ABOUT_PAST.some((form, i) => form.test(before.trimEnd()) && !(i === 0 && IS_LIMIT.test(found[0])))
        && !GOES_ON.test(after) && !IS_NAMED.test(after) && !SAYS_WHICH.test(after) && !(IS_COUNT.test(found[0]) && (HAS_START.test(before) || (IS_GERMAN.test(found[0]) && /^ \p{Lu}/u.test(after)))) && !isNoun(found)
    const days = isCertain ? read(today, ...found.slice(1)) : null
    if (days === null || isAnotherDay(found[0], inDays(today, days), text, said)) return text
    const label = labelFor(inDays(today, days), today, !IS_GERMAN.test(found[0]))
    // "Tür richten (am Samstag, 3. Okt.)"
    const isInBrackets = before.lastIndexOf('(') > before.lastIndexOf(')')
    return isInBrackets ? `${text.slice(0, end)}, ${label}${after}` : `${text.slice(0, end)} (${label})${after}`
}

/** For comparing: what stands in brackets only says once more what the words say */
export const dropDays = (text) => text.replace(/ \((?:\d{1,2}\. \p{L}+\.?|\p{L}+\.? \d{1,2})(?:,? \d{4})?\)/gu, '')
