/**
 * Writes a transcript into a ProseMirror document while people edit it.
 *
 * Only the end of the transcript is touched, never what is already there, so
 * corrections and notes made during a recording survive. Sections are found by
 * the time range in their heading line instead of by stored positions: that
 * still works after local edits and after edits synced from other people.
 */
import { findLateParts, isTranscriptTitle } from './lateOverview.js'
import { splitRemark } from './moment.js'
import { isHeadingOf, KINDS } from './noteKinds.js'
import { areTooLong, endsSentence, joinText } from './sections.js'
import { findOthers, isAlone } from './othersWriting.js'
import { changeShared } from './sharedText.js'
import { findSpokenTo, listMentioned } from './spokenTo.js'
import { findWord, wordAt } from './words.js'

export const TIME_RANGE = /\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)/
const TAIL_LENGTH = 20

export function formatTimestamp(seconds) {
    const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
    return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
        .map(part => String(part).padStart(2, '0'))
        .join(':')
}

/** "00:47", with the hours only if there are any */
export const shortTime = (seconds) => formatTimestamp(seconds).replace(/^00:/, '')
export const timeRange = (section) => `(${formatTimestamp(section.startTime)} - ${formatTimestamp(section.endTime)})`

/**
 * Read a heading as written by appendSection().
 *
 * @param {string} text
 * @returns {{name: string, start: number, end: number}|null} null if it is no heading
 */
export function parseHeading(text) {
    const match = text.trim().match(/^@?(.+?) \((\d\d):(\d\d):(\d\d) - (\d\d):(\d\d):(\d\d)\)$/)
    if (!match) return null
    const [h1, m1, s1, h2, m2, s2] = match.slice(2).map(Number)
    return { name: match[1], start: h1 * 3600 + m1 * 60 + s1, end: h2 * 3600 + m2 * 60 + s2 }
}

/**
 * Which block continues a section.
 *
 * @param {Array<{text: string, isTextblock: boolean}>} blocks top-level blocks of the document
 * @param {{range: string|null, writtenText: string}} section range is null in documents without headings
 * @returns {{heading: number, body: number}|null} indexes, or null if the user removed the section
 */
export function findSectionEnd(blocks, { range, writtenText }) {
    const tail = writtenText.trim().slice(-TAIL_LENGTH)
    const endsWithTail = (block) => block.isTextblock && block.text.trimEnd().endsWith(tail)
    if (range === null) {
        const body = blocks.findLastIndex(endsWithTail)
        return body < 0 ? null : { heading: -1, body }
    }

    const heading = blocks.findLastIndex(block => block.isTextblock && block.text.includes(range))
    if (heading < 0) return null
    const next = blocks.findIndex((block, i) => i > heading && TIME_RANGE.test(block.text))
    const end = next < 0 ? blocks.length : next
    // Prefer the paragraph with our own last words over a note typed below it
    const own = blocks.slice(0, end).findLastIndex((block, i) => i > heading && endsWithTail(block))
    const body = own >= 0
        ? own
        : blocks.slice(0, end).findLastIndex((block, i) => i > heading && block.isTextblock && block.text.trim())
    return body < 0 ? null : { heading, body }
}

/** ProseMirror leaves mentions of accounts out of textContent. In what was said they are only the name, see readSpoken(). */
export function readText(node) {
    if (!node.isTextblock) return node.textContent
    let text = ''
    node.descendants((child) => {
        if (child.isText) text += child.text
        else if (child.type?.name === 'mention') text += `@${child.attrs.label}`
    })
    return text
}

/**
 * What was said in a paragraph. Whoever is mentioned there was called by this name, and nobody has said "@": wherever texts are
 * compared, searched or passed on, it is the bare name.
 *
 * @returns {{text: string, places: number[]}} places: where each letter stands in the node, and where the node ends. All letters
 *   of a mention stand in the same place.
 */
export function readSpoken(node) {
    let text = ''
    const places = []
    node.descendants((child, at) => {
        const own = child.isText ? child.text : child.type?.name === 'mention' ? child.attrs.label ?? '' : ''
        for (let i = 0; i < own.length; i++) places.push(child.isText ? at + i : at)
        text += own
    })
    return { text, places: [...places, node.content.size] }
}

const isMention = (node) => node.type?.name === 'mention'
/** A heading keeps the "@" of an account */
const isHeading = (node) => parseHeading(readText(node)) !== null

export function listBlocks(doc) {
    const blocks = []
    doc.forEach((node, pos) => {
        const text = readText(node)
        blocks.push({ node, pos, text: node.isTextblock && !parseHeading(text) ? readSpoken(node).text : text, isTextblock: node.isTextblock })
    })
    return blocks
}

/** For TipTap's getText(), which writes "@Anna" everywhere. In headings and in the overview that stays. */
export function mentionSerializer(doc) {
    const spoken = new Set()
    doc.forEach((node) => { if (node.isTextblock && !isHeading(node)) spoken.add(node) })
    return ({ node, parent }) => `${spoken.has(parent) ? '' : '@'}${node.attrs.label}`
}

const findLate = (blocks) => findLateParts(blocks, text => parseHeading(text) !== null)

/** Parts of the overview that have landed between the sections, see lateOverview.js: a list of blocks for each */
export function listLateParts(doc) {
    const blocks = listBlocks(doc)
    return findLate(blocks).map(({ from, to }) => blocks.slice(from, to))
}

/** A heading somebody has put into the transcript, for example to divide it by the items of an agenda. H1 and H2 have their own meaning. */
export const isTopic = ({ node }) => node.type.name === 'heading' && node.attrs.level > 2

