/**
 * The notes of a call at the top of the shared document, above what was said.
 *
 * The document is the only source: people may change or delete a line there at
 * any time. So nothing is remembered here. Every change finds its line anew and
 * touches nothing else.
 */
import { LISTS } from './lateOverview.js'
import { headingFor, isHeadingOf, KINDS, kindOfHeading } from './noteKinds.js'
import { nameInLine } from './notes.js'
import { dispatch, formatTimestamp, listBlocks, listLateParts, listOwnBlocks, listSpoken, markMaker, parseHeading, readPositions, readText } from './transcriptDocument.js'

const TIME = /\s*\((\d\d):(\d\d):(\d\d)\)\s*$/
const PERSON = /^([^:.!?]{1,60}):\s+/

const typeOf = ({ node }) => node.type.name
const endOf = ({ node, pos }) => pos + node.nodeSize

/** One line of a list as a note */
function parseItem(text, kind) {
    const time = text.match(TIME)
    const rest = text.replace(TIME, '').trim()
    const person = (kind === 'task' && rest.match(PERSON)?.[1]) || ''
    return {
        kind,
        text: person ? rest.replace(PERSON, '') : rest,
        person: person.replace(/^@/, ''),
        at: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : null,
    }
}

/** @returns {Array} groups: { kind, title: block|null, list: block, items: [{ note, pos, node }] } */
function readGroups(blocks) {
    const groups = []
    let title = null
    for (const block of blocks) {
        if (!LISTS.includes(typeOf(block))) {
            title = block
            continue
        }
        const kind = kindOfHeading(title?.text ?? '') ?? (typeOf(block) === 'taskList' ? 'task' : null)
        if (kind) {
            const items = []
            block.node.forEach((node, offset) => items.push({ node, pos: block.pos + 1 + offset, note: parseItem(readText(node.firstChild), kind) }))
            groups.push({ kind, title: title && isHeadingOf(kind, title.text) ? title : null, list: block, items })
        }
        title = null
    }
    return groups
}

/**
 * @returns {{end: number, heading: object|null, groups: Array, late: Array<{heading: object|null, groups: Array}>}}
 *   end is the position behind the overview, in front of the first section. Everything new is written there: both
 *   neighbours are known to everybody then. late: parts that stand elsewhere, see lateOverview.js
 */
function findNotes(doc) {
    const blocks = listBlocks(doc)
    const spoken = blocks.findIndex(({ text }) => parseHeading(text))
    const last = blocks.at(-1)
    const hasEmptyEnd = typeOf(last) === 'paragraph' && !last.text
    const above = spoken >= 0 ? blocks.slice(0, spoken) : blocks.slice(0, hasEmptyEnd ? -1 : undefined)
    const end = above.length ? endOf(above.at(-1)) : 0

    const headings = above.filter(block => typeOf(block) === 'heading' && block.node.attrs.level === 2)
    // Somebody with another language may have written it
    const heading = headings.find(({ text }) => isHeadingOf('overview', text)) ?? headings[0] ?? null
    return {
        end,
        heading,
        groups: heading ? readGroups(above.slice(above.indexOf(heading) + 1)) : [],
        late: listLateParts(doc).map(part => ({ heading: typeOf(part[0]) === 'heading' ? part[0] : null, groups: readGroups(part) })),
    }
}

/** From the beginning of the document to its end */
const allGroups = ({ groups, late }) => [...groups, ...late.flatMap(part => part.groups)].sort((a, b) => a.list.pos - b.list.pos)

const isEqual = (a, b) => ['kind', 'text', 'person', 'at'].every(key => a[key] === b[key])

function findItem(doc, note) {
    for (const group of allGroups(findNotes(doc))) {
        const item = group.items.find(item => isEqual(item.note, note))
        if (item) return { group, item }
    }
    return null
}

/** People somebody has mentioned in a line with "@": nodes of their own, not text */
function listMentions(node) {
    const mentions = []
    node.descendants((child) => { if (child.type.name === 'mention') mentions.push(child) })
    return mentions
}

