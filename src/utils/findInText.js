import { splitSentences } from './sections.js'
import { parseHeading } from './transcriptDocument.js'

/**
 * Words in a document as it stands on the page. Nothing in it is changed for that.
 *
 * Capitals and signs above a letter do not count, as in the search of the browser: "muller" finds "Müller". Beyond that, "ue"
 * finds "ü" and "ss" finds "ß", and the other way round, because names are written both ways.
 */
const PARAGRAPHS = 'p, h1, h2, h3, h4, h5, h6, pre'
/** On the page, but no part of the text: the letters of an avatar without a picture, and the names at the cursors of others */
const NO_TEXT = '.user-bubble__avatar, [class*="caret"], [class*="cursor"], .ProseMirror-widget'
const MARKS = '[\\u0300-\\u036f]*'
const LONGEST_SENTENCE = 200

/** "u" → "uùúûüũ…" */
const variants = new Map()
for (let code = 0xC0; code <= 0x24F; code++) {
    const letter = String.fromCharCode(code).toLowerCase()
    const base = letter.normalize('NFD')[0]
    if (base !== letter && /[a-z]/.test(base)) variants.set(base, (variants.get(base) ?? base) + letter)
}
const anyOf = base => variants.has(base) ? `[${variants.get(base)}]${MARKS}` : `${base}${MARKS}`
const PAIRS = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }
const UMLAUTS = Object.fromEntries(Object.entries(PAIRS).map(([letter, pair]) => [pair, letter]))

/** @returns {RegExp|null} null if there is nothing to look for */
function createPattern(words) {
    const wanted = words.normalize('NFC').trim().toLowerCase()
    if (!wanted) return null
    const pieces = wanted.match(/ae|oe|ue|ss|\s+|./gsu).map((piece) => {
        if (/\s/.test(piece)) return '\\s+'
        // "ue" is found as "ü", but not as "u"
        if (UMLAUTS[piece]) return `(?:${piece}|${UMLAUTS[piece]}|${UMLAUTS[piece].normalize('NFD')})`
        const base = piece.normalize('NFD')[0]
        if (PAIRS[piece]) return piece === 'ß' ? '(?:ß|ss)' : `(?:${PAIRS[piece]}|${anyOf(base)})`
        return /[a-z]/.test(base) ? anyOf(base) : piece.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
    })
    return new RegExp(pieces.join(''), 'giu')
}

const isInText = node => !node.parentElement.closest(NO_TEXT)
function listNodes(paragraph) {
    const nodes = []
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (isInText(node)) nodes.push(node)
    return nodes
}
/** Most paragraphs have nothing that does not belong to the text, and there are thousands of them */
const readText = paragraph => paragraph.querySelector(NO_TEXT) ? listNodes(paragraph).map(node => node.data).join('') : paragraph.textContent

/**
 * @param {HTMLElement} root the document
 * @param {string} words
 * @returns {Array<{paragraph: HTMLElement, from: number, to: number, pieces: [Text, number, Text, number]}>} in the order of the
 *   text. Not a Range each: the browser keeps those up to date with every letter somebody types, and there may be thousands.
 */
export function findHits(root, words) {
    const pattern = createPattern(words)
    if (!pattern || !root) return []
    const hits = []
    for (const [n, paragraph] of [...root.querySelectorAll(PARAGRAPHS)].entries()) {
        // The title, if it stands above the text already: see useDocumentTitle()
        if (n === 0 && getComputedStyle(paragraph).visibility === 'hidden') continue
        const found = [...readText(paragraph).matchAll(pattern)]
        if (!found.length) continue
        const nodes = listNodes(paragraph)
        let i = 0
        let before = 0 // letters in front of nodes[i]
        const goTo = (place) => {
            while (before + nodes[i].length < place) before += nodes[i++].length
            return [nodes[i], place - before]
        }
        for (const { index: from, 0: { length } } of found) {
            // The beginning belongs to the piece that follows, not to the end of the one before
            const [first, at] = goTo(from + 1)
            hits.push({ paragraph, from, to: from + length, pieces: [first, at - 1, ...goTo(from + length)] })
        }
    }
    return hits
}

/** @returns {Range} */
export function toRange({ pieces: [first, from, last, to] }) {
    const range = document.createRange()
    range.setStart(first, from)
    range.setEnd(last, to)
    return range
}

/**
 * The same hit after the text has changed, also if something was written in front of it
 *
 * @returns {number} its place in the list, or that of the one closest to it if it is gone
 */
export function findAgain(hits, hit, place) {
    const near = hits.map(({ paragraph, from }, i) => ({ i, distance: paragraph === hit.paragraph ? Math.abs(from - hit.from) : Infinity }))
        .reduce((best, one) => one.distance < best.distance ? one : best, { i: -1, distance: Infinity })
    if (near.i >= 0) return near.i
    // The paragraph is still there without a hit, or it was replaced
    const next = hit.paragraph.isConnected ? hits.findIndex(({ paragraph }) => hit.paragraph.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING) : place
    return next < 0 ? hits.length - 1 : Math.min(next, hits.length - 1)
}

/** @returns {{name: string, start: number|null, sentence: string}} who says it and when. In the overview, a heading, or a dictation nobody does. */
export function readPlace(root, { paragraph, from }) {
    const text = readText(paragraph)
    let heading = null
    if (paragraph.localName === 'p' && paragraph.parentElement === root) for (let one = paragraph; one && !heading; one = one.previousElementSibling) heading = parseHeading(readText(one))
    // Spaces do not count, because sentences are read without them
    const letters = words => words.replace(/\s+/g, '').length
    const wanted = letters(text.slice(0, from))
    let end = 0
    let sentence = splitSentences(text).find(one => (end += letters(one)) > wanted) ?? text.trim()
    if (sentence.length > LONGEST_SENTENCE) sentence = `${sentence.slice(0, LONGEST_SENTENCE)} …`
    // It would only say name and time once more
    if (heading && parseHeading(text)) sentence = ''
    return { name: heading?.name ?? '', start: heading?.start ?? null, sentence }
}