/** Between the sections it is no edit, and finds its place in the more accurate text, see TranscriptTopics.php. One with a time is taken for a section. */
export const isDivider = (block) => isTopic(block) && !TIME_RANGE.test(block.text)

/** Where the transcript begins: at the first section, or above it at the headings somebody has put there to divide it. -1 without a section. */
export function findTranscript(blocks) {
    let first = blocks.findIndex(({ text }) => parseHeading(text))
    while (first > 0 && isTopic(blocks[first - 1])) first--
    return first
}

/** All blocks except for those, and for headings between the sections: nobody has said what stands there */
export function listOwnBlocks(doc) {
    const blocks = listBlocks(doc)
    const late = findLate(blocks)
    const first = blocks.findIndex(({ text }) => parseHeading(text))
    return blocks.filter((block, i) => !late.some(({ from, to }) => i >= from && i < to) && !(first >= 0 && i > first && isTopic(block)))
}

/** What the user reads in a block, a line for each paragraph, as TipTap's getText() writes it */
export function listLines(node, isSpoken = node.isTextblock && !isHeading(node)) {
    if (!node.isTextblock) {
        const lines = []
        node.forEach(child => lines.push(...listLines(child, false)))
        return lines
    }
    let line = ''
    node.descendants((child) => {
        if (child.isText) line += child.text
        else if (child.type.name === 'mention') line += `${isSpoken ? '' : '@'}${child.attrs.label}`
        else if (child.type.name === 'hardBreak') line += '\n'
    })
    return [line]
}

/** All blocks, with the whole overview above what was said. null if everything stands in its place. */
export function listWithOverviewAbove(doc) {
    const late = listLateParts(doc).flat()
    const isLate = ({ pos }) => late.some(block => block.pos === pos)
    const own = listBlocks(doc).filter(block => !isLate(block))
    const first = findTranscript(own)
    if (!late.length || first < 0) return null
    // Above the heading of the transcript, which stands there once
    const title = first > 0 && isTranscriptTitle(own[first - 1]) ? first - 1 : first
    const above = late.filter(block => !isTranscriptTitle(block))
    if (title === first) above.push(...late.filter(isTranscriptTitle).slice(0, 1))
    return own.toSpliced(title, 0, ...above)
}

/**
 * The plain text of these blocks. In text, nobody can tell any more what has landed between the sections.
 *
 * @returns {string|null} null if everything stands in its place
 */
export const textWithOverviewAbove = (doc) => listWithOverviewAbove(doc)?.flatMap(({ node }) => listLines(node)).join('\n\n') ?? null

/** Position of the cursor in front of the first word below title and date, also if that stands in a list */
export function findBeginning(doc) {
    const line = listBlocks(doc).find(({ node }) => node.type.name === 'horizontalRule')
    let beginning = null
    doc.descendants((node, pos) => {
        if (node.isTextblock && beginning === null && pos > (line?.pos ?? -1)) beginning = pos + 1
        return beginning === null
    })
    return beginning ?? 1
}

/** Replace text inside one block, keeping its formatting. False if the text is not there. */
function replaceInBlock(tr, { node, pos }, search, replacement) {
    let from = -1
    node.descendants((child, offset) => {
        const index = child.isText && from < 0 ? child.text.indexOf(search) : -1
        if (index >= 0) from = pos + 1 + offset + index
    })
    if (from < 0) return false
    tr.insertText(replacement, from, from + search.length)
    return true
}

/**
 * Undo must take back the user's own edits, not the transcript. Text keeps its
 * history in Yjs, which records every change made through the editor binding.
 * The usual `addToHistory: false` gets lost there when another plugin appends
 * its own transaction, so the undo manager looks away while we write.
 */
export function withoutUndo(editor, change) {
    const { state } = editor
    const undoPlugin = state.plugins?.find(plugin => plugin.key.startsWith('y-undo'))
    const origins = undoPlugin?.getState(state)?.undoManager?.trackedOrigins
    const tracked = [...(origins ?? [])]
    origins?.clear()
    try {
        change()
    } finally {
        tracked.forEach(origin => origins.add(origin))
    }
}

export function dispatch(editor, tr) {
    withoutUndo(editor, () => editor.view.dispatch(tr.setMeta('addToHistory', false)))
}

/** Bold and italic; their names differ between versions of Text */
export function markMaker(schema) {
    const mark = (...names) => names.filter(name => schema.marks[name]).slice(0, 1).map(name => schema.marks[name].create())
    return { strong: () => mark('strong', 'bold'), em: () => mark('em', 'italic') }
}

/** The line below the title, as written by useTextEditor and writeEnd(): "Scribe - 24.12.2026, 08:30:37 – 09:15:02" */
const PREFIX = 'Scribe - '
/** … with whatever digits and separators the language of the browser has */
const MOMENT = /^([^–]*\p{Nd}{1,2}[:.]\p{Nd}{2}[^–]*?)(?: – .*)?$/u

/**
 * Add the time of day when the recording ended to the line below the title.
 * Nothing happens if the user changed that line.
 *
 * @param {string|null} started as it stands there; null for a transcript that went on, which may have an end already
 * @param {string|((written: string) => string)} ended a function gets what stands there
 */
