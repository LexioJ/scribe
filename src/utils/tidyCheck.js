/**
 * What people have to look at before they use a tidied dictation: what was not dictated, and what is missing.
 *
 * Rules, no AI, as in the minutes. All five test persons found what was left out only by comparing sentence by sentence,
 * and people in a hurry do not do that. But a hint must not come where nothing is wrong, otherwise nobody reads them:
 * measure with `minutes-bench/tidy2/` in the maintainer's test folder before you change something. German and English.
 */
import { MONTHS, oneOf, placeIn, SHORT_MONTHS } from './deadline.js'
import { findForeignWords, findNewNumbers, findNumber } from './draftCheck.js'
import { createEvidence } from './evidence.js'
import { joinNumbers, plainNumbers, withDigits, withSuffix } from './phrase.js'
import { splitSentences } from './sections.js'
import { isAnnouncement, isPromise, isRequest } from './spoken.js'
import { findDigits, isNumberWord, joinDigits } from './spokenDigits.js'
import { findTimes, findWrongTimes } from './spokenTimes.js'
import { correctPlace, languageOf, listPieces, textOf } from './tidyText.js'
import { isRelated, listTopics } from './topicWords.js'
import { isWhole, isWholeIn, wholeSpan } from './wholeNumber.js'

const anyOf = (words, flags = 'iu') => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, flags)
/** What came before does not count any more */
const TAKEN_BACK = anyOf("nein|nee|moment|entschuldigung|quatsch|falsch|korrektur|no|nope|sorry|wait|scratch that|actually|correction|make it|what was it|oder (?:war|waren) es|or was it|(?:that['’]?s|das (?:war|ist)) (?:wrong|falsch)")
/** "About eight thousand, exactly eight thousand two hundred" */
const CORRECTED = new RegExp(`${TAKEN_BACK.source}|${anyOf("genau|genauer|besser gesagt|exactly|precisely|or rather|hold on|hang on|strike (?:that|the)|scrap that|let['’]?s (?:move|change)|make (?:it|that|the)|(?:might|may|could) have been").source}`, 'iu')
/** "Not Wednesday", "50 was the old one": said only to say that it is something else */
const DENIED = anyOf(`(?:nicht|not) (?:im |in )?(?:${MONTHS.map(names => names.split(' ').slice(0, 2).join('|')).join('|')})|`+"(?:nicht|not|statt|instead of|rather than)(?: (?:um|am|on|at|der|die|das|den|the))? (?:\\d\\S*|halb|half|viertel|quarter|ein|eins|one|zwei|two|drei|three|vier|four|fünf|five|sechs|six|sieben|seven|acht|eight|neun|nine|zehn|ten|elf|eleven|zwölf|twelve|\\p{L}*(?:zehn|zig|hundert|tausend|teen|ty))|was the old (?:one|number|figure)|war (?:der|die|das) alte", 'iu')
/** People talk to themselves, to others in the room, or about the dictation. That may disappear. */
const ASIDE = anyOf("ursprünglich|zuerst|originally|at first|mach ich daraus|sage ich|sag mal|komme ich|fange ich an|glaube?|denke?|finde|weiß nicht|diktier\\p{L}*|(?:ein)?sprech(?:e|en)?|wie (?:heißt|hieß|hießen|heißen|war)|vergess\\p{L}*|vergiss|untergeh\\p{L}*|kopf|ehrlich|geärgert|gefreut|leidige|notiz|bis dann|meld dich|think|guess|honestly|i mean|forget|forgot|talk|you know|what else|liked|love|remind me|remember|never know|let me (?:think|try|see|check|look)|couldn['’]?t|didn['’]?t catch|bear with me|listening|unrelated|different thing|doesn['’]t care|what a|a bit of a day|if you (?:like|want)|wenn du (?:magst|willst)")
/** "Weil der Verein weniger gibt": why something is so. Who comes and how many still counts. */
const REASON = /^(?:\p{L}{2,3},? )?(?:weil|da|denn|nämlich|because|since|cause|cos|as)(?!\p{L})/iu
/** Somebody has to do it */
const DUTY = anyOf("muss|müssen|musst|müsste|soll|sollen|sollst|sollte|sollten|bitte|kannst|könntest|kümmer\\p{L}*|übernimm\\p{L}*|übernehm\\p{L}*|zuständig|brauch\\p{L}*|need|needs|has to|have to|must|should|please|make sure|supposed to|that['’]s (?:you|me|him|her)")
/** What happens otherwise, and when something holds */
const CONDITION = anyOf('sonst|ansonsten|andernfalls|außer|nur wenn|erst wenn|falls|otherwise|or else|unless|only if|except')
/** "Zweieinhalbtausend": what the AI has made of it may be right, although nobody has said that number */
const ABOUT_HALF = /halb|half|viertel|quarter|dutzend|dozen/iu
/** "Ceremony's at two." and "um 9 in der Halle", but not "at two of them" and "um 9 Prozent" */
const HOUR_ENDS = /^\s*(?:$|[.,;:!?)]|(?:and|und|because|weil|in|am|im|on|for|für|sharp|tonight|heute|morgen|tomorrow|wegen|with|mit|so|bis|to|until)(?!\p{L}))/iu
/** "Four weeks before": a deadline without a day */
const TERM = /(?<![\p{L}\d])(\p{L}+|\d+) (stunden?|tage?n?|wochen?|monate?n?|hours?|days?|weeks?|months?)( (?:vorher|davor|vor|danach|nachher|nach|before|after|beforehand|in advance|prior|ahead))?(?!\p{L})/giu
/** "Hallo Burkhard," */
const GREETING = /^(?:hallo|hi|hey|hello|dear|liebe[r]?|servus|moin|guten (?:tag|morgen|abend)|good (?:morning|evening)) (\p{Lu}\p{Ll}{2,})(?!\p{L})[,.!]?/iu
const MONTH = new RegExp(`^(?:${[...listTopics(MONTHS.map(names => names.split(' ').slice(0, 2).join(' ')).join(' '), new Set()).keys()].join('|')})$`)
/** How it was planned once */
const BEFORE = anyOf('ursprünglich|originally|zuerst|at first')
/** What somebody says to excuse themselves */
const SORRY = anyOf('sorry about|sorry for|sorry that|entschuldige?,? dass|tut mir leid')
/** Where one thought ends and the next one begins. "Four hundred and fifty" is one number. */
const CLAUSE = /(?<=[,;:.!?–—])\s+|(?<!hundred|thousand)\s+(?=(?:und|aber|weil|obwohl|dass|sondern|damit|and|but|because|although|so that)\s)/iu
/** Without punctuation there may be no such place for a long time */
const MAX_CLAUSE = 12
/** More nobody reads. In a new text nine came at once, and most of them were needless. */
const MAX_MISSING = 3
/** What matters most comes first */
const RANKS = { person: 0, warning: 0, task: 0, subject: 1, number: 1 }
/** Words in which somebody says what is right instead */
const FAR = 15
/** Words until somebody corrects themselves. Later, that is about something else. */
const NEAR = 12
/** "Actually, hold on, I just got a text from Sam. He says they have a late slot, so make it 15:20" */
const FAR_BEHIND = 35
const DAY_OF = new RegExp(`^\\d{1,2}(?:st|nd|rd|th|\\.? (?:${oneOf(MONTHS, SHORT_MONTHS)}))|^(?:${oneOf(MONTHS, SHORT_MONTHS)})\\.? (?:the )?\\d`, 'iu')
/** So much of a thought has to be missing, and so many words */
const MIN_GONE = 0.6
/** One more where a long speech without punctuation was cut somewhere */
const MIN_WORDS = 2
/** What is shown of a long sentence, on both sides of what is missing */
const WORDS_AROUND = 8
/** Words. More nobody reads beside a mark. */
const LONGEST_QUOTE = 30
/** "Es geht um den Lesetag", "Zu den Angeboten für die Heizung" */
const SUBJECT = anyOf("es geht um|geht['’]?s um|zu (?:den|dem|der)|zum|zur|über|wegen|this is (?:about|for|the|a|an)|it['’]s about|about|notes? (?:on|for)|vom|von|bei")
/** The subject stands in the first sentence or behind a greeting, or nowhere */
const FIRST_SENTENCES = 2
const FIRST_WORDS = 15
/** Letters between two missing thoughts that are shown as one */
const MAX_GAP = 40

