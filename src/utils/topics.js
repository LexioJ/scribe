/**
 * What a transcript is divided into by the headings people put there: H3 and H4 count the same, every one begins a topic. They
 * stand in the document and nowhere else, so nothing here remembers anything.
 */
import { cleanTitle, listAgendaItems, withoutMinutes } from './agendaDocument.js'
import { isTranscriptTitle, LISTS } from './lateOverview.js'
import { kindOfHeading } from './noteKinds.js'
import { findTranscript, isDivider, listBlocks, listLateParts, listOpenTopics, parseHeading, readText } from './transcriptDocument.js'

const levelOf = ({ node }) => node.type.name === 'heading' ? node.attrs.level : null
const isTopic = (block) => [3, 4].includes(levelOf(block))
const isEmpty = ({ text }) => !text.trim()

/**
 * What people are talking about right now, also if nobody has said anything about it yet.
 *
 * @returns {string|null} null: no topic so far
 */
export function latestTopic(editor) {
    const { blocks, last } = findLatest(editor)
    if (last < 0) return null
    const above = blocks.slice(0, last).findLast(block => !isEmpty(block))
    return [...(levelOf(blocks[last]) === 4 && above && levelOf(above) === 3 ? [above] : []), blocks[last]].map(({ text }) => text.trim()).join(' – ')
}

function findLatest(editor, own = null) {
    const blocks = listOnTime(editor.state.doc)
    const begin = blocks.findLastIndex(isTranscriptTitle)
    return { blocks, last: blocks.findLastIndex((block, i) => i > begin && isTopic(block) && !isEmpty(block) && !parseHeading(block.text) && (own === null || block.text.trim() === own)) }
}
/** Without the parts of the overview between the sections */
function listOnTime(doc) {
    const late = listLateParts(doc).flat().map(({ pos }) => pos)
    return listBlocks(doc).filter(({ pos }) => !late.includes(pos))
}

/**
 * @param {string|null} [own] the last one with this title: another one may have begun meanwhile
 * @returns {{pos: number, own: string}|null} its heading, for renameTopic() and removeTopic()
 */
export function latestHeading(editor, own = null) {
    const { blocks, last } = findLatest(editor, own)
    return last < 0 ? null : { pos: blocks[last].pos, own: blocks[last].text.trim() }
}

/** @param {object|undefined} section the last one as written, see listOpenTopics(). @returns {boolean} whether nothing stands below this topic so far */
export function isOpen(editor, section, title) {
    const topic = listOpenTopics(editor, section).findLast(({ text }) => text === title)
    return Boolean(topic) && listOnTime(editor.state.doc).every(block => block.pos <= topic.pos || isEmpty(block))
}

/** Two people, or somebody and the Agenda Bot, begin the same topic: nobody is faster than the others by more than that */
export const SAME_TOPIC_S = 60

/**
 * Whether this topic stands there already, begun by somebody else in nearly the same moment. Only the one before this moment and the
 * one after it can be that: whoever comes back to a topic after another one begins it once more.
 *
 * @param {number} at seconds since the transcript began
 * @param {(title: string) => boolean} isIt
 * @param {boolean} [isBot] people may have begun with it long before they told the Agenda Bot. Then it is still the same topic.
 * @returns {{pos: number, own: string}|null}
 */
export function findNear(editor, at, isIt, isBot = false) {
    const blocks = listOnTime(editor.state.doc)
    const begin = blocks.findLastIndex(isTranscriptTitle)
    const all = blocks.flatMap((block, i) => {
        if (i <= begin || !isTopic(block) || isEmpty(block) || parseHeading(block.text)) return []
        const next = blocks.slice(i + 1).map(({ text }) => parseHeading(text)).find(Boolean)
        // Nobody has said anything about it yet, so it has only just begun
        return [{ pos: block.pos, own: block.text.trim(), start: next?.start ?? at, isOpen: !next }]
    })
    const before = all.findLast(({ start, isOpen }) => isOpen || start <= at)
    const after = all.find(({ start, isOpen }) => !isOpen && start > at)
    return [before, after].find(topic => topic && ((isBot && topic === before) || Math.abs(topic.start - at) <= SAME_TOPIC_S) && isIt(topic.own)) ?? null
}

