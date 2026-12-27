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

const anyOf = (words) => new RegExp(`${NO_LETTER_BEFORE}(?:${words})${NO_LETTER_AFTER}`, 'iu')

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

/** "Wer ruft dort an?" Once somebody has answered, this is a task. */
const SEARCH = anyOf('wer (?:\\p{L}+t|kann|könnte|soll)|who (?:\\p{L}+s|can|could|will|would)')
export const isSearch = (sentence) => SEARCH.test(sentence)

/** "Dann kommen wir zum Budget" is only the next topic */
const NO_TOPIC = '(?!(?:kommen|fangen|gehen|schauen|beginnen|starten|hören|sehen|warten|haben|sind|müssen|können|sollten|bräuchten|reden|sprechen) )'
const DECISION = anyOf([
    // "Das ist hier mit beschrossen"
    "beschlossen|beschlie(?:ß|ss)en|hier ?mit besch\\p{L}+|entschieden|einverstanden|genehmigt|abgemacht|(?:das|es|so) machen wir|machen wir (?:das|es|so)|(?:nehmen|bleiben) wir|wir nehmen",
    `dann ${NO_TOPIC}\\p{L}+n wir`,
    "decided|agreed|approved|let['’]?s do|we(?:['’]ll| will) do|then we (?!are|have|need|should|can|could|must|come|go|will)\\p{L}+",
].join('|'))
/** One thing may be decided, and another one in the same sentence is not */
const NO_DECISION = anyOf("(?:nicht|nichts) (?:\\p{L}+ )?(?:beschlossen|entschieden|genehmigt|abgemacht)|(?:not|nothing)(?: \\p{L}+)? (?:decided|agreed|approved)")
export const isDecision = (text) => DECISION.test(text.replace(NO_DECISION, ''))

/** "Der Gemeinderat hat beschlossen", "im Gemeinderat haben wir dann beschlossen". Here and now it is "ist beschlossen" or "wir beschließen". */
const TOLD = /(?<!\p{L})(?:hat|haben|hatten?|has|have|had)(?!\p{L}).{0,90}(?:beschlossen|entschieden|festgelegt|abgestimmt|decided|voted|approved|agreed)|(?:council|committee|board) (?:\p{L}+ )?(?:decided|voted|approved|said)/iu
export const isTold = (text) => TOLD.test(text)

/** "Wir verschieben den Umzug", "den geben wir zurück". Not "wir brauchen einen Stand" or "wir könnten umziehen". */
const PLANNED = 'machen|nehmen|lassen|verschieben|probieren|testen|gehen|bleiben|kaufen|bestellen|kündigen|behalten|streichen|treffen|schicken|fahren|starten|beginnen|bauen|setzen|legen|halten|geben|verlängern|stellen|planen|buchen|holen|verwenden|nutzen|bieten|führen|übernehmen|ändern'
const PLAN = anyOf(`wir (?:${PLANNED})|(?:${PLANNED}) wir|we(?:['’]ll| will| take| keep| postpone| move| cancel| buy| order| start| stop| stay| use| test| try| drop| skip| go with)`)
/** What a group is going to do. Often a decision, but not as certain as isDecision(): only to choose between sentences about the same matter. */
export const isPlan = (text) => PLAN.test(text)

/** "Kommen wir zum Budget", "nächster Punkt, die Webseite", "wir haben heute vier Themen, die Eröffnung, …" */
const ANNOUNCEMENT = anyOf([
    "(?:kommen|gehen|fangen|beginnen|starten) wir (?:(?:jetzt|dann|nun|gleich|noch|also|weiter|wieder) )*(?:zu[mr]?|mit)|(?:nächster|letzter|erster) punkt|(?:nächstes|letztes|erstes) thema|(?:beim|zum) (?:nächsten|letzten|ersten) (?:punkt|thema)|punkt (?:eins|zwei|drei|vier|fünf|\\d)",
    "heute (?:\\p{L}+ ){0,3}(?:themen|punkte)|(?:next|last|first) (?:topic|item|point)|let['’]?s (?:move on|start|begin|turn)|(?:topics|items|points) (?:for )?today",
].join('|'))
/** Without full stops, what is said about the topic may follow in the same breath */
const MAX_ANNOUNCEMENT = 20
/** What only tells the next topic. It says nothing about the matter itself. */
export const isAnnouncement = (text) => ANNOUNCEMENT.test(text) && text.split(' ').length <= MAX_ANNOUNCEMENT
