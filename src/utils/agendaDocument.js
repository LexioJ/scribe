/**
 * The agenda of a call at the top of the shared document, above the overview. The Agenda Bot knows it, agendaKeeper.js asks.
 *
 * People may change these lines at any time, and their version counts. So a line is only touched where Scribe has written
 * something itself, with single insertions and deletions, and what somebody has deleted does not come back.
 *
 * The number stands in the text: people type it in the chat ("next: 3"), and Text forgets with which number a list begins.
 */
import { translate as t } from '@nextcloud/l10n'
import { MONTHS } from './deadline.js'
import { isTranscriptTitle, LISTS } from './lateOverview.js'
import { agendaTitle, headingFor, isAgendaHeading, isHeadingOf } from './noteKinds.js'
import { scrollerOf } from './keepPlace.js'
import { dispatch, findTranscript, formatTimestamp, listBlocks, listLines as listText, markMaker, parseHeading, readPositions } from './transcriptDocument.js'

const LIST = 'bulletList'
/** The bot tells the start of an item anew each time, and the answer takes a moment. More than that is another start. */
export const SAME_START_S = 15

/** Behind the title. Whoever reads the document may have another language, and t() only knows the first one, so none may be removed. */
const WRITTEN = {
    now: ['now', 'jetzt'],
    done: ['done', 'erledigt'],
    before: ['before the transcript', 'vor der Mitschrift'],
    notReached: ['not reached', 'nicht behandelt'],
    removed: ['removed', 'entfernt'],
    // Only with a planned time. {minutes} stands behind the mark: "took:12"
    early: ['now, began {minutes} min before the transcript', 'jetzt, begann {minutes} min vor der Mitschrift'],
    again: ['now again', 'jetzt wieder'],
    took: ['took {minutes} min', 'dauerte {minutes} min'],
}
const splitMark = (mark) => {
    const [key, minutes] = mark.split(':')
    return { key, minutes }
}
const word = (mark) => ({
    // TRANSLATORS: Stands behind an item of an agenda: "2. Budget (00:10:00) – now"
    now: () => t('scribe', 'now'),
    // TRANSLATORS: Stands behind an item of an agenda: "2. Budget – done"
    done: () => t('scribe', 'done'),
    // TRANSLATORS: Stands behind an item of an agenda: "2. Budget – before the transcript". It was finished before anything was written down.
    before: () => t('scribe', 'before the transcript'),
    // TRANSLATORS: Stands behind an item of an agenda: "2. Budget – not reached"
    notReached: () => t('scribe', 'not reached'),
    // TRANSLATORS: Stands behind an item of an agenda that somebody has taken off again: "Budget (00:10:00) – removed"
    removed: () => t('scribe', 'removed'),
    // TRANSLATORS: Stands behind an item of an agenda: "2. Budget (10 min) (00:00:00) – now, began 3 min before the transcript"
    early: minutes => t('scribe', 'now, began {minutes} min before the transcript', { minutes }),
    // TRANSLATORS: Stands behind an item of an agenda: "2. Budget (10 min) (00:10:00) – now again". People have talked about something else in between.
    again: () => t('scribe', 'now again'),
    // TRANSLATORS: Stands behind an item of an agenda: "2. Budget (10 min) (00:10:00) – took 12 min"
    took: minutes => t('scribe', 'took {minutes} min', { minutes }),
}[splitMark(mark).key](splitMark(mark).minutes))
/** Whether this item is the present one */
export const isNow = (mark) => /^(now|early|again)/.test(mark ?? '')
const DASH = ' – '
const tailOf = (mark) => mark ? `${DASH}${word(mark)}` : ''
/** The same in every language, and as people type it for the bot */
const planText = (planned) => planned ? ` (${planned} min)` : ''
const timeText = (at) => at === null ? '' : ` (${formatTimestamp(at)})`
const numberText = (number) => number === null ? '' : `${number}. `
const patternOf = (name) => name.replace('{minutes}', '\\d{1,3}')
const LINE = new RegExp(`^(?:(\\d+)\\. )?(.*?)(?: \\((\\d{1,3}) min\\))?(?: \\((\\d\\d):(\\d\\d):(\\d\\d)\\))?(?:${DASH}(${Object.values(WRITTEN).flat().map(patternOf).join('|')}))?$`, 's')
function markOf(words) {
    const key = Object.keys(WRITTEN).find(key => WRITTEN[key].some(name => new RegExp(`^${patternOf(name)}$`).test(words)))
    return WRITTEN[key][0].includes('{minutes}') ? `${key}:${words.match(/\d+/)[0]}` : key
}

