import { toDue, withDue } from './due.js'

/**
 * Until when something has to be done, said in words: "Angebote bis Mittwoch einholen".
 *
 * People speak like that, and the AI passes it on. Small models miscalculate dates, so nobody
 * asks them for one. Only words with a single meaning count: "bis nächste Woche" or "bis Mitte
 * Jänner" stay as they are, and people can choose a date themselves.
 *
 * German and English, whatever the language of the interface is.
 */

export const WEEKDAYS = ['montag monday', 'dienstag tuesday', 'mittwoch wednesday', 'donnerstag thursday', 'freitag friday frei-tag drei-tag', 'samstag sonnabend saturday', 'sonntag sunday']
export const MONTHS = [
    // The last ones are what speech recognition makes of "Jänner". They only count behind a day or behind "Ende".
    'januar jänner january jänger nähner jähner janer jenner jänne', 'februar feber february', 'märz march', 'april', 'mai may', 'juni june',
    'juli july', 'august', 'september', 'oktober october', 'november', 'dezember december',
]
export const SHORT_MONTHS = ['jan jän', 'feb', 'mär mar', 'apr', '', 'jun', 'jul', 'aug', 'sep sept', 'okt oct', 'nov', 'dez dec']
// Speech recognition writes many numbers as words
const COUNTS = ['', 'ein eine einer eines einem a one', 'zwei two', 'drei three', 'vier four', 'fünf five', 'sechs six', 'sieben seven', 'acht eight', 'neun nine', 'zehn ten']
/** "am achtzehnten", but also "achtzehnter April" and "der achtzehnte" */
const withEndings = (words) => words.split(' ').flatMap(word => word.endsWith('ten') ? [word, word.slice(0, -1), `${word.slice(0, -1)}r`] : [word]).join(' ')
export const DAYS = [
    '', 'ersten first', 'zweiten second', 'dritten third', 'vierten fourth', 'fünften fifth', 'sechsten sixth', 'siebten siebenten seventh', 'achten eighth', 'neunten ninth',
    'zehnten tenth', 'elften eleventh', 'zwölften twelfth', 'dreizehnten thirteenth', 'vierzehnten fourteenth', 'fünfzehnten fifteenth', 'sechzehnten sixteenth',
    'siebzehnten seventeenth', 'achtzehnten eighteenth', 'neunzehnten nineteenth', 'zwanzigsten twentieth',
    ...['ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun'].map((unit, i) => `${unit}undzwanzigsten twenty-${['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'][i]}`),
    'dreißigsten dreissigsten thirtieth', 'einunddreißigsten einunddreissigsten thirty-first',
].map(withEndings)

const wordsOf = (list) => list.flatMap(words => words.split(' ')).filter(Boolean)
export const oneOf = (...lists) => wordsOf(lists.flat()).sort((a, b) => b.length - a.length).join('|').replaceAll('-', '[ -]')
/** Where a word stands in one of the lists above */
export const placeIn = (list, word) => list.findIndex(words => words.split(' ').includes(word.toLowerCase().replace(' ', '-')))
const numberOf = (list, word) => /^\d+$/.test(word) ? Number(word) : placeIn(list, word)
const monthOf = (word) => Math.max(placeIn(MONTHS, word), placeIn(SHORT_MONTHS, word))

const WEEKDAY = `(${oneOf(WEEKDAYS)})`
const MONTH = `(${oneOf(MONTHS, SHORT_MONTHS)})\\b\\.?`
const DAY = `(\\d{1,2}|${oneOf(DAYS)})`
const YEAR = '(?:,? (\\d{4})\\b)?'
const NAMED = `(?:${WEEKDAY},? (?:den |dem |der |the )?)?`
const NEXT_WEEK = '(?:der )?(?:nächste|kommende)[nr]? woche'

const isLater = (date, today) => date >= new Date(today.getFullYear(), today.getMonth(), today.getDate())
const inDays = (today, days) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days)
/** Monday is 0 */
const weekdayOf = (date) => (date.getDay() + 6) % 7