/** "Frau Selim", "Familie Demir", "Mrs. Abernathy", also as speech recognition writes it without capital letters */
const TITLED = /(?<!\p{L})(?:frau|herrn?|familie|firma|oma|opa|tante|onkel|mrs?\.?|ms\.?|dr\.?|doctor|doktor|aunt|uncle|grandma|grandpa)\s+(\p{L}{3,})/giu
/** "der Marek soll", "die Renate kümmert sich", "tell Marcus": whoever does something */
const DOES = '(?:soll|sollen|will|möchte|kümmert|sagt|macht|holt|bringt|bestellt|fragt|ruft|schickt|schreibt|übernimmt|hilft|kommt|has|wants|needs|will|can|knows|brings|says|is going|\'s)'
/** In English, only names have capital letters within a sentence */
const CAPITAL = /(?<=[\p{Ll}\d,] )(\p{Lu}\p{Ll}{2,})(?!\p{L})/gu
/** Without capital letters: "because bethan has the school run", "der marek soll" */
const SMALL_DOER = /(?<!\p{L})(?:(?:der|die) (\p{Ll}{3,}) (?:soll|will|macht|holt|bringt|bestellt|ruft|übernimmt|kümmert)|(?:because|and|so|tell|ask|that|but) (?!(?:he|she|they|that|this|these|those|there|who|what|which|everybody|everyone|somebody|someone|nobody|anybody|people|one|it|we|you)(?!\p{L}))(\p{Ll}{3,}) (?:has|wants|knows|needs|said))(?!\p{L})/gu
/** They have a capital letter in English as well */
const NO_NAME = /^(?:Mrs|Miss|Doctor|Professor|First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|Okay|Yes|God|Christmas|Easter|Eastern|Western|Central|Pacific|North\p{L}*|South\p{L}*|English|British|Irish|Scottish|Welsh|French|German|Dutch|Italian|Spanish|Polish|Turkish|Greek|Austrian|Swiss|American|Canadian|European|Chinese|Japanese|Indian)$/u
const SAID_BY = /(?<!\p{L})(?:hat|sagt|meint) (?:der|die) (\p{Lu}\p{Ll}{2,}) (?:gesagt|gemeint|erzählt|versprochen|zugesagt)/gu
const DOER = new RegExp(`(?<![\\p{L}])(?:[Dd]er|[Dd]ie|[Dd]en|[Dd]em|[Tt]ell|[Aa]sk|want|remind|and|,)\\s+(\\p{Lu}\\p{Ll}{2,})(?=\\s+${DOES}(?!\\p{L})|\\s+to\\s)`, 'gu')

