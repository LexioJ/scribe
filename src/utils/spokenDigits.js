/**
 * Numbers that are said digit by digit or in pairs: telephone numbers, rooms, postcodes, "oh seven nine double one two",
 * "dreizehn vierzehn zweiundzwanzig", and years ("twenty twenty five"). German and English, whatever the language of the interface is.
 */
const ONES = ['null zero oh', 'eins one', 'zwei zwo two', 'drei three', 'vier four', 'fünf five', 'sechs six', 'sieben seven', 'acht eight', 'neun nine']
const TEENS = ['zehn ten', 'elf eleven', 'zwölf twelve', 'dreizehn thirteen', 'vierzehn fourteen', 'fünfzehn fifteen', 'sechzehn sixteen', 'siebzehn seventeen', 'achtzehn eighteen', 'neunzehn nineteen']
const TENS = ['zwanzig twenty', 'dreißig thirty', 'vierzig forty', 'fünfzig fifty', 'sechzig sixty', 'siebzig seventy', 'achtzig eighty', 'neunzig ninety']
const GERMAN_ONES = ['ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun']
const values = new Map([
    ...[...ONES, ...TEENS].flatMap((words, value) => words.split(' ').map(word => [word, String(value)])),
    ...TENS.flatMap((words, i) => words.split(' ').map(word => [word, String((i + 2) * 10)])),
    ...TENS.flatMap((words, i) => GERMAN_ONES.map((ones, n) => [`${ones}und${words.split(' ')[0]}`, String((i + 2) * 10 + n + 1)])),
])
const TIMES = new Map([['double', 2], ['doppel', 2], ['triple', 3]])
const digitsOf = (word) => /^\d+$/.test(word) ? word : values.get(word)
export const isNumberWord = (word) => digitsOf(word.toLowerCase().replace(/[.,;:!?]+$/, '').split('-')[0]) !== undefined
/** "Forty five thousand" is an amount */
const AMOUNT = /^(?:hundred|thousand|million|hundert|tausend|point|komma)/
const MIN_WORDS = 3

/** @param {string} text @param {number} minWords two may be an amount: "three fifty"
 * @returns {Array<{text: string, digits: string, index: number}>} what was said, its digits, and where it stands */
export function findDigits(text, minWords = MIN_WORDS) {
    const words = [...text.matchAll(/[\p{L}\d]+/gu)].map(({ 0: word, index }) => ({ word: word.toLowerCase(), index, end: index + word.length }))
    // Only a space or a hyphen between them: "four, five or six" is a choice
    const isNext = (n) => /^[ -]$/.test(text.slice(words[n - 1].end, words[n].index))
    const found = []
    for (let start = 0; start < words.length; start++) {
        let digits = ''
        let end = start
        while (end < words.length && (end === start || isNext(end))) {
            const times = TIMES.get(words[end].word)
            const value = digitsOf(words[end + (times ? 1 : 0)]?.word)
            if (value === undefined) break
            // "Forty one" is 41
            const isPair = !times && /^[1-9]$/.test(value) && end > start && /^[2-9]0$/.test(digitsOf(words[end - 1].word) ?? '')
            digits = isPair ? digits.slice(0, -1) + value : digits + value.repeat(times ?? 1)
            end += times ? 2 : 1
        }
        if (end - start >= minWords && !AMOUNT.test(words[end]?.word ?? '') && !AMOUNT.test(words[start - 1]?.word ?? '')) {
            found.push({ text: text.slice(words[start].index, words[end - 1].end), digits, index: words[start].index })
        }
        if (end > start) start = end - 1
    }
    return found
}

/** All digits of a written text in a row, however they are grouped: "+49 30 4176-98010" */
export const joinDigits = (text) => text.replace(/(?<=\d)[\s()+/.,:\u00a0\u202f-]+(?=\d)/g, '')
