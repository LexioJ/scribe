import { quoteFor } from './notes.js'
import { scrollerOf } from './keepPlace.js'
import { parseHeading } from './transcriptDocument.js'

const NAME = 'scribe-passage'
const SHOWN_MS = 3000
/** So much of what was said before stays in sight */
const ABOVE_PX = 90
let timer = null

/** The heading of a section, and what stands below it */
function listParagraphs(heading) {
    const paragraphs = [heading]
    for (let next = heading.nextElementSibling; next && !parseHeading(next.textContent); next = next.nextElementSibling) paragraphs.push(next)
    return paragraphs
}

/** Where a sentence stands on the page. The text itself is not touched for it. */
export function findRange(sentence, elements) {
    for (const element of sentence ? elements : []) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const from = node.data.indexOf(sentence)
            if (from < 0) continue
            const range = document.createRange()
            range.setStart(node, from)
            range.setEnd(node, from + sentence.length)
            return range
        }
    }
    return null
}

/**
 * Scroll to what was said about a note and mark it for a moment. A single section may be longer than the window, so it is
 * the sentence that counts.
 *
 * @param {HTMLElement|null} heading of the section
 * @param {{text: string, at: number}} note
 * @param {{start: number, end: number, text: string}} section
 * @returns {string} what was said there, for whoever does not see it
 */
export function highlightPassage(heading, note, section) {
    if (!heading) return ''
    const quote = quoteFor({ ...note, at: section.start }, [section])
    const paragraphs = listParagraphs(heading)
    const range = findRange(quote, paragraphs)
    const scroller = scrollerOf(heading)
    if (scroller) {
        const top = (range ?? heading).getBoundingClientRect().top - scroller.getBoundingClientRect().top
        scroller.scrollTop += top - ABOVE_PX
    }
    clearTimeout(timer)
    window.CSS?.highlights?.delete(NAME)
    if (range && window.CSS?.highlights) {
        window.CSS.highlights.set(NAME, new window.Highlight(range))
        timer = setTimeout(() => window.CSS.highlights.delete(NAME), SHOWN_MS)
    } else for (const element of paragraphs) element.animate?.([{ background: 'var(--color-primary-element-light)' }, { background: 'transparent' }], SHOWN_MS)
    return quote
}