/** @param {Array} mentions of the line before. Whoever is still named in it stays a mention. */
function inlineOf(schema, { text, person, at }, mentions = []) {
    const { em } = markMaker(schema)
    const isMentioned = mentions.some(({ attrs }) => attrs.label === person)
    let pieces = [`${isMentioned ? '@' : ''}${person && `${person}: `}${text}${at === null ? '' : ' '}`]
    for (const mention of mentions) {
        const name = `@${mention.attrs.label}`
        const place = pieces.findIndex(piece => typeof piece === 'string' && piece.includes(name))
        if (place < 0) continue
        const from = pieces[place].indexOf(name)
        pieces = pieces.toSpliced(place, 1, pieces[place].slice(0, from), mention, pieces[place].slice(from + name.length))
    }
    return [
        ...pieces.filter(piece => piece !== '').map(piece => typeof piece === 'string' ? schema.text(piece) : piece),
        ...(at === null ? [] : [schema.text(`(${formatTimestamp(at)})`, em())]),
    ]
}

/** @param {Array} below what people have added under the line */
function itemOf(schema, note, below = [], mentions = []) {
    const content = [schema.nodes.paragraph.create(null, inlineOf(schema, note, mentions)), ...below]
    return note.kind === 'task'
        ? schema.nodes.taskItem.create({ checked: false }, content)
        : schema.nodes.listItem.create(null, content)
}

/** @returns {{pos: number, nodes: object|Array}} where a line belongs, with its heading if there is none yet */
function placeOf(doc, schema, { kind, at }, item) {
    const { end, heading, groups, late } = findNotes(doc)
    const group = groups.find(group => group.kind === kind)
    if (group) {
        const next = group.items.find(({ note }) => note.at > at)
        return { pos: next ? next.pos : endOf(group.list) - 1, nodes: item }
    }
    const { strong } = markMaker(schema)
    // Its headings may be in another language than that of this user
    const others = [heading, ...groups.map(({ title }) => title), ...late.flatMap(part => [part.heading, ...part.groups.map(({ title }) => title)])].flatMap(block => block?.text ?? [])
    const list = schema.nodes[kind === 'task' ? 'taskList' : 'bulletList'].create(null, item)
    const nodes = [schema.nodes.paragraph.create(null, schema.text(headingFor(kind, others), strong())), list]
    if (!heading) nodes.unshift(schema.nodes.heading.create({ level: 2 }, schema.text(headingFor('overview', others))))
    const later = groups.find(group => KINDS.indexOf(group.kind) > KINDS.indexOf(kind))
    return { pos: later ? (later.title ?? later.list).pos : end, nodes }
}

/** @returns {[number, number]} a line, or the whole list with its heading if nothing else is in it */
function rangeOf(doc, { group, item }) {
    if (group.items.length > 1) return [item.pos, endOf(item)]
    // Nothing new is written there, so no heading may be left behind
    const alone = findNotes(doc).late.find(({ groups }) => groups.length === 1 && groups[0].list.pos === group.list.pos)
    return [(alone?.heading ?? group.title ?? group.list).pos, endOf(group.list)]
}

/** Paragraphs with what was said, and what people have added there. The overview above belongs to them, and stays whatever happens to the text. */
export function listSaid(doc) {
    const late = listLateParts(doc).map(part => [part[0].pos, endOf(part.at(-1))])
    const spoken = listSpoken(doc).filter(({ pos }) => !late.some(([from, to]) => pos >= from && pos < to))
    const first = listBlocks(doc).find(({ text }) => parseHeading(text))
    if (first) return spoken.filter(({ pos }) => pos > first.pos)
    const { heading, groups } = findNotes(doc)
    const last = groups.at(-1)
    return last ? spoken.filter(({ pos }) => pos < heading.pos || pos >= endOf(last.list)) : spoken
}

/**
 * Whether Scribe's overview stands there. A dictation may have headings and lists of its own, also "Overview" and "Tasks", but there
 * these are headings. In the overview, the name of a kind is a line in bold.
 */
export function hasOverview(editor) {
    const { heading, groups, late } = findNotes(editor.state.doc)
    const isBold = (node) => { let found = false; node.descendants(({ isText, marks }) => { found ||= isText && marks.some(mark => /^(?:strong|bold)$/.test(mark.type?.name ?? mark)) }); return found }
    const isName = ({ title }) => title !== null && typeOf(title) === 'paragraph' && isBold(title.node)
    return late.length > 0 || (isHeadingOf('overview', heading?.text ?? '') && groups.some(isName))
}