/**
 * planned are the minutes, and only there if any are planned. What takes minutes has them in its mark: "took:12".
 *
 * @returns {{number: number|null, title: string, planned?: number, at: number|null, mark: string|null}}
 */
export function parseLine(text) {
    const [, number, title, planned, h, m, s, mark] = text.trim().match(LINE)
    return {
        number: number ? Number(number) : null,
        title,
        ...(Number(planned) && { planned: Number(planned) }),
        at: h ? Number(h) * 3600 + Number(m) * 60 + Number(s) : null,
        mark: mark ? markOf(mark) : null,
    }
}

const RANGE = /\([\s\p{Cf}]*\d\d:\d\d:\d\d[\s\p{Cf}]*[\p{Pd}\u2212][\s\p{Cf}]*\d\d:\d\d:\d\d[\s\p{Cf}]*\)/gu
/** A range of times would be read as the heading of a section. The server takes it out as well, see CallAgenda. */
export function cleanTitle(title) {
    let text = String(title)
    for (let before = null; before !== text;) {
        before = text
        text = before.replace(RANGE, '')
    }
    return text.replace(/\s+/g, ' ').trim() || '…'
}

const typeOf = ({ node }) => node.type.name
const endOf = ({ node, pos }) => pos + node.nodeSize
const isTitle = (block) => typeOf(block) === 'heading' && block.node.attrs.level === 2

/** The blocks above the transcript */
function listAbove(doc) {
    const blocks = listBlocks(doc)
    const first = findTranscript(blocks)
    return first < 0 ? blocks : blocks.slice(0, first)
}

/** All lines of lists above the first section, but not those of the overview, wherever people have put them */
function listLines(doc) {
    const lines = []
    let isOverview = false
    for (const block of listAbove(doc)) {
        if (isTitle(block)) isOverview = isHeadingOf('overview', block.text)
        if (isOverview || typeOf(block) !== LIST) continue
        block.node.forEach((node, offset) => {
            if (node.firstChild?.isTextblock) lines.push({ node, pos: block.pos + 1 + offset, list: block, text: readPositions(node.firstChild) })
        })
    }
    return lines
}

/**
 * What stands there, with whatever people have changed.
 *
 * @returns {Array<{number: number|null, title: string, planned?: number, at: number|null, mark: string|null}>|null} null without an agenda
 */
export function readAgenda(editor) {
    const blocks = listAbove(editor.state.doc)
    const start = blocks.findIndex(block => isTitle(block) && isAgendaHeading(block.text))
    if (start < 0) return null
    const lines = []
    for (const block of blocks.slice(start + 1)) {
        if (isTitle(block)) break
        if (typeOf(block) === LIST) block.node.forEach(node => { if (node.firstChild?.isTextblock) lines.push(parseLine(readPositions(node.firstChild))) })
    }
    return lines.filter(({ title }) => title)
}

/** Nobody talks about these below this heading, see WRITTEN */
const NOT_HERE = ['before', 'notReached']
/** As people type them: "(10 Min.)", "1) Budget". In a numbered list of Text the number is no part of the text. */
const MINUTES = /\(\d{1,3}\s*min(?:\.|utes|uten)?\)$/i
const NUMBER = /^\d+[.)]\s+/
const DAY = new RegExp(`^(\\d+)\\. (?:${MONTHS.join(' ').split(' ').join('|')})(?!\\p{L})`, 'iu')
export const withoutMinutes = (title) => title.replace(MINUTES, '').trimEnd()

