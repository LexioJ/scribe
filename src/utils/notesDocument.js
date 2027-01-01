/**
 * The notes of a call at the top of the shared document, above what was said.
 *
 * The document is the only source: people may change or delete a line there at
 * any time. So nothing is remembered here. Every change finds its line anew and
 * touches nothing else.
 */
import { isTranscriptTitle, LISTS } from './lateOverview.js'
import { findSigns } from './othersWriting.js'
import { changeShared } from './sharedText.js'
import { headingFor, isAgendaHeading, isHeadingOf, KINDS, kindOfHeading } from './noteKinds.js'
import { nameInLine } from './notes.js'
import { dispatch, findTranscript, formatTimestamp, isDivider, isTopic, listBlocks, listLateParts, listLines, listOwnBlocks, listSpoken, listWithOverviewAbove, markMaker, parseHeading, readPositions, readSpoken, readText, withoutUndo } from './transcriptDocument.js'

const TIME = /\s*\((\d\d):(\d\d):(\d\d)\)\s*$/
const PERSON = /^([^:.!?]{1,60}):\s+/

const typeOf = ({ node }) => node.type.name
const endOf = ({ node, pos }) => pos + node.nodeSize

/** Whose task it is, if that is an account: the mention at the beginning of the line. Its name may have a full stop, as "Dr. Berger". */
function leadingAccount(line) {
    const parts = []
    line.forEach(part => parts.push(part))
    const [first, second] = parts
    return first?.type.name === 'mention' && second?.isText && second.text.startsWith(':') ? first : null
}

/** One line of a list as a note */
function parseItem(line, kind) {
    const text = readText(line)
    const time = text.match(TIME)
    const rest = text.replace(TIME, '').trim()
    const account = kind === 'task' ? leadingAccount(line) : null
    const person = account?.attrs.label ?? ((kind === 'task' && rest.match(PERSON)?.[1]) || '').replace(/^@/, '')
    return {
        kind,
        text: account ? rest.slice(person.length + 2).trim() : person ? rest.replace(PERSON, '') : rest,
        person,
        ...(account ? { userId: account.attrs.id } : {}),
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
            block.node.forEach((node, offset) => items.push({ node, pos: block.pos + 1 + offset, note: parseItem(node.firstChild, kind) }))
            groups.push({ kind, title: title && isHeadingOf(kind, title.text) ? title : null, list: block, items })
        }
        title = null
    }
    return groups
}

/**
 * @returns {{end: number, heading: object|null, transcript: object|null, isAlone: boolean, groups: Array, late: Array<{heading: object|null, groups: Array}>}}
 *   end is the position behind the overview, in front of "Transcript" or the first section. Everything new is written there:
 *   both neighbours are known to everybody then. transcript: the heading above what was said, in whatever words; isAlone: only
 *   the overview needs it, and nobody has changed it. late: parts that stand elsewhere, see lateOverview.js
 */
