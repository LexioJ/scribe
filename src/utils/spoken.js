/**
 * What somebody has said: a question, a promise, a request or a decision. Speech recognition often leaves out
 * the question mark, and the comma after a name: "und wer hält bei der Eröffnung die Rede".
 *
 * German and English, whatever the language of the interface is. New wordings belong into tests/js/spoken.test.js.
 */

const NO_LETTER_BEFORE = '(?<!\\p{L})'
const NO_LETTER_AFTER = '(?!\\p{L})'
const ASKING = 'wer|wen|wem|wessen|was|wann|wo|wohin|woher|wie|warum|wieso|weshalb|welche[rnms]?|wofür|womit|wozu|worüber|who|whose|what|when|where|why|how|which'
/** Which words open a question together. "Nehmen wir das größere" and "Lassen wir das offen" are none. */
const VERB_FIRST = [
    ['ist|sind|war|waren|wird|werden|wäre|kann|können|könnte|könnten|muss|müssen|soll|sollen|sollte|sollten|darf|dürfen|will|wollen|hat|haben|gibt|reicht|reichen|braucht|brauchen', 'ich|er|sie|es|wir|ihr|man|das|die|der|diese[rs]?|eine?|alle|jemand|unsere?'],
    ['is|are|was|were|can|could|should|shall|will|would|do|does|did|has|have|must', 'i|he|she|it|we|they|the|this|that|there|these|those|any\\p{L}*|some\\p{L}*|our|my'],
].map(([verbs, subjects]) => `(?:${verbs}) (?:${subjects})`).join('|')
/** "Was ich spannend finde, ist …" is no question */
const NO_CLAUSE = '(?! (?:ich|du|er|sie|es|wir|ihr|man|das|die|der|i|you|he|she|it|we|they) )'

/** "Und wer …", "Miriam, wie …". Not "also" or "so": "also haben wir noch zwei Termine" is no question. */
const OPENING = /^(?:(?:und|aber|oder|ja|gut|okay|ok|na|and|but|or|well|\p{L}+,)\s+)+/iu
const QUESTION = new RegExp(`^(?:(?:${ASKING})${NO_CLAUSE}|${VERB_FIRST}) `, 'iu')
/** What somebody says about an open question: "Wir müssen noch klären, wer …" */
const UNKNOWN = "offen|unklar|klären|geklärt|(?:wissen|weiß)(?: \\p{L}+){0,3} nicht|unclear|still open|clarify|(?:not|don['’]t|nobody) knows?|question is"
const ABOUT = new RegExp(`${NO_LETTER_BEFORE}(?:${UNKNOWN})${NO_LETTER_AFTER}.*${NO_LETTER_BEFORE}(?:ob|if|whether|${ASKING})${NO_LETTER_AFTER}`, 'iu')
/** "Das wissen wir noch nicht", "das klären wir beim nächsten Mal" */
const UNSETTLED = new RegExp(`${NO_LETTER_BEFORE}(?:${UNKNOWN}|klär(?:e|st|t)|(?:noch|weiß|wissen|know)(?: \\p{L}+){0,2} nicht|(?:beim )?nächsten? mal|später|verschieben|next time|later|not (?:yet|sure))${NO_LETTER_AFTER}`, 'iu')
export const isUnsettled = (text) => UNSETTLED.test(text)

/** Somebody answers at once: a request to one person, or whether everybody agrees */
const ANSWERED = new RegExp(`${NO_LETTER_BEFORE}(?:\\p{L}+st du|(?:können|könnten|würden) sie|(?:can|could|would|will) you|einverstanden|agree\\p{L}*|hört ihr|hear me|wie (?:gesagt|besprochen|vereinbart)|(?:sind alle|is everyone|is everybody) .*)${NO_LETTER_AFTER}`, 'iu')
/** "Wer?" alone tells nothing, and without punctuation a whole speech looks like one sentence */
const MIN_WORDS = 3
const MAX_WORDS = 20

/** "Wir informiert eigentlich die Klienten": behind "wir" no verb ends like this, so somebody has said "wer" */
const MISHEARD_WHO = /^wir (?=(?:\p{L}+iert|macht|kümmert|übernimmt|hält|ruft|schreibt|schickt|bringt|holt|klärt|sagt|hat|ist|leitet|führt|bestellt|spricht|redet|kommt|geht) )/iu