/**
 * What topics can begin with. People write an agenda in other lists than the bot as well.
 *
 * @returns {Array<{title: string, number: string, isOpen: boolean}>} number: "2.", or empty; isOpen: false for what was not talked
 *   about here. Empty without an agenda.
 */
export function listAgendaItems(doc) {
    const blocks = listAbove(doc)
    const levelOf = (block) => typeOf(block) === 'heading' ? block.node.attrs.level : Infinity
    const lists = blocks.flatMap((block, start) => {
        // Of any size: who types it does not know that the bot takes H2
        if (levelOf(block) === Infinity || !isAgendaHeading(block.text)) return []
        const end = blocks.findIndex((other, i) => i > start && levelOf(other) <= Math.max(2, levelOf(block)))
        const found = blocks.slice(start + 1, end < 0 ? undefined : end).filter(other => LISTS.includes(typeOf(other)))
        return found.length ? [found] : []
    })[0] ?? []
    const items = []
    /** Further in may be remarks about an item, or Tab was pressed by mistake: they can be chosen, but are not proposed */
    function read(list, isTop) {
        const first = list.type.name === 'orderedList' ? list.attrs.start ?? 1 : null
        list.forEach((node, offset, i) => {
            if (node.firstChild?.isTextblock) {
                const text = listText(node.firstChild, false)[0].trim()
                // "20. Jänner: Fest", unless it is the twentieth item
                const day = text.match(DAY)?.[1]
                const number = day && Number(day) !== i + 1 ? '' : text.match(NUMBER)?.[0] ?? ''
                // With a number in front, so that none of the title is taken for one
                const { title, planned, at, mark } = parseLine(`0. ${text.slice(number.length)}`)
                const name = (planned ? title : withoutMinutes(title)).split('\n')[0].trim()
                if (name) items.push({ name, number, mark, place: first === null || !isTop ? null : `${first + i}.`, isOpen: isTop && !NOT_HERE.includes(mark) && (mark !== 'removed' || at !== null) })
            }
            node.forEach((child) => { if (LISTS.includes(child.type.name)) read(child, false) })
        })
    }
    lists.forEach(({ node }) => read(node, true))
    // "3. Quartal" alone among others
    const counted = items.filter(({ place, mark }) => place === null && mark !== 'removed')
    const hasNumbers = counted.filter(({ number }) => number).length * 2 > counted.length
    return items.map(({ name, number, place, isOpen }) => {
        const isCounted = place === null && hasNumbers
        return { title: cleanTitle(isCounted ? name : number + name), number: isCounted ? number.trim() : place ?? '', isOpen }
    })
}

/** @returns {string|null} the word above it. Everybody in the call reads the same one, whatever language their page has. */
export const readAgendaTitle = (editor) => listAbove(editor.state.doc).find(block => isTitle(block) && isAgendaHeading(block.text))?.text.trim() ?? null

const WORDS = /[\p{L}\p{N}]{3,}/gu
/** Somebody has corrected a title and its number is gone as well */
export function isAlike(a, b) {
    const [one, other] = [a, b].map(text => new Set(text.toLowerCase().match(WORDS)))
    const size = Math.min(one.size, other.size)
    return size > 0 && [...one].filter(found => other.has(found)).length / size > 0.5
}

/**
 * Which line of the document belongs to which entry. Exactly as written comes first, then similar words, then the same number: a line of
 * somebody else may have the same one.
 *
 * @param {Array<object>} entries see writeAgenda()
 * @returns {Map<number, object>} by the ID of the entry
 */
function findLines(doc, entries) {
    const free = listLines(doc)
    const found = new Map()
    const take = (belongs) => {
        for (const entry of entries) {
            if (!entry.written || found.has(entry.id)) continue
            const place = free.findIndex(line => belongs(line, entry))
            if (place >= 0) found.set(entry.id, free.splice(place, 1)[0])
        }
    }
    take((line, { written }) => line.text === written.text)
    const hasNumber = (line, { written }) => written.number !== null && line.text.startsWith(numberText(written.number))
    const hasWords = (line, { written }) => isAlike(parseLine(line.text).title, parseLine(written.text).title)
    take((line, entry) => hasNumber(line, entry) && hasWords(line, entry))
    take(hasWords)
    take(hasNumber)
    return found
}

