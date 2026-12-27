/**
 * "Die Telefonanlage wird umgestellt" becomes "Wird die Telefonanlage umgestellt?": what the AI took for a decision was only
 * a proposal, and as an open point it has to read like one. One of the test persons had written exactly this question.
 *
 * Rules, no AI, German and English. Where the order of the words is not certain, only the question mark comes behind it.
 */

const oneOf = (words) => new RegExp(`^(?:${words.trim().split(/\s+/).join('|')})$`, 'iu')

/** They stand at the second place of a sentence, and nowhere else in what the AI writes */
const VERBS = oneOf(`
    wird werden wurde wurden ist sind soll sollen kann können muss müssen darf dürfen bleibt bleiben findet finden gibt geht gehen startet starten beginnt beginnen
    kommt kommen übernimmt nimmt bekommt bekommen kostet kosten gilt gelten erhält hat haben
    is are will has have can should must`)
/** Small at the second place: everything else at the beginning may be a name or a noun */
const LITTLE_WORDS = oneOf(`
    der die das den dem des ein eine einen einem einer es wir für ab zu zum zur in im am an auf aus bei beim mit nach über um unter von vom vor bis alle alles
    beide beiden diese dieser dieses kein keine keinen nur heuer künftig weiterhin zusätzlich dafür zwei drei vier fünf sechs sieben acht neun zehn zwölf neue neuer
    neues neuen alte alter altes alten nächste nächster nächstes nächsten
    the a an there we it all both from on for at with this these no new old next`)
/** They begin a clause that belongs to another one and stays as it is */
const SUBORDINATE = oneOf('da weil dass damit obwohl um wenn falls sofern sobald bis bevor nachdem während wobei sodass because if when until although which that')
/** Then the line already reads like an open point */
const IS_OPEN = /(?<!\p{L})(?:nicht (?:entschieden|beschlossen|geklärt)|offen|vertagt|unklar|not decided|undecided|unclear)(?!\p{L})/iu
const DETERMINER = oneOf('ein eine einen kein keine zwei drei vier fünf sechs nur noch der die das')
const PRONOUN = oneOf('es wir sie man it we they there')
/** "Es werden Tische gekauft" → "Werden Tische gekauft?", but "Gibt es Tische?" */
const NEEDS_ES = oneOf('gibt bleibt geht hat')
/** "Wurde festgelegt" is no open question any more */
const PRESENT = { wurde: 'wird', wurden: 'werden' }

const capitalize = (text) => text && text[0].toUpperCase() + text.slice(1)

/**
 * @returns {boolean} whether another main clause follows, which would have to be turned around as well. There the verb stands
 *   at the second place, and in a clause that only belongs to the first one at the end: ", das Erinnerungen senden kann"
 */
function hasSecondClause(text) {
    if (/;|: \p{Lu}/u.test(text)) return true
    const [, ...others] = text.split(/,\s+|\s+(?=(?:und|oder|and|or)\s)/)
    return others.some((clause) => {
        const words = clause.replace(/^(?:und|oder|and|or)\s+/i, '').split(/\s+/)
        return !SUBORDINATE.test(words[0]) && words.slice(0, -1).some(word => VERBS.test(word))
    })
}

/**
 * @param {string} line a decision as the AI has written it
 * @param {string[]} people their names stay as they are
 * @returns {string} the same as a question
 */
export function toQuestion(line, people = []) {
    const text = line.trim().replace(/[.!]$/, '')
    if (!text || text.endsWith('?') || IS_OPEN.test(text)) return text
    const words = text.split(/\s+/)
    // "Ab März probieren wir …": in front of "wir" stands the verb, whichever it is
    const beforeWe = words.findIndex((word, i) => i > 0 && words[i + 1] === 'wir' && /^\p{Ll}+n$/u.test(word))
    const verb = beforeWe > 0 ? beforeWe : /^wir$/i.test(words[0]) && words.length > 1 ? 1 : words.findIndex((word, i) => i > 0 && VERBS.test(word))
    const before = words.slice(0, verb)
    const isPerson = people.some(name => before.join(' ') === name)
    const isCertain = verb > 0 && before.length <= 9 && !before.some(word => /[,:]$/.test(word)) && (isPerson || before.length === 1 || LITTLE_WORDS.test(before[0]))
    const after = words.slice(verb + 1)
    if (!isCertain || hasSecondClause(after.join(' '))) return `${text}?`

    const first = PRESENT[words[verb].toLowerCase()] ?? words[verb]
    if (LITTLE_WORDS.test(before[0])) before[0] = before[0].toLowerCase()
    const isExpletive = before.length === 1 && before[0] === 'es'
    if (isExpletive && !NEEDS_ES.test(first) && (first !== 'ist' || DETERMINER.test(after[0] ?? ''))) before.pop()
    // "Gibt es ab März", not "gibt ab März es"
    const pronoun = PRONOUN.test(after[0] ?? '') ? [after.shift()] : []
    return `${[capitalize(first), ...pronoun, ...before, ...after].join(' ')}?`
}