export function writeEnd(editor, started, ended) {
    const { tr, doc } = editor.state
    const line = listBlocks(doc).slice(0, 3).find(({ text }) => text.trim().startsWith(PREFIX))
    const written = line && splitRemark(line.text.trim().slice(PREFIX.length))[0]
    const start = started === null ? written?.match(MOMENT)?.[1] : started
    if (!start || (started !== null && written !== started)) return
    if (replaceInBlock(tr, line, written, `${start} – ${typeof ended === 'function' ? ended(written) : ended}`)) dispatch(editor, tr)
}

/** Whether a section still stands there as it was written, see findSectionEnd() */
export const hasSection = (editor, section, hasHeading) => findSectionEnd(listOwnBlocks(editor.state.doc), {
    range: hasHeading ? timeRange(section) : null,
    writtenText: section.text,
}) !== null

/**
 * Headings below the last section: nobody has said anything there yet.
 *
 * @param {object|undefined} section the last one as written, undefined if there is none so far
 */
export function listOpenTopics({ state: { doc } }, section) {
    const blocks = listBlocks(doc)
    // A transcript that goes on has sections nobody here has heard
    let end = blocks.findLast(({ text }) => parseHeading(text)) ?? blocks.findLast(isTranscriptTitle)
    if (section) {
        const own = listOwnBlocks(doc)
        end = own[findSectionEnd(own, { range: timeRange(section), writtenText: section.text })?.body]
        if (!end) return []
    }
    // Their headings are the names of kinds
    const late = listLateParts(doc).flat().map(({ pos }) => pos)
    return blocks.filter(block => block.pos > (end?.pos ?? -1) && isDivider(block) && !late.includes(block.pos))
}

/**
 * @param {string|{name: string, userId: string|null}|null} heading name shown above the section, or a person, null for text only
 * @param {number|null} at position of the topic it has to stand above, null for the end
 */
export function appendSection(editor, section, heading, at = null) {
    const { schema, tr, doc } = editor.state
    const { strong, em } = markMaker(schema)
    const nodes = [schema.nodes.paragraph.create(null, schema.text(section.text))]
    if (heading !== null) {
        nodes.unshift(schema.nodes.paragraph.create(null, [
            typeof heading === 'string' ? schema.text(heading, strong()) : nameNode(schema, heading),
            schema.text(' '),
            schema.text(timeRange(section), em()),
        ]))
    }
    dispatch(editor, tr.insert(at ?? endOf(doc), nodes))
}

/** Text keeps an empty line at the end of the document */
function endOf(doc) {
    const last = doc.lastChild
    return doc.content.size - (last?.type.name === 'paragraph' && last.content.size === 0 ? last.nodeSize : 0)
}

/**
 * A topic begins. What is above and below stays as it is.
 *
 * @param {Array<object>} after what was said since then, as written: the heading comes above the first one that still stands there
 */
export function writeTopic(editor, title, after) {
    const { schema, tr, doc } = editor.state
    const own = listOwnBlocks(doc)
    const next = after.map(section => own.find(({ isTextblock, text }) => isTextblock && text.includes(timeRange(section)))).find(Boolean)
    dispatch(editor, tr.insert(next?.pos ?? endOf(doc), [schema.nodes.heading.create({ level: 4 }, schema.text(title))]))
}

export const hasTopic = (editor, title) => listBlocks(editor.state.doc).some(block => isDivider(block) && block.text === title)

/** @returns {boolean} false if somebody has changed or removed it. The sections stay divided. */
export function takeTopicBack(editor, title) {
    const heading = listBlocks(editor.state.doc).findLast(block => isDivider(block) && block.text === title)
    if (heading) dispatch(editor, editor.state.tr.delete(heading.pos, heading.pos + heading.node.nodeSize))
    return heading !== undefined
}

/**
 * Add text to a section that is already in the document.
 *
 * @param {Object} written the section as last written
 * @param {Object} section the section with the new text and end time
 * @param {string} addition
 * @param {boolean} hasHeading
 * @returns {boolean} false if the user removed the section
 */
export function continueSection(editor, written, section, addition, hasHeading) {
    const { schema, tr, doc, selection } = editor.state
    const blocks = listOwnBlocks(doc)
    const found = findSectionEnd(blocks, {
        range: hasHeading ? timeRange(written) : null,
        writtenText: written.text,
    })
    if (!found) return false

    const { node, pos } = blocks[found.body]
    const end = pos + 1 + node.content.size
    const { text } = readSpoken(node)
    const added = joinText(text, addition).slice(text.length)
    if (added) tr.insert(end, schema.text(added))
    if (selection.empty && selection.head === end) {
        // Someone is typing at the end: keep the cursor in front of the new text
        tr.setSelection(selection.constructor.near(tr.doc.resolve(end), -1))
    }
    if (hasHeading) replaceInBlock(tr, blocks[found.heading], timeRange(written), timeRange(section))
    dispatch(editor, tr)
    return true
}

/** Sections of one person closer together than this belong together, see groupSections() */
const SECTION_GAP_SECONDS = 5

/** Accounts are recognized by their ID, everyone else by the name */
export const personKey = ({ name, userId = null }) => userId === null ? `name:${name}` : `user:${userId}`

function findMention(node) {
    let mention = null
    node.descendants((child) => { if (child.type?.name === 'mention') mention ??= child })
    return mention
}

function listHeadings(doc) {
    return listOwnBlocks(doc).flatMap((block, index) => {
        const heading = block.isTextblock ? parseHeading(block.text) : null
        if (!heading) return []
        const userId = findMention(block.node)?.attrs.id ?? null
        return [{ ...heading, userId, key: personKey({ name: heading.name, userId }), block, index }]
    })
}

/**
 * Who said what, as it is in the document now.
 *
 * @returns {Array<{name: string, userId: string|null, key: string, start: number, end: number, text: string, pos: number}>}
 */
