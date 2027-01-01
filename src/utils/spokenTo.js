/**
 * Who is spoken to by name in a speech: "Anna, kannst du …", "Was meinst du, Ben?", "Danke, Clara." Not who is spoken about.
 *
 * A name only counts where it stands apart from the sentence. In case of doubt nobody: a wrong mention is worse than none.
 * The same rules are in lib/Service/SpokenTo.php; both have to pass tests/spokenTo.json.
 */
const TITLE = '(?:(?:frau|herrn?|mrs?\\.?|ms\\.?|miss)\\s+)?(?:(?:dr\\.?|doktor|prof\\.?|professor)\\s+)?'
/** Right in front of a name, without a comma: these are only said to somebody */
const GREETS = /(?:^|[.!?…–,;:]\s*)(?:(?:ja|nein|na|gut|okay|ok|ach|oh|so|und|yes|no|well|and|right)[,.]?\s+)*(?:danke(?: (?:dir|ihnen|schön|sehr|euch))*|vielen dank|dank dir|bitte|hallo|hi|hey|servus|grüß (?:dich|gott|sie)|guten (?:morgen|tag|abend)|morgen|du|sie|gell|geh|komm|sag(?:en sie)?(?: mal| einmal)?|schau(?:en sie)?(?: mal| einmal)?|hör(?:en sie)? (?:mal|einmal|zu)|entschuldigung|entschuldige|sorry|thanks|thank you|cheers|hello|good (?:morning|afternoon|evening)|morning|please|oi|come on|listen|look|bless you|well done|bravo|genau|richtig|stimmt|exactly|liebe[r]?|dear)$/iu
/** "Anna kannst du …": without a comma, as speech recognition often writes it */
const ASKS = /^\s+(?:(?:kannst|könntest|magst|willst|würdest|hast|bist|machst|nimmst|schickst|weißt|meinst|siehst|hättest|wärst|übernimmst|\p{L}{2,}st) du|(?:können|könnten|würden|möchten|haben|wollen|mögen) sie|(?:can|could|will|would|do|did|are|have|what about|how about) you)(?!\p{L})/iu
/** "Franz, der hat das gesagt": somebody is spoken about */
const IS_ABOUT = /^,\s*(?:also|nämlich|unsere?r?|meine?|our|my|the one)(?!\p{L})|^,\s*(?:der|die|das|dem|den|dessen|deren|who|whose|he|she|his|her)\s+(?!(?:sache|frage|idee|punkt|zahlen|liste)(?!\p{L}))/iu
/** … but "Rose, his number, do you have it?" is said to her */
const TO_YOU = /(?<!\p{L})(?:du|dir|dich|dein\p{L}*|you|your|yours|ihnen|ihre?[nmrs]?|sie)(?!\p{L})/iu
/** "Meine Tochter, Anna, ist krank", "das war die Kollegin, Anna": only who is meant. "Ich brauche die Liste, Anna" is said to her. */
const IS_WHO = /(?<!\p{L})(?:mein|dein|sein|ihr|unser|euer|eur|der|die|den|dem|das|ein|my|your|his|her|our|their|the|a|an)(?:e[rnms]?)? (?:\p{L}+ )?(?:tochter|sohn|mutter|vater|mama|papa|schwester|bruder|frau|mann|freund(?:in)?|kollege|kollegin|chef(?:in)?|nachbar(?:in)?|cousine?|onkel|tante|oma|opa|partner(?:in)?|assistent(?:in)?|praktikant(?:in)?|lehrling|obmann|obfrau|vorsitzende[rn]?|\p{L}*leiter(?:in)?|daughter|son|mother|father|mum|mom|dad|sister|brother|wife|husband|friend|colleague|boss|neighbou?r|partner|assistant|intern|manager|chair),\s*$/iu
/** … and whoever that is, if the sentence goes on about them: "Unser Schriftführer, Ben, schreibt mit" */
const BEGINS_WITH_WHO = /(?:^|[.!?…:]\s+)(?:(?:und|aber|and|but) )?(?:mein|dein|sein|ihr|unser|euer|eur|der|die|den|dem|das|ein|my|your|his|her|our|their|the|a|an)(?:e[rnms]?)? (?:\p{L}+ )?\p{L}+,\s*$/iu
const GOES_ON_ABOUT = /^,\s*(?:ist|war|hat|hatte|wird|will|muss|soll|darf|mag|is|was|has|had|\p{Ll}{2,}(?:t|te|s|ed))(?!\p{L})(?! (?:du|ihr|you)(?!\p{L}))/u
/** "Zuständig ist, wie immer, Anna." – "Wer macht das? Anna, oder?" */
const AS_ALWAYS = /(?<!\p{L})(?:wie|as) (?:immer|üblich|gewohnt|gehabt|always|usual),\s*$/iu
const ONLY_ASKS = /^,\s*(?:oder|nicht|nicht wahr|glaub[e]? ich|denk[e]? ich|or|right|i (?:think|guess))\s*(?:$|[.!?…])/iu
const LINKS = /(?<!\p{L})(?:und|oder|sowie|mit|and|or|with|plus)\s*$/iu
/** Names that are words as well: "im April, Mai, spätestens im Juni", "OK, May, that is settled". With them, a comma alone says nothing. */
const WORDS = new Set('mai may april june august summer autumn rosa rose violet lily daisy iris ivy olive heather holly amber ruby pearl crystal jade coral ginger sage basil ernst frank christian wolf will mark art bill grant hope grace faith joy dawn eve chance chase rich miles dale glen cliff ray gene guy max dean earl duke king prince hunter mason harmony melody penny robin sandy angel georgia florence paris sydney chelsea jordan china india austin dallas'.split(' '))
const THANKS = /(?:^|[^\p{L}])(?:danke(?: (?:dir|ihnen|schön|sehr|euch))*|vielen dank|dank dir|hallo|hi|hey|servus|guten (?:morgen|tag|abend)|thanks|thank you|cheers|hello|good (?:morning|afternoon|evening)),?$/iu
/** "sie" and "ihre" may be anybody */
const SAYS_YOU = /(?<!\p{L})(?:du|dir|dich|dein\p{L}*|you|your|yours|ihnen)(?!\p{L})/iu
const QUOTES = [['„', '“'], ['“', '”'], ['«', '»'], ['"', '"']]

