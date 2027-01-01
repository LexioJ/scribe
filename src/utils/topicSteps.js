/**
 * Most people say first what comes next and then press the key, so the heading of a new topic comes a sentence or two too late.
 * Here it goes up and down again, one sentence with each step. Where somebody else has spoken, the border of a section is a step.
 *
 * A heading in the middle of a section divides it: its end gets a line with name and time of its own. There is never more than one
 * such place for a topic (`divided`). As soon as the heading has left the section, that one is as it was before.
 */
import { listGroups, splitSentences } from './sections.js'
import { findOthers, isAlone } from './othersWriting.js'
import { cleanTitle } from './agendaDocument.js'
import { isDivider, listBlocks, listLateParts, parseHeading, readSpoken, readText, timeRange, TIME_RANGE } from './transcriptDocument.js'

export const Direction = Object.freeze({ EARLIER: 'earlier', LATER: 'later', /** Below the section it divides, which becomes one again */ OUT: 'out', /** … and the heading itself goes */ GONE: 'gone' })
/** Nothing has changed: the topic before would have nothing left, or this is where the transcript begins */
export const LIMIT = 'limit'
/** … or somebody else is writing in what would be written anew, and their words would be lost */
export const BUSY = 'busy'
/** … or Text takes no changes just now */
export const REFUSED = 'refused'
/** … or somebody has opened the document meanwhile, and nothing is divided any more, see beginOfPassage() */
export const SHARED = 'shared'

const isEmpty = ({ isTextblock, text }) => isTextblock && !text.trim()
const isBorder = ({ node, text }) => ['heading', 'horizontalRule'].includes(node.type.name) || parseHeading(text) !== null
const childrenOf = (node) => { const all = []; node.forEach(child => all.push(child)); return all }