/** They hold a sentence together, and other words do that as well. Beginnings are enough. */
const FILLING = /^(?:notes?$|memo|kurz$|woll(?:t|en)?$|berich|erzähl|erzahl|kümmer|kumm|gestern|heut|abend$|yesterday|head$|pound|euro|thing|important|need|went|forth|landed|sorry|righ|bring|kind$|sort|start|also|really|quite|bisschen|wirklich|selb|geeinigt|einig|hauptsa|ursprünglich|sache|punkt$|thema|anfang|fang|schluss$|fall$|rechn(?!ung)|eher|sozusagen|überhaupt|natürlich|schon|noch|gleich|mal$|geben|gegeben|stell|lieg|besteh|bestand|haupt$|braucht|brauchen|stück)/iu
/** "Don't touch it", "das darf nicht untergehen": one word is enough if somebody relies on it */
const FORBIDDEN = /(?<!\p{L})(?<!(?:i|he|she|they|we|it|you) )(?:don['’]t|do not|must not|mustn['’]t|never(?! mind))\s+(?:ever\s+)?(\p{L}{4,})|(?<!\p{L})(?:niemals|auf keinen fall|(?:darf|dürfen|soll|sollen|bitte)(?:\s+\p{L}+){0,4}\s+(?:nicht|nichts|kein\p{L}*))(?:\s+\p{L}{1,4})*\s+(\p{L}{5,})/iu
/** "ausweichen" and "wir weichen aus", "das Aufräumen" and "räumt auf" */
const PREFIX = /^(?:aus|auf|ab|an|ein|mit|vor|zu|um|nach|weg)(?=\p{L}{4})/u
const isSaid = (word, topics) => [word, word.replace(PREFIX, '')].some(form => topics.some(topic => isRelated(form, topic)))
const none = new Set()
const holds = (text, name) => new RegExp(`(?<!\\p{L})${name}(?!\\p{L})`, 'iu').test(text)
const topicsOf = (text) => [...listTopics(text, none)]
/** An AI says the same with other words, and mostly with these: they are no sign that nobody has dictated it. A greeting does no harm. */
const COMMON = /^(?:komm|erledig|aufgab|folg|perso|werd|hoff|klar|insgesam|aktuell|benotig|rechtzeitig|spatest|vorgang|geplan|plan|statt|fand|muss|soll|wichti|person|sprech|durchge|plea|possibl|soon|confirm|deliv|allow|time$|am$|pm$|retur|eith|schedul|requir|includ|curren|total|provid|ensur|remain|expect|check|contact|kontakt|inform|bespr|klar|prüf|pruf|notwend|nötig|notig|dank|herzlich|freundlich|gru[sß]|thank|regard|sincer|greet)/u
/** Fewer words than that are a remark, and they may stand for anything */
const MIN_INVENTED = 2
/** In a longer sentence, a single word may have been said about something else */
const MOSTLY = 0.75
/**
 * A sentence nobody has dictated: "Please send us a photo as well." Only if hardly any of its words, or of those that belong to them,
 * was said anywhere, and nothing else in it that was: a name, a number or a day. So only a part is found, but right ones have no mark.
 */
export function findInvented(sentence, body, said = topicsOf(body).map(([word]) => word)) {
    if (/:$/.test(sentence.trim())) return false // it leads to a list
    const own = topicsOf(sentence)
    const matters = own.filter(([word, { isTime }]) => !isTime && !FILLING.test(word) && !COMMON.test(word))
    const gone = matters.filter(([word]) => !isSaid(word, said))
    if (gone.length < MIN_INVENTED || gone.length < matters.length * (matters.length > 3 ? MOSTLY : 1)) return false
    return !own.some(([word, { isTime }]) => isTime && said.includes(word))
}

/** Whether there are nouns to be seen: in German, but not if speech recognition has left out the capital letters */
const showsNouns = (text) => languageOf(text) === 'German' && (text.match(/(?<=\p{Ll} )\p{Lu}\p{Ll}/gu)?.length ?? 0) > countWords(text) / 20
const countWords = (text) => text.split(/\s+/).filter(Boolean).length

const isAmountWord = (word) => isNumberWord(word) || /^(?:hundred|thousand|million|hundert|tausend)$/i.test(word)
/** "Four hundred and | fifty thousand" */
const isInNumber = (words, i) => isAmountWord(words[i]) && (isAmountWord(words[i - 1]) || (words[i - 1] === 'and' && /^(?:hundred|thousand)$/i.test(words[i - 2] ?? ''))) || (words[i] === 'and' && /^(?:hundred|thousand)$/i.test(words[i - 1]) && isAmountWord(words[i + 1] ?? ''))

/** @returns {Array<{sentence: string, text: string, from: number, isCut: boolean}>} what somebody has said, thought by thought, and where it stands in its sentence */
function listThoughts(body) {
    return body.split(/\n+/).flatMap(splitSentences).flatMap((sentence) => {
        const parts = sentence.split(CLAUSE).flatMap((part) => {
            const words = part.split(' ')
            const size = Math.ceil(words.length / Math.ceil(words.length / MAX_CLAUSE))
            const pieces = []
            for (let start = 0, end; start < words.length; start = end) {
                end = start + size
                // Not within a number: "seventy | six"
                while (end < words.length && isInNumber(words, end)) end++
                pieces.push(words.slice(start, end).join(' '))
            }
            return pieces.filter(Boolean).map(piece => ({ piece, isCut: pieces.length > 1 }))
        })
        let from = 0
        return parts.map(({ piece: text, isCut }) => {
            const thought = { sentence, text, from: sentence.indexOf(text, from), isCut }
            from = thought.from + text.length
            return thought
        })
    })
}

/** "Vier Wochen vorher" and "4 Wochen vor dem Fest" are the same. isDue: only those that say before or after what. */
const findTerms = (text, isDue = false) => [...text.matchAll(TERM)].filter(([, count,, side]) => /^\d+$/.test(topicsOf(count)[0]?.[0] ?? '') && (!isDue || side)).map(([all, count, unit]) => ({ text: all, key: `${topicsOf(count)[0]?.[0]} ${topicsOf(`x ${unit}`)[0]?.[0].slice(0, 4)}` }))

