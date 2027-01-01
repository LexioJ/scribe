import { toFileName } from './fileName.js'

/**
 * A transcript begins with its title, and on the finished page the same title stands above the text, in a field. So it is not shown a
 * second time below it: only here, by a style. The document and its file keep it, and Text shows it as always.
 */

const flat = text => text.replace(/\s+/g, ' ').trim()

/** @returns {{title: string, end: number}|null} end: the position behind it. null: the document does not begin with one, or has nothing else. */
export function readTitle(doc) {
    const first = doc.childCount > 1 ? doc.child(0) : null
    return first?.type.name === 'heading' && first.attrs.level === 1 ? { title: first.textContent, end: first.nodeSize } : null
}

const NUMBER = / \(\d{1,2}\)$/
/**
 * Whether a file with this title would have this name, maybe with a number behind it if there was one already: "Report (2024)" is another
 * title than "Report". Not if the name is too short for the title: then the end would stand nowhere on the page.
 */
function isNameOf(name, title) {
    const whole = toFileName(title)
    const isCut = whole.length < title.replace(/^[.\s]+|[.\s]+$/g, '').length
    return !isCut && [name, name.replace(NUMBER, '')].includes(flat(whole))
}

/**
 * Whether nothing is lost if only the field is in sight.
 *
 * @param {string} written in the document
 * @param {string} shown in the field
 */
export function saysTheSame(written, shown) {
    const [text, field] = [flat(written), flat(shown)]
    return text !== '' && ([field, field.replace(NUMBER, '')].includes(text) || isNameOf(field, text))
}

/**
 * What the field shows. A file name cannot have every sign, and the document knows the right ones: "Was kostet das?" was "Was kostet das-".
 * The number of the file stays, it tells two of them apart.
 *
 * @param {string|undefined} written in the document
 * @param {string} name of the file
 */
export function fullTitle(written, name) {
    const text = flat(written ?? '')
    if (!text || text === name || text === name.replace(NUMBER, '') || !isNameOf(flat(name), text)) return name
    return text + (flat(name) === flat(toFileName(text)) ? '' : flat(name).match(NUMBER)[0])
}

/** @returns {object|null} what is selected without the title that is out of sight. null: it is not in there */
export function selectBelow({ doc, selection }, end) {
    if (selection.from >= end) return null
    const below = doc.resolve(end)
    // A place for the cursor. The nearest thing may be a line across the page: ⌘A would mark nothing else, and a letter take its place.
    const first = selection.constructor.findFrom(below, 1, true) ?? selection.constructor.near(below, 1)
    if (selection.to <= first.from || !first.constructor.between) return first
    const [from, to] = [doc.resolve(first.from), doc.resolve(selection.to)]
    return selection.head < selection.anchor ? first.constructor.between(to, from) : first.constructor.between(from, to)
}

/** Backspace at the very beginning of what is in sight would join it with the title, or take the title away */
export function wouldReachTitle({ selection }, end, { type, key, ctrlKey = false, inputType = '' }) {
    const isBack = type === 'keydown' ? key === 'Backspace' || (ctrlKey && key === 'h') : /^delete.*Backward$/.test(inputType)
    const { $from, empty } = selection
    return isBack && empty && $from.depth === 1 && $from.parentOffset === 0 && $from.before() === end
}