/** As people call it: whoever has corrected a title in the agenda means the topic as well */
export function titleOf({ title, written, isGone }) {
    if (!written || isGone || !written.text || written.text === NOWHERE.text) return title
    const line = parseLine(written.text)
    return (line.planned && !written.planned ? line.title + planText(line.planned) : line.title).trim() || title
}

/** What is new or different stands in a paragraph of its own; positions are those behind the change before */
function changeText(editor, line, change) {
    const start = line.pos + 2
    const { tr, schema } = editor.state
    const insert = (at, text, marks) => { if (text) tr.insert(start + at, schema.text(text, marks)) }
    change({ insert, remove: (from, to) => { if (to > from) tr.delete(start + from, start + to) } })
    if (tr.docChanged) dispatch(editor, tr)
}

function itemOf(schema, entry) {
    const { strong } = markMaker(schema)
    const pieces = [schema.text(`${numberText(entry.number)}${entry.title}${planText(entry.planned)}${timeText(entry.at)}`)]
    if (entry.mark) pieces.push(schema.text(DASH), schema.text(word(entry.mark), isNow(entry.mark) ? strong() : undefined))
    return schema.nodes.listItem.create(null, [schema.nodes.paragraph.create(null, pieces)])
}
/** tail is what stands behind it for the mark: later, the page may have another language */
const written = ({ number, title, planned, at, mark }) => ({ number, title, planned, at, mark, tail: tailOf(mark), text: `${numberText(number)}${title}${planText(planned)}${timeText(at)}${tailOf(mark)}`, isTheirs: false })

/** Where the planned minutes change, null if they do not, or if people have changed or removed them */
function changePlan(text, before, entry) {
    if (!entry.planned || before.planned === entry.planned) return null
    const old = planText(before.planned)
    const plan = planText(entry.planned)
    if (old) {
        // "(10 min)" may be a part of the title as well
        const isThere = text.split(old).length > before.title.split(old.trim()).length
        return isThere ? { from: text.lastIndexOf(old), old, plan } : null
    }
    const behind = [timeText(entry.at), tailOf(entry.mark)].filter(Boolean).map(part => text.lastIndexOf(part)).find(at => at >= 0)
    return { from: behind ?? text.trimEnd().length, old, plan }
}

/** Bring one line up to date. Only what Scribe has written itself is replaced. */
function updateLine(editor, line, entry) {
    const before = entry.written
    const isTheirs = before.isTheirs || line.text !== before.text || (before.isFound && before.title !== entry.title)
    const { strong } = markMaker(editor.state.schema)
    let { text } = line
    changeText(editor, line, ({ insert, remove }) => {
        // From the end to the beginning, so that the other places stay right
        const time = before.at === null ? timeText(entry.at) : ''
        if (before.mark !== entry.mark || time) {
            const from = before.tail ? text.lastIndexOf(before.tail) : -1
            if (from >= 0) {
                remove(from, from + before.tail.length)
                text = text.slice(0, from) + text.slice(from + before.tail.length)
            }
            const bare = text.trimEnd().length || text.length
            const mark = entry.mark ? word(entry.mark) : ''
            // One behind the other at the same place, the last one first
            insert(bare, mark, isNow(entry.mark) ? strong() : undefined)
            insert(bare, `${time}${mark && DASH}`)
            text = `${text.slice(0, bare)}${time}${mark && DASH}${mark}${text.slice(bare)}`
        }
        const change = changePlan(text, before, entry)
        if (change) {
            remove(change.from, change.from + change.old.length)
            insert(change.from, change.plan)
            text = text.slice(0, change.from) + change.plan + text.slice(change.from + change.old.length)
        }
        const number = numberText(before.number)
        if (!isTheirs && before.title !== entry.title) {
            remove(number.length, number.length + before.title.length)
            insert(number.length, entry.title)
            text = number + entry.title + text.slice(number.length + before.title.length)
        }
        if (before.number !== entry.number && text.startsWith(number)) {
            remove(0, number.length)
            insert(0, numberText(entry.number))
            text = numberText(entry.number) + text.slice(number.length)
        }
    })
    entry.written = { number: entry.number, title: entry.title, planned: entry.planned, at: entry.at, mark: entry.mark, tail: tailOf(entry.mark), text, isTheirs }
}

