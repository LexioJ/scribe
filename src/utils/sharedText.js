import { asOurs } from './othersWriting.js'

/**
 * Changes straight in the shared document, past the editor.
 *
 * The editor of Text compares a paragraph with the one before (updateYFragment() of @tiptap/y-tiptap), and only knows a text again if its
 * neighbours on both sides are still the same. As soon as a mention comes beside it or goes, it may throw the text away and write a new
 * one, however small the change is, and with it goes what somebody else is typing there: with a single text in the paragraph always.
 * Where a mention goes, the texts on both sides become one, and one of them is thrown away.
 *
 * Here only what is meant comes or goes, and every text stays itself. So wherever a mention comes or goes in a paragraph others may be
 * writing in, it happens here. Two texts beside each other are joined by the next change of this paragraph, by whoever makes it.
 */
const isMention = (part) => part.nodeName === 'mention'
const textOf = (part) => part.toDelta().map(({ insert }) => insert).join('')

/** The shared node of a paragraph. In between are lists and quotes, there both have the same children. */
function findShared(shared, node, pos) {
    let found = null
    // Asking for one after the other counts from the beginning every time
    const all = shared.toArray()
    let index = 0
    node.forEach((child, offset) => {
        const own = all[index++]
        if (found || !own || pos < offset || pos >= offset + child.nodeSize) return
        if (own.nodeName !== child.type.name) return
        found = child.isTextblock ? own : findShared(own, child, pos - offset - 1)
    })
    return found
}

/** @returns {Array<{part: object, from: number, to: number}>|null} where each part stands in what was said; null if it is something else, or another text */
function listParts(paragraph, text = null) {
    let at = 0
    let all = ''
    const parts = []
    for (const part of paragraph.toArray()) {
        const own = isMention(part) ? part.getAttribute('label') : part.toDelta ? textOf(part) : null
        if (typeof own !== 'string') return null
        parts.push({ part, from: at, to: at += own.length })
        all += own
    }
    return text === null || all === text ? parts : null
}

/** A part of a text as it is, with its bold words */
function cutDelta(part, from, to) {
    let at = 0
    return part.toDelta().flatMap(({ insert, attributes }) => {
        const own = insert.slice(Math.max(0, from - at), Math.max(0, to - at))
        at += insert.length
        return own ? [{ insert: own, ...(attributes ? { attributes } : {}) }] : []
    })
}

/** Somebody with an account in the place of a word. The text beside it is divided for that, and the longer part stays the one it was. */
function putMention(paragraph, { part, from: begin }, { from, to, mention }) {
    const [head, length] = [from - begin, textOf(part).length - (to - from)]
    if (to > from) part.delete(head, to - from)
    const index = paragraph.toArray().indexOf(part)
    const own = new paragraph.constructor(mention.type.name)
    for (const [key, value] of Object.entries(mention.attrs)) if (value !== null) own.setAttribute(key, value)
    if (head === 0) paragraph.insert(index, [own])
    else if (head === length) paragraph.insert(index + 1, [own])
    else {
        const isHeadMoved = head * 2 < length
        const range = isHeadMoved ? [0, head] : [head, length]
        const moved = new part.constructor()
        const delta = cutDelta(part, ...range)
        paragraph.insert(isHeadMoved ? index : index + 1, isHeadMoved ? [moved, own] : [own, moved])
        moved.applyDelta(delta)
        part.delete(range[0], range[1] - range[0])
    }
}

function replace(paragraph, parts, change) {
    const { from, to, word, mention } = change
    if (mention) return putMention(paragraph, holderOf(parts, change), change)
    const touched = parts.filter(part => part.from < to && part.to > from)
    // In a text that is touched, otherwise at the end of the one before, or at the beginning of the one behind
    const isText = ({ part }) => !isMention(part)
    const own = touched.find(isText) ?? parts.find(one => isText(one) && one.to === from) ?? parts.find(one => isText(one) && one.from === to)
    const at = Math.min(Math.max(from, own.from), own.to) - own.from
    for (const one of touched.toReversed()) {
        if (isMention(one.part)) paragraph.delete(paragraph.toArray().indexOf(one.part), 1)
        else one.part.delete(Math.max(from, one.from) - one.from, Math.min(to, one.to) - Math.max(from, one.from))
    }
    own.part.insert(at, word)
}

/** The text in which a mention shall stand. One that takes the place of another mention needs none, the editor does that well. */
const holderOf = (parts, { from, to }) => parts.find(one => !isMention(one.part) && one.from <= from && one.to >= to)

/**
 * All at once, for the editor it is a single change.
 *
 * @param {object} editor of TipTap
 * @param {Array<{pos: number, text: string, changes: Array<{from: number, to: number, word?: string, mention?: object}>}>} lines
 *   paragraphs in the document, and what stands there, mentions with their bare names. changes in their order: what takes the place of
 *   what, a word or a mention (a node of the editor). A mention only goes as a whole.
 * @returns {boolean} false if that is not possible; then nothing has changed
 */
export function changeShared(editor, lines) {
    const plugin = editor.state.plugins?.find(({ key }) => key.startsWith('y-sync'))
    const { type, doc } = plugin?.getState?.(editor.state) ?? {}
    if (!type?.get || !doc?.transact) return false
    const jobs = lines.map(({ pos, text, changes }) => {
        const paragraph = findShared(type, editor.state.doc, pos)
        return { paragraph, changes, parts: paragraph && listParts(paragraph, text) }
    })
    // Beside other mentions only, there is no text for the word
    const hasPlace = (parts, change) => change.mention ? holderOf(parts, change) : parts.some(one => !isMention(one.part) && one.to >= change.from && one.from <= change.to)
    if (!jobs.every(({ parts, changes }) => parts && changes.every(change => hasPlace(parts, change)))) return false
    // With the mark of the editor, so that undo knows it
    asOurs(() => doc.transact(() => {
        for (const { paragraph, changes } of jobs) for (const change of changes.toReversed()) replace(paragraph, listParts(paragraph), change)
    }, plugin.spec?.key))
    return true
}