const notesOf = (groups) => groups.flatMap(({ items }) => items.map(({ note }) => note)).filter(({ text }) => text)

/** Those from further down stand among the others of their kind, by time */
export function readNotes(editor) {
    const { groups, late } = findNotes(editor.state.doc)
    return late.flatMap(part => notesOf(part.groups)).reduce((notes, note) => {
        const next = note.at === null ? -1 : notes.findIndex(({ kind, at }) => kind === note.kind && at > note.at)
        const place = next < 0 ? notes.findLastIndex(({ kind }) => kind === note.kind) + 1 || notes.length : next
        return notes.toSpliced(place, 0, note)
    }, notesOf(groups))
}

export function addNote(editor, note) {
    const { doc, schema, tr } = editor.state
    const { pos, nodes } = placeOf(doc, schema, note, itemOf(schema, note))
    tr.insert(pos, nodes)
    dispatch(editor, tr)
}

/** @returns {boolean} false if the note is not there any more as given */
export function changeNote(editor, note, changed) {
    const { doc, schema, tr } = editor.state
    const found = findItem(doc, note)
    if (!found) return false
    const { node, pos: start } = found.item
    if (changed.kind === note.kind) {
        // Only its first line: people may have added something below
        const line = start + 2
        tr.replaceWith(line, line + node.firstChild.content.size, inlineOf(schema, changed, listMentions(node.firstChild)))
    } else {
        const below = []
        node.forEach((child, offset, i) => { if (i > 0) below.push(child) })
        const { pos, nodes } = placeOf(doc, schema, changed, itemOf(schema, changed, below, listMentions(node.firstChild)))
        const [from, to] = rangeOf(doc, found)
        // Two changes, not one: for a change at two places, Text writes everything between them into Yjs anew. What
        // others change there at the same moment, also what is being said, would get mixed up. Text sends both together.
        dispatch(editor, tr.insert(pos, nodes))
        const moved = pos <= from ? [nodes].flat().reduce((sum, { nodeSize }) => sum + nodeSize, 0) : 0
        dispatch(editor, editor.state.tr.delete(from + moved, to + moved))
        return true
    }
    dispatch(editor, tr)
    return true
}

/**
 * A voice gets its name: in every line at once, as a part of another change of the document, see assignPerson(). Only the
 * name is replaced, so whatever people have written beside it stays: mentions, links, bold words.
 */
export function renameInNotes(tr, schema, from, to) {
    const items = allGroups(findNotes(tr.doc)).flatMap(group => group.items)
    // From the end, so that the other positions stay right
    for (const { node, pos } of items.toReversed()) {
        for (const { index } of [...readPositions(node.firstChild).matchAll(nameInLine(from))].toReversed()) {
            tr.insertText(to, pos + 2 + index, pos + 2 + index + from.length)
        }
    }
}

/** … or on its own, during the recording */
export function renamePerson(editor, from, to) {
    const { tr, schema } = editor.state
    renameInNotes(tr, schema, from, to)
    if (tr.docChanged) dispatch(editor, tr)
}

/** @returns {boolean} false if the note is not there any more as given */
export function removeNote(editor, note) {
    const { doc, tr } = editor.state
    const found = findItem(doc, note)
    if (!found) return false
    const { heading, groups, end } = findNotes(doc)
    const [from, to] = rangeOf(doc, found)
    const isAll = groups.length === 1 && endOf(heading) === from && to === end
    tr.delete(isAll ? heading.pos : from, to)
    dispatch(editor, tr)
    return true
}

/** What was said: [{ name, start, end, text }], including corrections by others */
export function listPassages(editor) {
    const passages = []
    for (const block of listOwnBlocks(editor.state.doc)) {
        const heading = parseHeading(block.text)
        if (heading) passages.push({ ...heading, text: '' })
        else if (passages.length && block.isTextblock) passages.at(-1).text = `${passages.at(-1).text} ${block.text}`.trim()
    }
    return passages
}