/** Where a new agenda belongs: below the line under the date */
function placeOf(doc) {
    const blocks = listAbove(doc)
    const line = blocks.find(block => typeOf(block) === 'horizontalRule')
    if (line) return endOf(line)
    const last = blocks.at(-1)
    const next = blocks.find(block => isTitle(block)) ?? (last && !last.text && typeOf(last) === 'paragraph' ? last : null)
    return next ? next.pos : last ? endOf(last) : 0
}

/**
 * The agenda gives the document its structure as well, see placeOf() in notesDocument.js. If people have written something between
 * the date and the first section, the heading above what was said is a change of its own.
 */
function writeTranscriptTitle(editor) {
    const { doc, schema, tr } = editor.state
    const last = listAbove(doc).at(-1)
    const isEmptyEnd = typeOf(last) === 'paragraph' && !last.text && endOf(last) === doc.content.size
    dispatch(editor, tr.insert(isEmptyEnd ? last.pos : endOf(last), schema.nodes.heading.create({ level: 2 }, schema.text(headingFor('transcript')))))
}
/** Nobody has written an overview or a heading above the first section yet */
const needsTranscriptTitle = (doc) => {
    const above = listAbove(doc)
    const isLast = (block) => block === above.at(-1) && above.length < listBlocks(doc).length
    return !above.some(block => isTitle(block) && !isAgendaHeading(block.text) && (isHeadingOf('overview', block.text) || isTranscriptTitle(block) || isLast(block)))
}

/** A line goes, and the list with the heading if nothing else is in it */
function removeLine(editor, { node, pos, list }) {
    const { tr, doc } = editor.state
    if (list.node.childCount > 1) return dispatch(editor, tr.delete(pos, pos + node.nodeSize))
    const blocks = listBlocks(doc)
    const place = blocks.findIndex(block => block.pos === list.pos)
    const heading = blocks[place - 1]
    const isAlone = !blocks[place + 1] || typeOf(blocks[place + 1]) !== LIST
    const isAll = heading && isAlone && isTitle(heading) && isAgendaHeading(heading.text)
    // The heading of the transcript goes with it if there is no overview
    const next = blocks[place + 1]
    const behind = blocks[place + 2]
    const isNeeded = !isAll || !next || !isTranscriptTitle(next) || listAbove(doc).some(block => isTitle(block) && isHeadingOf('overview', block.text))
        || (behind && findTranscript(blocks) !== place + 2 && (behind.text || blocks[place + 3]))
    dispatch(editor, tr.delete(isAll ? heading.pos : list.pos, endOf(isNeeded ? list : next)))
}

/**
 * Write the agenda, or bring it up to date.
 *
 * @param {object} editor of TipTap
 * @param {Array<{id: number, number: number|null, title: string, planned?: number|null, at: number|null, mark: string|null, isWithdrawn?: boolean, written?: object|null, isGone?: boolean}>} entries
 *   in their order. at: seconds since the transcript began; isWithdrawn: taken off before anybody has talked about it, so its line goes.
 *   written is what Scribe has written last, and isGone that somebody has deleted the line. Both are changed here.
 * @param {string} [language] of the bot, for the heading. One that stands there already stays.
 */
