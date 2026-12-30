/**
 * Whether a whole conversation, or a whole draft, is in German or in English. For everything else nobody knows it, and then nothing
 * is different from what it would be without this file: a language taken for a similar one does more harm than none.
 *
 * Words that hold sentences together, and that no neighbour has: "der", "is", "we" and "for" are Dutch or Danish as well.
 */
const WORDS = {
    German: 'und nicht ich wir auch mit für auf eine einen einem einer noch dann aber haben hat muss müssen ist sind das wird werden kann können oder wenn zu zum zur vom beim im am sich sie es wie nur schon mal bis dass',
    English: 'the and that it with this have has you are they but not from there what would will be been about which can could should our your their',
}
const LISTS = Object.entries(WORDS).map(([name, list]) => [name, new Set(list.split(' '))])
/** Shorter ones say too little */
const MIN_WORDS = 30
/** Of all words. Sentences have about twice as many, headlines hardly any. */
const MIN_SHARE = 0.12
/** One word that somebody likes to say proves nothing */
const MIN_DIFFERENT = 6
/** So many times as often as those of the other language */
const CLEAR = 5
const HEADING = /^.*\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)$/gm

function look(text) {
    const words = text.replace(HEADING, '').toLowerCase().match(/\p{L}+/gu) ?? []
    const found = LISTS.map(([name, list]) => ({ name, hits: words.filter(word => list.has(word)) })).sort((a, b) => b.hits.length - a.hits.length)
    return { words, first: found[0], second: found[1] }
}

/** @returns {'German'|'English'|null} null: not certain, or another language */
export function certainLanguage(text) {
    const { words, first, second } = look(text)
    const isCertain = words.length >= MIN_WORDS && first.hits.length >= words.length * MIN_SHARE
        && new Set(first.hits).size >= MIN_DIFFERENT && first.hits.length >= second.hits.length * CLEAR
    return isCertain ? first.name : null
}

/**
 * Whether the AI has written all of its lists in another language than that of the conversation. In case of doubt it has not:
 * one long section in German, because the template asks for it, says nothing about a short one beside it.
 *
 * @param {string[]} sections the lists of a draft
 * @param {'German'|'English'|null} spoken see certainLanguage()
 */
export function isDraftInOther(sections, spoken) {
    const written = certainLanguage(sections.join('\n'))
    return spoken !== null && written !== null && written !== spoken && sections.every((section) => {
        const { first, second } = look(section)
        return first.name === written && first.hits.length > second.hits.length
    })
}

/** That of the page. Templates and names of sections mostly are in it as well. */
export const interfaceLanguage = () => ({ de: 'German', en: 'English' }[document.documentElement.lang.slice(0, 2).toLowerCase()] ?? null)