export function listSections(editor) {
    const blocks = listOwnBlocks(editor.state.doc)
    const headings = listHeadings(editor.state.doc)
    return headings.map(({ name, userId, key, start, end, block, index }, i) => ({
        name,
        userId,
        key,
        start,
        end,
        text: blocks.slice(index + 1, headings[i + 1]?.index).map(({ text }) => text.trim()).filter(Boolean).join(' '),
        pos: block.pos,
    }))
}

/** Index of the section with the cursor, -1 above the first one */
export function currentSection(editor) {
    const { from } = editor.state.selection
    return listSections(editor).findLastIndex(({ pos }) => pos < from)
}

/**
 * Nextcloud Text shows a mention with the avatar and stores it in the file.
 * Only choosing it from the list in Text notifies the person, this does not.
 */
function nameNode(schema, { name, userId = null }) {
    if (userId !== null && schema.nodes.mention && !/[[\]\\]/.test(name)) {
        return schema.nodes.mention.create({ id: userId, label: name })
    }
    const bold = ['strong', 'bold'].find(mark => schema.marks[mark])
    return schema.text(userId === null ? name : `@${name}`, bold ? [schema.marks[bold].create()] : [])
}

/** While a recording goes on, the last section grows. Its beginning stays, so that it is found again. */
const findSection = (headings, { start, end }) => headings.find(heading => heading.start === start && heading.end === end)
    ?? headings.find(heading => heading.start === start)

/** Replace everything in front of the times. False if the times are formatted in an unusual way. */
function replaceName(tr, schema, { node, pos }, person) {
    let end = -1
    node.descendants((child, offset) => {
        const index = child.isText ? child.text.search(TIME_RANGE) : -1
        if (index >= 0) end = offset + index
    })
    if (end < 0) return false
    tr.replaceWith(pos + 1, pos + 1 + end, [nameNode(schema, person), schema.text(' ')])
    return true
}

/**
 * Sections of the same person become one where one directly follows the other, but none that is too long to read, see cutLong().
 * One heading after the other, each in a step of its own: together with other changes, Text 8 writes the paragraph before it anew, and
 * what somebody else is typing there would be lost.
 */
function joinSections(editor, wanted, borders) {
    const listAll = () => listHeadings(editor.state.doc)
    const isDivided = (from, to) => listBlocks(editor.state.doc).some(block => block.pos > from && block.pos < to && isTopic(block))
    for (let i = 1, all = listAll(); i < all.length;) {
        const [previous, next] = [all[i - 1], all[i]]
        const textOf = (heading, behind) => listOwnBlocks(editor.state.doc).slice(heading.index + 1, behind?.index).map(({ text }) => text.trim()).filter(Boolean).join(' ')
        const belongsTogether = previous.key === wanted && next.key === wanted
            && next.start - previous.end < SECTION_GAP_SECONDS
            && !borders.includes(next.start)
            && !isDivided(previous.block.pos, next.block.pos)
            && !areTooLong(textOf(previous, next), textOf(next, all[i + 1]))
        if (!belongsTogether) {
            i++
            continue
        }
        editor.view.dispatch(editor.state.tr.delete(next.block.pos, next.block.pos + next.block.node.nodeSize))
        const range = (end) => timeRange({ startTime: previous.start, endTime: end })
        if (next.end > previous.end) {
            const { tr } = editor.state
            replaceInBlock(tr, previous.block, range(previous.end), range(next.end))
            editor.view.dispatch(tr)
        }
        all = listAll()
    }
}

/**
 * Say who a voice is. If that person is already in the transcript, both become
 * one; their sections are joined where one directly follows the other. A single
 * section stays as it is: the next one may have a wrong name as well, and would
 * be changed together with it. The user can undo it.
 *
 * @param {string} key person as in listSections()
 * @param {{name: string, userId: string|null}} person
 * @param {{start: number, end: number}|null} only this section of theirs, everything else they have said stays with them
 * @param {(tr: object, schema: object, from: string, to: string) => void} follow what else has their name, see renameInNotes()
 * @param {(editor: object, before: object, person: object, options: object) => void} pass … and their account, see passTasks()
 * @param {number[]} borders where a section was ended because of its length, in seconds. They stay: one of them may still be growing.
 * @param {boolean} isOver nothing more is being written, see mentionNamed()
 * @param {boolean} isShared somebody else who takes part has the same name, maybe without having said anything
 */
export function assignPerson(editor, key, person, only = null, follow = () => {}, borders = [], isOver = false, pass = () => {}, isShared = false) {
    const { tr, schema } = editor.state
    const headings = listHeadings(tr.doc)
    const theirs = headings.filter(heading => heading.key === key)
    for (const heading of only ? [findSection(theirs, only)] : theirs) {
        // Read the document again: earlier replacements move the following blocks
        if (heading) replaceName(tr, schema, listHeadings(tr.doc)[headings.indexOf(heading)].block, person)
    }
    if (!tr.docChanged) return
    if (!only) {
        const [{ name }] = theirs
        // Two people may have the same name, then nobody knows whose it is
        if (name !== person.name && !headings.some(heading => heading.name === name && heading.key !== key)) follow(tr, schema, name, person.name)
    }
    changeAlone(editor, () => {
        const isBusy = findOthers(editor)
        editor.view.dispatch(tr)
        if (!only) {
            joinSections(editor, personKey(person), borders)
            // Two people may have the same name. Then nobody knows whose tasks they are, unless they have the account.
            const isTheOnlyOne = !isShared && !headings.some(heading => heading.name === person.name && ![key, personKey(person)].includes(heading.key))
            pass(editor, theirs[0], person, { takesName: isTheOnlyOne })
        }
        if (isOver) mentionNamed(editor, headings, person, isBusy)
    })
}

