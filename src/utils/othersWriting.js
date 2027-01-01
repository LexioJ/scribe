/**
 * Where other people are writing right now, in the open document.
 *
 * Whatever is moved is written anew, and what somebody else types there in the same moment is gone: Yjs knows no moving. And where a
 * part of a paragraph becomes a mention, their words may end up beside it. So such places wait, or go without.
 */
const RECENT_MS = 10_000

/** The browser of others needs up to some seconds to send what is typed, so it is about when it has arrived. */
const changedAt = new WeakMap() // paragraph → when
const followed = new WeakMap() // editor → since when
const changedHere = new WeakSet() // editors, see takeOwnChange()

const childrenOf = (doc) => {
    const all = []
    const add = (node) => {
        all.push(node)
        // The lines of a list, each on its own
        if (!node.isTextblock) node.forEach?.(add)
    }
    doc.forEach(add)
    return all
}
/** Our own changes past the editor come back from the shared document like those of others, see sharedText.js */
let isOurs = false
export function asOurs(change) {
    isOurs = true
    try {
        return change()
    } finally {
        isOurs = false
    }
}
/** Text uses y-prosemirror, or its twin in TipTap. Both name their plugins like this. */
const findPlugin = (state, name) => state.plugins?.find(({ key }) => key.startsWith(name))

function noteChanges({ editor, transaction }) {
    if (!transaction.docChanged) return
    // What we take back comes from the shared document as well, but it is ours
    const { isChangeOrigin, isUndoRedoOperation } = transaction.getMeta?.(findPlugin(editor.state, 'y-sync')?.key) ?? {}
    const isByOthers = Boolean(isChangeOrigin && !isUndoRedoOperation && !isOurs)
    if (!isByOthers) changedHere.add(editor)
    // The whole document has just arrived, nobody has typed it now
    if (transaction.before.content?.size <= 2) return
    const before = childrenOf(transaction.before)
    const known = new Set(before)
    childrenOf(transaction.doc).forEach((node, i) => {
        if (known.has(node)) return
        // Our own change of the same paragraph makes a new one of it
        if (!isByOthers) { if (changedAt.has(before[i])) changedAt.set(node, changedAt.get(before[i])) }
        else if (!before.some(old => old.eq(node))) changedAt.set(node, Date.now())
    })
}

/** From when the document opens. @param {object} editor of TipTap */
export function followOthers(editor) {
    if (!editor?.on || followed.has(editor)) return
    followed.set(editor, Date.now())
    editor.on('transaction', noteChanges)
}

/** @returns {boolean} whether this browser has changed the document since the last time somebody asked; true if nobody can tell */
export const takeOwnChange = (editor) => changedHere.delete(editor) || !followed.has(editor)

/** @returns {(node: object) => boolean} whether somebody else has the cursor in a paragraph, or has just changed it */
export function findOthers({ state }) {
    const cursors = findPlugin(state, 'yjs-cursor')?.getState(state)?.find?.() ?? []
    // By the paragraph and not by the place: other changes may move it
    const withCursor = new Set()
    if (cursors.length) state.doc.forEach((node, pos) => { if (cursors.some(({ from, to }) => to >= pos && from <= pos + node.nodeSize)) withCursor.add(node) })
    return (node) => withCursor.has(node) || Date.now() - (changedAt.get(node) ?? -Infinity) < RECENT_MS
}

/**
 * What there is of others in one line
 *
 * @param {number} pos of its paragraph
 * @returns {{typedAt: number, hasCursor: boolean}} typedAt: when their last words have come, -Infinity: none
 */
export function findSigns({ state }, pos) {
    const node = state.doc.nodeAt(pos)
    const cursors = findPlugin(state, 'yjs-cursor')?.getState(state)?.find?.() ?? []
    return { typedAt: changedAt.get(node) ?? -Infinity, hasCursor: cursors.some(({ from, to }) => to > pos && from < pos + node.nodeSize) }
}

/**
 * Whether nobody else has the document open, also not this user in another tab. Then nothing can get lost. If nobody can tell, it
 * counts as open elsewhere. The names of the extension are those of TipTap 3 and 2.
 */
export const isAlone = (editor) => awarenessOf(editor)?.getStates?.().size === 1

const awarenessOf = (editor) => editor.extensionManager?.extensions?.find(({ name }) => ['collaborationCaret', 'collaborationCursor'].includes(name))?.options?.provider?.awareness

/** Text asks its server every five seconds as long as nobody does anything. After that it knows of everything by itself. */
const NEWS_MS = 6000

/** Somebody else has the document open as well */
export const isShared = (editor) => awarenessOf(editor)?.getStates?.().size > 1

/**
 * Whether somebody may be typing without this browser knowing it yet: they have the document open, or it was opened here only just now.
 */
export function needsNews(editor) {
    const count = awarenessOf(editor)?.getStates?.().size
    return count > 1 || (count !== undefined && Date.now() - (followed.get(editor) ?? -Infinity) < NEWS_MS)
}

/**
 * What others have typed in the last seconds may not have arrived. If this user says anew where they are, Text sends that to its server
 * at once, and the answer has all that is new.
 *
 * Twice, with a second in between: what somebody has only just begun has not left their browser yet.
 *
 * @returns {Promise<void>} with the second answer, or when Text would have asked by itself
 */
export async function askForNews(editor) {
    const until = Date.now() + NEWS_MS
    await askOnce(editor, until)
    await new Promise(resolve => setTimeout(resolve, Math.min(ON_ITS_WAY_MS, Math.max(0, until - Date.now()))))
    if (Date.now() < until) await askOnce(editor, until)
}
const ON_ITS_WAY_MS = 1000
const READ_MS = 50

function askOnce(editor, until) {
    const awareness = awarenessOf(editor)
    const begun = performance.now()
    return new Promise((resolve) => {
        const finish = () => {
            clearTimeout(timer)
            observer?.disconnect()
            resolve()
        }
        const timer = setTimeout(finish, until - Date.now())
        const isAnswer = ({ name, startTime }) => startTime >= begun && /\/apps\/text\/(public\/)?session\/.*(sync|push)/.test(name)
        // The answer is read right after it has arrived
        const observer = window.PerformanceObserver && new window.PerformanceObserver((list) => { if (list.getEntries().some(isAnswer)) setTimeout(finish, READ_MS) })
        observer?.observe({ type: 'resource' })
        awareness?.setLocalState?.(awareness.getLocalState())
    })
}
