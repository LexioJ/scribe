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
import { findWord, wordAt } from './words.js'

const TIME_RANGE = /\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)/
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

/** ProseMirror leaves mentions of accounts out of textContent */
export function readText(node) {
    if (!node.isTextblock) return node.textContent
    let text = ''
    node.descendants((child) => {
        if (child.isText) text += child.text
        else if (child.type?.name === 'mention') text += `@${child.attrs.label}`
    })
    return text
}

export function listBlocks(doc) {
    const blocks = []
    doc.forEach((node, pos) => blocks.push({ node, pos, text: readText(node), isTextblock: node.isTextblock }))
    return blocks
}

const findLate = (blocks) => findLateParts(blocks, text => parseHeading(text) !== null)

/** Parts of the overview that have landed between the sections, see lateOverview.js: a list of blocks for each */
export function listLateParts(doc) {
    const blocks = listBlocks(doc)
    return findLate(blocks).map(({ from, to }) => blocks.slice(from, to))
}

/** A heading somebody has put into the transcript, for example to divide it by the items of an agenda. H1 and H2 have their own meaning. */
export const isTopic = ({ node }) => node.type.name === 'heading' && node.attrs.level > 2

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
export function listLines(node) {
    if (!node.isTextblock) {
        const lines = []
        node.forEach(child => lines.push(...listLines(child)))
        return lines
    }
    let line = ''
    node.descendants((child) => {
        if (child.isText) line += child.text
        else if (child.type.name === 'mention') line += `@${child.attrs.label}`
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

/** @param {string|{name: string, userId: string|null}|null} heading name shown above the section, or a person, null for text only */
export function appendSection(editor, section, heading) {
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
    // Text keeps an empty line at the end of the document
    const last = doc.lastChild
    const hasEmptyEnd = last?.type.name === 'paragraph' && last.content.size === 0
    dispatch(editor, tr.insert(doc.content.size - (hasEmptyEnd ? last.nodeSize : 0), nodes))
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
    const text = node.textContent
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

/** Sections of the same person become one where one directly follows the other, but none that is too long to read, see cutLong() */
function joinSections(tr, wanted, borders) {
    const isDivided = (from, to) => listBlocks(tr.doc).some(block => block.pos > from && block.pos < to && isTopic(block))
    for (let i = 1, all = listHeadings(tr.doc); i < all.length;) {
        const [previous, next] = [all[i - 1], all[i]]
        const textOf = (heading, behind) => listOwnBlocks(tr.doc).slice(heading.index + 1, behind?.index).map(({ text }) => text.trim()).filter(Boolean).join(' ')
        const belongsTogether = previous.key === wanted && next.key === wanted
            && next.start - previous.end < SECTION_GAP_SECONDS
            && !borders.includes(next.start)
            && !isDivided(previous.block.pos, next.block.pos)
            && !areTooLong(textOf(previous, next), textOf(next, all[i + 1]))
        if (!belongsTogether) {
            i++
            continue
        }
        tr.delete(next.block.pos, next.block.pos + next.block.node.nodeSize)
        const range = (end) => timeRange({ startTime: previous.start, endTime: end })
        replaceInBlock(tr, previous.block, range(previous.end), range(Math.max(previous.end, next.end)))
        all = listHeadings(tr.doc)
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
 * @param {number[]} borders where a section was ended because of its length, in seconds. They stay: one of them may still be growing.
 */
export function assignPerson(editor, key, person, only = null, follow = () => {}, borders = []) {
    const { tr, schema } = editor.state
    const headings = listHeadings(tr.doc)
    const theirs = headings.filter(heading => heading.key === key)
    for (const heading of only ? [findSection(theirs, only)] : theirs) {
        // Read the document again: earlier replacements move the following blocks
        if (heading) replaceName(tr, schema, listHeadings(tr.doc)[headings.indexOf(heading)].block, person)
    }
    if (!tr.docChanged) return
    if (!only) {
        joinSections(tr, personKey(person), borders)
        const [{ name }] = theirs
        // Two people may have the same name, then nobody knows whose it is
        if (name !== person.name && !headings.some(heading => heading.name === name && heading.key !== key)) follow(tr, schema, name, person.name)
    }
    editor.view.dispatch(tr)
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
        // With a mention in it, places in the text are others than in the document
        const isPlain = text.length === node.content.size
        const starts = [0, ...(isPlain ? listSentenceStarts(text) : [])]
        const cursor = from - pos - 1
        let atCursor = -1
        if (isPlain && cursor >= 0 && cursor <= text.length) {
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
 * @returns {Array<{rest: string, isAtCursor: boolean}>}
 */
export const listCuts = (editor, section) => findCuts(editor, section).map(({ rest, isAtCursor }) => ({ rest, isAtCursor }))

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
    const { heading, block, at, share } = cut
    const { start, end } = heading
    const { tr, schema } = editor.state
    // Nobody knows the exact moment
    const middle = Math.round(start + (end - start) * share)
    const own = schema.nodes.paragraph.create(null, [nameNode(schema, person), schema.text(' '), schema.text(timeRange({ startTime: middle, endTime: end }), markMaker(schema).em())])
    if (at) {
        const kept = block.text.slice(0, at).trimEnd().length
        const behind = block.pos + block.node.nodeSize
        tr.insert(behind, [own, block.node.cut(at)])
        tr.delete(block.pos + 1 + kept, behind - 1)
    } else tr.insert(block.pos, own)
    replaceInBlock(tr, heading.block, timeRange({ startTime: start, endTime: end }), timeRange({ startTime: start, endTime: middle }))
    editor.view.dispatch(tr)
}

/**
 * Turn "@Name", as written during a recording, into mentions with an avatar.
 *
 * @param {Array<{name: string, userId: string}>} accounts
 */
export function linkAccounts(editor, accounts) {
    const { tr, schema } = editor.state
    listHeadings(tr.doc).forEach(({ block, name, userId }, i) => {
        const account = userId === null && block.text.startsWith('@') && accounts.find(person => person.name === name)
        if (account) replaceName(tr, schema, listHeadings(tr.doc)[i].block, account)
    })
    if (tr.docChanged) dispatch(editor, tr)
}

/**
 * Show a new name above sections. Headings the user reworded stay as they are.
 *
 * @param {Array<{section: Object, from: string, to: string}>} changes
 */
export function renameSections(editor, changes) {
    const { tr } = editor.state
    for (const { section: { startTime, endTime }, from, to } of changes) {
        // Somebody may have given the end of it to another person: then it is shorter now
        const isPart = ({ start, end, block }) => start >= Math.floor(startTime) && end <= Math.floor(endTime) && block.text.startsWith(`${from} (`)
        for (const i of listHeadings(tr.doc).flatMap((heading, i) => isPart(heading) ? [i] : [])) {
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

/** Paragraphs with spoken text and notes, without title, date and names */
export function listSpoken(doc) {
    const spoken = []
    doc.descendants((node, pos) => {
        if (!node.isTextblock) return true
        const text = readText(node)
        if (pos > 0 && !text.startsWith('Scribe - ') && !parseHeading(text)) spoken.push({ pos, text: readPositions(node) })
        return false
    })
    return spoken
}

/** What is selected in the spoken text, or the word at the cursor */
export function selectedWord(editor) {
    const { doc, selection: { from, to } } = editor.state
    const block = listSpoken(doc).find(({ pos, text }) => from > pos && to <= pos + 1 + text.length)
    if (!block) return ''
    const start = from - block.pos - 1
    const text = from === to ? wordAt(block.text, start) : block.text.slice(start, to - block.pos - 1)
    return text.includes('\ufffc') ? '' : text.trim().replace(/^[.,;:!?„“"»«()]+|[.,;:!?„“"»«()]+$/g, '')
}

/** The headings of Scribe itself. A dictation may have the same ones, and there somebody has said them. */
function listTitles(doc) {
    const blocks = listBlocks(doc)
    if (!blocks.some(({ text }) => parseHeading(text))) return []
    return blocks.filter(({ node, text }) => node.type.name === 'heading' && ['overview', 'transcript', ...KINDS].some(id => isHeadingOf(id, text))).map(({ pos }) => pos)
}

const findInSpoken = (doc, wrong, right, titles = listTitles(doc)) => listSpoken(doc).filter(({ pos }) => !titles.includes(pos)).flatMap(({ pos, text }) => findWord(text, wrong, right)
    .map(({ from, to }) => ({ from: pos + 1 + from, to: pos + 1 + to })))

export const countWord = (editor, wrong, right) => findInSpoken(editor.state.doc, wrong, right).length

/** Replace a word everywhere in the spoken text. The user can undo it in one step. */
export function replaceWord(editor, wrong, right) {
    const { tr } = editor.state
    // From the end, so that the other positions stay right
    for (const { from, to } of findInSpoken(tr.doc, wrong, right).reverse()) tr.insertText(right, from, to)
    if (tr.docChanged) editor.view.dispatch(tr)
}