/** Where a new sentence begins in a text, except for the first one */
function listSentenceStarts(text) {
    const words = [...text.matchAll(/\S+/g)]
    return words.filter((word, i) => i && endsSentence(words[i - 1][0])).map(({ index }) => index)
}

/**
 * Places at which a section can be cut in two: where a sentence or a paragraph begins, and in front of the word with
 * the cursor. Not at the beginning of the section.
 */
function findCuts(editor, section) {
    const { doc, selection: { from } } = editor.state
    const headings = listHeadings(doc)
    const heading = findSection(headings, section)
    if (!heading) return []
    const i = headings.indexOf(heading)
    const spoken = listOwnBlocks(doc).slice(heading.index + 1, headings[i + 1]?.index).filter(({ isTextblock }) => isTextblock)
    const total = spoken.reduce((sum, { text }) => sum + text.length, 0)
    let before = 0
    return spoken.flatMap((block, i) => {
        const { text, pos, node } = block
        const { places } = readSpoken(node)
        const starts = [0, ...listSentenceStarts(text)]
        const cursor = from <= pos ? -1 : places.findIndex(place => place >= from - pos - 1)
        let atCursor = -1
        if (cursor >= 0) {
            // Nobody has to hit the first letter. Not everything has full stops, then the word counts.
            const word = text.slice(0, cursor).search(/\S*$/)
            const sentence = starts.findLast(at => at <= cursor)
            atCursor = cursor === word || (!sentence && !before) ? word : sentence
            if (!starts.includes(atCursor)) starts.push(atCursor)
        }
        const cuts = starts.sort((a, b) => a - b).map(at => ({
            heading,
            block,
            at,
            places,
            share: (before + at) / total,
            rest: [text.slice(at), ...spoken.slice(i + 1).map(({ text }) => text)].join(' ').trim(),
            isAtCursor: at === atCursor,
        }))
        before += text.length
        return cuts.filter(({ share, at }) => share && text.slice(at).trim())
    })
}

/**
 * From which places on somebody else can have said the rest of a section.
 *
 * @param {{start: number, end: number}} section
 * @returns {Array<{rest: string, isAtCursor: boolean, from: number}>} from: when that was said, only a guess, as in splitSection()
 */
export const listCuts = (editor, section) => findCuts(editor, section).map(({ rest, isAtCursor, share, heading: { start, end } }) => ({ rest, isAtCursor, from: Math.round(start + (end - start) * share) }))

/**
 * The end of a section was said by somebody else: two voices were taken for one. The user can undo it.
 *
 * @param {{name: string, userId: string|null}} person
 * @param {{start: number, end: number, rest: string}} part the section, and what stood behind the cut, see listCuts()
 */
export function splitSection(editor, person, part) {
    const cuts = findCuts(editor, part)
    const cut = cuts.find(({ rest }) => rest === part.rest) ?? cuts.find(({ rest }) => rest.startsWith(part.rest))
    if (!cut) return
    const { heading, block, at, places, share } = cut
    const { start, end } = heading
    const { tr, schema } = editor.state
    // Nobody knows the exact moment
    const middle = Math.round(start + (end - start) * share)
    const own = schema.nodes.paragraph.create(null, [nameNode(schema, person), schema.text(' '), schema.text(timeRange({ startTime: middle, endTime: end }), markMaker(schema).em())])
    if (at) {
        const kept = block.text.slice(0, at).trimEnd().length
        const behind = block.pos + block.node.nodeSize
        tr.insert(behind, [own, block.node.cut(places[at])])
        tr.delete(block.pos + 1 + places[kept], behind - 1)
    } else tr.insert(block.pos, own)
    replaceInBlock(tr, heading.block, timeRange({ startTime: start, endTime: end }), timeRange({ startTime: start, endTime: middle }))
    editor.view.dispatch(tr)
}

/**
 * Turn "@Name", as written during a recording, into mentions with an avatar.
 *
 * @param {Array<{name: string, userId: string}>} accounts
 * @param {(section: object) => string|null} whose which account has said it. Only asked if two have the same name.
 */
export function linkAccounts(editor, accounts, whose = () => null) {
    const { tr, schema } = editor.state
    const sections = listSections(editor)
    listHeadings(tr.doc).forEach(({ block, name, userId }, i) => {
        const wanted = userId === null && block.text.startsWith('@') ? [...new Map(accounts.filter(person => person.name === name).map(person => [person.userId, person])).values()] : []
        // Two people have this name, and a wrong picture is a wrong person
        const own = wanted.length > 1 ? whose(sections[i]) : null
        const account = wanted.length > 1 ? wanted.find(person => person.userId === own) : wanted[0]
        if (account) replaceName(tr, schema, listHeadings(tr.doc)[i].block, account)
    })
    if (tr.docChanged) dispatch(editor, tr)
}

/** Whether somebody with an account stands above this section. During the recording that is only an "@" in front of the name. */
export const isAccount = (editor, { pos }) => listHeadings(editor.state.doc).some(({ block, userId }) => block.pos === pos && (userId !== null || block.text.startsWith('@')))