const escapeExpression = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** "Berger, Anna (IT)" and "Dr. Anna Berger", as directories write them, are Anna Berger */
const plainName = (name) => name.replace(/\s*\([^)]*\)\s*$/u, '').replace(/^([^,]+),\s*(.+)$/u, '$2 $1').replace(/^(?:\p{L}+\.\s*)+(?=\p{L})/u, '').trim()

/** How people can be called: by the whole name, the first or the last one. @returns {Map<string, Set<string>>} */
function listForms(people) {
    const forms = new Map()
    for (const person of people) {
        const words = plainName(person).split(/\s+/)
        for (const form of [words.join(' '), words[0], words.at(-1)]) {
            const key = form.toLowerCase()
            if (key) forms.set(key, (forms.get(key) ?? new Set()).add(person))
        }
    }
    return forms
}

/**
 * @param {string} text
 * @param {string|null} speaker who says it
 * @param {string[]} people everybody who takes part, also without an account: otherwise nobody knows that there are two Annas
 * @returns {Array<{index: number, length: number, person: string}>} places of the names, without "Frau"
 */
export function findSpokenTo(text, speaker, people) {
    const forms = listForms(people)
    if (!forms.size) return []
    const names = [...forms.keys()].sort((a, b) => b.length - a.length).map(escapeExpression).join('|')
    const beginsWithName = new RegExp(`^(?:${TITLE})(?:${names})(?![\\p{L}\\p{N}])`, 'iu')
    const endsWithName = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names})\\s*,?\\s*$`, 'iu')

    function isSpokenTo(before, after, isWord) {
        const isQuoted = QUOTES.some(([open, shut]) => {
            const from = before.lastIndexOf(open)
            return from >= 0 && !before.includes(shut, from + 1)
        })
        if (isQuoted) return false
        const starts = /(?:^|[.!?…:]\s+|[–-]\s+)$/u.test(before)
        const ends = /^\s*(?:$|[.!?…])/u.test(after)
        const [isBehindComma, hasComma] = [/,\s*$/u.test(before), after.startsWith(',')]
        // "Anna, Ben und Clara kommen mit", "mit Paul, Anna"
        const link = after.match(/^\s*(?:und|oder|and|or)\s+/iu)
        const isInList = LINKS.test(before)
            || (link && beginsWithName.test(after.slice(link[0].length)))
            || (hasComma && beginsWithName.test(after.replace(/^,\s*/u, '')))
            || (isBehindComma && endsWithName.test(before))
        if (isInList || IS_WHO.test(before) || AS_ALWAYS.test(before) || (starts && ONLY_ASKS.test(after)) || (BEGINS_WITH_WHO.test(before) && GOES_ON_ABOUT.test(after))) return false
        const asks = ASKS.test(after)
        const isCertain = !isWord || asks || THANKS.test(before.trimEnd()) || SAYS_YOU.test(`${before.split(/[.!?…]/u).at(-1)} ${after.split(/[.!?…]/u)[0]}`)
        if (!isCertain) return false
        if (GREETS.test(before.trimEnd()) && (ends || hasComma || asks || /^\s*[–-]/u.test(after))) return true
        if ((starts || isBehindComma) && asks) return true
        if (starts && hasComma) return !IS_ABOUT.test(after) || TO_YOU.test(after.split(/[.!?…]/u)[0])
        // A name alone is an answer: "Wer macht das?" – "Anna."
        if (starts && ends) return !before.trim() && /^\s*[!?]/u.test(after)
        return isBehindComma && (ends || hasComma)
    }

    return [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}@])(${TITLE})(${names})(?![\\p{L}\\p{N}'’])`, 'giu'))].flatMap(({ 0: whole, 1: title, 2: name, index }) => {
        const all = [...forms.get(name.toLowerCase())]
        // "Frau Anna" is nobody's surname
        const isWhole = (person) => plainName(person).toLowerCase() === name.toLowerCase()
        const isSurname = (person) => isWhole(person) || plainName(person).split(/\s+/).at(-1).toLowerCase() === name.toLowerCase()
        // A surname alone may be a word or a company, and hardly anybody calls a colleague only "Huber"
        const isFirst = (person) => isWhole(person) || plainName(person).split(/\s+/)[0].toLowerCase() === name.toLowerCase()
        const meant = title ? all.filter(isSurname) : all.filter(isFirst)
        // One of two Annas means the other one
        const [person, ...rest] = meant.length > 1 ? meant.filter(other => other !== speaker) : meant
        if (!person || rest.length || person === speaker || !/^\p{Lu}/u.test(name)) return []
        return isSpokenTo(text.slice(0, index), text.slice(index + whole.length), !title && WORDS.has(name.toLowerCase())) ? [{ index: index + title.length, length: name.length, person }] : []
    })
}

/**
 * Whom a speech mentions: everybody only the first time.
 *
 * @param {string[]} paragraphs of one section
 * @param {string|null} speaker
 * @param {string[]} people
 * @returns {Array<Array<{index: number, length: number, person: string}>>} for each paragraph
 */
export function listMentioned(paragraphs, speaker, people) {
    const known = new Set()
    return paragraphs.map(text => findSpokenTo(text, speaker, people).filter(({ person }) => !known.has(person) && known.add(person)))
}
