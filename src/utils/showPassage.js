import './showPassage.css'
import { scrollerOf } from './keepPlace.js'
import { quoteFor } from './notes.js'
import { parseHeading } from './transcriptDocument.js'

/**
 * The place Scribe has led somebody to, marked like with a text marker. There is one at a time, and nothing is written into the
 * document for it: the editor would undo changed attributes, and others would see them.
 *
 * It stays until somebody does something, not for some seconds: people look for the place first, and then read. Whoever only looks
 * around keeps it. Whoever writes loses it with the first letter, and never the cursor.
 */
const NAME = 'scribe-marker'
const LOOK = { backgroundColor: 'var(--scribe-marker)', color: 'var(--scribe-marker-text)' }
/** So much of what was said before stays in sight */
const ABOVE_PX = 90
const LOOKING_AROUND = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'])

let shown = null // { observer, animations }

/** Firefox before 140 cannot mark text without changing the page. There it is an animation that stands still, for whole paragraphs. */
const canHighlight = () => Boolean(window.CSS?.highlights && window.Highlight)

export function clearMark() {
    window.removeEventListener('click', onClick, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('beforeinput', clearMark, true)
    if (!shown) return
    shown.observer?.disconnect()
    for (const animation of shown.animations.values()) animation?.cancel()
    window.CSS?.highlights?.delete(NAME)
    shown = null
}
/** Not the second click of a double click: it belongs to the one that has led here */
function onClick({ detail }) {
    if (detail < 2) clearMark()
}
function onKey({ key, ctrlKey, metaKey }) {
    if (!LOOKING_AROUND.has(key) && !ctrlKey && !metaKey) clearMark()
}

/**
 * @param {() => {elements: HTMLElement[], ranges?: Range[]}|null} find Asked again when the text changes: while a recording goes
 *   on, the section grows, and the editor replaces parts of the page. Null if the place is gone.
 * @param {HTMLElement|null} text where such changes happen
 * @param {boolean} isHeld until clearMark(), whatever somebody presses
 */
function mark(find, text = null, isHeld = false) {
    clearMark()
    const own = shown = { observer: null, animations: new Map() }
    function paint() {
        const found = find()
        if (!found) return clearMark()
        if (found.ranges && canHighlight()) {
            window.CSS.highlights.set(NAME, new window.Highlight(...found.ranges.flatMap(aroundAccounts)))
            return
        }
        // The times in a heading have a color of their own
        const elements = found.elements.flatMap(element => [element, ...element.querySelectorAll('em, i')])
        for (const [element, animation] of own.animations) {
            if (elements.includes(element)) continue
            animation?.cancel()
            own.animations.delete(element)
        }
        for (const element of elements) {
            if (own.animations.has(element) || !element.animate) continue
            own.animations.set(element, element.animate([LOOK, LOOK], { duration: 1, fill: 'forwards' }))
        }
    }
    paint()
    if (shown !== own) return
    if (text) {
        own.observer = new MutationObserver(paint)
        own.observer.observe(text, { childList: true, characterData: true, subtree: true })
    }
    if (isHeld) return
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('beforeinput', clearMark, true) // on phones, and whatever else types
}

/** Text shows whoever has an account as a badge with a picture, and colors that of the user. The mark would run right through it. */
function aroundAccounts(range) {
    const { commonAncestorContainer: around } = range
    const badges = [...(around.querySelectorAll ? around : around.parentNode).querySelectorAll('.mention')].filter(badge => !badge.parentElement.closest('.mention') && range.intersectsNode(badge))
    const pieces = [range.cloneRange()]
    for (const badge of badges) {
        const rest = pieces.at(-1).cloneRange()
        pieces.at(-1).setEndBefore(badge)
        rest.setStartAfter(badge)
        pieces.push(rest)
    }
    return pieces.filter(piece => String(piece).trim())
}

/** The heading of a section, and what stands below it. Empty if it is not on the page any more. */
function listParagraphs(heading) {
    if (!heading.isConnected) return []
    const paragraphs = [heading]
    for (let next = heading.nextElementSibling; next && !parseHeading(next.textContent); next = next.nextElementSibling) {
        if (!/^h[1-6]$/.test(next.localName)) paragraphs.push(next) // Nobody has said a heading
    }
    return paragraphs
}

function findWhole(heading) {
    const elements = listParagraphs(heading)
    return elements.length ? { elements, ranges: elements.map((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        return range
    }) } : null
}

/** Where some sentences stand on the page, also across paragraphs and words in bold. Spaces do not count. */
export function findRange(sentences, elements) {
    const wanted = sentences.replace(/\s+/g, '')
    if (!wanted) return null
    let text = ''
    const places = []
    for (const element of elements) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            for (let i = 0; i < node.data.length; i++) {
                if (/\s/.test(node.data[i])) continue
                text += node.data[i]
                places.push([node, i])
            }
        }
    }
    const from = text.indexOf(wanted)
    if (from < 0) return null
    const [last, at] = places[from + wanted.length - 1]
    const range = document.createRange()
    range.setStart(...places[from])
    range.setEnd(last, at + 1)
    return range
}

/** An element that is no part of the document, for example a field with a line that has to be checked */
export const markElement = (element) => mark(() => element.isConnected ? { elements: [element] } : null)

/**
 * Name, time and everything that was said there
 *
 * @param {HTMLElement} heading of the section
 * @param {{isHeld?: boolean}} options see mark()
 */
export const markSection = (heading, { isHeld = false } = {}) => mark(() => findWhole(heading), heading.parentElement, isHeld)

/**
 * Scroll to what was said about a note and mark it. A single section may be longer than the window, so it is the sentences that
 * count. If they cannot be found on the page, it is the whole section.
 *
 * @param {HTMLElement|null} heading of the section
 * @param {{text: string, at: number}} note
 * @param {{start: number, end: number, text: string}} section
 * @returns {string} what was said there, for whoever does not see it
 */
export function highlightPassage(heading, note, section) {
    if (!heading) return ''
    const quote = quoteFor({ ...note, at: section.start }, [section])
    const range = findRange(quote, listParagraphs(heading).slice(1))
    const scroller = scrollerOf(heading)
    if (scroller) {
        const top = (range ?? heading).getBoundingClientRect().top - scroller.getBoundingClientRect().top
        scroller.scrollTop += top - ABOVE_PX
    }
    if (!range) markSection(heading)
    else mark(() => {
        const paragraphs = listParagraphs(heading).slice(1)
        const found = findRange(quote, paragraphs)
        return found && { elements: paragraphs.filter(paragraph => found.intersectsNode(paragraph)), ranges: [found] }
    }, heading.parentElement)
    return quote
}
