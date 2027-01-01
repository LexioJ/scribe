import { DAYS, MONTHS, oneOf, placeIn, SHORT_MONTHS, takeDeadline } from './deadline.js'
import { withDue } from './due.js'
import { isPromise, isRequest, splitAtRequest } from './spoken.js'

/**
 * What somebody has said, as people write it down: "Ja, ich bestelle die Tische" becomes "Die Tische bestellen", and
 * "am zweiten Februar" becomes "am 2. Februar". In a test, both moderators typed nearly every proposal anew for that.
 *
 * Rules, no AI: it has to be there at once, and nothing may be invented. In case of doubt everything stays as it was
 * said, and what was really said stands below the form anyway. German only; English needs no other order of words.
 */

const UNITS = ['', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun']
const TEENS = ['zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn']
const TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig']
const SMALL = new Map([...UNITS, ...TEENS].map((word, value) => [word, value]))
TENS.forEach((tens, i) => UNITS.forEach((unit, value) => { if (tens) SMALL.set(unit ? `${unit}und${tens}` : tens, i * 10 + value) }))

/** "zweiundzwanzigtausend" → 22000, "zwölfhundert" → 1200; null if it is no number, or only "hundert" or "tausend": that is said without counting */
export function numberOf(word) {
    const text = word.toLowerCase().replace('dreissig', 'dreißig')
    if (['', 'hundert', 'tausend'].includes(text)) return null
    const read = (part, mostHundreds = 9) => {
        const [, hundreds, rest] = part.match(/^(?:(.*)hundert)?(?:und)?(.*)$/)
        const [a, b] = [hundreds === undefined ? 0 : SMALL.get(hundreds || 'ein'), SMALL.get(rest)]
        return a === undefined || b === undefined || a > mostHundreds || a === 10 ? null : a * 100 + b
    }
    const parts = text.match(/^(.*)tausend(?:und)?(.*)$/)
    const [thousands, rest] = parts ? [read(parts[1] || 'ein'), read(parts[2])] : [0, read(text, 19)]
    return thousands === null || rest === null || (parts && !thousands) ? null : thousands * 1000 + rest
}

const ENGLISH = new Map([
    'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
].map((word, i) => [word, i + 1]).concat(['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].map((word, i) => [word, 10 * i + 20])))
const ENGLISH_NUMBER = (() => {
    const words = [...ENGLISH.keys()]
    const below100 = `(?:(?:${words.slice(19).join('|')})(?:[ -](?:${words.slice(0, 9).join('|')}))?|${words.slice(0, 19).reverse().join('|')})(?!\\p{L})`
    const below1000 = `(?:(?:${below100}|a) hundred(?:(?: and)? ${below100})?|${below100})(?!\\p{L})`
    return new RegExp(`(?<![\\p{L}\\d])(?:(?:${below1000}|a) thousand(?:(?: and)? ${below1000})?|${below1000})(?!\\p{L})`, 'giu')
})()
/** "two hundred and fifty" → 250 */
function readEnglish(text) {
    let [sum, part] = [0, 0]
    for (const word of text.toLowerCase().split(/[ -]/)) {
        if (word === 'hundred') part = (part || 1) * 100
        else if (word === 'thousand') [sum, part] = [(part || 1) * 1000, 0]
        else part += ENGLISH.get(word) ?? 0
    }
    return sum + part
}
const ENGLISH_DAYS = DAYS.map(words => words.split(' ').at(-1))
const NAMED_MONTH = `(?:${oneOf(MONTHS, SHORT_MONTHS)})(?!\\p{L})`
/** "First", "second" and "third" are days only beside a month: "the second point", "the third of March", "March the third" */
const ENGLISH_ORDINAL = new RegExp(`(?<!\\p{L})(?:(${oneOf(ENGLISH_DAYS.slice(4))})|(${oneOf(ENGLISH_DAYS.slice(1, 4))})(?= (?:of )?${NAMED_MONTH})|(?<=(?<!\\p{L})${NAMED_MONTH}\\.? (?:the )?)(${oneOf(ENGLISH_DAYS.slice(1, 4))}))(?!\\p{L})`, 'giu')
/** 21 → "21st" */
export const withSuffix = (day) => `${day}${day % 10 > 3 || day % 10 === 0 || [11, 12, 13].includes(day) ? 'th' : ['st', 'nd', 'rd'][day % 10 - 1]}`
/** "The twenty-first of March" → "the 21st of March", "March the third" → "March the 3rd" */
export const withOrdinals = (text) => text.replace(ENGLISH_ORDINAL, word => withSuffix(placeIn(DAYS, word)))

/**
 * English numbers as nobody but the ear needs them: "a four-hundred-ton crane", "nine thousand six fifty", "twelve grand", "$12k", "three and a
 * half thousand". Days become "21st". So that joinNumbers() can read the rest.
 */
export const plainNumbers = (text) => withOrdinals(text)
    .replace(/(?<=\p{L})-(?=(?:hundred|thousand|million)(?!\p{L}))/giu, ' ')
    .replace(/(?<=(?:\p{L}|\d) )grand(?!\p{L})/giu, 'thousand')
    .replace(/(?<![\d.,:])(\d{1,3}) ?k(?![\p{L}\d])/giu, '$1000')
    .replace(/(?<![\d.,:])(\d{1,3})\.(\d)(?: ?k| thousand| tausend)(?![\p{L}\d])/giu, '$1$200')
    .replace(/(?<![\p{L}\d])(\p{L}+|\d{1,3}) and a half (thousand|hundred)(?!\p{L})/giu, (all, count, unit) => {
        const value = /^\d/.test(count) ? Number(count) : ENGLISH.get(count.toLowerCase())
        return value ? String((value + 0.5) * (/^h/i.test(unit) ? 100 : 1000)) : all
    })
    // "50 thousand"
    .replace(/(?<![\d.,:])(\d{1,3}) (?:thousand|tausend)(?!\p{L})/giu, '$1000')
    .replace(/(?<=(?:thousand) (?:one|two|three|four|five|six|seven|eight|nine)) (?=(?:ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?!\p{L}))/giu, ' hundred ')

/** "fünf tausend" → "fünftausend", "fünf und dreißig" → "fünfunddreißig": speech recognition often writes them apart. English ones become digits. */
export const joinNumbers = (text) => text.replace(ENGLISH_NUMBER, readEnglish).replace(/(?<!\p{L})((?:ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun)) und (?=(?:zwanzig|drei(?:ß|ss)ig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig)(?!\p{L}))/giu, '$1und').replace(/(?<=\p{L}) (?=(?:hundert|tausend)(?!\p{Lu}))/giu, '').replace(/(?<=tausend) (?=\p{L}*hundert)/giu, '')

/** Up to twelve they are words, except in front of these */
const COUNTED = /^ (?:Uhr|Euro|Cent|Prozent|Grad|Kilometer|Meter|Stück)(?!\p{L})/u
const SMALLEST = 13
const MONTH = `(?:${oneOf(MONTHS)})(?!\\p{L})`
/** Only in front of a month: "am zehnten und am achtzehnten Februar", but not "beim zweiten Punkt" */
const ORDINAL = new RegExp(`(?<!\\p{L})(${oneOf(DAYS)})(?=(?:(?:,| und| oder| bis)(?: am| zum| den| vom)? (?:${oneOf(DAYS)}))* ${MONTH})`, 'giu')

/** Numbers and days as people write them, not as they say them */
export function withDigits(text) {
    const dated = text.replace(ORDINAL, day => `${placeIn(DAYS, day)}.`)
    return dated.replace(/\p{L}+/gu, (word, index) => {
        const value = numberOf(word)
        const isCounted = COUNTED.test(dated.slice(index + word.length))
        if (!value || (value < SMALLEST && !isCounted)) return word
        const isYear = value >= 1900 && value < 2100 && !isCounted
        return isYear ? String(value) : String(value).replace(/\B(?=(\d{3})+$)/g, '.')
    })
}

/** Without punctuation, a whole speech looks like one sentence */
const MAX_WORDS = 25
const capitalize = (text) => text && text[0].toUpperCase() + text.slice(1) // null stays null
const LEAD_IN = /^(?:(?:ja|gut|okay|ok|klar|gerne?|natürlich|genau|also|und|dann|na|so|schön|super|prima)[,.!]? +)+/iu
/** These say nothing in a note */
const FILLERS = /^(?:(?:bitte|mal|gerne?|natürlich|dann|doch|einfach|auch)[ ,]+)+/iu

/** "Dann" turns the order of the words around, so without it only some sentences are still right */
const YES = /^(?:(?:ja|gut|okay|ok|klar|genau|na|schön|super|prima|und|so)[,.!]? +)+/iu
const ANNOUNCED = [
    // "…, dass neue Bürgerservice eröffnet am" is what speech recognition makes of a colon and "Das neue"
    /^(?:(?:dann )?beschlie(?:ß|ss)en wir|wir beschlie(?:ß|ss)en)(?: (?:also|hiermit|jetzt|damit|somit|(?:das|es) so(?=[:,])))*[:,]? +(?:dass (?=(?:\p{Ll}+e[nrsm]? )?\p{Lu})(?!das|die|der)|(?!dass ))(?=(?:\S+ +){2}\S)/iu,
    // "So we decide that the opening is on February 27", but not "We agree on that"
    /^(?:(?:so|then|okay|right|well|now)[,.]? )*(?:we(?: all)? (?:decide|agree) (?:now )?that|(?:it|that)(?:['’]?s| is) (?:decided|settled|agreed)(?: then)?[:,]|we (?:decide|agree)(?: on)?(?: this| the following)?:) +(?=(?:\S+ +){2}\S)/iu,
    /^(?:dann ist das|das ist)(?: (?:also|hiermit|so|jetzt))* (?:beschlossen|entschieden|abgemacht)[:,] +/iu,
]
const ALL_AGREE = /[,.]? (?:sind|seid) (?:\p{L}+ ){0,3}einverstanden\??$/iu
/** "Dann nehmen wir das erste Programm", but not "Dann könnten wir …" */
const WE_DO = /^(?:dann |also )?(?!könnten|sollten|müssten|würden|haben|sind|waren|hätten|müssen|können)(\p{Ll}+en) wir (.+)$/iu

function phraseDecision(text) {
    if (text.split(' ').length > MAX_WORDS) return text
    let what = text.replace(YES, '')
    for (const words of ANNOUNCED) {
        const [found] = what.match(words) ?? []
        if (found) what = `${/ dass $/i.test(found) ? 'das ' : ''}${what.slice(found.length)}`
    }
    if (/\p{L}.* /u.test(what.replace(ALL_AGREE, ''))) what = what.replace(ALL_AGREE, match => match.startsWith('.') ? '.' : '')
    const [, verb, rest] = what.endsWith('?') ? [] : what.match(WE_DO) ?? []
    return capitalize(verb ? `Wir ${verb.toLowerCase()} ${rest}` : what)
}

/** They stand at the end: "ich hole die Angebote ein" */
const PARTICLES = ['an', 'ab', 'auf', 'aus', 'bei', 'durch', 'ein', 'fest', 'her', 'heraus', 'herum', 'hin', 'los', 'mit', 'nach', 'statt', 'teil', 'um', 'vor', 'voran', 'weg', 'weiter', 'zu', 'zurück', 'zusammen']
/** "du nimmst": the vowel of these changes */
const STRONG = [[/nimm$/, 'nehm'], [/gib$/, 'geb'], [/sprich$/, 'sprech'], [/lies$/, 'les'], [/sieh$/, 'seh'], [/hilf$/, 'helf'], [/triff$/, 'treff'], [/wirf$/, 'werf'], [/träg$/, 'trag'], [/fähr$/, 'fahr'], [/läd$/, 'lad'], [/schläg$/, 'schlag'], [/hält$/, 'halt'], [/läs$/, 'lass']]
/** With these, "und" begins another thing to do. After any other word it may as well be "und neue Stühle". */
const SECOND = 'mach|ruf|schick|verschick|schreib|frag|klär|meld|hol|geb|bring|such|buch|bestell|reservier|organisier|besorg|erledig|sprech|prüf|sag|stell|leg|informier|vereinbar|lad'

const fromStem = (stem) => /(?:e|[^aäeiou]e[lr])$/.test(stem) ? `${stem}n` : `${stem}en`
/** "ich hole", "ich sammle", "ich kümmere mich", and "ich ruf" */
function fromFirst(verb) {
    const word = verb.toLowerCase()
    if (/[^aeiouäöüyhl]le$/.test(word)) return `${word.slice(0, -2)}eln`
    if (/[^ei]ere$/.test(word)) return `${word.slice(0, -1)}n`
    return word.endsWith('e') ? `${word}n` : `${word}en`
}
/** "du holst", "du liest", "du übernimmst" */
function fromSecond(stem) {
    const word = stem.toLowerCase()
    const whole = /[aeiouäöü]$/.test(word) && !/(?:au|eu)$/.test(word) && !/[^aeiou]e$/.test(word) ? `${word}s` : word
    return fromStem(STRONG.reduce((now, [form, other]) => now.replace(form, other), whole))
}

/** "ich kümmere mich um …" */
const REFLEXIVE = /^(?:mich|dich|mir|dir|uns) /iu

/** "die Angebote ein" with "holen" → "die Angebote einholen"; null if nothing is left that says what */
function turn(rest, verb) {
    const [, main, tail = ''] = rest.match(/^(.*?)((?:,? (?:ob|dass|damit|weil|sobald|falls)|, (?:wer|wann|wie|was|wo|der|die|das)) .+)?$/iu)
    const [, first, second, secondRest] = main.match(new RegExp(`^(.+) und ((?:${SECOND})e?) (.+)$`, 'u')) ?? [null, main]
    const words = first.replace(REFLEXIVE, '').replace(/(?:^| )bitte(?= |$)/iu, '').replace(FILLERS, '').trim().split(' ')
    const particle = words.length > 1 && PARTICLES.includes(words.at(-1)) ? words.pop() : ''
    const what = words.join(' ')
    if (!/\p{L}{4,}/u.test(what.replace(/(?<!\p{L})(?:heute|gleich|noch|selbst|morgen|alles|dann|dort|auch)(?!\p{L})/giu, ''))) return null
    const also = second ? turn(secondRest, fromFirst(second)) : ''
    if (also === null) return null
    return `${what} ${particle}${verb}${also && ` und ${also}`}${tail && `, ${tail.replace(/^,? /, '')}`}`
}

const MODAL = '(?:werde|kann|könnte|muss|soll|will|möchte|würde)'
/** "Ich rufe den Elektriker an, das mache ich", "I'll call them, I'll do that": it says so twice */
const TWICE = /(?<=\p{L}{3,}.*)[,.;–-]+ (?:und |ja,? )?(?:(?:das|dies) (?:mache?|übernehme?|erledige?) ich|(?:das|dies) (?:kann|werde|will) ich (?:machen|übernehmen|erledigen)|ich (?:mache?|übernehme?|erledige?) das|(?:i['’]?ll|i will|i can|let me) (?:do|handle|take care of) (?:that|it|this))(?: (?:schon|dann|gerne?|selbst|noch|gleich|then|myself))*$/iu
/** … but "die Einladungen, das mache ich" needs its end */
const sayOnce = (sentence) => {
    const once = sentence.replace(TWICE, '')
    return isPromise(once) || isRequest(once) ? once : sentence
}
function phraseTask(text) {
    // "…, Jonas?"
    const sentence = sayOnce(text.trim().replace(/[\s.!?]+$/, '').replace(/, \p{Lu}\p{L}+$/u, ''))
    if (sentence.split(' ').length > MAX_WORDS) return null
    if (isRequest(sentence)) {
        const [before, request] = splitAtRequest(sentence)
        // "Die Einladung übernimmst du bitte": something else comes first than a name
        const first = before.replace(LEAD_IN, '').trim()
        if (first.split(' ').length > 2 || /^(?:das|es|dies|die|der|den|dem)$/iu.test(first)) return null
        const [, asked] = request.match(/^(?:(?:kannst|könntest|würdest|willst|magst|möchtest|wirst) du|(?:können|könnten|würden|möchten) sie) (.+)$/iu) ?? []
        if (asked) return /n$/u.test(asked) ? asked.replace(REFLEXIVE, '').replace(/(?:^| )bitte(?= |$)/iu, '').trim().replace(FILLERS, '') : null
        const [, stem, rest] = request.match(/^(\p{L}+)st du (.+)$/iu) ?? []
        return rest ? turn(rest, fromSecond(stem)) : null
    }
    if (!isPromise(sentence)) return null
    const promise = sentence.replace(LEAD_IN, '')
    const [, wanted] = promise.match(new RegExp(`^ich ${MODAL} (.+)$`, 'iu')) ?? []
    if (wanted) return /\p{Ll}n$/u.test(wanted) ? wanted.replace(FILLERS, '') : null
    // "Die Texte kann ich schreiben"
    const [, object, action] = promise.match(new RegExp(`^(.+?) ${MODAL} ich (.+)$`, 'iu')) ?? []
    if (object) return /^(?:das|es|dies)$/iu.test(object) || !/\p{Ll}n$/u.test(action) ? null : `${object} ${action.replace(FILLERS, '')}`
    const [, verb, rest] = promise.match(/^ich (\p{Ll}+) (.+)$/iu) ?? promise.match(/^(\p{L}+e) ich (.+)$/iu) ?? []
    if (rest) return turn(rest, fromFirst(verb))
    const [, topic, second, more = ''] = promise.match(/^(.+?) (\p{Ll}+e) ich(?: (.+))?$/u) ?? []
    // "Die Einladungen, das mache ich": in doubt as it was said
    return topic && !/[, ](?:das|dies)$/iu.test(topic) ? turn(`${topic} ${more}`.trim(), fromFirst(second)) : null
}

/**
 * @param {string} kind of the new entry
 * @param {string} spoken a sentence
 * @param {Date} today when it was said, for "bis Mittwoch" in a task
 * @returns {string} a proposal for the entry
 */
export function phrase(kind, spoken, today = new Date()) {
    if (kind !== 'task') return kind === 'decision' ? phraseDecision(withDigits(spoken)) : withDigits(spoken)
    // First the deadline: it may stand anywhere, and "ich melde das morgen" means one, but "das morgen melden" may not
    const { text, due } = takeDeadline(spoken, today, { takesGuesses: true }) // for a form, which tells the other meaning
    const words = withDigits(text)
    const bare = words.replace(/[\s.!]+$/, '')
    return withDue(capitalize(phraseTask(words)) ?? (sayOnce(bare) === bare ? words : sayOnce(bare)), due)
}