/**
 * @returns {Array<{title: string, own: string, start: number, isAbout: boolean, pos: number, section: number|null}>}
 *   in the order of the document, only those below which something was said.
 *   title: with that of the H3 directly above an H4; own: that of the heading itself, which stands at pos;
 *   isAbout: somebody has put it into the middle of a section, so nobody knows its time; section: position of the section that begins with it
 */
export function listTopics(editor) {
    const { doc } = editor.state
    const late = listLateParts(doc).flat().map(({ pos }) => pos)
    const blocks = listBlocks(doc).filter(block => !late.includes(block.pos) && !isEmpty(block))
    const first = blocks.findIndex(({ text }) => parseHeading(text))
    if (first < 0) return []
    // Below "Transcript", a remark may stand between a topic and what was said first
    const title = blocks.findLastIndex((block, i) => i < first && isTranscriptTitle(block))
    const begin = title < 0 ? findTranscript(blocks) : title + 1
    const end = blocks.findIndex((block, i) => i > first && [1, 2].includes(levelOf(block)))
    const own = blocks.slice(begin, end < 0 ? undefined : end)

    const topics = []
    let above = null // an H3 without anything below it so far
    let waiting = null
    let section = null // { start, end, letters: in all of it, before: above this block }
    own.forEach((block, i) => {
        // An entry somebody has written in the moment in which the overview went, see findNotes()
        if (isTopic(block) && !(section === null && kindOfHeading(block.text) && own[i + 1] && LISTS.includes(own[i + 1].node.type.name))) {
            if (levelOf(block) === 3) above = block
            waiting = { block, title: [...(above && above !== block ? [above] : []), block].map(({ text }) => text.trim()).join(' – ') }
            return
        }
        if (levelOf(block) !== null) return // H5 and H6 have no meaning
        const heading = parseHeading(block.text)
        if (heading) section = { ...heading, before: 0, letters: lettersBelow(own, i) }
        // Above the first section stands what people have written, and nobody has said it
        if (section === null) return
        if (waiting) {
            const { block: { pos, text }, title } = waiting
            const start = heading ? heading.start : section.start + Math.max(0, section.end - section.start) * section.before / (section.letters || 1)
            topics.push({ title, own: text.trim(), start: Math.max(topics.at(-1)?.start ?? 0, Math.round(start)), isAbout: !heading, pos, section: heading ? block.pos : null })
        }
        waiting = above = null
        if (!heading) section.before += block.text.length
    })
    return topics
}

/** @returns {object|null} the topic in whose heading the cursor stands, see listTopics() */
export function topicAtCursor(editor) {
    const { doc, selection: { from, to } } = editor.state
    return listTopics(editor).find(({ pos }) => from > pos && to < pos + doc.nodeAt(pos).nodeSize) ?? null
}

/** What stands between a section and the next one */
function lettersBelow(blocks, i) {
    const next = blocks.findIndex(({ text }, j) => j > i && parseHeading(text))
    return blocks.slice(i + 1, next < 0 ? undefined : next).filter(block => levelOf(block) === null).reduce((sum, { text }) => sum + text.length, 0)
}

/** Whether two titles mean the same topic, which was talked about once more. The number does not count. */
export const nameOf = ({ title }) => title.replace(/^\d+[.)]\s*/, '').replace(/\s+/g, '').toLowerCase()

/**
 * How long each topic took: until the next one begins.
 *
 * @param {number} seconds end of the transcript
 * @returns {Array<object>} the topics with { index, number, name, end, same }. number: "2" of "2. Budget"; same: all of them with this
 *   title, so also the topic itself
 */