/** Mentions in the middle of what was said. The overview has its own, and they are no edit. @returns {Array<{speaker: string|null, block: object, mention: object, at: number}>} */
function listSaidMentions(doc) {
    const headings = new Map(listHeadings(doc).map(({ index, name }) => [index, name]))
    const found = []
    let speaker = null
    listOwnBlocks(doc).forEach((block, index) => {
        if (headings.has(index)) speaker = headings.get(index)
        // Without a section, a list may be the overview: whoever has a task there is not mentioned in what was said
        else if (speaker !== null || (!headings.size && block.isTextblock)) found.push(...findMentions(block.node).map(({ node: mention, at }) => ({ speaker, block, mention, at })))
    })
    return found
}

/**
 * Everybody with an account in the document, one after the other: above a section, in what was said, and in the overview.
 *
 * @returns {Array<{pos: number, userId: string, name: string, isHeading: boolean, isSaid: boolean}>} isSaid: in the middle of it
 */
export function listAccounts(doc) {
    const headings = new Set(listHeadings(doc).map(({ block }) => block.pos))
    const said = new Set(listSaidMentions(doc).map(({ block, at }) => block.pos + 1 + at))
    const found = []
    doc.descendants((node, pos, parent, index) => {
        if (isMention(node)) found.push({ pos, userId: node.attrs.id, name: node.attrs.label, isHeading: headings.has(pos - 1), isSaid: said.has(pos) })
    })
    return found
}

/** Somebody else was meant, or nobody: only the word is left. Undo brings it back. */
export function forgetMention(editor, pos) {
    changeAlone(editor, () => changeSpoken(editor, ({ pos: paragraph, text, places, mentions }) => mentions.filter(({ at }) => paragraph + 1 + at === pos).map(({ at }) => {
        const [from, to] = [places.indexOf(at), places.lastIndexOf(at) + 1]
        return { from, to, word: text.slice(from, to) }
    })))
}

/** @returns {number} how many there are */
export const countMentions = (doc) => listSaidMentions(doc).length

/**
 * Whoever is spoken to by name becomes a mention, with the name as it was said: the first time in each section. Only people with
 * an account, and nobody whose name two people have. Whatever somebody has mentioned with "@" stays as it is.
 *
 * @param {Array<{name: string, userId: string|null}>} people everybody who takes part, see spokenTo.js
 * @param {{userId?: string|null, from?: number, isBusy?: Function}} only this account, only sections from this second on, and
 *   not where others are writing, see findOthers()
 * @returns {Array<{from: number, to: number, node: object, instead: object|null}>} the places, in their order. instead: a mention
 *   that stands there already
 */
function findSpokenPlaces(doc, schema, people, { userId = null, from = 0, isBusy = () => false } = {}) {
    if (!schema.nodes.mention) return []
    const blocks = listOwnBlocks(doc)
    const headings = listHeadings(doc)
    const everybody = [...new Map(people.map(person => [personKey(person), person])).values()]
    const names = [...new Set(everybody.map(({ name }) => name))]
    const accountOf = (name) => {
        const [person, ...others] = everybody.filter(other => other.name === name)
        return others.length || (userId !== null && person.userId !== userId) ? null : person.userId ?? null
    }
    return headings.flatMap(({ name, start, index }, i) => {
        if (start < from) return []
        const paragraphs = blocks.slice(index + 1, headings[i + 1]?.index).filter(({ isTextblock }) => isTextblock).map(({ node, pos }) => ({ pos, node, ...readSpoken(node) }))
        const known = paragraphs.flatMap(({ node }) => listMentions(node).map(({ attrs }) => attrs.id))
        return listMentioned(paragraphs.map(({ text }) => text), name, names).flatMap((found, n) => found.flatMap(({ index, length, person }) => {
            const { pos, node, text, places } = paragraphs[n]
            const instead = findMentions(node).find(({ at }) => at >= places[index] && at <= places[index + length - 1])?.node ?? null
            const [id, label] = [accountOf(person), text.slice(index, index + length)]
            // Nobody can read a mention with such letters any more
            if (id === null || known.includes(id) || isBusy(node) || /[[\]\\]/.test(label)) return []
            return [{ paragraph: pos, text, at: index, length, from: pos + 1 + places[index], to: pos + 2 + places[index + length - 1], node: schema.nodes.mention.create({ id, label }), instead }]
        }))
    })
}

/** Letters of a mention only go together. @returns {Array<{from: number, to: number, word: string}>} what takes the place of what */
function widen({ text, places, mentions }, changes) {
    const spans = mentions.map(({ at }) => [places.indexOf(at), places.lastIndexOf(at) + 1])
    const wide = []
    for (const { from, to, word } of changes) {
        const touched = spans.filter(([start, end]) => start < to && end > from)
        const [start, end] = [Math.min(from, ...touched.map(([start]) => start)), Math.max(to, ...touched.map(([, end]) => end))]
        const last = wide.at(-1)
        if (last?.to > start) {
            // Twice in the same mention
            last.word = `${last.word.slice(0, last.word.length - (last.to - from))}${word}${text.slice(to, end)}`
            last.to = Math.max(last.to, end)
        } else wide.push({ from: start, to: end, word: `${text.slice(start, from)}${word}${text.slice(to, end)}` })
    }
    return wide
}

/**
 * Change what was said. A mention that is touched becomes plain text: whoever is called something else is somebody else.
 *
 * @param {(paragraph: object) => Array<{from: number, to: number, word: string}>} listChanges for one of listSpoken()
 */