export function writeAgenda(editor, entries, language) {
    const known = entries.filter(entry => entry.written)
    const lines = findLines(editor.state.doc, entries)
    for (const entry of known) entry.isGone = !lines.has(entry.id)
    const isNew = !known.length

    for (const entry of known.filter(({ isWithdrawn, isGone }) => isWithdrawn && !isGone)) {
        const line = findLines(editor.state.doc, entries).get(entry.id)
        // Whatever people have written there stays, as with an item somebody has talked about
        const isOurs = line.text === entry.written.text && !entry.written.isTheirs && line.node.childCount === 1
        if (!isOurs) continue
        removeLine(editor, line)
        entry.isGone = true
    }

    const wanted = entries.filter(({ isWithdrawn, isGone, written }) => !isWithdrawn || (written && !isGone))
    if (isNew) {
        if (!wanted.length) return
        const { schema, tr, doc } = editor.state
        const items = wanted.map(entry => itemOf(schema, entry))
        const list = () => schema.nodes[LIST].create(null, items)
        // Lines of their own may still stand below the heading
        const above = listAbove(doc)
        const place = above.findIndex(block => isTitle(block) && isAgendaHeading(block.text))
        const next = above[place + 1]
        const at = placeOf(doc)
        const end = above.findLast(({ text, node }) => text || node.type.name !== 'paragraph')
        const isWanted = needsTranscriptTitle(doc)
        // In one insertion if nothing stands in between
        const isDirect = place < 0 && isWanted && (!end || endOf(end) <= at)
        const title = (level, text) => schema.nodes.heading.create({ level }, schema.text(text))
        if (place < 0) tr.insert(at, [title(2, agendaTitle(language)), list(), ...(isDirect ? [title(2, headingFor('transcript'))] : [])])
        else if (next && typeOf(next) === LIST) tr.insert(next.pos + 1, items)
        else tr.insert(endOf(above[place]), list())
        dispatch(editor, tr)
        if (isWanted && !isDirect) writeTranscriptTitle(editor)
        for (const entry of wanted) entry.written = written(entry)
        return
    }

    // First everything that stands there already, then what is new: its place depends on them
    for (const entry of wanted.filter(entry => entry.written && !entry.isGone)) {
        const line = findLines(editor.state.doc, entries).get(entry.id)
        if (line) updateLine(editor, line, entry)
    }
    let previous = null
    for (const entry of wanted) {
        if (entry.isGone) continue
        const { schema, doc } = editor.state
        const all = findLines(doc, wanted)
        const before = previous && all.get(previous.id)
        if (!entry.written) {
            const next = wanted.slice(wanted.indexOf(entry) + 1).map(({ id }) => all.get(id)).find(Boolean)
            // Somebody has deleted all of it, so nobody wants it here
            if (!before && !next) { entry.isGone = true; continue }
            dispatch(editor, editor.state.tr.insert(before ? before.pos + before.node.nodeSize : next.pos, itemOf(schema, entry)))
            entry.written = written(entry)
        } else if (before && all.get(entry.id)?.pos < before.pos) {
            const line = all.get(entry.id)
            // Two changes, not one, see changeNote(). It takes along what people have written there.
            dispatch(editor, editor.state.tr.insert(before.pos + before.node.nodeSize, line.node))
            dispatch(editor, editor.state.tr.delete(line.pos, line.pos + line.node.nodeSize))
        }
        previous = entry
    }
}

/** Behind the title, maybe with a remark of somebody after it, and in the language the page had then. '' if somebody has taken it away. */
function findTail(text, mark) {
    const { key, minutes } = splitMark(mark ?? '')
    const places = mark ? WRITTEN[key].map(name => DASH + name.replace('{minutes}', minutes)).map(tail => [text.lastIndexOf(tail), tail]) : []
    const [from, tail] = places.sort(([a], [b]) => b - a)[0] ?? [-1, '']
    return from < 0 ? '' : tail
}

/** Somebody has deleted its line */
const NOWHERE = { number: null, title: '', at: null, mark: null, tail: '', text: '\0', isTheirs: true }

/**
 * After the page was loaded anew, or when a transcript goes on: find the lines again. The browser has not kept any titles, they
 * may be nobody's business on a shared computer, only what keepAgenda() gives. Without that, equal titles have to do.
 *
 * @param {Array<object>} entries without `written`. Their title is null until the bot has told it.
 */