export function measureTopics(topics, seconds) {
    const measured = topics.map((topic, index) => {
        const [, number = null, name] = topic.title.match(/^(?:(\d+)[.)]\s+)?(.*)$/s)
        return { ...topic, index, number, name, end: Math.max(topic.start, topics[index + 1]?.start ?? seconds) }
    })
    for (const topic of measured) topic.same = measured.filter(other => nameOf(other) === nameOf(topic)).map(({ start, end, isAbout }) => ({ start, end, isAbout }))
    return measured
}

/** Its minutes do not count either: "Budget (10 min)" */
const plainName = (title) => nameOf({ title: withoutMinutes(title.trim()) })
/**
 * The items of the agenda, and which one the next topic will most likely be: the first that is none yet, behind the last one that is,
 * above this place. If there is none behind it, the first one that is missing at all.
 *
 * @param {number} [pos] where it begins in the document. Without it, below everything.
 * @returns {{items: Array<{title: string, number: string, isTopic: boolean}>, next: number}} next: its place among them, -1 if all of
 *   them are topics already
 */
export function readChoices(editor, pos = Infinity) {
    const { doc } = editor.state
    const items = listAgendaItems(doc)
    if (!items.length) return NO_CHOICES
    const late = listLateParts(doc).flat().map(block => block.pos)
    const blocks = listBlocks(doc).filter(block => !late.includes(block.pos))
    const title = blocks.findLastIndex(isTranscriptTitle)
    // Also those below which nobody has said anything yet
    const headings = blocks.slice(title < 0 ? Math.max(0, findTranscript(blocks)) : title + 1).filter(block => isTopic(block) && isDivider(block))
    const free = new Set(items.keys())
    let last = -1
    for (const heading of headings) {
        const own = readText(heading.node).trim()
        const same = [...items.keys()].filter(i => plainName(items[i].title) === plainName(own))
        // An agenda may have two breaks, and "20. Jänner" is another day than "21. Jänner"
        const place = same.find(i => free.has(i) && items[i].title === own) ?? same.find(i => free.has(i)) ?? same.at(-1)
        if (place === undefined) continue
        free.delete(place)
        if (heading.pos < pos) last = place
    }
    const open = [...free].filter(i => items[i].isOpen)
    return { items: items.map(({ title, number }, i) => ({ title, number, isTopic: !free.has(i) })), next: open.find(i => i > last) ?? open[0] ?? -1 }
}
export const NO_CHOICES = { items: [], next: -1 }
export const proposalOf = ({ items, next }) => items[next]?.title ?? ''

const findHeading = (doc, { pos, own }) => listBlocks(doc).find(block => block.pos === pos && isTopic(block) && readText(block.node).trim() === own)

/** The user can undo all of these. Nothing happens if the heading is not there any more, or if there is no title. */
export function renameTopic(editor, topic, title) {
    const { doc, schema, tr } = editor.state
    const heading = findHeading(doc, topic)
    if (heading && title.trim()) editor.view.dispatch(tr.replaceWith(heading.pos + 1, heading.pos + 1 + heading.node.content.size, schema.text(cleanTitle(title))))
}

/** Only the heading goes. What was said stays. */
export function removeTopic(editor, topic) {
    const { doc, tr } = editor.state
    const heading = findHeading(doc, topic)
    if (heading) editor.view.dispatch(tr.delete(heading.pos, heading.pos + heading.node.nodeSize))
}

/** @param {{pos: number, start: number}} section with which it begins, see listSections() */
export function beginTopic(editor, { pos, start }, title) {
    const { doc, schema, tr } = editor.state
    const block = listBlocks(doc).find(block => block.pos === pos)
    if (parseHeading(block?.text ?? '')?.start !== start || !title.trim()) return
    editor.view.dispatch(tr.insert(pos, schema.nodes.heading.create({ level: 4 }, schema.text(cleanTitle(title)))))
}