/** @returns {string} the question as people would write it, '' if this is none */
export function asQuestion(sentence) {
    const text = sentence.trim().replace(OPENING, '').replace(MISHEARD_WHO, 'wer ')
    const count = text.split(/\s+/).length
    if (count < MIN_WORDS || count > MAX_WORDS || ANSWERED.test(text)) return ''
    if (!text.endsWith('?')) {
        if (ABOUT.test(sentence)) return sentence.trim()
        if (!QUESTION.test(text)) return ''
    }
    return `${text[0].toUpperCase()}${text.slice(1).replace(/[\s.,?…]+$/, '')}?`
}

const anyOf = (words, flags = 'iu') => new RegExp(`${NO_LETTER_BEFORE}(?:${words})${NO_LETTER_AFTER}`, flags)

/** "Ich glaube", "ich hätte": nobody does anything */
const NO_ACTION = '(?!(?:habe|hatte|hätte|höre|sehe|glaube|denke|finde|meine|brauche|würde|möchte|wollte|könnte|dachte|hoffe|s(?:ch)?lage|kenne|verstehe|freue|danke|heiße|komme|gehe|bleibe|sage|wäre|wusste|konnte|sollte|musste|achte) )'
/** In everyday speech the last letter is missing: "ich ruf an", "das mach ich" */
const SHORT = 'mach|ruf|schick|schreib|schau|frag|klär|kümmer|nehm|übernehm|meld|hol|geb|bring|such|buch|bestell|reservier|organisier|besorg|erledig|red|sprech|prüf|plan'
/** "Ich rufe dort an", "das mache ich", "I will ask them" */
const PROMISE = anyOf([
    `ich (?:selbst |selber )?(?:${NO_ACTION}\\p{L}+e|${SHORT}|werde|kann)|(?:${NO_ACTION}\\p{L}{3,}e|${SHORT}|werde|kann) ich`,
    // These say nothing without their second half
    '(?:ich sage?|sage? ich),? (?:\\p{L}+,? )*Bescheid|(?:ich geh[e]?|geh[e]? ich) (?:\\p{L}+ )*vorbei',
    "i['’]?ll|let me|i (?:will|can|call|send|book|order|ask|tell|write|check|prepare|make|take|bring|organi[sz]e|arrange)",
].join('|'))
export const isPromise = (sentence) => PROMISE.test(sentence)

/** "Miriam, bestellst du die Tische?", but not "Hast du die Schlüssel dabei?" */
const NO_REQUEST = '(?!(?:hast|bist|warst|hattest|hättest|wärst|musst|sollst|darfst|brauchst|meinst|denkst|glaubst|findest|kennst|siehst|verstehst) )'
const REQUEST = anyOf(`${NO_REQUEST}\\p{L}+st du|(?:können|könnten|würden) sie|(?:can|could|will|would) you`)
export const isRequest = (sentence) => REQUEST.test(sentence)
/** @returns {[string, string]} what stands before the request, where the name usually is, and the rest */
export function splitAtRequest(sentence) {
    const { index } = sentence.match(REQUEST)
    return [sentence.slice(0, index), sentence.slice(index)]
}