/** null if there is no such day, if it is over, or if it is another weekday than somebody has said */
function dateFor(today, { weekday, day, month, year }) {
    // Without a year it is the next one. Nobody who says "29th of February" in 2027 means the one in 2028.
    const isOver = month < today.getMonth() || (month === today.getMonth() && day < today.getDate())
    const date = new Date(year ? Number(year.padStart(4, '20')) : today.getFullYear() + (isOver ? 1 : 0), month, day)
    const exists = date.getMonth() === month && date.getDate() === day
    if (!exists || !isLater(date, today)) return null
    return weekday && placeIn(WEEKDAYS, weekday) !== weekdayOf(date) ? null : date
}

function endOfMonth(today, month, year) {
    const isOver = month < today.getMonth()
    return new Date(year ? Number(year) : today.getFullYear() + (isOver ? 1 : 0), month + 1, 0)
}

/**
 * On Wednesday, "nächsten Freitag" is the one of next week, because the one in two days is "dieser Freitag". "Next Friday" is the one
 * immediately following, as the Oxford Learner's Dictionary has it. In both languages some people mean the other one, so it is
 * only a guess: it counts where somebody looks at it, see takeDeadline().
 */
function nextWeekday(today, name, which = '') {
    const day = placeIn(WEEKDAYS, name)
    const ahead = (day - weekdayOf(today) + 6) % 7 + 1
    const isThisWeek = weekdayOf(today) + ahead < 7
    if (/^(nächsten|next)$/i.test(which) && isThisWeek) return Object.assign(inDays(today, /^next$/i.test(which) ? ahead : ahead + 7), { isGuess: true })
    if (/^(diesen|this)$/i.test(which) && !isThisWeek) return null
    return inDays(today, ahead)
}

/** Said on that very weekday, some count from today */
const weekAfter = (today, weekday) => placeIn(WEEKDAYS, weekday) === weekdayOf(today) ? null : inDays(nextWeekday(today, weekday), 7)
const dayNextWeek = (today, weekday) => inDays(today, 7 - weekdayOf(today) + placeIn(WEEKDAYS, weekday))

/** What may follow after "bis" or "by", and the day it means; null if that is not clear. The first one that fits counts. */
const RULES = [
    [`${NAMED}${DAY}(?:\\.|st|nd|rd|th)? ?(?:of )?${MONTH}${YEAR}`, (today, weekday, day, month, year) => dateFor(today, { weekday, day: numberOf(DAYS, day), month: monthOf(month), year })],
    [`${NAMED}${MONTH} (?:the )?${DAY}(?:st|nd|rd|th)?\\b${YEAR}`, (today, weekday, month, day, year) => dateFor(today, { weekday, day: numberOf(DAYS, day), month: monthOf(month), year })],
    [`${NAMED}(\\d{1,2})\\. ?(\\d{1,2})\\.(?: ?(\\d{4}|\\d\\d)\\b)?`, (today, weekday, day, month, year) => dateFor(today, { weekday, day: Number(day), month: Number(month) - 1, year })],
    // "By Friday the twelfth", "bis nächsten Freitag, den zwölften": only if that Friday is one, or the one after it
    [`(?:(?:nächsten|next|this) )?${WEEKDAY},? (?:the|den|dem) ${DAY}(?:\\.|st|nd|rd|th)?(?![\\p{L}\\p{N}])(?! ?(?:${oneOf(MONTHS, SHORT_MONTHS)}|\\d))`, (today, weekday, day) => {
        const date = nextWeekday(today, weekday)
        const later = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7)
        return [date, later].find(one => one.getDate() === numberOf(DAYS, day)) ?? null
    }],
    ['(?:übermorgen|day after tomorrow)', today => inDays(today, 2)],
    ['(?:morgen|tomorrow)', today => inDays(today, 1)],
    ['(?:heute|today)', today => inDays(today, 0)],
    [`${NEXT_WEEK} ${WEEKDAY}`, dayNextWeek],
    [`${WEEKDAY} (?:${NEXT_WEEK}|(?:of )?next week)`, dayNextWeek],
    [`(?:diesen )?${WEEKDAY} (?:diese[rs]? woche|(?:of )?this week)`, (today, weekday) => nextWeekday(today, weekday, 'this')],
    [`(?:${WEEKDAY} in einer woche|a week from (?:this )?${WEEKDAY})`, (today, german, english) => weekAfter(today, german ?? english)],
    [`(?:(kommenden|nächsten|diesen|this coming|coming|next|this) )?${WEEKDAY}`, (today, which, weekday) => nextWeekday(today, weekday, which)],
    ['(?:ende (?:der|dieser) woche|wochenende|end of (?:the |this )?week)', today => weekdayOf(today) < 5 ? inDays(today, 4 - weekdayOf(today)) : null],
    [`(?:ende ${NEXT_WEEK}|end of next week)`, today => inDays(today, 11 - weekdayOf(today))],
    ['(?:ende (?:des|dieses) monats|monatsende|end of (?:the |this )?month)', today => endOfMonth(today, today.getMonth())],
    ['(?:ende (?:des )?(?:nächsten|kommenden) monats|end of next month)', today => endOfMonth(today, today.getMonth() + 1)],
    ['(?:ende (?:des|dieses) jahres|jahresende|end of (?:the |this )?year)', today => endOfMonth(today, 11)],
    [`(?:ende|end of) ${MONTH}${YEAR}`, (today, month, year) => endOfMonth(today, monthOf(month), year)],
].map(([form, read]) => [new RegExp(`^${form}`, 'iu'), read])
const WITHIN = [new RegExp(`^(\\d{1,2}|${oneOf(COUNTS)}) (tag|woche|day|week)(?:en|e|n|s)?\\b(?! (?:nach|ab|after|of|from) )`, 'iu'), (today, count, unit) => inDays(today, numberOf(COUNTS, count) * (/^(woche|week)$/i.test(unit) ? 7 : 1))]

