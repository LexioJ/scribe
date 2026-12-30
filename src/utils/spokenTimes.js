/**
 * Times of day as people say them: "Viertel nach zwei", "halb acht", "quarter to three". German and English, whatever the
 * language of the interface is. Models get these wrong now and then: "two fifteen" became 15:15, "quarter to three" 12:45.
 */
const HOURS = ['null zero', 'eins ein one', 'zwei two', 'drei three', 'vier four', 'fünf five', 'sechs six', 'sieben seven', 'acht eight', 'neun nine', 'zehn ten', 'elf eleven', 'zwölf twelve', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn', 'zwanzig', 'einundzwanzig', 'zweiundzwanzig', 'dreiundzwanzig', 'vierundzwanzig']
const MINUTES = new Map(Object.entries({ 'five fünf': 5, 'ten zehn': 10, 'fifteen fünfzehn': 15, 'twenty zwanzig': 20, 'twenty-five fünfundzwanzig': 25, 'thirty dreißig': 30, 'thirty-five fünfunddreißig': 35, 'forty vierzig': 40, 'forty-five fünfundvierzig': 45, 'fifty fünfzig': 50, 'fifty-five fünfundfünfzig': 55 }).flatMap(([words, value]) => words.split(' ').map(word => [word, value])))
// "Two twenty-one", "seven thirty-eight"
for (const [tens, value] of [['twenty', 20], ['thirty', 30], ['forty', 40], ['fifty', 50]]) ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].forEach((ones, i) => MINUTES.set(`${tens}-${ones}`, value + i + 1))
for (const [i, word] of ['eleven', 'twelve', 'thirteen', 'fourteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'].entries()) MINUTES.set(word, i + 11 + Number(i > 3))
const hourWords = new Map(HOURS.flatMap((words, value) => words.split(' ').map(word => [word, value])))
const longestFirst = (words) => [...words].sort((a, b) => b.length - a.length).join('|').replaceAll('-', '[ -]')
const H = `(2[0-4]|1\\d|0?\\d|${longestFirst(hourWords.keys())})`
const M = `([0-5]\\d|\\d|${longestFirst(MINUTES.keys())})`
const DAYTIME = '(?: ?(?:a\\.m\\.?|p\\.?m\\.?|uhr|o[\'’]clock))?'
const hourOf = (word) => /^\d/.test(word) ? Number(word) : hourWords.get(word)
const minuteOf = (word) => /^\d/.test(word) ? Number(word) : MINUTES.get(word.replace(' ', '-'))

/** The first one that fits counts: "zehn nach halb fünf" is not "halb fünf" */
const FORMS = [
    [`${M} (?:minuten )?(vor|nach) halb ${H}`, (minute, side, hour) => hourOf(hour) * 60 - 30 + minuteOf(minute) * (side === 'vor' ? -1 : 1)],
    [`(?:drei ?viertel) ${H}`, (hour) => hourOf(hour) * 60 - 15],
    [`(?:ein |a )?(?:viertel|quarter) (nach|vor|past|after|to|of|before) ${H}`, (side, hour) => hourOf(hour) * 60 + (/nach|past|after/.test(side) ? 15 : -15)],
    [`viertel ${H}`, (hour) => hourOf(hour) * 60 - 45],
    [`halb ${H}`, (hour) => hourOf(hour) * 60 - 30],
    // "half four" is 4:30 in Britain, unlike "halb vier"
    [`half (?:past )?${H}`, (hour) => hourOf(hour) * 60 + 30],
    [`${M} (?:minuten |minutes )?(nach|vor|past|after|to) ${H}`, (minute, side, hour) => hourOf(hour) * 60 + minuteOf(minute) * (/nach|past|after/.test(side) ? 1 : -1)],
    [`${H}(?:[:.](?=\\d\\d)| uhr )${M}`, (hour, minute) => hourOf(hour) * 60 + minuteOf(minute)],
    [`${H}-(${longestFirst(MINUTES.keys())})`, (hour, minute) => hourOf(hour) * 60 + minuteOf(minute)],
    [`${H} (${longestFirst(MINUTES.keys())}|[0-5]\\d)`, (hour, minute) => hourOf(hour) * 60 + minuteOf(minute)],
    [`${H} ?(?:uhr|[ap]\\.?m\\.?(?![\\p{L}])|o['’]clock)`, (hour) => hourOf(hour) * 60],
    [`(?:um|at|gegen|ab|bis|by|around|until) ${H}`, (hour) => hourOf(hour) * 60],
    ['(?:12 |twelve )?(?:noon|midday|midnight|mitternacht)', () => 720],
].map(([form, read]) => [new RegExp(`(?<![\\p{L}\\d.,:])${form}${DAYTIME}(?![\\p{L}\\d]|[.,]\\d)`, 'giu'), read])

/** @returns {Array<{minutes: number, text: string, index: number}>} minutes: since midnight or noon, nobody says which */
export function findTimes(text) {
    const found = []
    let rest = text
    for (const [form, read] of FORMS) {
        rest = rest.replace(form, (all, ...parts) => {
            const index = parts.find(part => typeof part === 'number')
            const minutes = read(...parts.slice(0, parts.indexOf(index)).map(part => part.toLowerCase()))
            found.push({ minutes: (minutes + 1440) % 720, text: text.slice(index, index + all.length), index })
            return '#'.repeat(all.length)
        })
    }
    return found.sort((a, b) => a.index - b.index)
}