function changeSpoken(editor, listChanges) {
    const jobs = listSpoken(editor.state.doc).map((paragraph, i) => ({ i, paragraph, changes: widen(paragraph, listChanges(paragraph)) })).filter(({ changes }) => changes.length)
    const write = (list) => {
        const { tr } = editor.state
        // From the end, so that the other positions stay right
        for (const { paragraph: { pos, places }, changes } of list.toReversed()) {
            for (const { from, to, word } of changes.toReversed()) tr.insertText(word, pos + 1 + places[from], pos + 2 + places[to - 1])
        }
        if (list.length) editor.view.dispatch(tr)
    }
    // Where a mention goes, the editor loses what somebody else types beside it, see sharedText.js
    const isRisky = ({ paragraph: { places, mentions }, changes }) => !isAlone(editor) && mentions.some(({ at }) => changes.some(({ from, to }) => at >= places[from] && at <= places[to - 1]))
    write(jobs.filter(job => !isRisky(job)))
    for (const { i, changes } of jobs.filter(isRisky)) {
        const paragraph = listSpoken(editor.state.doc)[i]
        if (!changeShared(editor, [{ ...paragraph, changes }])) write([{ paragraph, changes }])
    }
}

/** What somebody can take back with a single step, and nothing else with it. Text puts changes of the same moment together. */
export function changeAlone(editor, change) {
    const undo = editor.state.plugins?.find(plugin => plugin.key.startsWith('y-undo'))?.getState(editor.state)?.undoManager
    undo?.stopCapturing?.()
    // It joins what is less than half a second apart, and a slow computer needs longer to draw all the avatars
    const timeout = undo?.captureTimeout
    if (undo) undo.captureTimeout = Infinity
    try {
        change()
    } finally {
        if (undo) undo.captureTimeout = timeout
        undo?.stopCapturing?.()
    }
}

/** In the shared document, so that nothing is lost of what others are typing there, see sharedText.js */
function writeMentions(editor, wanted) {
    const lines = [...new Set(wanted.map(({ paragraph }) => paragraph))].map((pos) => {
        const own = wanted.filter(({ paragraph }) => paragraph === pos)
        return { pos, text: own[0].text, changes: own.map(({ at, length, node }) => ({ from: at, to: at + length, mention: node })) }
    })
    if (changeShared(editor, lines)) return
    // Without one: first the names go, then the mentions come, from the end of each paragraph
    const { tr } = editor.state
    for (const { from, to } of wanted.toReversed()) tr.delete(from, to)
    editor.view.dispatch(tr)
    let gone = 0
    const left = wanted.map(({ paragraph, from, to, node }) => {
        const place = { paragraph, at: from - gone, node }
        gone += to - from
        return place
    })
    while (left.length) {
        const lasts = left.filter(({ paragraph }, i) => left[i + 1]?.paragraph !== paragraph)
        const { tr } = editor.state
        for (const { at, node } of lasts.toReversed()) tr.insert(at, node)
        editor.view.dispatch(tr)
        for (const last of lasts) left.splice(left.indexOf(last), 1)
        // What stands behind them has moved
        for (const place of left) place.at += lasts.filter(({ at }) => at < place.at).length
    }
}

/**
 * Once, when nothing more is being written. So whoever takes a mention away does not get it again.
 *
 * @param {Array<{name: string, userId: string|null}>} people see findSpokenPlaces()
 * @param {number} from only sections from this second on: a call may go on in a document that has its mentions already
 * @returns {number} how many there are now that nobody has typed
 */
export function mentionPeople(editor, people, from = 0) {
    const { schema, doc } = editor.state
    const wanted = findSpokenPlaces(doc, schema, people, { from, isBusy: findOthers(editor) }).filter(({ instead }) => !instead)
    if (!wanted.length) return 0
    changeAlone(editor, () => writeMentions(editor, wanted))
    return countMentions(editor.state.doc) - countMentions(doc)
}

/**
 * A voice has got its name after the end, as a part of the same change. Whoever is new in the transcript is mentioned where they
 * are spoken to. Whoever is not in it any more was a mistake, and so were the mentions: theirs have the name as it was said,
 * those people have made themselves the whole one.
 *
 * @param {Array} before the headings until then
 */
function mentionNamed(editor, before, person, isBusy) {
    const { userId } = person
    const { tr, schema } = editor.state
    const now = listHeadings(tr.doc)
    const isIn = (headings, id) => headings.some(heading => heading.userId === id)
    const gone = before.filter(heading => heading.userId !== null && !isIn(now, heading.userId))
    // They may have said nothing, and are not in the headings
    const silent = listSaidMentions(tr.doc).filter(({ mention: { attrs } }) => !isIn([...now, ...before], attrs.id)).map(({ mention: { attrs } }) => ({ name: attrs.label, userId: attrs.id }))
    const people = [...now, ...silent]
    const isKnown = isIn(before, userId) || listSaidMentions(tr.doc).some(({ mention }) => mention.attrs.id === userId)
    const wanted = userId === null || !isIn(now, userId) || isKnown ? [] : findSpokenPlaces(tr.doc, schema, people, { userId, isBusy })
    const isWrong = ({ mention: { attrs }, block, at, speaker }) => gone.some(other => other.userId === attrs.id && other.name !== attrs.label)
        || !isStillMeant({ attrs, block, at, speaker }, person, now)
    const listWrong = (doc) => new Set(listSaidMentions(doc).filter(isWrong).map(({ mention }) => mention))
    const wrong = listWrong(tr.doc)
    // One mention for another: the text beside it stays the same one
    for (const { from, to, node, instead } of wanted) if (instead && wrong.has(instead)) tr.replaceWith(from, to, node)
    if (tr.docChanged) editor.view.dispatch(tr)
    const left = wanted.length ? findSpokenPlaces(editor.state.doc, schema, people, { userId, isBusy }).filter(({ instead }) => !instead) : []
    if (left.length) writeMentions(editor, left)
    const rest = listWrong(editor.state.doc)
    if (rest.size) changeSpoken(editor, ({ text, places, mentions }) => mentions.filter(({ node }) => rest.has(node)).map(({ at }) => {
        const [from, to] = [places.indexOf(at), places.lastIndexOf(at) + 1]
        return { from, to, word: text.slice(from, to) }
    }))
}