function findNotes(doc) {
    const blocks = listBlocks(doc)
    const spoken = findTranscript(blocks)
    const last = blocks.at(-1)
    const hasEmptyEnd = typeOf(last) === 'paragraph' && !last.text
    const all = spoken >= 0 ? blocks.slice(0, spoken) : blocks.slice(0, hasEmptyEnd ? -1 : undefined)

    const isTitle = (block) => typeOf(block) === 'heading' && block.node.attrs.level === 2
    const isOverview = (block) => isTitle(block) && isHeadingOf('overview', block.text)
    // The agenda of a call belongs above it. If both were written in the same moment, it may stand below: then nothing goes behind it.
    const agenda = all.findIndex(block => isTitle(block) && isAgendaHeading(block.text))
    const next = agenda < 0 ? -1 : all.findIndex((block, i) => i > agenda && (isTitle(block) || kindOfHeading(block.text)))
    const own = agenda < 0 ? all : all.toSpliced(agenda, (next < 0 ? all.length : next) - agenda)
    const above = own.some(isOverview) ? own : all

    // Entries may stand below "Transcript" as well: a page from before 1.4.0 writes there, and so does whoever adds one while somebody
    // else removes the last one. An item of an agenda with the name of a kind has no list below it.
    const lastOverview = above.findLastIndex(isOverview)
    const border = above.findIndex((block, i) => i > lastOverview && isTranscriptTitle(block))
    const isBorder = border >= 0
    // Whatever stands directly above the first section is its heading, also if somebody has given it another name
    const isAtSection = (block) => spoken > 0 && block === blocks[spoken - 1]
    const isOther = (block) => isTitle(block) && !isOverview(block) && !isAgendaHeading(block.text)

    // Somebody with another language may have written it
    const heading = above.find(isOverview) ?? above.find(block => isOther(block) && !isTranscriptTitle(block) && !isAtSection(block)) ?? null
    const groups = heading ? readGroups(above.slice(above.indexOf(heading) + 1)) : []
    const behind = groups.at(-1)?.list.pos ?? heading?.pos ?? -1
    const transcript = (isBorder ? above[border] : above.find(block => isOther(block) && block.pos > behind && (heading || isTranscriptTitle(block) || isAtSection(block)))) ?? null
    // The agenda may stand in between, see above
    const before = transcript ? above[above.indexOf(transcript) - 1] : above.at(-1)
    return {
        end: before ? endOf(before) : transcript?.pos ?? 0,
        heading,
        transcript,
        isAlone: transcript !== null && isTranscriptTitle(transcript) && all.at(-1) === transcript && agenda < 0,
        groups,
        late: listLateParts(doc).map(part => ({ heading: isOverview(part[0]) ? part[0] : null, transcript: part.find(isTranscriptTitle), groups: readGroups(part) })),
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

/** @returns {object|null} what there is of others in the line of a note, see findSigns(); null if the note is not there */
export function findSignsIn(editor, note) {
    const found = findItem(editor.state.doc, note)
    return found && findSigns(editor, found.item.pos + 1)
}

/** People somebody has mentioned in a line with "@": nodes of their own, not text */
function listMentions(node) {
    const mentions = []
    node.descendants((child) => { if (child.type.name === 'mention') mentions.push(child) })
    return mentions
}

/** Text shows the picture for it, and notifies nobody. Without an account, or with letters nobody could read any more, it is a name. */
const mentionOf = (schema, { person, userId }) => person && userId && schema.nodes.mention && !/[[\]\\]/.test(person)
    ? schema.nodes.mention.create({ id: userId, label: person })
    : null

/** @param {Array} mentions of the line before. Whoever is still named in it stays a mention. */
function inlineOf(schema, { text, person, userId, at }, mentions = []) {
    const { em } = markMaker(schema)
    const before = mentions.find(({ attrs }) => attrs.label === person)
    const lead = mentionOf(schema, { person, userId: userId ?? before?.attrs.id })
    let pieces = [...(lead ? [lead] : []), `${person && `${lead ? '' : person}: `}${text}${at === null ? '' : ' '}`]
    for (const mention of mentions) {
        if (lead && mention === before) continue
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
    const { end, heading, transcript, groups, late } = findNotes(doc)
    const group = groups.find(group => group.kind === kind)
    if (group) {
        const next = group.items.find(({ note }) => note.at > at)
        return { pos: next ? next.pos : endOf(group.list) - 1, nodes: item }
    }
    const { strong } = markMaker(schema)
    // Its headings may be in another language than that of this user
    const titles = [...groups, ...late.flatMap(part => part.groups)].flatMap(({ title }) => title ?? [])
    const others = [heading, transcript, ...titles, ...late.map(part => part.heading)].flatMap(block => block?.text ?? [])
    const title = (id, level) => schema.nodes.heading.create({ level }, schema.text(headingFor(id, others)))
    const list = schema.nodes[kind === 'task' ? 'taskList' : 'bulletList'].create(null, item)
    // A document keeps its form: up to 1.3.0 the kinds were lines in bold, without a heading above the transcript
    const isInBold = titles.length > 0 && typeOf(titles[0]) === 'paragraph'
    const level = titles[0]?.node.attrs?.level
    const nodes = [isInBold ? schema.nodes.paragraph.create(null, schema.text(headingFor(kind, others), strong())) : title(kind, level > 2 ? level : 4), list]
    if (!heading) {
        nodes.unshift(title('overview', 2))
        // All at once: whatever is written later stands above it, and every section below, so nothing can cross any more
        if (!transcript && !isInBold) nodes.push(title('transcript', 2))
    }
    const later = groups.find(group => group.list.pos < end && KINDS.indexOf(group.kind) > KINDS.indexOf(kind))
    return { pos: later ? (later.title ?? later.list).pos : end, nodes }
}

/** @returns {[number, number]} a line, or the whole list with its heading if nothing else is in it */
function rangeOf(doc, { group, item }) {
    if (group.items.length > 1) return [item.pos, endOf(item)]
    // Nothing new is written there, so no heading may be left behind
    const alone = findNotes(doc).late.find(({ groups }) => groups.length === 1 && groups[0].list.pos === group.list.pos)
    return [(alone?.heading ?? group.title ?? group.list).pos, endOf(alone?.transcript ?? group.list)]
}

/** Paragraphs with what was said, and what people have added there. The overview above belongs to them, and stays whatever happens to the text. */
export function listSaid(doc) {
    const late = listLateParts(doc).map(part => [part[0].pos, endOf(part.at(-1))])
    const { heading, transcript, groups } = findNotes(doc)
    const spoken = listSpoken(doc).filter(({ pos }) => pos !== transcript?.pos && !late.some(([from, to]) => pos >= from && pos < to))
    const first = listBlocks(doc).find(({ text }) => parseHeading(text))
    const dividers = listBlocks(doc).filter(isDivider).map(({ pos }) => pos)
    if (first) return spoken.filter(({ pos }) => pos > first.pos && !dividers.includes(pos))
    const last = groups.at(-1)
    return last ? spoken.filter(({ pos }) => pos < heading.pos || pos >= endOf(last.list)) : spoken
}

/**
 * Whether Scribe's overview stands there. A dictation may have headings and lists of its own, also "Overview" and "Tasks", but there
 * these are headings. In the overview, the name of a kind is a line in bold, or since 1.4.0 a heading that a dictation does not
 * have: H4 with "Transcript" behind it, or above entries with a time.
 */
export function hasOverview(editor) {
    const { heading, transcript, groups, late } = findNotes(editor.state.doc)
    const isBold = (node) => { let found = false; node.descendants(({ isText, marks }) => { found ||= isText && marks.some(mark => /^(?:strong|bold)$/.test(mark.type?.name ?? mark)) }); return found }
    const isReal = ({ title, items }) => typeOf(title) === 'heading' && (items.some(({ note }) => note.at !== null) || (title.node.attrs.level === 4 && transcript !== null && isTranscriptTitle(transcript)))
    const isName = (group) => group.title !== null && ((typeOf(group.title) === 'paragraph' && isBold(group.title.node)) || isReal(group))
    return late.length > 0 || (isHeadingOf('overview', heading?.text ?? '') && groups.some(isName))
}

/**
 * The text for the minutes. They only see lines, so what only the document knows is settled here: the heading above the transcript gets
 * the name they know, whatever people have made of it, and headings that divide the transcript are left out. Nobody has said them.
 *
 * @returns {string|null} null if it has neither names nor an overview, as a dictation: there every heading is a part of the text
 */
export function textForMinutes(editor) {
    const { doc } = editor.state
    const all = listBlocks(doc)
    const first = findTranscript(all)
    if (first < 0 && !hasOverview(editor)) return null
    const { transcript, groups, late } = findNotes(doc)
    const names = [...groups, ...late.flatMap(part => part.groups)].map(({ title }) => title?.pos)
    const begin = transcript?.pos ?? all[first]?.pos ?? doc.content.size
    return (listWithOverviewAbove(doc) ?? all)
        .filter(block => !isTopic(block) || block.pos < begin || names.includes(block.pos))
        .flatMap(block => block.pos === transcript?.pos ? [headingFor('transcript')] : listLines(block.node)).join('\n\n')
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

/**
 * Who has the task, at the beginning of a line; everything behind it stays as it is.
 *
 * Where a mention comes or goes, the editor of Text writes the whole line anew, and with it goes what somebody else is typing. So that
 * happens in the shared document, see sharedText.js. One mention in the place of another does no harm.
 *
 * @param {number} pos of the paragraph
 * @param {string} name that stands there, '' if there is none
 * @param {{person: string, userId?: string}} next
 * @param {(tr: object) => void} send
 * @param {boolean} hasUndo whether the user can take it back
 */
function changeLead(editor, pos, name, next, send, hasUndo = false) {
    const start = pos + 1
    const line = editor.state.doc.nodeAt(pos)
    const [had, has] = [leadingAccount(line), mentionOf(editor.state.schema, next)]
    if (had && has) {
        if (had.attrs.id !== has.attrs.id || had.attrs.label !== has.attrs.label) send(editor.state.tr.replaceWith(start, start + 1, has))
        return
    }
    if (!had && !has) return
    // During a recording, people with an account have an "@" in front of their name
    const written = had || !name ? 0 : readPositions(line).startsWith('@') ? name.length + 1 : name.length
    const { text } = readSpoken(line)
    const lead = { from: 0, to: had ? had.attrs.label?.length ?? 0 : written, ...(has ? { mention: has } : { word: next.person }) }
    let isDone = false
    const change = () => { isDone = changeShared(editor, [{ pos, text, changes: [lead] }]) }
    hasUndo ? change() : withoutUndo(editor, change)
    if (isDone) return
    // Without a shared document
    if (had || written) send(editor.state.tr.delete(start, start + (had ? 1 : written)))
    if (has) send(editor.state.tr.insert(start, has))
    else if (next.person) send(editor.state.tr.insertText(next.person, start))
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
        const content = inlineOf(schema, changed, listMentions(node.firstChild))
        // A task without anybody may begin with somebody who is only mentioned in it
        const isAccount = changed.person !== '' && content[0].type.name === 'mention'
        const lead = { person: changed.person, userId: isAccount ? content[0].attrs.id : undefined }
        changeLead(editor, start + 1, found.item.note.person, lead, change => dispatch(editor, change))
        const { size } = editor.state.doc.nodeAt(start + 1).content
        dispatch(editor, editor.state.tr.replaceWith(line, line + size, content))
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
    }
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

/**
 * … and the tasks follow the account. Afterwards and line by line, see changeLead().
 *
 * @param {{name: string, userId: string|null}|null} before who had them until now. null: only the name counts
 * @param {{name: string, userId: string|null}} person who has them now
 * @param {boolean} options.takesName whether whoever only stands there by this name is meant as well: not if two people have it
 * @param {(tr: object) => void} options.send
 */
export function passTasks(editor, before, person, { takesName = true, send = null } = {}) {
    const isTheirs = ({ kind, person: name, userId = null }) => kind === 'task' && (userId === null
        ? takesName && person.userId !== null && name === person.name
        : userId === (before?.userId ?? undefined) && (userId !== person.userId || name !== person.name))
    const hasUndo = send === null
    send ??= tr => editor.view.dispatch(tr)
    // Their number stays the same, their places do not
    const list = () => allGroups(findNotes(editor.state.doc)).flatMap(group => group.items)
    list().forEach(({ note }, i) => {
        if (isTheirs(note)) changeLead(editor, list()[i].pos + 1, note.person, { person: person.name, userId: person.userId }, send, hasUndo)
    })
}

/**
 * … or on its own, during the recording
 *
 * @param {{before?: string|null, userId?: string|null}} accounts of the old and of the new name. null: it has none, or two people
 *   have this name and only their account tells whose task it is
 */
export function renamePerson(editor, from, to, { before = null, userId = null } = {}) {
    const { tr, schema } = editor.state
    renameInNotes(tr, schema, from, to)
    if (tr.docChanged) dispatch(editor, tr)
    if (before !== null || userId !== null) passTasks(editor, { userId: before }, { name: to, userId }, { send: change => dispatch(editor, change) })
}

/** @returns {boolean} false if the note is not there any more as given */
export function removeNote(editor, note) {
    const { doc, tr } = editor.state
    const found = findItem(doc, note)
    if (!found) return false
    const { heading, transcript, isAlone, groups, end } = findNotes(doc)
    const [from, to] = rangeOf(doc, found)
    const isAll = groups.length === 1 && endOf(heading) === from && to === end
    tr.delete(isAll ? heading.pos : from, isAll && isAlone ? endOf(transcript) : to)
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