/** "At six, and the speeches at half past": which hour that is, nobody has said */
const WITHOUT_HOUR = [[/(?<!\p{L})half past(?!\p{L})/giu, 30], [/(?<!\p{L})quarter (?:past|after)(?!\p{L})/giu, 15], [/(?<!\p{L})quarter (?:to|of|before)(?!\p{L})/giu, 45]]
/** @returns {Set<number>} minutes that were said without their hour */
export function findOpenMinutes(text) {
    const rest = findTimes(text).reduce((left, time) => left.replace(time.text, '#'), text)
    return new Set(WITHOUT_HOUR.filter(([words]) => rest.search(words) >= 0).map(([, minutes]) => minutes))
}

const BARE = new RegExp(`(?<![\\p{L}\\d.,:-])${H}(?![\\p{L}\\d-]|[.,:]\\d)`, 'gu')
/** "Three months", "acht Personen", "$8", "8 %": no hour. But "three works for me" is one. */
const COUNTS = /^(?:[ -](?:more |new |other |different |big |small |weitere |neue |große )?(?!(?:works|suits|is|was|sounds|starts|begins|gives|makes|needs|has|does|this|always|perhaps|hours?|uhr|stunden)(?!\p{L}))(?:\p{L}{3,}s|people|children|women|men|percent|per cent|euro|month|week|year|day|foot|inch|pound|dollar|minute|hundred|thousand|million|prozent|cent|tage?n?|wochen?|monaten?|jahren?|minuten?|personen|leuten?|kindern?|stück|meter|mal|punkten?|angeboten?|plätzen?|tischen?|räumen?|hundert|tausend)(?!\p{L})| ?[%€])/iu
/** @returns {Set<number>} hours from 0 to 11 that somebody may have named: "um drei", "3 p.m.", and any number that counts nothing */
export function findHours(text) {
    const alone = [...text.matchAll(new RegExp(BARE.source, 'giu'))].filter(({ 0: { length }, index }) => !COUNTS.test(text.slice(index + length)) && !/[$£€] ?$/.test(text.slice(0, index)))
    return new Set([...findTimes(text).map(({ minutes }) => minutes / 60).filter(Number.isInteger), ...alone.map(([, word]) => hourOf(word.toLowerCase()) % 12)])
}

const WRITTEN = /(?<![\d.,:])([01]?\d|2[0-4])(?::([0-5]\d)(?![\d:])|\.([0-5]\d)(?= ?(?:Uhr|[ap]\.?m)))/giu

/**
 * Times in the text of an AI that nobody has said like this, although something close to it was said.
 *
 * @returns {Array<{written: string, at: number, said: string, index: number, instead: string|null}>} at: where it stands in the text; said: the words, and index: where they stand in the source;
 *   instead: null if it may be in the morning or in the evening, or if several times were said
 */
export function findWrongTimes(text, source) {
    const spoken = findTimes(source)
    const inText = new Set(findTimes(text).map(({ minutes }) => minutes))
    // Numbers that are said alone, not as a part of "quarter past eight"
    const rest = spoken.filter(({ minutes }) => minutes % 60).reduce((left, time) => left.replace(time.text, ' '), source)
    const openMinutes = findOpenMinutes(source)
    const alone = new Set([...rest.toLowerCase().matchAll(BARE)].map(([, word]) => hourOf(word) % 12))
    return [...text.matchAll(WRITTEN)].flatMap(({ 0: written, 1: hour, 2: minute, 3: other, index: place }) => {
        const at = Number(hour) * 60 + Number(minute ?? other)
        if (!at || openMinutes.has(at % 60) || spoken.some(({ minutes }) => minutes === at % 720)) return []
        // "Tell them to be there for eight": 8:00 is right, although it does not look like a time there
        if (at % 60 === 0 && alone.has(at / 60 % 12)) return []
        // With other words than these, somebody may have said it in a way that is not known here
        const close = spoken.filter(({ minutes }) => minutes % 60 && (minutes % 60 === at % 60 || Math.abs(minutes - at % 720) <= 60 || Math.abs(minutes - at % 720) >= 660))
        if (!close.length) return []
        // What stands in the text already is not what the AI meant here. If several are left, nobody knows which one it is.
        const open = close.filter(({ minutes }) => !inText.has(minutes))
        const right = open[0] ?? close[0]
        const isCertain = new Set(open.map(({ minutes }) => minutes)).size === 1
        const said = isCertain ? right.text : [...new Set(close.map(time => time.text))].join(' … ')
        const write = (minutes) => `${Math.floor(minutes / 60)}${other ? '.' : ':'}${String(minutes % 60).padStart(2, '0')}`
        // Nobody has said whether that is in the morning. Only if the AI is wrong by an hour, it probably knew that.
        const near = [right.minutes, right.minutes + 720].find(minutes => Math.abs(minutes - at) <= 60)
        const isTwelve = /^ ?[ap]\.?m/i.test(text.slice(place + written.length))
        const instead = !isCertain ? null : isTwelve ? write(right.minutes < 60 ? right.minutes + 720 : right.minutes) : near === undefined ? null : write(near)
        return [{ written, at: place, said, index: right.index, instead }]
    })
}
