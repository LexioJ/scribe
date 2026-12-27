/**
 * The notes of a call at the top of the shared document, above what was said.
 *
 * The document is the only source: people may change or delete a line there at
 * any time. So nothing is remembered here. Every change finds its line anew and
 * touches nothing else.
 */
import { translate as t } from '@nextcloud/l10n'
import { KINDS, kindTitle } from './noteKinds.js'
import { dispatch, formatTimestamp, listBlocks, markMaker, parseHeading } from './transcriptDocument.js'

const TIME = /\s*\((\d\d):(\d\d):(\d\d)\)\s*$/
const PERSON = /^([^:.!?]{1,60}):\s+/
const LISTS = ['bulletList', 'taskList', 'orderedList']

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
        person,
        at: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : null,
    }
}

/**
 * @returns {{start: number, end: number, heading: object|null, groups: Array}}
 *   start and end are positions in the document; a group is
 *   { kind, title: block|null, list: block, items: [{ note, pos, node }] }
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
    const heading = headings.find(({ text }) => text.trim() === t('scribe', 'Overview')) ?? headings[0] ?? null
    if (!heading) return { start: end, end, heading, groups: [] }

    const groups = []
    let title = null
    for (const block of above.slice(above.indexOf(heading) + 1)) {
        if (!LISTS.includes(typeOf(block))) {
            title = block
            continue
        }
        const kind = KINDS.find(id => title?.text.trim() === kindTitle(id)) ?? (typeOf(block) === 'taskList' ? 'task' : null)
        if (kind) {
            const items = []
            block.node.forEach((node, offset) => items.push({ node, pos: block.pos + 1 + offset, note: parseItem(node.firstChild.textContent, kind) }))
            groups.push({ kind, title: title?.text.trim() === kindTitle(kind) ? title : null, list: block, items })
        }
        title = null
    }
    return { start: heading.pos, end, heading, groups }
}

const isEqual = (a, b) => ['kind', 'text', 'person', 'at'].every(key => a[key] === b[key])

function findItem(doc, note) {
    for (const group of findNotes(doc).groups) {
        const item = group.items.find(item => isEqual(item.note, note))
        if (item) return { group, item }
    }
    return null
}

function inlineOf(schema, { text, person, at }) {
    const { em } = markMaker(schema)
    return [
        schema.text(`${person && `${person}: `}${text}${at === null ? '' : ' '}`),
        ...(at === null ? [] : [schema.text(`(${formatTimestamp(at)})`, em())]),
    ]
}

/** @param {Array} below what people have added under the line */
function itemOf(schema, note, below = []) {
    const content = [schema.nodes.paragraph.create(null, inlineOf(schema, note)), ...below]
    return note.kind === 'task'
        ? schema.nodes.taskItem.create({ checked: false }, content)
        : schema.nodes.listItem.create(null, content)
}

/** @returns {{pos: number, nodes: object|Array}} where a line belongs, with its heading if there is none yet */
function placeOf(doc, schema, { kind, at }, item) {
    const { end, heading, groups } = findNotes(doc)
    const group = groups.find(group => group.kind === kind)
    if (group) {
        const next = group.items.find(({ note }) => note.at > at)
        return { pos: next ? next.pos : endOf(group.list) - 1, nodes: item }
    }
    const { strong } = markMaker(schema)
    const list = schema.nodes[kind === 'task' ? 'taskList' : 'bulletList'].create(null, item)
    const nodes = [schema.nodes.paragraph.create(null, schema.text(kindTitle(kind), strong())), list]
    if (!heading) nodes.unshift(schema.nodes.heading.create({ level: 2 }, schema.text(t('scribe', 'Overview'))))
    const later = groups.find(group => KINDS.indexOf(group.kind) > KINDS.indexOf(kind))
    return { pos: later ? (later.title ?? later.list).pos : end, nodes }
}

/** @returns {[number, number]} a line, or the whole list with its heading if nothing else is in it */
const rangeOf = ({ group, item }) => group.items.length > 1
    ? [item.pos, endOf(item)]
    : [(group.title ?? group.list).pos, endOf(group.list)]

export const readNotes = (editor) => findNotes(editor.state.doc).groups
    .flatMap(({ items }) => items.map(({ note }) => note))
    .filter(({ text }) => text)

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
        tr.replaceWith(line, line + node.firstChild.content.size, inlineOf(schema, changed))
    } else {
        const below = []
        node.forEach((child, offset, i) => { if (i > 0) below.push(child) })
        const { pos, nodes } = placeOf(doc, schema, changed, itemOf(schema, changed, below))
        const [from, to] = rangeOf(found)
        // The later place first, then the other one is still right
        if (pos >= to) tr.insert(pos, nodes).delete(from, to)
        else tr.delete(from, to).insert(pos, nodes)
    }
    dispatch(editor, tr)
    return true
}

/** @returns {boolean} false if the note is not there any more as given */
export function removeNote(editor, note) {
    const { doc, tr } = editor.state
    const found = findItem(doc, note)
    if (!found) return false
    const { heading, groups, end } = findNotes(doc)
    const [from, to] = rangeOf(found)
    const isAll = groups.length === 1 && endOf(heading) === from && to === end
    tr.delete(isAll ? heading.pos : from, to)
    dispatch(editor, tr)
    return true
}

/** What was said: [{ name, start, end, text }], including corrections by others */
export function listPassages(editor) {
    const passages = []
    for (const block of listBlocks(editor.state.doc)) {
        const heading = parseHeading(block.text)
        if (heading) passages.push({ ...heading, text: '' })
        else if (passages.length && block.isTextblock) passages.at(-1).text = `${passages.at(-1).text} ${block.text}`.trim()
    }
    return passages
}