export function adoptAgenda(editor, entries) {
    const free = listLines(editor.state.doc).map(({ text }) => ({ text, ...parseLine(text) }))
    if (!free.length && !entries.some(({ kept }) => kept)) return
    const found = new Map()
    const take = (belongs) => {
        for (const entry of entries) {
            const place = found.has(entry.id) || entry.kept?.isGone ? -1 : free.findIndex(line => belongs(line, entry))
            if (place >= 0) found.set(entry.id, free.splice(place, 1)[0])
        }
    }
    take((line, { kept }) => kept && line.number === kept.number && line.at === kept.at && line.mark === kept.mark)
    take((line, { kept }) => kept && kept.number !== null && line.number === kept.number)
    const hasRest = ({ text }, { at, mark }) => text.includes(timeText(at)) && (!mark || findTail(text, mark) !== '')
    take((line, { kept }) => kept && kept.at !== null && line.number === null && hasRest(line, kept))
    take((line, { title }) => title !== null && line.title === title)
    for (const entry of entries) {
        const line = found.get(entry.id)
        if (line) {
            const { number, text } = line
            // "(5 min)" was a part of the title if Scribe has not written any planned minutes there
            const isTitle = line.planned && entry.kept && !entry.kept.planned
            const title = isTitle ? line.title + planText(line.planned) : line.title
            const planned = entry.kept ? entry.kept.planned : line.planned
            // Another browser has seen the first start
            if (!entry.kept && (line.mark === 'again' || (line.at !== null && entry.at - line.at > SAME_START_S))) Object.assign(entry, { isAgain: true, took: null })
            // What Scribe has written there, wherever it stands now: people write remarks behind it, or take it away
            const { at, mark } = entry.kept ?? line
            // The bot may not know this item any more. Then nobody can tell whether these are still its words.
            const isUnknown = entry.title === null
            entry.title ??= title
            entry.at ??= at ?? line.at
            if (!entry.isRemoved) entry.number ??= number
            // Whether somebody has corrected the title meanwhile is only known from the title of the bot
            entry.written = { number, title, planned, at: at ?? line.at, mark, tail: findTail(text, mark), text, isTheirs: isUnknown || Boolean(entry.kept?.isTheirs), isFound: true }
        } else if (entry.kept) entry.written = NOWHERE
        delete entry.kept
    }
}

/** What the browser has to know to go on with an agenda: no titles. See adoptAgenda(). */
export const keepAgenda = (entries) => entries.map(({ id, planned, at, early, took, isAgain, isDone, isBefore, isRemoved, isPresent, isGone, topicAt, written }) => ({
    id, planned, at, early, took, isAgain, isDone, isBefore, isRemoved, isPresent, topicAt,
    ...(written && { kept: { number: written.number, planned: written.planned, at: written.at, mark: written.mark, isTheirs: written.isTheirs, isGone: Boolean(isGone) } }),
}))

/**
 * Do something above what somebody is reading, without moving it. Whoever follows the end notices nothing in any case. In a
 * window of Text alone, only the browser can do that.
 */
export function holdView(editor, change) {
    const page = editor.view.dom
    const scroller = page?.isConnected ? scrollerOf(page) : null
    if (!scroller || !scroller.clientHeight) return change()
    const top = scroller.getBoundingClientRect().top
    const first = [...page.children].findIndex(element => parseHeading(element.textContent))
    // The agenda itself may be in sight: then what was said stays, if it is in sight as well
    const held = first < 0 ? null : [...page.children].slice(first).find(element => element.getBoundingClientRect().bottom > top)
    if (!held || held.getBoundingClientRect().top > top + scroller.clientHeight) return change()
    const place = held.getBoundingClientRect().top
    const anchoring = scroller.style.overflowAnchor
    scroller.style.overflowAnchor = 'none' // The browser tries the same, but not at the beginning of a page
    try {
        return change()
    } finally {
        if (held.isConnected) scroller.scrollTop += held.getBoundingClientRect().top - place
        requestAnimationFrame(() => { scroller.style.overflowAnchor = anchoring })
    }
}