/** "Das schaffe ich nicht", "leider nein" */
const REFUSAL = anyOf("(?:kann|schaff\\p{L}*|mach\\p{L}*|will|möchte) ich (?:\\p{L}+ ){0,4}nicht|ich (?:kann|schaff\\p{L}*|will|möchte|mach\\p{L}*) (?:\\p{L}+ ){0,5}nicht|geht(?:['’]?s)? (?:sich )?(?:\\p{L}+ ){0,3}nicht|(?:ich )?(?:hab\\p{L}*) (?:ich )?(?:\\p{L}+ ){0,3}keine zeit|i (?:can['’]?t|cannot|won['’]?t)|i['’]?d rather not|(?:have|got) no time|i (?:don['’]t|do not) have (?:the )?time")
const ONLY_NO = /^(?:(?:oh|ach|hm+|äh|na|tut mir leid|leider|sorry)[,.]?\s+)*(?:nein|nee|nö|na sicher nicht|leider nicht|leider|no|nope|sorry)(?: (?:leider|danke|thanks|sorry))?[\s.!,]*$/iu
const BEGINS_WITH_NO = /^(?:[\p{L}'’]+[\s,.!?–-]+){0,4}(?:nein|nee|nö|nicht|ned|no|not|nope)(?!\p{L})/iu
/** "Da bin ich auf Urlaub", "tut mir leid": an excuse is a no as well */
const EXCUSE = anyOf("tut mir leid|leider|sorry|no use|lieber (?:nicht|wer|jemand)|(?:auf|im) urlaub|(?:bin|liege) (?:ich )?(?:\\p{L}+ )?krank|(?:muss|müsste) (?:ich )?(?:\\p{L}+ )?passen|zu viel|schon genug|i['’]?m afraid|i['’]?m (?:away|off|out|on (?:holiday|vacation|leave)|swamped|snowed under)|(?:on|away on) (?:holiday|vacation)|too much|enough on my plate")
/** What counts even behind a no: "Nein, kein Problem, das mache ich" */
const TAKES = anyOf("(?:mach|übernehm|erledig|kümmer)[e]? ich|ich (?:(?:kann|werde) (?:\\p{L}+ ){0,2}(?:machen|übernehmen|erledigen)|mach[e]?|übernehm[e]?|erledig[e]?|kümmer[e]?)|kann ich (?:\\p{L}+ ){0,2}(?:machen|übernehmen|erledigen)|i (?:can|will) (?:do|take|handle)|i['’]?ll (?:do|take|handle)|let me (?:do|take|handle)|leave (?:it|that|this) (?:to|with) me")
const partsOf = (text) => text.split(/(?<=[.!?…])\s+|,\s+|\s+(?=(?:aber|but|dafür)(?!\p{L}))/iu)
/** "Das mache ich", "ich kann das übernehmen": somebody has it now. Not "das mache ich nicht". */
export const takesOver = (text) => partsOf(text).some(part => TAKES.test(part) && !REFUSAL.test(part) && !BEGINS_WITH_NO.test(part))

/** Whether somebody who was asked says no. Not "Vor Freitag kann ich nicht, aber dann mache ich das". */
export function isRefusal(text) {
    if (ONLY_NO.test(text.trim())) return true
    if (takesOver(text)) return false
    return REFUSAL.test(text) || BEGINS_WITH_NO.test(text) || (EXCUSE.test(text) && !STARTS_WITH_YES.test(text.trim()) && !isPromise(text))
}

/**
 * Whether somebody who was asked takes it on. There are countless ways to say no ("Honestly? I did it last time and it was a
 * disaster"), so only a yes and a promise count.
 */
export const isAcceptance = (text) => takesOver(text) || (!isRefusal(text) && !EXCUSE.test(text) && (isPromise(text) || STARTS_WITH_YES.test(text.trim())))

/** "Wer ruft dort an?" Once somebody has answered, this is a task. */
const SEARCH = anyOf('wer (?:\\p{L}+t|kann|könnte|soll)|who (?:\\p{L}+s|can|could|will|would)')
export const isSearch = (sentence) => SEARCH.test(sentence)

/** "Dann kommen wir zum Budget" is only the next topic */
const NO_TOPIC = '(?!(?:kommen|fangen|gehen|schauen|beginnen|starten|hören|sehen|warten|haben|sind|müssen|können|sollten|bräuchten|reden|sprechen) )'
const DECISION = anyOf([
    // "Das ist hier mit beschrossen"
    "beschlossen|beschlie(?:ß|ss)en|hier ?mit besch\\p{L}+|entschieden|einverstanden|genehmigt|abgemacht|(?:das|es|so) machen wir|machen wir (?:das|es|so)|(?:nehmen|bleiben) wir|wir nehmen",
    `dann ${NO_TOPIC}\\p{L}+n wir`,
    "decided|agreed|approved|let['’]?s (?:do|(?:say|take|keep)(?! (?:it|that|this|them|\\p{L}+ then)(?!\\p{L}))|go (?:with|for (?:the|it|that))|stick (?:with|to)|settle (?:on|for)|make (?:it|that))|we(?:['’]ll| will) (?:do|(?:say|take)(?! (?:it|that|this|them)(?!\\p{L}))|go (?:with|for (?:the|it|that))|stick (?:with|to)|settle (?:on|for))|then we (?!are|have|need|should|can|could|must|come|go|will)\\p{L}+",
    "we(?: all| both| hereby)? (?:decide|agree) (?:on|to|that)|we(?:['’]?re| are) (?:going (?:with|for (?:the|it|that))|taking(?! (?:it|that|this|them)(?!\\p{L}))|sticking (?:with|to)|settling (?:on|for))|motion (?:is )?(?:carried|passed|passes|carries)",
].join('|'))
/** "Friday it is", "Two euros it is then", "Carried, then." */
const SETTLED_SHORTLY = /(?:^|[,.;:]\s+)(?:(?:okay|ok|right|fine|good|so|well|then)[,.]? )*(?!.*(?<!\p{L})(?:what|how|who|where|when|that|this|as|if|whatever|there|here|know|think|say)(?!\p{L}).* it is)[\p{L}\d][\p{L}\d:' -]{1,40} it is(?:,? then)?[.!]*$|^(?:motion |it['’]?s )?carried(?:,? then)?[.!]*$/iu
/** One thing may be decided, and another one in the same sentence is not */
const NO_DECISION = anyOf([
    "(?:nicht|nichts) (?:\\p{L}+ )?(?:beschlossen|entschieden|genehmigt|abgemacht)|(?:not|nothing|\\p{L}+n['’]?t)(?: \\p{L}+){0,2} (?:decided?|agreed?|approved?)",
    // "Do we agree on that?", "we have to decide", "before we agree to it"
    "(?:do|did|can|could|shall|should|would|are|have|has|is|if|when|once|before|until|unless|whether|how) (?:we|you|they|it|that|this|everyone|everybody)(?: \\p{L}+)? (?:decided?|agreed?|approved?|settled|going)(?: (?:on|to|that|with|for))?",
    "(?:to|we(?:['’]ll| will| must| should| could| can| might)) (?:decide|agree|approve)(?: (?:on|to|that))?",
].join('|'), 'giu')
export const isDecision = (text) => DECISION.test(text.replace(NO_DECISION, ' ')) || SETTLED_SHORTLY.test(text.trim())

/** "Ja, auf jeden Fall.", "Einverstanden.", "Passt für mich.": nothing but yes */
const YES = "ja|jawohl|jo|genau|gut|sehr gut|okay|ok|klar|sicher|natürlich|gerne?|passt|einverstanden|dafür|bin (?:ich )?(?:auch |sofort )?dafür|(?:auf )?(?:jeden|alle) fall|von mir aus|in ordnung|finde ich (?:auch )?gut|(?:für|bei) mich?r? (?:auch|passt das|geht das)|das passt|geht klar|sehe ich auch so|yes|yeah|yep|sure|fine|agreed|absolutely|definitely|of course|sounds good|good|great|okay (?:with|by) me|(?:fine|works) (?:with|for|by) me"
const AGREEMENT = new RegExp(`^(?:(?:${YES}|auch|für mich|mich|aber|doch|und|with me|for me|too)(?!\\p{L})[\\s,.!–-]*)+$`, 'iu')
const STARTS_WITH_YES = new RegExp(`^(?:${YES})(?!\\p{L})`, 'iu')
export const isAgreement = (text) => STARTS_WITH_YES.test(text.trim()) && AGREEMENT.test(text.trim())

/** "…, da sind wir uns einig, oder?", "…, einverstanden?": what stands before that is meant, and it is no question */
const ASKS_FOR_YES = /[,.–-]? *(?:(?:da |darüber )?sind wir uns(?: alle)? einig|(?:sind |seid )?(?:alle |ihr )?einverstanden|passt das(?: für (?:alle|euch))?|oder|okay|ja|nicht wahr|right|agreed|okay with everyone)[?.!,]*$/iu
export function withoutAsking(sentence) {
    const shorter = sentence.replace(ASKS_FOR_YES, '')
    return shorter !== sentence && shorter.trim() ? withoutAsking(shorter) : sentence.trim().replace(/[,;]$/, '')
}

/** "Der Gemeinderat hat beschlossen", "im Gemeinderat haben wir dann beschlossen". Here and now it is "ist beschlossen" or "wir beschließen". */
const TOLD = /(?<!\p{L})(?:hat|haben|hatten?|has|have|had|(?:they|he|she)['’]?(?:ve|s|d)?)(?!\p{L}).{0,90}(?:beschlossen|entschieden|festgelegt|abgestimmt|decided|voted|approved|agreed)|(?:council|committee|board) (?:\p{L}+ )?(?:decided|voted|approved|said)/iu
export const isTold = (text) => TOLD.test(text)

/** "Wir verschieben den Umzug", "den geben wir zurück". Not "wir brauchen einen Stand" or "wir könnten umziehen". */
const PLANNED = 'machen|nehmen|lassen|verschieben|probieren|testen|gehen|bleiben|kaufen|bestellen|kündigen|behalten|streichen|treffen|schicken|fahren|starten|beginnen|bauen|setzen|legen|halten|geben|verlängern|stellen|planen|buchen|holen|verwenden|nutzen|bieten|führen|übernehmen|ändern'
const PLAN = anyOf(`wir (?:${PLANNED})|(?:${PLANNED}) wir|we(?:['’]ll| will| take| keep| postpone| move| cancel| buy| order| start| stop| stay| use| test| try| drop| skip| open| close| shut| meet| pay| leave it| go with)`)
/** What a group is going to do. Often a decision, but not as certain as isDecision(): only to choose between sentences about the same matter. */
export const isPlan = (text) => PLAN.test(text)

/** Nobody has settled anything with that: it is about the speaker, only an idea, or it was so before */
const NOT_SETTLED = anyOf("ich|mir|mich|i|i['’]\\p{L}+|me|vielleicht|eventuell|vermutlich|wahrscheinlich|könnten?|sollten?|müssten?|würden?|hätten?|wären?|maybe|perhaps|probably|could|should|might|would|war|waren|hatten?|gesagt|sagt|sagen|was|were|had|said|says|danke|thanks|thank you|leider|unfortunately")
/** "Na gut, dann …", "Sixteenth of May it is" */
const SETTLES = [
    /^(?:(?:na|oh|ja|so|also|und|well|yes|yeah)[,.!]? +)*(?:gut|okay|ok|in ordnung|fein|all right|alright|right|fine|dann|then)(?!\p{L})[,.!:]? +(?=(?:\S+ +)+\S)/iu,
    anyOf("it is|gestrichen|steht (?:damit )?fest|bleib(?:t|en) (?:es )?(?:bei|beim)|gibt(?:['’]s| es) (?:\\p{L}+ ){0,2}nicht mehr|(?:fällt|fallen) (?:\\p{L}+ ){0,3}(?:aus|weg)|we['’]?(?:re| are) (?:not )?\\p{L}+ing"),
]
/** Not as certain as isDecision(): only for the last sentence, when somebody says that it was a decision */
export const soundsSettled = (text) => !NOT_SETTLED.test(text) && !isUnsettled(text) && !isAgreement(text) && (isPlan(text) || SETTLES.some(form => form.test(text)))

/** "Kommen wir zum Budget", "nächster Punkt, die Webseite", "wir haben heute vier Themen, die Eröffnung, …" */
const ANNOUNCEMENT = anyOf([
    "(?:kommen|gehen|fangen|beginnen|starten) wir (?:(?:jetzt|dann|nun|gleich|noch|also|weiter|wieder) )*(?:zu[mr]?|mit)|(?:nächster|letzter|erster) punkt|(?:nächstes|letztes|erstes) thema|(?:beim|zum) (?:nächsten|letzten|ersten) (?:punkt|thema)|punkt (?:eins|zwei|drei|vier|fünf|\\d)",
    "heute (?:\\p{L}+ ){0,3}(?:themen|punkte)|(?:next|last|first) (?:topic|item|point)|let['’]?s (?:move on|start|begin|turn)|(?:topics|items|points) (?:for )?today",
].join('|'))
/** Without full stops, what is said about the topic may follow in the same breath */
const MAX_ANNOUNCEMENT = 20
/** What only tells the next topic. It says nothing about the matter itself. */
export const isAnnouncement = (text) => ANNOUNCEMENT.test(text) && text.split(' ').length <= MAX_ANNOUNCEMENT

/** Nobody writes these down */
export const COURTESY = anyOf('guten (?:morgen|tag|abend)|hallo|servus|mahlzeit|willkommen|danke|auf wieder(?:hören|sehen|schauen)|tschüss|schönen? (?:tag|abend|feierabend|wochenende)|good (?:morning|afternoon|evening|bye)|goodbye|thanks|thank you|have a (?:nice|good|great)')
const LEAVING = '(?:(?:vielen |herzlichen |schönen |besten )?dank|danke|dankeschön|tschüss?|ciao|baba|servus|pfiat|macht[\'’]?s? gut|auf wieder(?:hören|sehen|schauen)|schönen? (?:tag|abend|feierabend|wochenende)|(?:many )?thanks|thank you|cheers|bye(?:[ -]bye)?|goodbye|good ?bye|take care|have a (?:nice|good|great|lovely))'
const SEE_YOU = '(?:(?:i[\'’]ll )?(?:see|catch) (?:you|ya)|(?:talk|speak) to you|(?:wir )?(?:sehen|hören) (?:wir )?uns)'
/** What people say around it: to whom, when they meet again … */
const AROUND = 'und|dann|also|so|gut|super|okay|ok|ja|na|noch|sehr|schön|schöne[nrs]?|vielen|vielmals|herzlichen|euch|ihnen|dir|dich|allen?|alle|allerseits|zusammen|miteinander|leute|and|then|so|well|great|good|nice|lovely|right|all|everyone|everybody|guys|folks|team|you|very|much|again|for today|für heute|für alles|für eure zeit|for coming|for your time|an'
const WHEN = [
    'am|um|zum|zur|on|at|in|nächsten?s?|kommenden?|next|mal|bald|später|gleich|soon|later|heute|morgen|übermorgen|früh|vormittag|mittag|nachmittag|abend|today|tonight|tomorrow|morning|afternoon|evening|woche|jahr|monat|week|weekend|wochenende|rest|day|tag|time|one',
    '(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch|sonnabend|(?:mon|tues|wednes|thurs|fri|satur|sun)day|jänner|januar|feber|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember|january|february|march|may|june|july|october|december',
    'uhr|o[\'’]?clock|halb|viertel|vor|nach|half|past|quarter|[ap]\\.?m\\.?|\\d+(?:[.:]\\d+)?(?:st|nd|rd|th)?|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|(?:ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun)?und(?:zwanzig|dreißig)sten|\\p{L}+(?:zehn|zig|ßig)?ten|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve',
].join('|')
/** One word or phrase of a goodbye, from here on. Read one after the other: as a single expression, a long sentence kept the page busy for ever. */
const nextOf = (words) => new RegExp(`(?:${words})(?![\\p{L}\\p{N}])[\\s,.!–-]*`, 'iuy')
const PARTS = { thanks: nextOf(`${LEAVING}|${SEE_YOU}`), until: nextOf('bis|until|till'), around: nextOf(AROUND), when: nextOf(WHEN) }
/** @returns {string[]|null} what it consists of, null if there is anything else in it */
function readGoodbye(text) {
    const parts = []
    for (let at = 0; at < text.length;) {
        const part = Object.keys(PARTS).find((name) => { PARTS[name].lastIndex = at; return PARTS[name].test(text) })
        if (!part) return null
        parts.push(part)
        at = PARTS[part].lastIndex
    }
    return parts
}

/**
 * "Danke euch, bis Samstag", "Thanks everyone, see you Friday". Not "bis Samstag schicke ich die Liste", nor "danke, die Liste bitte bis Samstag".
 *
 * @param {string} sentence
 * @param {string[]} people whose names may stand in it
 * @param {object} options
 * @param {boolean} options.isAnswer "bis Samstag" alone may be the answer to "bis wann?"
 */
export function isGoodbye(sentence, people = [], { isAnswer = false } = {}) {
    const names = new Set(people.flatMap(name => name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []))
    const parts = readGoodbye(sentence.replace(/[\p{L}\p{N}]+/gu, word => names.has(word.toLowerCase()) ? '' : word).replace(/^[\s,.!-]+/, ''))
    if (!parts) return false
    return parts.includes('thanks') || (!isAnswer && parts.find(part => part !== 'around') === 'until')
}

const LEAVES = new RegExp(`[\\s,.!–-]+(?=${LEAVING}(?!\\p{L}))`, 'giu')
/** Nobody takes longer to say goodbye */
const MAX_GOODBYE = 150
/** Captions have no full stops: "ich schicke die Liste danke euch bis Samstag". That day is no deadline for what was said before. */
export function withoutGoodbye(text) {
    const place = [...text.matchAll(LEAVES)].find(({ 0: { length }, index }) => {
        const rest = text.slice(index + length)
        const parts = rest.length <= MAX_GOODBYE && readGoodbye(rest)
        return parts && (parts.includes('until') || new RegExp(SEE_YOU, 'iu').test(rest))
    })
    return place ? text.slice(0, place.index) : text
}