const NO_LETTER_BEFORE = '(?<![\\p{L}\\p{N}])'
const OPENING = new RegExp(`${NO_LETTER_BEFORE}(?:(innerhalb(?: von| der nächsten| der kommenden)?|in den (?:nächsten|kommenden)|bis in|within(?: the)?(?: next)?)|(?:spätestens bis|bis spätestens|bis|spätestens)(?: (?:zum|am|den|dem))?|(?:no later than|by)(?: the)?) `, 'giu')
/** Means a deadline without "bis". Not "die heute noch funktionieren" and "heute noch nicht": there it means "still". */
const STILL_TODAY = new RegExp(`${NO_LETTER_BEFORE}(?<!, (?:die|der|das|den|dem|was|wo) )(?:heute noch|noch heute|later today|(?:by|before) the end of the day)(?![\\p{L}\\p{N}])(?! (?:nicht|kein\\p{L}*|immer|after|before) )`, 'giu')
/** "Ich melde das morgen": a promise for that day. In "Sitzung morgen vorbereiten" it may be the day of the meeting, and "auf morgen" is what happens to it. */
const NOT_THEN = `am|bis|bis spätestens|spätestens|guten|jeden|diesen|nächsten|heute|gestern|von|vor|nach|seit|ab|auf|für|zu|${oneOf(WEEKDAYS)}`
const PROMISED = new RegExp(`(?<=${NO_LETTER_BEFORE}ich (?:[^.,;!?]* )?)(?<!(?:${NOT_THEN}) )(?:gleich |schon |noch )?(über)?morgen(?![\\p{L}\\p{N}])`, 'giu')
/** "Ich bin morgen unterwegs", "da habe ich morgen einen Termin": nobody promises anything */
const NOTHING_TO_DO = 'bin|war|hab|habe|hatte|hätte|wäre|fehle|bleibe|komme|fahre'
const NO_PROMISE = new RegExp(`${NO_LETTER_BEFORE}(?:ich (?:${NOTHING_TO_DO})|(?:${NOTHING_TO_DO}) ich) [^.,;!?]*$`, 'iu')
/** "Montag bis Mittwoch", "vom 3. bis 5. Februar": how long something lasts */
const RANGE = new RegExp(`${NO_LETTER_BEFORE}(?:${oneOf(WEEKDAYS, MONTHS)}|\\d{1,2}\\.|heute|morgen|jetzt) $`, 'iu')
/** "Mittwoch oder so", "Mittwoch und Freitag", "Mittwoch in einer Woche", "Ende Jänner, Anfang Februar" */
const GOES_ON = new RegExp(`^,? ?(?:(?:oder|bzw\\.|or) |(?:(?:und|and) )?(?:${oneOf(WEEKDAYS)}|(?:anfang|mitte|ende|end of|in \\S+) (?:${oneOf(MONTHS)}|wochen?|weeks?)))`, 'iu')
const ARTICLE = '(?:de[mnrs]|einem|einer|eine[ns]|unsere[mnr]|diese[mnr]|the|our|an?|this|that)'
const FEAST = '(?:advent|ostern|pfingsten|weihnachten|neujahr|silvester|allerheiligen|fronleichnam|fasching|karneval|easter|christmas|new year|thanksgiving|halloween|lent)'
/**
 * "Freitag vor der Premiere", "the end of the week after the holidays", "Montag in der Woche darauf", "Montag im Advent": nobody knows
 * from these words which day that is, and the one of this week would be wrong. A wrong date is worse than none, so the words stay.
 */