/** Where a sentence begins in a text, except for the first one. Without any full stop, what the recognizer has delivered at once counts as one. */
function listStarts(text, pieces) {
    const words = [...text.matchAll(/\S+/g)]
    const starts = []
    let count = 0
    for (const sentence of splitSentences(text).slice(0, -1)) starts.push(words[count += sentence.split(' ').length].index)
    if (starts.length || /[.!?…。！？]["“”»«)]*\s*$/.test(text)) return starts
    let from = 0
    for (const piece of pieces.map(piece => piece.trim())) {
        const at = piece ? text.indexOf(piece, from) : -1
        if (at < 0 || (at > 0 && /\S/.test(text[at - 1]))) continue
        if (at > 0) starts.push(at)
        from = at + piece.length
    }
    return starts
}

/** @returns {Array<{i: number, at: number, rest: string, share: number}>} the places between two sentences: paragraph, letter, and what stands behind it */
function listPlaces(paragraphs, pieces, chosen = null) {
    const spoken = paragraphs.map(node => ({ isText: node.type.name === 'paragraph', text: node.isTextblock ? readSpoken(node).text : '' }))
    const total = spoken.reduce((sum, { text }) => sum + text.length, 0) || 1
    let before = 0
    return spoken.flatMap(({ isText, text }, i) => {
        // An empty paragraph is no step
        const starts = text.trim() || !paragraphs[i].isTextblock ? [...(before || i ? [0] : []), ...(isText ? listStarts(text, pieces) : [])] : []
        // Somebody has chosen this word, so it counts as well, see divideAt()
        const own = chosen && isText ? text.length - chosen.length + restOf(spoken, i + 1) : -1
        if (own > 0 && own < text.length && !starts.includes(own) && [text.slice(own), ...spoken.slice(i + 1).map(({ text }) => text)].join(' ').trim() === chosen) starts.push(own)
        const places = starts.toSorted((a, b) => a - b).map(at => ({ i, at, share: (before + at) / total, rest: [text.slice(at), ...spoken.slice(i + 1).map(({ text }) => text)].join(' ').trim() }))
        before += text.length
        return places
    }).filter(({ share }) => share > 0)
}

/** How much of a text stands in the paragraphs from `i` on, with the spaces between them */
const restOf = (spoken, i) => spoken.slice(i).map(({ text }) => ` ${text}`).join('').trimEnd().length

function withTimes(schema, { node }, startTime, endTime) {
    const parts = childrenOf(node)
    const i = parts.findIndex(part => part.isText && TIME_RANGE.test(part.text))
    if (i < 0) return null
    return schema.nodes.paragraph.create(null, parts.with(i, schema.text(parts[i].text.replace(TIME_RANGE, timeRange({ startTime, endTime })), parts[i].marks)))
}

function divideParagraph(schema, node, at) {
    const { text, places } = readSpoken(node)
    return [node.cut(0, places[text.slice(0, at).trimEnd().length]), node.cut(places[at])]
}
/** What stood where a paragraph was divided and is in neither half: mostly a space, and nothing where nobody writes any */
const gapAt = (node, at) => readSpoken(node).text.slice(0, at).match(/\s*$/)[0]
const joinParagraphs = (schema, one, other, gap = ' ') => schema.nodes.paragraph.create(null, [...childrenOf(one), ...(gap ? [schema.text(gap)] : []), ...childrenOf(other)])

/** What stands from a paragraph on, until the next border */
function readBody(blocks, from) {
    const next = blocks.findIndex((block, k) => k >= from && isBorder(block))
    let end = next < 0 ? blocks.length : next
    // Text keeps an empty line at the end of the document
    while (end > from && isEmpty(blocks[end - 1])) end--
    return { body: blocks.slice(from, end), last: end - 1 }
}
/** Heading and paragraphs of a section, whose heading stands at `i` */
function readSection(blocks, i) {
    const { name, start, end: until } = parseHeading(blocks[i].text)
    return { head: blocks[i], name, start, until, ...readBody(blocks, i + 1) }
}

/**
 * One small change after the other, instead of one for all: Text compares the document before and after each of them from both ends.
 * If the heading only goes, and then only comes, every paragraph stays the one it was, with what others are typing there.
 *
 * @param {number} from index of the first block
 * @param {Array<object>} old what stands there
 * @param {Array<object>} nodes what shall stand there
 */
function writeBlocks(editor, from, old, nodes, send) {
    const replace = (i, count, more) => {
        const { doc, tr } = editor.state
        let pos = 0
        for (let k = 0; k < i; k++) pos += doc.child(k).nodeSize
        let size = 0
        for (let k = i; k < i + count; k++) size += doc.child(k).nodeSize
        send(more.length ? tr.replaceWith(pos, pos + size, more) : tr.delete(pos, pos + size))
    }
    // The longest row of blocks that stay
    const rows = Array.from({ length: old.length + 1 }, () => Array(nodes.length + 1).fill(0))
    for (let i = old.length - 1; i >= 0; i--) for (let k = nodes.length - 1; k >= 0; k--) rows[i][k] = old[i] === nodes[k] ? rows[i + 1][k + 1] + old[i].nodeSize : Math.max(rows[i + 1][k], rows[i][k + 1])
    const jobs = []
    for (let i = 0, k = 0; i < old.length || k < nodes.length;) {
        if (i < old.length && old[i] === nodes[k] && rows[i][k] === rows[i + 1][k + 1] + old[i].nodeSize) {
            i++
            k++
            continue
        }
        const [goneAt, comeAt] = [i, k]
        while (i < old.length && rows[i][k] === rows[i + 1][k]) i++
        while (k < nodes.length && rows[i][k] === rows[i][k + 1]) k++
        const [gone, come] = [old.slice(goneAt, i), nodes.slice(comeAt, k)]
        // A paragraph that becomes shorter or gets other times is still the same one
        let same = 0
        while (same < Math.min(gone.length, come.length) && gone[same].type === come[same].type) same++
        jobs.push({ goneAt, comeAt, gone, come, same })
    }
    // First everything goes. Text knows a block by its object, and with the same heading in two places it writes all in between anew.
    for (const { goneAt, gone, come, same } of jobs.toReversed()) {
        if (gone.length > same) replace(from + goneAt + same, gone.length - same, [])
        for (let n = 0; n < same; n++) replace(from + goneAt + n, 1, [come[n]])
    }
    for (const { comeAt, come, same } of jobs) if (come.length > same) replace(from + comeAt + same, 0, come.slice(same))
}

/**
 * @param {object} editor of TipTap
 * @param {{own: string, pos?: number}} topic its title, and where it stands. Without that the last one with this title is meant.
 * @param {string} direction see Direction
 * @param {object} known
 * @param {object|null} known.divided from the step before
 * @param {(sections: Array<{start: number, until: number, text: string}>) => string[]} known.listPieces what the recognizer has delivered at once
 * @param {(sections: Array<{start: number, until: number, text: string}>, rest: string) => {startTime: number, endTime: number}|null} known.findTimes
 *   when this end of a section was said, and until when what stands before it. Otherwise it is only guessed.
 * @param {boolean} known.isOver the transcript is finished: a topic goes as far down as people like, but never below the last words, where it would
 *   be none any more, and not past the next one
 * @param {object|null} known.words from the step before, whatever `divided` has become: where it stood in a section that is no step by itself
 * @returns {{tr: object, divided: object|null, words: object|null, heading: object, sections: Array, rest: string|null, begins: number|null, quote: string}|string}
 *   write() sends it to the editor, a small change at a time, see writeBlocks(); tr is the same as a single one. Or LIMIT or BUSY
 */
export function stepTopic(editor, { own, pos }, direction, { divided = null, words = null, isOver = false, listPieces = () => [], findTimes = () => null } = {}) {
    const { doc, schema, tr } = editor.state
    const blocks = listBlocks(doc)
    const late = listLateParts(doc).flat().map(({ pos }) => pos)
    const h = blocks.findLastIndex(block => isDivider(block) && readText(block.node).trim() === own && (pos === undefined || block.pos === pos))
    if (h < 0) return LIMIT
    const isDown = direction !== Direction.EARLIER

    const first = blocks.findIndex((block, i) => i > h && !isEmpty(block))
    const u = blocks.findLastIndex((block, i) => i < h && isBorder(block))
    const above = u >= 0 && parseHeading(blocks[u].text) ? { ...readSection(blocks, u), body: blocks.slice(u + 1, h) } : null
    const below = first >= 0 && parseHeading(blocks[first].text) ? readSection(blocks, first) : null
    const isOurs = Boolean(divided && above && below && above.name === below.name && above.start === divided.start && above.until === divided.until && below.start === divided.cut)
    const isOut = [Direction.OUT, Direction.GONE].includes(direction)
    if (isOut && !isOurs) return LIMIT
    // Somebody has put it into the middle of what one person says
    const isBare = !isOurs && first >= 0 && !isBorder(blocks[first])
    if (isBare && !(isOver && above)) return LIMIT
    const rest = isBare ? readBody(blocks, first) : null
    const sections = isOurs ? [above, below] : isBare ? [{ ...above, body: [...above.body, ...rest.body] }] : [isDown ? below : above]
    if (!sections[0]) return LIMIT

    const known = sections.map(({ start, until, body }) => ({ start, until, text: body.map(({ text }) => text).join(' ') }))
    const pieces = listPieces(known)
    const nodesOf = ({ body }) => body.map(({ node }) => node)
    let paragraphs = nodesOf(sections[0])
    // Where the heading stands in them now: paragraph and letter. Otherwise it is outside of this section.
    let now = isBare ? { i: above.body.length, at: 0 } : null
    if (isOurs) {
        const more = nodesOf(below)
        const isOne = divided.isInside && [paragraphs.at(-1), more[0]].every(node => node?.type.name === 'paragraph' && node.content.size)
        now = isOne ? { i: paragraphs.length - 1, at: readSpoken(paragraphs.at(-1)).text.length + (divided.gap ?? ' ').length } : { i: paragraphs.length, at: 0 }
        paragraphs = isOne ? [...paragraphs.slice(0, -1), joinParagraphs(schema, paragraphs.at(-1), more[0], divided.gap), ...more.slice(1)] : [...paragraphs, ...more]
    }
    const { head, start } = sections[0]
    const { until } = sections.at(-1)
    // It may come back to a section it has left
    const isKnown = words?.start === start && words.until === until
    let chosen = (isOurs ? divided.chosen : isKnown ? words.chosen : null) ?? null
    const here = isOurs ? below.body.map(({ text }) => text).join(' ').trim() : ''
    // Only as far as this topic goes: a heading somebody has written into the same speech may stand behind it
    if (here && !words && chosen?.startsWith(here)) chosen = here
    // Nobody knows it exactly, and guessed anew it would be another one
    const chosenTimes = here && here === chosen ? { startTime: divided.cut, endTime: divided.until } : isOurs || isKnown ? words?.chosenTimes ?? null : null
    const bareAt = (isBare ? above.body.length : isKnown ? words.bareAt : null) ?? null
    const places = listPlaces(paragraphs, pieces, chosen)
    // Directly below the name, where nobody begins a sentence otherwise
    if (bareAt === 0) places.unshift({ i: 0, at: 0, share: 0, rest: paragraphs.map(node => node.isTextblock ? readSpoken(node).text : '').join(' ').trim() })
    const isBefore = ({ i, at }) => i < now.i || (i === now.i && at < now.at)
    const before = now ? places.filter(isBefore).length : isDown ? 0 : places.length
    const isAtPlace = now && places.some(({ i, at }) => i === now.i && at === now.at)
    const next = isOut ? places.length : isDown ? before + Number(isAtPlace) : before - 1
    // The topic before would have nothing left, and vanish from the timeline
    if (next < 0 && blocks.slice(0, u).findLast(block => !isEmpty(block)) && isDivider(blocks.slice(0, u).findLast(block => !isEmpty(block)))) return LIMIT

    const whole = isOurs ? withTimes(schema, head, start, until) : head.node
    if (!whole) return LIMIT
    const isWhole = isOurs || isBare // all of the section is written, from its name on
    const heading = [blocks[h].node, ...(isDown || isWhole ? blocks.slice(h + 1, first).map(({ node }) => node) : [])]
    const cut = places[next]
    let nodes
    let border = null
    let begins = null
    let quote = ''
    if (!cut) {
        nodes = next < 0 ? [...heading, whole, ...paragraphs] : [whole, ...paragraphs, ...(direction === Direction.GONE ? [] : heading)]
        const from = blocks.findIndex((block, i) => i > (isBare ? rest.last : isDown || isOurs ? below.last : h) && !isEmpty(block))
        const following = from >= 0 && parseHeading(blocks[from].text) ? readSection(blocks, from) : null
        if (next < 0) [begins, quote] = [start, paragraphs.map(node => readText(node)).join(' ')]
        // Nothing would stand below it any more, or the next topic begins there
        else if (isOver && !following && direction === Direction.LATER) return LIMIT
        else if (following) [begins, quote] = [following.start, following.body.map(({ text }) => text).join(' ')]
    } else if (cut.i === bareAt && cut.at === 0) {
        nodes = [whole, ...paragraphs.slice(0, cut.i), ...heading, ...paragraphs.slice(cut.i)]
        begins = Math.round(start + (until - start) * cut.share)
        quote = cut.rest
    } else {
        const guess = Math.round(start + (until - start) * cut.share)
        const { startTime, endTime } = findTimes(known, cut.rest) ?? (cut.rest === chosen ? chosenTimes : null) ?? { startTime: guess, endTime: guess }
        const heads = [withTimes(schema, head, start, endTime), withTimes(schema, head, startTime, until)]
        if (!heads.every(Boolean)) return LIMIT
        const paragraph = paragraphs[cut.i]
        const [end, begin] = cut.at ? divideParagraph(schema, paragraph, cut.at) : [null, paragraph]
        nodes = [heads[0], ...paragraphs.slice(0, cut.i), ...(end ? [end] : []), ...heading, heads[1], begin, ...paragraphs.slice(cut.i + 1)]
        border = { start, until: Math.floor(endTime), cut: Math.floor(startTime), isInside: cut.at > 0, gap: gapAt(paragraph, cut.at), chosen }
        begins = border.cut
        quote = cut.rest
    }

    const from = isDown && !isWhole ? h : u
    const to = isBare ? rest.last : isDown || isOurs ? below.last : h
    // Decisions that have landed there would go with it, see lateOverview.js
    if (blocks.slice(from, to + 1).some(block => late.includes(block.pos))) return LIMIT
    // What stays the same is not touched: somebody may have the cursor there
    const old = blocks.slice(from, to + 1).map(({ node }) => node)
    let same = 0
    while (same < Math.min(old.length, nodes.length) && old[same] === nodes[same]) same++
    let end = 0
    while (end < Math.min(old.length, nodes.length) - same && old.at(-1 - end) === nodes.at(-1 - end)) end++
    const [begin, last] = [blocks[from + same], blocks[to - end]]
    // Text compares block by block, and writes a paragraph that comes to another place anew: what somebody else is typing there would go
    const isWritten = findOthers(editor)
    if (!isAlone(editor) && blocks.slice(from + same, to - end + 1).some(({ node }) => isWritten(node))) return BUSY
    tr.replaceWith(begin.pos, last.pos + last.node.nodeSize, nodes.slice(same, nodes.length - end))
    const write = (send) => writeBlocks(editor, from + same, old.slice(same, old.length - end), nodes.slice(same, nodes.length - end), send)
    return { tr, write, divided: border, words: chosen !== null || bareAt !== null ? { start, until, chosen, chosenTimes, bareAt } : words, heading: blocks[h].node, sections: known, rest: border ? cut.rest : null, begins, quote: splitSentences(quote)[0] ?? '' }
}

/**
 * While others have the document open nothing is divided: the topic goes over a whole section. Only its heading changes its place, so
 * no spoken word is touched, whatever others are doing there. It comes first and goes afterwards, each as a change of its own: Yjs
 * knows no moving, and if something goes wrong in between it rather stands there twice.
 *
 * @param {string} own its title, the last one with it is meant
 * @param {string} direction EARLIER or LATER
 * @param {number|null} [begunAt] never below what was said after this second
 * @param {object} [options]
 * @param {number} [options.pos] of its heading, if there are several with this title
 * @param {boolean} [options.isOver] the transcript is finished: never so far down that nothing is left below it
 * @returns {{write: Function, begins: number|null, quote: string}|string} see stepTopic()
 */
export function passSection(editor, own, direction, begunAt = null, { pos: wanted, isOver = false } = {}) {
    const { doc } = editor.state
    const blocks = listBlocks(doc)
    const late = listLateParts(doc).flat().map(({ pos }) => pos)
    const h = blocks.findLastIndex(block => isDivider(block) && readText(block.node).trim() === own && (wanted === undefined || block.pos === wanted))
    if (h < 0) return LIMIT
    const isDown = direction !== Direction.EARLIER
    const i = isDown
        ? blocks.findIndex((block, k) => k > h && !isEmpty(block))
        : blocks.findLastIndex((block, k) => k < h && isBorder(block))
    if (i < 0 || !parseHeading(blocks[i].text)) return LIMIT
    const section = readSection(blocks, i)
    // Sentences and passages are steps of different length, if others have come or gone meanwhile
    if (isDown && begunAt !== null && section.start > begunAt) return LIMIT
    const before = blocks.slice(0, i).findLast(block => !isEmpty(block))
    // The topic before would have nothing left
    if (!isDown && before && isDivider(before)) return LIMIT
    const [from, to] = isDown ? [h, section.last] : [i, h]
    if (blocks.slice(from, to + 1).some(({ pos }) => late.includes(pos))) return LIMIT
    const { node, pos } = blocks[h]
    if (!isAlone(editor) && findOthers(editor)(node)) return BUSY
    const last = blocks[section.last]
    const target = isDown ? last.pos + last.node.nodeSize : section.head.pos
    // A node of its own: Text knows each block by its object
    const copy = editor.state.schema.nodes.heading.create(node.attrs, childrenOf(node))
    const next = isDown ? blocks.slice(section.last + 1).find(block => !isEmpty(block)) : null
    const below = isDown ? next && parseHeading(next.text) ? readSection(blocks, blocks.indexOf(next)) : null : section
    if (isOver && !below) return LIMIT
    return {
        write(send) {
            send(editor.state.tr.insert(target, copy))
            const at = isDown ? pos : pos + copy.nodeSize
            send(editor.state.tr.delete(at, at + node.nodeSize))
        },
        begins: below?.start ?? null,
        quote: below ? splitSentences(below.body.map(({ text }) => text).join(' '))[0] ?? '' : '',
    }
}

/**
 * A topic begins exactly at a place somebody has chosen. In the middle of what one person says, it is divided there: the same person goes
 * on below the heading, with a time of their own. Nothing of the text changes.
 *
 * @param {object} editor of TipTap
 * @param {{pos: number, at: number, rest: string}} place see findTopicPlace(), not the beginning of a section
 * @param {string} title
 * @param {{findTimes: Function}} known see stepTopic()
 * @returns {{write: Function, divided: object, sections: Array, rest: string, begins: number}|string} the same as from stepTopic()
 */
export function divideAt(editor, { pos, at, rest }, title, { findTimes = () => null } = {}) {
    const { doc, schema } = editor.state
    const blocks = listBlocks(doc)
    const b = blocks.findIndex(block => block.pos === pos)
    const u = blocks.findLastIndex((block, i) => i < b && parseHeading(block.text))
    const name = cleanTitle(title)
    if (b < 0 || u < 0 || !name) return LIMIT
    const isEnd = ({ node, text }) => parseHeading(text) !== null || node.type.name === 'horizontalRule' || (node.type.name === 'heading' && node.attrs.level < 3)
    const next = blocks.findIndex((block, i) => i > u && isEnd(block))
    const body = blocks.slice(u + 1, next < 0 ? undefined : next)
    const { start, end: until } = parseHeading(blocks[u].text)
    const spoken = body.filter(block => !isDivider(block))
    const known = [{ start, until, text: spoken.map(({ text }) => text).join(' ') }]
    const count = (list) => list.reduce((sum, { text }) => sum + text.length, 0)
    const guess = Math.round(start + (until - start) * (count(spoken.filter(block => block.pos < pos)) + at) / (count(spoken) || 1))
    const { startTime, endTime } = findTimes(known, rest) ?? { startTime: guess, endTime: guess }
    const heads = [withTimes(schema, blocks[u], start, endTime), withTimes(schema, blocks[u], startTime, until)]
    if (!heads.every(Boolean)) return LIMIT
    const late = listLateParts(doc).flat().map(block => block.pos)
    if (blocks.slice(u, b + 1).some(block => late.includes(block.pos))) return LIMIT
    // Only these two are written anew, see writeBlocks()
    const isWritten = findOthers(editor)
    if (!isAlone(editor) && [blocks[u], blocks[b]].some(({ node }) => isWritten(node))) return BUSY

    const { node } = blocks[b]
    const [kept, begin] = at ? divideParagraph(schema, node, at) : [null, node]
    const old = blocks.slice(u, b + 1).map(block => block.node)
    const heading = schema.nodes.heading.create({ level: 4 }, schema.text(name))
    const nodes = [heads[0], ...old.slice(1, -1), ...(kept ? [kept] : []), heading, heads[1], begin]
    const divided = { start, until: Math.floor(endTime), cut: Math.floor(startTime), isInside: at > 0, gap: gapAt(node, at), chosen: rest }
    return { write: send => writeBlocks(editor, u, old, nodes, send), divided, sections: known, rest, begins: divided.cut }
}

/** The part of `segments` from which these neighbouring sections were written. null if they are not known: another transcript, or changed since. */
function findRange(segments, sections) {
    const groups = listGroups(segments)
    const isTimed = (group, { start, until }) => group && Math.floor(group.startTime) === start && Math.floor(group.endTime) === until
    const found = groups.flatMap((group, i) => sections.every((section, k) => isTimed(groups[i + k], section)) ? [i] : [])
    // The document only knows full seconds, and in one of them there is room for two short ones
    const words = (text) => text.match(/\S+/g)?.join(' ')
    const g = found.length > 1 ? found.find(i => sections.every((section, k) => words(section.text) === words(groups[i + k].text))) : found[0]
    if (g === undefined) return null
    const last = g + sections.length - 1
    return { from: groups[g].index, to: groups[last + 1]?.index ?? segments.length }
}

/** Where in `segments` the end of a section begins */
function findCut(segments, sections, rest) {
    const range = findRange(segments, sections)
    if (!range) return null
    let open = rest
    for (let i = range.to - 1; i >= range.from; i--) {
        const text = segments[i].text.trim()
        if (open.endsWith(text)) {
            open = open.slice(0, open.length - text.length).trimEnd()
            if (!open) return i > range.from ? { ...range, i, at: 0 } : null
        } else return text.endsWith(open) ? { ...range, i, at: segments[i].text.trimEnd().length - open.length } : null
    }
    return null
}
/** Nobody knows the exact moment within a segment */
const timeAt = ({ text, startTime, endTime }, at) => startTime + (endTime - startTime) * at / text.length

/** For stepTopic(): what is known about these sections from the running recording */
export const heardIn = (segments) => ({
    listPieces(sections) {
        const range = findRange(segments, sections)
        return range ? segments.slice(range.from, range.to).flatMap(({ text, pieces }) => pieces ?? [text]) : []
    },
    findTimes(sections, rest) {
        const cut = findCut(segments, sections, rest)
        if (!cut) return null
        if (cut.at) return { startTime: timeAt(segments[cut.i], cut.at), endTime: timeAt(segments[cut.i], cut.at) }
        const endTime = Math.max(...segments.slice(cut.from, cut.i).map(segment => segment.endTime))
        return { startTime: segments[cut.i].startTime, endTime }
    },
})

/**
 * The same division in what was heard, otherwise nobody would find these sections again: neither the next sentence nor the voice.
 *
 * @param {{sections: Array, rest: string|null}} step see stepTopic()
 * @returns {Array} new segments, none of the old ones is changed
 */
export function divideSegments(segments, { sections, rest }) {
    const range = findRange(segments, sections)
    if (!range) return segments
    const cut = rest === null ? null : findCut(segments, sections, rest)
    const own = segments.slice(range.from, range.to).flatMap((segment, k) => {
        const { byTopic, ...plain } = segment
        // The border from the step before goes
        const one = byTopic ? { ...plain, startsSection: byTopic.startsSection } : segment
        if (range.from + k !== cut?.i) return [one]
        const begin = (more) => ({ ...one, ...more, startsSection: true, byTopic: { startsSection: cut.at ? undefined : one.startsSection } })
        if (!cut.at) return [begin()]
        const border = timeAt(segment, cut.at)
        return [{ ...one, text: segment.text.slice(0, cut.at).trimEnd(), endTime: border }, begin({ text: segment.text.slice(cut.at), startTime: border })]
    })
    // The border behind it stays, also if only two words stand in front of it now, see groupSections()
    const [next, ...others] = segments.slice(range.to)
    return [...segments.slice(0, range.from), ...own, ...(next ? [{ ...next, startsSection: true }, ...others] : [])]
}
