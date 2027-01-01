/**
 * The place in the text somebody means with the cursor, or with what they have marked: a topic shall begin exactly there. That is the
 * beginning of a word, also in the middle of a sentence, because people have chosen it.
 */
import { shorten } from './shorten.js'
import { listOwnBlocks, listSections, parseHeading, readSpoken } from './transcriptDocument.js'

const SHOWN_LETTERS = 44
/** So many letters have to be the same to find a place again */
const KNOWN_LETTERS = 60
/** There nobody writes spaces, and a word has no beginning that could be found */
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

const isHeading = ({ node }) => node.type.name === 'heading'

/** @returns {number} the letter of a paragraph at which its word begins. places: see readSpoken() */
function beginOfWord({ text, places }, from, isMarked) {
    let at = places.findIndex(place => place >= from)
    if (at < 0) at = text.length
    // Whoever marks words often takes the space before them along
    if (isMarked) while (at < text.length && /\s/.test(text[at])) at++
    if (!WITHOUT_SPACES.test(text.slice(Math.max(0, at - 1), at + 1))) at = text.slice(0, at).search(/\S*$/)
    // All letters of a mention are one piece
    while (at > 0 && places[at - 1] === places[at]) at--
    return at
}

/** What is said from a place on, until the next section */
function describe(editor, own, h, i, at) {
    const end = own.findIndex((block, k) => k > h && (parseHeading(block.text) || isHeading(block)))
    const body = own.slice(h + 1, end < 0 ? undefined : end)
    const isBegin = i <= h || !(own.slice(h + 1, i).some(({ text }) => text.trim()) || own[i].text.slice(0, at).trim())
    const rest = (isBegin ? body.map(({ text }) => text) : [own[i].text.slice(at), ...own.slice(i + 1, h + 1 + body.length).map(({ text }) => text)]).join(' ').trim()
    const section = listSections(editor).find(({ pos }) => pos === own[h].pos)
    if (!rest || !section) return null
    return { section, isBegin, pos: own[i].pos, at: isBegin ? 0 : at, rest, words: shorten(rest, SHOWN_LETTERS) }
}

/**
 * @param {object} editor of TipTap
 * @returns {{section: object, isBegin: boolean, pos: number, at: number, rest: string, words: string}|null} section: see listSections();
 *   isBegin: the topic begins with it; pos, at: paragraph and letter; rest: what this person goes on to say from there; words: the first
 *   of them, to show. null: that is no place in what was said
 */
export function findTopicPlace(editor) {
    const { doc, selection: { from, empty } } = editor.state
    const own = listOwnBlocks(doc)
    const i = own.findIndex(({ pos, node }) => from >= pos && from < pos + node.nodeSize)
    if (i < 0 || isHeading(own[i])) return null
    const h = own.findLastIndex((block, k) => k <= i && (parseHeading(block.text) || isHeading(block)))
    // Behind a title of their own nobody is speaking any more
    if (h < 0 || isHeading(own[h])) return null
    if (i === h) return describe(editor, own, h, i, 0)
    const { node, pos, isTextblock } = own[i]
    if (isTextblock && !own[i].text.trim()) return null
    return describe(editor, own, h, i, isTextblock ? beginOfWord(readSpoken(node), from - pos - 1, !empty) : 0)
}

/**
 * While others have the document open nothing is divided, see divideAt(): then the topic begins with the whole passage.
 *
 * @returns {object} its beginning, with { isPassage: true, cursor: { pos, at } }, where the cursor really is
 */
export function beginOfPassage(editor, place) {
    const own = listOwnBlocks(editor.state.doc)
    const h = own.findIndex(({ pos }) => pos === place.section.pos)
    return { ...describe(editor, own, h, h, 0), isPassage: true, cursor: { pos: place.pos, at: place.at } }
}

/** The same place, after others may have changed something. null: it is not there any more as it was */
export function findPlaceAgain(editor, { section, isBegin, pos, rest }) {
    const own = listOwnBlocks(editor.state.doc)
    const known = rest.slice(0, KNOWN_LETTERS)
    const found = own.flatMap((block, i) => {
        const time = own.slice(0, i + 1).findLastIndex(other => parseHeading(other.text))
        const heading = time >= 0 ? parseHeading(own[time].text) : null
        if (!heading || heading.start !== section.start || i === time) return []
        if (isBegin) return i === time + 1 ? [describe(editor, own, time, time, 0)] : []
        const { text } = block
        // The rest may go on in the next paragraph
        const whole = [text, ...own.slice(i + 1).map(other => other.text)].join(' ')
        const places = []
        for (let at = whole.indexOf(known); at >= 0 && at < text.length; at = whole.indexOf(known, at + 1)) {
            if (at === 0 || !/\S/.test(text[at - 1]) || WITHOUT_SPACES.test(text.slice(at - 1, at + 1))) places.push(describe(editor, own, time, i, at))
        }
        return places
    }).filter(place => place && (place.isBegin ? isBegin : place.rest.startsWith(known)))
    // "Ja, genau." may stand there twice, also in one paragraph: then it is the one with the same words behind it, or nearly as many
    const isOther = place => Number(place.rest !== rest)
    const distance = (place) => Math.abs(place.rest.length - rest.length)
    return found.toSorted((a, b) => isOther(a) - isOther(b) || Math.abs(a.pos - pos) - Math.abs(b.pos - pos) || distance(a) - distance(b))[0] ?? null
}