const IS_TIED = new RegExp(`^,? ?(?:(?:vor|nach|before|after) (?:${ARTICLE}|next|tomorrow|${FEAST})|danach|davor|darauf|drauf|des|(?:im|zu|an|at|in|during) (?:${FEAST}|${oneOf(MONTHS)})|(?:in |of )?(?:${ARTICLE} (?:\\p{L}+ )?)?(?:\\p{L}*woche|week|kw|kalenderwoche))(?!\\p{L})`, 'iu')
/** Not a day with its month, nor tomorrow: these are the same, whatever follows. "Bis morgen vor dem Haus kehren" */
const CAN_BE_TIED = new RegExp(`(?:${oneOf(WEEKDAYS)}|woche|week|month|monats?|monatsende)$`, 'iu')
const HAS_MONTH = new RegExp(`\\d|(?<!\\p{L})(?:${oneOf(MONTHS, SHORT_MONTHS)})(?!\\p{L})`, 'iu')
/** "Bis Freitag nach dem Schlüssel suchen": here "nach" belongs to what has to be done */
const IS_SEARCH = /^,? ?nach [^.,;]*(?<!\p{L})(?:nach)?(?:suchen?t?|fragen?|fragt|schauen?|schaut|sehen|sieht|gucken|forschen|bestellen|erkundigen)(?!\p{L})/iu
/** "Nach der Begehung innerhalb von 14 Tagen": the days count from there */
const STARTS_LATER = new RegExp(`${NO_LETTER_BEFORE}(?:nach|ab|seit|after|from|since|upon) ${ARTICLE}(?!\\p{L})[^;.]*$`, 'iu')
/** More than a day: "Dienstag Mittag", "Dienstagmittag", "morgen um 17 Uhr" */
const TIME = /^(?:,? (?:um |gegen |at )?(?:\d{1,2}(?:[:.]\d\d)? ?(?:uhr|am|pm|o'clock)|\d{1,2}:\d\d)| ?(?:früh|morgen|vormittags?|mittags?|nachmittags?|abends?|nachts?|(?:at )?noon|(?:at )?midnight|morning|afternoon|evening|night))(?![\p{L}\p{N}])/iu

/** @returns {{start: number, end: number, date: Date|null, hasTime: boolean}|null} null if this is about something else */
function readPhrase(text, { 0: opening, 1: within, index: start }, today, takesGuesses) {
    if (!within && RANGE.test(text.slice(0, start))) return null
    const words = text.slice(start + opening.length)
    for (const [form, read] of within ? [WITHIN] : RULES) {
        const match = words.match(form)
        if (!match) continue
        const rest = words.slice(match[0].length)
        const hasTime = TIME.test(rest)
        if (!hasTime && /^[\p{L}\p{N}]/u.test(rest)) continue // only the beginning of another word
        // "Not paid until today" is no deadline
        if (/^(heute|today)$/i.test(match[0]) && rest && !hasTime) return null
        const isTied = (CAN_BE_TIED.test(match[0]) && !HAS_MONTH.test(match[0]) && IS_TIED.test(rest) && !IS_SEARCH.test(rest)) || (within && STARTS_LATER.test(text.slice(0, start)))
        const date = GOES_ON.test(rest) || isTied ? null : read(today, ...match.slice(1))
        return { start, end: start + opening.length + match[0].length, date: date?.isGuess && !takesGuesses ? null : date, hasTime }
    }
    return null
}

/** The text without some of its words, and without the commas or brackets around them */
function cutOut(text, { start, end }) {
    let before = text.slice(0, start).trimEnd()
    let after = text.slice(end).trimStart()
    if (before.endsWith('(') && after.startsWith(')')) {
        before = before.slice(0, -1).trimEnd()
        after = after.slice(1).trimStart()
    } else if (/[(,]$/.test(before) && /^(?:[,.;)]|$)/.test(after)) {
        before = before.replace(/,$/, '')
        after = after.replace(/^, ?/, '')
    }
    const isClose = !before || !after || before.endsWith('(') || /^[,.;:!?)]/.test(after)
    return `${before}${isClose ? '' : ' '}${after}`.replace(/[\s,;:–-]+$/, '')
}

/**
 * @param {string} text of a task
 * @param {Date} today when it was said
 * @returns {{text: string, due: string}} due is a date as in splitDue(), '' if none is mentioned or if it is not
 *   clear; then the text stays as it is. The words stay as well if they also tell the time of day.
 * @param {{takesGuesses?: boolean}} options "nächsten Freitag" has two meanings. Only where somebody looks at the date before it
 *   is stored, and is told about the other one, see findNextWeekday().
 */
export function takeDeadline(text, today, { takesGuesses = false } = {}) {
    const phrases = [
        ...[...text.matchAll(OPENING)].map(match => readPhrase(text, match, today, takesGuesses)).filter(Boolean),
        ...[...text.matchAll(STILL_TODAY)].map(({ 0: { length }, index }) => ({ start: index, end: index + length, date: today, hasTime: TIME.test(text.slice(index + length)) })),
        ...[...text.matchAll(PROMISED)].filter(({ index }) => !NO_PROMISE.test(text.slice(0, index))).map(({ 0: { length }, 1: isLater, index }) => ({ start: index, end: index + length, date: inDays(today, isLater ? 2 : 1), hasTime: TIME.test(text.slice(index + length)) })),
    ].sort((a, b) => a.start - b.start)
    const [due, ...others] = new Set(phrases.map(({ date }) => date && toDue(date)))
    if (!due || others.length) return { text, due: '' }
    const rest = phrases.some(({ hasTime }) => hasTime) ? text : phrases.reduceRight(cutOut, text)
    if (!rest) return { text, due: '' }
    // "Bis Freitag die Einladungen verschicken"
    return { text: /^\p{Lu}/u.test(text) ? rest[0].toUpperCase() + rest.slice(1) : rest, due }
}

/** "Angebote bis Mittwoch einholen" → "Angebote einholen (bis Mi., 30. Dez. 2026)" */
export function dateTask(text, today, options) {
    const { text: words, due } = takeDeadline(text, today, options)
    return withDue(words, due)
}

const NEXT_DAY = new RegExp(`${NO_LETTER_BEFORE}(?:nächste[nmr]?|next) ${WEEKDAY}(?![\\p{L}\\p{N}])`, 'giu')
/**
 * Where somebody has said "nächsten Freitag", and that may be two days.
 *
 * @returns {Array<{said: string, due: string, other: string}>} due: what we take for it, other: the other one of the two
 */
export function findNextWeekdays(text, today) {
    return [...text.matchAll(NEXT_DAY)].flatMap(([said, weekday]) => {
        const [german, english] = ['nächsten', 'next'].map(which => nextWeekday(today, weekday, which))
        if (!german.isGuess) return []
        const [due, other] = (/^next/i.test(said) ? [english, german] : [german, english]).map(toDue)
        return [{ said, due, other }]
    })
}

const ALONE = /^(.*\S)\s*\((?:noch |gleich )?(heute|today|morgen|tomorrow|übermorgen)(?: noch)?\)\.?$/iu
const IN_DAYS = { heute: 0, today: 0, morgen: 1, tomorrow: 1, übermorgen: 2 }
/** A task as the AI writes it into the minutes. In brackets at the end, "tomorrow" alone is a deadline as well: "Raum reservieren (morgen)" */
export function dateLine(line, today) {
    const [, words, day] = line.match(ALONE) ?? []
    const dated = words ? withDue(words, toDue(inDays(today, IN_DAYS[day.toLowerCase()]))) : dateTask(line, today)
    return dated === line ? line : dated.replace(/\.(?= \([^()]*\)$)/, '')
}

const countWords = (text, words) => text.match(new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'giu'))?.length ?? 0
/** Dates are written in the language of the interface. In a conversation in another one, they would look strange. */
export function isInOwnLanguage(text) {
    const isGerman = countWords(text, 'der|die|das|und|ist|wir|ich|nicht') > countWords(text, 'the|and|is|we|not|of|to')
    return isGerman === /^de/i.test(document.documentElement.lang)
}
