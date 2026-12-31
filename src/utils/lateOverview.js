/**
 * Parts of the overview that do not stand in their place, mostly below the first section of the transcript.
 *
 * In a call, somebody may write down an entry before the first section has reached their browser. Both go behind the
 * line below the title then, and Yjs puts them in either order. Nothing is moved back: that would be a deletion and an
 * insertion, and whatever somebody else changes in these lines at the same moment would be gone. So whoever reads a
 * document has to know these parts, wherever they stand.
 */
import { isAgendaHeading, isHeadingOf, kindOfHeading } from './noteKinds.js'

export const LISTS = ['bulletList', 'taskList', 'orderedList']

const isTitle = ({ node }) => node.type.name === 'heading' && node.attrs.level === 2
/** "Transcript" above what was said. It stands there as soon as there is an overview or an agenda. */
export const isTranscriptTitle = (block) => isTitle(block) && isHeadingOf('transcript', block.text)

/** A whole line in bold, as Scribe has written the names of the kinds up to 1.3.0 */
function isBold(node) {
    let isAll = node.type.name === 'paragraph'
    node.descendants(({ isText, marks }) => { if (isText && !marks.some(mark => /^(?:strong|bold)$/.test(mark.type?.name ?? mark))) isAll = false })
    return isAll
}

/** Scribe writes when it was said behind an entry */
const hasTime = (list) => { let has = false; list.node.forEach((item) => { has ||= /\(\d\d:\d\d:\d\d\)\s*$/.test(item.firstChild?.textContent ?? '') }); return has }

/**
 * Only what Scribe itself writes: the heading "Overview", directly followed by the name of a kind in bold and a list. If
 * that heading was known to both already, only a new kind lands below, without a heading. Then it counts only between two
 * sections or at the end, and if there is an overview elsewhere or an entry has a time. Above the first section, a kind
 * has no heading if somebody else has removed the last entry, and the heading with it, at the same moment.
 *
 * Since 1.4.0 the kinds are headings, and "Transcript" follows them. Everything new is written above that one, every section
 * below, so only the very first entry can still cross with a section. Further down, a heading like "Notes" without "Overview"
 * above it only counts with a time behind an entry: an item of an agenda may have this name.
 *
 * @param {Array<{node: object, text: string}>} blocks top-level blocks of the document
 * @param {(text: string) => boolean} isSection whether this is the heading of a section
 * @returns {Array<{from: number, to: number}>} places in the list, `to` is the first one behind it
 */
export function findLateParts(blocks, isSection) {
    const isOverview = (block) => isTitle(block) && isHeadingOf('overview', block.text)
    const isReal = ({ node }) => node.type.name === 'heading' && node.attrs.level > 2
    const isKind = (i) => Boolean(blocks[i]) && kindOfHeading(blocks[i].text) !== undefined && (isBold(blocks[i].node) || isReal(blocks[i]))
    const isGroup = (i) => isKind(i) && Boolean(blocks[i + 1]) && LISTS.includes(blocks[i + 1].node.type.name)
    const hasOverview = blocks.some(isOverview)
    const first = blocks.findIndex(({ text }) => isSection(text))
    const parts = []
    for (let from = 0; from < blocks.length; from++) {
        const isAbove = from < first || first < 0
        if (isAbove && isTitle(blocks[from]) && !isAgendaHeading(blocks[from].text) && !isTranscriptTitle(blocks[from])) { // The overview in its place
            if (first < 0) break
            from = first
            continue
        }
        const start = isOverview(blocks[from]) ? from + 1 : from
        let to = start
        // Somebody may have removed a list while others were writing: its name is left behind
        const isLeft = (i) => start > from && isKind(i) && isGroup(i + 1)
        while (isGroup(to) || isLeft(to)) to += isGroup(to) ? 2 : 1
        if (to === start) continue
        const isInBold = !isReal(blocks[start])
        if (start > from && blocks[to] && isTranscriptTitle(blocks[to])) to++
        const next = blocks.slice(to).find(({ text }) => text.trim())
        const isTimed = blocks.slice(start, to).some(block => LISTS.includes(block.node.type.name) && hasTime(block))
        const isBetween = !next || isSection(next.text) || isOverview(next)
        if (isAbove ? isTimed : start > from || (isBetween && ((hasOverview && isInBold) || isTimed))) parts.push({ from, to })
        from = to - 1
    }
    return parts
}