/** What is missing, and the words around it: without them nobody knows which place that was */
function shorten(sentence, from, to) {
    const [before, inside, after] = [sentence.slice(0, from), sentence.slice(from, to), sentence.slice(to)].map(text => text.split(/\s+/).filter(Boolean))
    const cut = (words, isStart) => words.length <= WORDS_AROUND ? words : isStart ? ['…', ...words.slice(-WORDS_AROUND)] : [...words.slice(0, WORDS_AROUND), '…']
    return { before: cut(before, true).join(' '), text: inside.join(' '), after: cut(after, false).join(' ') }
}

/** The names of people and companies, without a dictionary: whoever has a title, does something, or is written with a capital letter in English */
export function listPeople(text) {
    const hasCapitals = /\p{Ll} \p{Lu}\p{Ll}/u.test(text)
    const forms = [TITLED, DOER, SAID_BY, ...(hasCapitals ? languageOf(text) === 'English' ? [CAPITAL] : [] : [SMALL_DOER])]
    const names = forms.flatMap(form => [...text.matchAll(form)].map(([, name, other]) => name ?? other)).filter(name => !hasCapitals || (/^\p{Lu}/u.test(name) && !NO_NAME.test(name)))
    const greeted = text.match(GREETING)?.[1]
    return [...new Set([...names, ...(greeted ? [greeted] : [])])].filter(name => !topicsOf(name).some(([, { isTime }]) => isTime))
}

/**
 * @param {object[]} blocks see tidyText.js
 * @param {string} dictated the dictation
 * @returns {{places: Array<{written: string, said: string, instead: string|null, spots: Array<{at: string, start: number}>}>, missing: Array<{kind: string, before: string, text: string, after: string}>, more: number}}
 *   places: numbers and foreign words in the text that nobody has dictated. said: what was said about it, '' if nothing was
 *   found; instead: the number from there, only if it is certain that it belongs to this place; spots: where it stands, by
 *   line, see listPieces(). With a button there is only one. isInvented: a whole sentence, see findInvented().
 *   missing: what stands only in the dictation, the most important first. kind: 'person', 'warning', 'task', 'subject' (what it is about) or 'number'.
 *   more: how many of these are left out
 */
export function checkTidied(blocks, dictated) {
    const body = dictated.replace(/[\u00a0\u202f\u2009]/g, ' ') // "12 500" with a narrow space is a number as well
    const found = readDifferences(blocks, body)
    return { ...found, places: found.places.map(place => place.instead && !isRightAfterwards(blocks, body, found.places, place) ? { ...place, instead: null } : place) }
}

const marksOf = (places) => places.flatMap(({ written, spots }) => spots.map(({ at, start }) => `${at} ${start} ${written}`)).sort().join('\n')
/**
 * What makes sure that no button changes the wrong thing, whatever the rules that have found the number do not know: the text as it
 * would be is read by the same rules once more. Then this mark has to be gone, and all others have to stand where they stood.
 */
function isRightAfterwards(blocks, body, places, place) {
    const after = correctPlace(blocks, places, place)
    return after.blocks !== blocks && marksOf(readDifferences(after.blocks, body).places) === marksOf(after.places.filter((_, i) => places[i] !== place))
}

/**
 * Puts in what was said, see correctPlace(). Other buttons may have been pressed meanwhile, so the text is read anew before.
 * If the button would not be there any more, nothing changes, and the place loses its number.
 */
export function correctTidied(blocks, places, place, body) {
    const [{ at, start }] = place.spots
    const isOffered = checkTidied(blocks, body).places.some(({ written, instead, spots: [spot] }) => instead === place.instead && written === place.written && spot.at === at && spot.start === start)
    return isOffered ? correctPlace(blocks, places, place) : { blocks, places: places.map(other => other === place ? { ...place, instead: null } : other) }
}