/**
 * Somebody with the same first name may have got theirs, or whoever says "Danke, Anna" turns out to be Anna: then the mention of
 * before was a guess that nobody would make now. Only where the new name can be meant, everything else stays as it is.
 */
function isStillMeant({ attrs: { id, label }, block, at, speaker }, person, headings) {
    const known = headings.find(({ userId }) => userId === id)?.name
    // People mention others with the whole name
    if (label === known) return true
    const own = known ?? label
    const [called, name] = [label, person.name].map(text => text.toLowerCase())
    if (called !== name && !name.match(/[\p{L}\p{N}'’-]+/gu)?.includes(called)) return true
    const { text, places } = readSpoken(block.node)
    const others = headings.filter(({ userId }) => userId !== id)
    if (others.some(({ name }) => name === own)) return false
    return findSpokenTo(text, speaker, [...new Set([own, ...others.map(({ name }) => name)])]).some(found => places[found.index] === at && found.person === own)
}

/**
 * Show a new name above sections. Headings the user reworded stay as they are.
 *
 * @param {Array<{section: Object, from: string, to: string, isTheirs?: Function}>} changes isTheirs: if somebody else has the
 *   same name, and may have spoken in the same second
 */
export function renameSections(editor, changes) {
    const { tr } = editor.state
    for (const { section: { startTime, endTime }, from, to, isTheirs = null } of changes) {
        // Somebody may have given the end of it to another person: then it is shorter now
        const isPart = ({ start, end, block }) => start >= Math.floor(startTime) && end <= Math.floor(endTime) && block.text.startsWith(`${from} (`)
        const sections = isTheirs && listSections({ state: { doc: tr.doc } })
        for (const i of listHeadings(tr.doc).flatMap((heading, i) => isPart(heading) && (!isTheirs || isTheirs(sections[i])) ? [i] : [])) {
            // Read the changed document: earlier replacements move the following blocks
            replaceInBlock(tr, listHeadings(tr.doc)[i].block, from, to)
        }
    }
    if (tr.docChanged) dispatch(editor, tr)
}

/** Text in which every position counts as in the document; mentions take one */
export function readPositions(node) {
    let text = ''
    node.descendants((child) => { text += child.isText ? child.text : '\ufffc' })
    return text
}

/** @returns {Array<{at: number, node: object}>} with their places in the node */
function findMentions(node) {
    const mentions = []
    node.descendants((child, at) => { if (isMention(child)) mentions.push({ at, node: child }) })
    return mentions
}
const listMentions = (node) => findMentions(node).map(({ node }) => node)

/**
 * Paragraphs with spoken text and notes, without title, date and names
 *
 * @returns {Array<{pos: number, text: string, places: number[], mentions: Array}>} see readSpoken() and findMentions()
 */
export function listSpoken(doc) {
    const spoken = []
    doc.descendants((node, pos) => {
        if (!node.isTextblock) return true
        const text = readText(node)
        if (pos > 0 && !text.startsWith('Scribe - ') && !parseHeading(text)) spoken.push({ pos, ...readSpoken(node), mentions: findMentions(node) })
        return false
    })
    return spoken
}

/** What is selected in the spoken text, or the word at the cursor */
export function selectedWord(editor) {
    const { doc, selection: { from, to } } = editor.state
    const block = listSpoken(doc).find(({ pos, places }) => from > pos && to <= pos + 1 + places.at(-1))
    if (!block) return ''
    const [start, end] = [from, to].map(place => block.places.findIndex(at => at >= place - block.pos - 1))
    const text = from === to ? wordAt(block.text, start) : block.text.slice(start, end)
    return text.trim().replace(/^[.,;:!?„“"»«()]+|[.,;:!?„“"»«()]+$/g, '')
}

/** The headings of Scribe itself. A dictation may have the same ones, and there somebody has said them. */
function listTitles(doc) {
    const blocks = listBlocks(doc)
    if (!blocks.some(({ text }) => parseHeading(text))) return []
    return blocks.filter(({ node, text }) => node.type.name === 'heading' && ['overview', 'transcript', ...KINDS].some(id => isHeadingOf(id, text))).map(({ pos }) => pos)
}

const findInSpoken = (doc, wrong, right, titles = listTitles(doc)) => listSpoken(doc).filter(({ pos }) => !titles.includes(pos)).flatMap(({ pos, text, places }) => findWord(text, wrong, right)
    .map(({ from, to }) => ({ from: pos + 1 + places[from], to: pos + 2 + places[to - 1] })))

export const countWord = (editor, wrong, right) => findInSpoken(editor.state.doc, wrong, right).length

/** Replace a word everywhere in the spoken text. The user can undo it in one step. */
export function replaceWord(editor, wrong, right) {
    const titles = listTitles(editor.state.doc)
    changeAlone(editor, () => changeSpoken(editor, ({ pos, text }) => titles.includes(pos) ? [] : findWord(text, wrong, right).map(place => ({ ...place, word: right }))))
}