/** The same as checkTidied(), with numbers in `instead` that nobody has tried yet */
function readDifferences(blocks, body) {
    const text = textOf(blocks)
    const topics = topicsOf(text).map(([word]) => word)
    const evidence = createEvidence(body)
    const saidTopics = topicsOf(body).map(([word]) => word)
    const thoughts = listThoughts(body)
    // "The two fifteen train" is 2:15 now
    const times = findTimes(text).map(({ minutes }) => minutes)
    const terms = findTerms(text)
    const plainText = plainNumbers(text)
    const digitsInText = joinDigits(text)
    const dictatedDigits = findDigits(body, 2).map(({ text: said, digits }) => ({ digits, ends: listEnds(said) }))
    // "Four oh seven" is 407, and "plus four nine thirty …" begins with 49. But there is no 21 in "two fifteen".
    const isDictated = (number) => {
        const wanted = number.replace(/\D/g, '')
        return /^[\d.,: ]{2,}$/.test(number) && dictatedDigits.some(({ digits, ends }) => wanted.length > 2 ? digits.includes(wanted)
            : ends.some(at => digits.startsWith(wanted, at) && ends.includes(at + wanted.length)))
    }
    /** "Room two eighteen" is 218 and no time, and "fourteen fifty" is $1,450 and not 14 and 50 */
    const ungrouped = text.replace(/(?<=\d)[.,'’\u00a0\u202f ](?=\d{3}(?!\d))/g, '')
    const isOneNumber = ({ digits }) => digits.length > 2 && new RegExp(`(?<![\\d.,:])${digits}(?![\\d:]|[.,]\\d)`).test(ungrouped)
    const lost = (spokenPart) => {
        const said = findDigits(spokenPart, 2).filter(isOneNumber).reduceRight((left, { text: words, index }) => `${left.slice(0, index)} # ${left.slice(index + words.length)}`, spokenPart)
        const part = plainNumbers(said)
        const isHourGone = ({ minutes, text: said, index }, words) => HOUR_ENDS.test(words.slice(index + said.length)) && ![minutes, minutes + 720].some(all => topics.includes(String(all / 60 || 24)))
        const dictated = findDigits(part)
        const words = dictated.reduce((left, { text: said }) => left.replace(said, ' # '), part)
        const spoken = findTimes(words).filter(time => time.minutes % 60 || isHourGone(time, words))
        const rest = spoken.reduce((left, time) => left.replace(time.text, ' '), words)
        return [...dictated.filter(({ digits }) => !digitsInText.includes(digits)).map(number => number.text), ...spoken.filter(({ minutes }) => !times.includes(minutes)).map(time => time.text), ...findNewNumbers(plainNumbers(rest), plainText), ...findTerms(part, true).filter(({ key }) => !terms.some(other => other.key === key)).map(term => term.text)]
    }
    const hasNumber = (part) => (/\d{2}/.test(withDigits(joinNumbers(part))) || findTimes(part).some(({ minutes }) => minutes % 60)) && !lost(part).length
    /** Whether the first number somebody says instead is in the text. The ones behind it belong to something else. */
    const isReplaced = (later) => {
        // It may be a time ("halb acht"), digits ("one thirty six"), or an amount
        const words = later.trim().split(/\s+/)
        for (let i = 0; i < Math.min(words.length, FAR); i++) {
            const rest = words.slice(i, i + 6).join(' ')
            const [said] = [...findDigits(rest), ...findTimes(rest)].filter(({ index }) => index === 0)
            if (said) return !lost(said.text).length
            if (/^\d/.test(withDigits(joinNumbers(plainNumbers(rest))))) {
                let end = i + 1
                while (end < words.length && !/[,.;]$/.test(words[end - 1]) && (isNumberWord(words[end]) || /hundred|thousand|hundert|tausend|^and$/i.test(words[end]))) end++
                return !lost(words.slice(i, end + 1).join(' ')).length
            }
        }
        return false
    }
    /** "250 milligrams and the old one, no wait, that was wrong, 150 milligrams": some words later, but of the same kind */
    const isCorrectedLater = (number, piece, behind) => {
        const at = behind.search(CORRECTED)
        if (at < 0 || countWords(behind.slice(0, at)) > NEAR) return false
        const rest = behind.slice(at).split(CORRECTED).join(' ')
        const kind = new RegExp(`(?<!\\d)${number}(?:st|nd|rd|th)(?!\\p{L})`, 'iu').test(plainNumbers(piece)) ? 'day' : kindOf(number)
        return isReplaced(rest) || Boolean(kind) && listValues(rest.split(' ').slice(0, FAR_BEHIND).join(' ')).some(other => kindOf(other) === kind && !lost(other).length)
    }
    /** "1,800, no, 1,600": the first one is gone on purpose if the second one is there */
    const lostIn = (part, behind) => {
        const pieces = part.split(TAKEN_BACK)
        return pieces.flatMap((piece, n) => {
            const later = `${pieces.slice(n + 1).join(' ')} ${n < pieces.length - 1 || TAKEN_BACK.test(behind.split(' ').slice(0, 3).join(' ')) ? behind : ''}`
            return isReplaced(later) ? [] : lost(piece).filter(number => !isCorrectedLater(number, piece, behind))
        })
    }

    /** The only sentence with an amount or a day of this kind that is missing */
    const findByUnit = (unit) => {
        const sentences = unit ? [...new Set(thoughts.map(({ sentence }) => sentence))].filter(sentence => lost(sentence).some(number => unitOf(number) === unit)) : []
        return sentences.length === 1 && countWords(sentences[0]) <= LONGEST_QUOTE ? sentences[0] : ''
    }
    /** What was said about the line in which something stands */
    const saidAbout = (from) => evidence.find(text.slice(text.lastIndexOf('\n', from - 1) + 1).split('\n')[0]).map(passage => passage.text).join(' … ')
    /** Everything of this kind the AI has left out. Only a single one can be what it meant. */
    const candidates = (unit) => new Set(lost(body).filter(number => unitOf(number) === unit))
    const pieces = listPieces(blocks)
    const found = []
    // However somebody has said it: as it was dictated, and in digits
    const dictatedForms = [body, plainNumbers(body), withDigits(joinNumbers(plainNumbers(body)))]
    /** "47 Leute": what somebody counts, behind a number */
    const countedAt = (behind) => behind.match(/^[ .]{0,2}(\p{L}{3,})/u)?.[1].toLowerCase() ?? null
    const countedIn = (words) => {
        const form = dictatedForms.find(form => form.includes(words))
        return countedAt(form.slice(form.indexOf(words) + words.length)) ?? ''
    }
    /** A short number counts something, and then it has to be the same thing: "62 Leute" are no euros */
    const isSameCount = (number, other, counted) => {
        const said = countedIn(other)
        if (counted === said) return true
        return isAlike(number, other) && (number.replace(/\D/g, '').length >= LONG_NUMBER || !counted || !said)
    }
    /** Another number of the same things in the text that nobody has dictated, and that looks more like the one that was said */
    const spokenRuns = new Set(dictatedForms.flatMap(listRuns).map(({ digits }) => digits))
    const hasRival = (said, from, to) => {
        const wanted = said.replace(/\D/g, '')
        const own = stepsBetween(text.slice(from, to).replace(/\D/g, ''), wanted)
        const countedHere = (end) => countedAt(text.slice(end))
        const [place] = listRuns(text.slice(from, to))
        const counted = place && countedHere(from + place.index + place.length)
        return listRuns(text).some(({ index, length, digits }) => (index < from || index >= to) && !spokenRuns.has(digits) && countedHere(index + length) === counted && stepsBetween(digits, wanted) < own)
    }
    /** key: what the button would put in */
    const mark = ({ written, from, said, instead, key, isUnsure = false }) => {
        // "2:15" belongs to "2:15 Uhr", and one hint is enough
        if (found.some(other => from < other.from + other.written.length && other.from < from + written.length)) return
        const piece = pieces.findLast(other => other.from <= from)
        found.push({ written, from, said, instead, key, isUnsure, spot: { at: piece.at, start: from - piece.from } })
    }
    for (const { written: part, at, said, index, instead } of findWrongTimes(text, body)) {
        const [from, to] = wholeSpan(text, at, at + part.length)
        mark({ written: text.slice(from, to), from, said, instead: isWhole(text, at, at + part.length) && isWhole(body, index, index + said.length) && isSameHour(said, instead) ? instead : null, key: `time ${index}` })
    }
    const isSaidWhole = (words) => {
        const forms = dictatedForms.filter(form => form.includes(words))
        return forms.length > 0 && forms.every(form => isWholeIn(form, words))
    }
    for (const number of new Set(findNewNumbers(plainText, plainNumbers(body)))) {
        if (isFirstOfSeveral(number, body) || isDictated(number)) continue
        const unit = unitOf(number)
        for (const { index, written: part } of findNumber(text, number, plainNumbers)) {
            const [from, to] = wholeSpan(text, index, index + part.length)
            const written = text.slice(from, to)
            const said = saidAbout(from) || findByUnit(unit)
            // "Eleven dollars, no, twelve dollars a foot, so that comes to 4,080": 11 is gone on purpose, and behind "$" people do not say what they count
            const units = /^[$£€]/.test(number) ? [unit, ''] : [unit]
            const meant = lost(said).filter(other => units.includes(unitOf(other)))
            const withdrawn = meant.length > 1 ? meant.filter(other => !lostIn(said, '').includes(other)) : []
            const others = meant.filter(other => !withdrawn.includes(other))
            const all = new Set(units.flatMap(one => [...candidates(one)]).filter(other => !withdrawn.includes(other)))
            const isCertain = isWhole(text, index, index + part.length) && others.length === 1 && isSaidWhole(others[0]) && all.size === 1 && !ABOUT_HALF.test(said) && fits(others[0], said, text, from, written)
                && (unitOf(number) !== '' || isSameCount(number, others[0], countedAt(text.slice(to))))
            mark({ written, from, said, instead: isCertain ? likeWritten(others[0], written) : null, key: `number ${others[0]}`, isUnsure: isCertain && hasRival(others[0], index, index + part.length) })
        }
    }
    // A day that was dictated, but for something else: "March 8" for the keys, because the crane comes on the 8th
    let end = 0
    for (const sentence of text.split('\n').flatMap(splitSentences)) {
        const from = text.indexOf(sentence, end)
        if (from < 0) continue // with two spaces in it
        const other = evidence.findOtherValue(sentence)
        end = from + sentence.length
        if (other) mark({ written: other.written, from: from + other.index, said: evidence.find(sentence.replace(other.written, ' ')).map(passage => passage.text).join(' … '), instead: null, key: null })
    }
    const foreign = new Set(findForeignWords(text, body))
    for (const { 0: written, index } of text.matchAll(/\S+/g)) if (foreign.has(written)) mark({ written, from: index, said: saidAbout(index), instead: null, key: null })
    // Only one place can be the one somebody meant. If two would get the same number, or the same mistake stands there twice, nobody knows which.
    const isAlone = (place) => !found.some(other => other !== place && (other.written === place.written || (other.instead && other.key === place.key)))
    // One hint for all places with the same words
    const places = [...new Set(found.map(({ written }) => written))].map((written) => {
        const same = found.filter(other => other.written === written).sort((a, b) => a.from - b.from)
        const [first] = same
        return { written, said: first.said || (same.find(({ said }) => said)?.said ?? ''), instead: first.instead && !first.isUnsure && isAlone(first) ? first.instead : null, spots: same.map(({ spot }) => spot) }
    })
    const shown = places.map(({ said }) => said).join('\n')
    /**
     * It stands at a marked line already, with what was said: "540 euros", and below it "four hundred and fifty euros".
     * Not if several numbers of this kind are missing there: then the line speaks for one of them, and nobody notices the other.
     */
    const isShown = (number) => shown.includes(number) || places.some(({ written, said }) => {
        const alike = said ? lost(said).filter(other => unitOf(other) === unitOf(written)) : []
        return alike.length === 1 && alike[0] === number
    })

    const missing = []
    const add = (kind, { sentence, text: part, from }) => {
        const last = missing.at(-1)
        // Without punctuation, one sentence may be the whole dictation
        if (last?.sentence === sentence && from - last.to < MAX_GAP) Object.assign(last, { from: Math.min(last.from, from), to: Math.max(last.to, from + part.length), kind: RANKS[kind] < RANKS[last.kind] ? kind : last.kind })
        else missing.push({ kind, sentence, from, to: from + part.length })
    }
    /** What is said right behind a thought, also in the next sentence */
    const following = (i) => thoughts.slice(i + 1, i + 9).map(thought => thought.text).join(' ')
    const people = listPeople(body).filter(name => !holds(text, name) && !(text.match(/\p{Lu}\p{Ll}+/gu) ?? []).some(other => isSpelledAlike(name, other)) && !topicsOf(name).some(([word]) => isSaid(word, topics)))
    const hasNouns = showsNouns(body)
    const starts = [...new Set(thoughts.map(({ sentence }) => sentence))].slice(0, FIRST_SENTENCES)
    let words = 0
    let hasSubject = false
    thoughts.forEach((thought, i) => {
        const { text: part, sentence } = thought
        const next = thoughts[i + 1]?.sentence === sentence ? thoughts[i + 1].text : ''
        const isTakenBack = TAKEN_BACK.test(next.split(' ').slice(0, 3).join(' ')) || TAKEN_BACK.test(part)
        if (isAnnouncement(sentence)) return
        const own = topicsOf(part)
        const matters = own.filter(([word, { isTime, isNoun }]) => !isTime && !(FILLING.test(word) && !(word === 'kind' && isNoun)))
        const gone = matters.filter(([word]) => !isSaid(word, topics))
        // "Mitte Mai", "by the end of March": a deadline without a number
        const isMonthGone = own.some(([word, { isTime }]) => isTime && MONTH.test(word) && !topics.includes(word)) && !/\d\.\s?\d|\d\/\d|\d-\d\d-\d/.test(text)
        const isStart = words < FIRST_WORDS && starts.includes(sentence)
        words += countWords(part)
        // "Frau Selim bringt Apfelsaft | und frische Brezeln mit"
        const last = missing.at(-1)
        if (last?.sentence === sentence && last.to + 1 >= thought.from && /^(?:und|and)(?!\p{L})/iu.test(part) && gone.length && gone.length >= matters.length * MIN_GONE && !ASIDE.test(part)) return add(last.kind, thought)
        const person = people.find(name => holds(part, name))
        // "Frau Schneider, nein warte, Frau Schuster": only the last one counts
        if (person) {
            const behind = `${part.slice(part.indexOf(person) + person.length)} ${thoughts[i + 1]?.text ?? ''}`
            if (!TAKEN_BACK.test(behind.trim().split(/\s+/).slice(0, 4).join(' ')) && !SORRY.test(sentence)) return add('person', thought)
        }
        const [, english, german] = part.match(FORBIDDEN) ?? []
        if ((english ?? german) && !ASIDE.test(part) && topicsOf(english ?? german).some(([word]) => !isSaid(word, topics))) return add('warning', thought)
        const isOld = BEFORE.test(part) || DENIED.test(part)
        const numbers = isOld || REASON.test(part) ? [] : lostIn(part, following(i))
        const isOtherMonth = CORRECTED.test(`${part} ${following(i).split(' ').slice(0, NEAR).join(' ')}`) && topicsOf(following(i)).some(([word, { isTime }]) => isTime && MONTH.test(word) && topics.includes(word))
        if (isMonthGone && !isTakenBack && !isOtherMonth && !isOld && !REASON.test(part) && !shown.includes(part)) return add('number', thought)
        if (numbers.length && !numbers.every(isShown)) return add('number', thought)
        if (ASIDE.test(part)) return
        if (isStart && !hasSubject && SUBJECT.test(part) && matters.length) {
            hasSubject = true
            if (hasNouns ? gone.some(([, { isNoun }]) => isNoun) : gone.length >= matters.length / 2) return add('subject', thought)
        }
        // "No, not Wednesday, I've got parents' evening, do it Thursday": all of it explains the correction
        if (isTakenBack || TAKEN_BACK.test(sentence.split(' ').slice(0, 3).join(' ')) || REASON.test(part)) return
        // With its number it is there, only in other words
        if (hasNumber(part)) return
        if (hasNouns && !gone.some(([, { isNoun }]) => isNoun)) return // other verbs are no loss
        if (gone.length < MIN_WORDS + Number(thought.isCut) || gone.length < matters.length * MIN_GONE) return
        // Only what somebody has to do, or what happens otherwise. Everything else was needless in four of five cases with a new author.
        if (CONDITION.test(part)) add('warning', thought)
        else if (DUTY.test(part) || isPromise(part) || isRequest(part)) add('task', thought)
    })
    const covered = (at, from, to) => places.some(({ written, spots }) => spots.some(spot => spot.at === at && spot.start < to && spot.start + written.length > from))
    // A heading sums up, and the cells of a table are too short
    const invented = !['German', 'English'].includes(languageOf(body)) ? [] : pieces.filter(({ at }) => !blocks[at.split(' ')[0]].rows && blocks[at.split(' ')[0]].type !== 'heading').flatMap(({ at, text: line }) => {
        let next = 0
        return splitSentences(line).flatMap((written) => {
            const start = line.indexOf(written, next)
            if (start < 0) return [] // with two spaces in it
            next = start + written.length
            return !covered(at, start, next) && findInvented(written, body, saidTopics) ? [{ written, said: '', instead: null, spots: [{ at, start }], isInvented: true }] : []
        })
    })
    const ranked = missing.map(({ kind, sentence, from, to }) => ({ kind, ...shorten(sentence, from, to) })).sort((a, b) => RANKS[a.kind] - RANKS[b.kind])
    return { places: [...places, ...invented], missing: ranked.slice(0, MAX_MISSING), more: Math.max(0, ranked.length - MAX_MISSING) }
}
/** Where the words of digits end: "two fifteen" is 2|15 */
const listEnds = (said) => [0, ...[...said.matchAll(/(?<=[\p{L}\d])(?=[ -]|$)/gu)].map(({ index }) => findDigits(said.slice(0, index), 1)[0]?.digits.length)]
/** Whoever says 14:05 does not mean 2:05. "Two fifteen" may be both. */
function isSameHour(said, instead) {
    const [hour] = withDigits(joinNumbers(said)).match(/\d+/) ?? []
    return !instead || !(hour >= 12 && hour <= 24) || !/^\D*\d{1,2}(?:[:.]| ?uhr)/i.test(withDigits(joinNumbers(said))) || Number(hour) === Number(instead.match(/\d+/)[0])
}
/** An AI twists, changes or loses a digit or two. Another number, one that counts nothing, may be anything: "47" is not what "900959" was meant to be. */
const isAlike = (number, other) => {
    const [a, b] = [number, other].map(text => text.replace(/\D/g, ''))
    return stepsBetween(a, b) <= (Math.min(a.length, b.length) < LONG_NUMBER ? 1 : 2)
}
const LONG_NUMBER = 5
/** All digits that stand together: "22.515", "74,93", "14:05" */
const listRuns = (text) => [...text.matchAll(/\d(?:[\d.,:' ]*\d)?/g)].map(({ 0: run, index }) => ({ index, length: run.length, digits: run.replace(/\D/g, '') }))
/** How many digits have to be changed, added, left out or twisted to make the one of the other */
function stepsBetween(a, b) {
    const steps = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, n) => i && n ? 0 : i + n))
    for (let i = 1; i <= a.length; i++) {
        for (let n = 1; n <= b.length; n++) {
            steps[i][n] = Math.min(steps[i - 1][n] + 1, steps[i][n - 1] + 1, steps[i - 1][n - 1] + Number(a[i - 1] !== b[n - 1]))
            if (i > 1 && n > 1 && a[i - 1] === b[n - 2] && a[i - 2] === b[n - 1]) steps[i][n] = Math.min(steps[i][n], steps[i - 2][n - 2] + 1)
        }
    }
    return steps[a.length][b.length]
}
const BEHIND_MONTH = anyOf(`(?:${oneOf(MONTHS, SHORT_MONTHS)})\\.? (?:the )?$`)
/** "22" out of "22,5" is not what was said, and a day is no number of chairs */
function fits(number, said, text, from, written) {
    const spoken = withDigits(joinNumbers(plainNumbers(said)))
    const at = spoken.search(new RegExp(`(?<![\\d.,:])${number.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    if (at < 0) return true
    const behind = spoken.slice(at + number.length)
    if (/^(?:[.,:/-]\d|\s(?:komma|point)(?!\p{L}))/iu.test(behind)) return false
    // Long speeches without full stops are cut somewhere: "a hundred …" may go on with "and twenty"
    if (/^(?: and| und)? …/iu.test(behind) || /… $/.test(spoken.slice(0, at))) return false
    const isDay = /^(?:st|nd|rd|th)(?!\p{L})/iu.test(behind) || BEHIND_MONTH.test(spoken.slice(0, at))
    return Boolean(unitOf(written)) || isDay === BEHIND_MONTH.test(text.slice(0, from))
}
/** "Brevick" and "Brevik", "Meyer" and "Meier": the same name in another spelling */
function isSpelledAlike(name, other) {
    if (name[0] !== other[0] || Math.abs(name.length - other.length) > 1 || Math.min(name.length, other.length) < 4) return false
    let [start, end] = [0, 0]
    while (start < Math.min(name.length, other.length) && name[start] === other[start]) start++
    while (end < Math.min(name.length, other.length) - start && name.at(-1 - end) === other.at(-1 - end)) end++
    return Math.max(name.length, other.length) - start - end <= 1
}
/** Every number with the word behind it */
const listValues = (text) => [...findTimes(text).map(time => time.text), ...findNewNumbers(plainNumbers(text), ''), ...[...plainNumbers(text).matchAll(/(?<!\d)\d{1,2}(?:st|nd|rd|th)(?!\p{L})/gu)].map(([day]) => day)]
/** A time takes the place of a time, a day that of a day, and euros that of euros. '' if it says nothing about that. */
const kindOf = (value) => findTimes(value).length ? 'time' : DAY_OF.test(value) ? 'day' : unitOf(value)
/** As the one it replaces: "43250" instead of "$43,200" is $43,250, and "the 12th of March" instead of "March 21" is March 12 */
const likeWritten = (number, written) => {
    if (/^month/.test(unitOf(written)) && /\d/.test(written)) return written.replace(/\d+(st|nd|rd|th)?/i, (all, suffix) => suffix ? withSuffix(dayOf(number)) : dayOf(number))
    const [mark] = written.match(/(?<=\d)[.,’' ](?=\d{3}(?!\d))/) ?? []
    const right = mark ? number.replace(/^(\D*)(\d{4,})/, (all, sign, digits) => sign + digits.replace(/\B(?=(\d{3})+$)/g, mark)) : number
    const [sign] = written.match(/^[$£€] ?/) ?? []
    return sign ? sign + right.match(/\d[\d.,’' ]*(?<=\d)/)[0] : right
}
const dayOf = (date) => Number(date.match(/\d+/)[0])
const IN_MONTH = new RegExp(`(?<!\\p{L})(${oneOf(MONTHS, SHORT_MONTHS)})(?!\\p{L})`, 'iu')
/** The same for "$450" and "450 dollars", for "3 pm" and "3 o'clock" */
const SAME_UNITS = [[/^(?:\$|dollars?|bucks)$/, 'dollar'], [/^(?:£|pounds?|quid)$/, 'pound'], [/^(?:€|euros?)$/, 'euro'], [/^(?:uhr|[ap]\.?m|o['’]clock)$/, 'uhr']]
/** "12. März" and "21. März", "March 12" and "the 12th of March", but not "12 Euro" */
const unitOf = (number) => {
    const [, month] = number.match(IN_MONTH) ?? []
    if (month) return `month ${Math.max(placeIn(MONTHS, month), placeIn(SHORT_MONTHS, month))}`
    const unit = number.replace(/[\d.,'’ ]+/, '').toLowerCase()
    return SAME_UNITS.find(([words]) => words.test(unit))?.[1] ?? unit
}
/** "vom 14 bis zum 16 April", as speech recognition writes it without a full stop: that is the 14th of April as well */
function isFirstOfSeveral(written, body) {
    const [, day, month] = written.match(/^(\d{1,2})\.? (\p{L}+)$/u) ?? []
    return Boolean(day) && new RegExp(`(?<!\\d)${day}\\.? (?:bis|und|oder|to|and|or|until)(?: (?:zum|dem|den|the))? \\d{1,2}\\.? ${month}(?!\\p{L})`, 'iu').test(body)
}
