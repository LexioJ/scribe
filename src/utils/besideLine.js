/**
 * Where a small button finds its place beside a line of the text: at the right edge of the column, in the line itself if that ends before
 * it, otherwise above it, where it only covers the end of the line before. What belongs to a heading stands close behind its last word. Never over what is marked, and never under the mouse: the next
 * click of a double click would press it.
 *
 * @param {object} options all of them in the window, as { left, top, right, bottom }
 * @param {object} options.line in which the place is
 * @param {Array<object>} options.texts all pieces of text of this paragraph
 * @param {Array<object>|null} [options.around] what stands above and below a heading. Then it goes below, where only a name stands, if the heading is long.
 * @param {Array<object>} options.marked what is marked, [] with a cursor
 * @param {object} options.column in which the text stands, as far as it is in sight
 * @param {{width: number, height: number}} options.size of the button
 * @param {{x: number, y: number}|null} options.pointer null: without a mouse
 * @returns {{left: number, top: number}}
 */
const GAP = 4
const AROUND_POINTER = 10
const AIR = 3
const BEHIND_WORD = 16
const hits = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

export function besideLine({ line, texts, around = null, marked, column, size: { width, height }, pointer }) {
    const edge = Math.max(column.left + GAP, column.right - width - GAP)
    const boxAt = (top, left = edge) => ({ left, top, right: left + width, bottom: top + height })
    const avoid = [...marked, ...(pointer ? [{ left: pointer.x - AROUND_POINTER, right: pointer.x + AROUND_POINTER, top: pointer.y - AROUND_POINTER, bottom: pointer.y + AROUND_POINTER }] : [])]
    const isFree = (box, others = []) => box.top >= column.top && box.bottom <= column.bottom && ![...avoid, ...others].some(other => hits(box, other))
    const middle = (line.top + line.bottom - height) / 2
    if (around) {
        // In a wide window the edge is far away from the word
        const behind = row => Math.min(edge, Math.max(line.left, ...row.map(({ right }) => right)) + BEHIND_WORD)
        const own = texts.filter(box => box.top < line.bottom && box.bottom > line.top)
        const near = [behind(own), ...(pointer ? [Math.min(edge, Math.max(behind(own), pointer.x + AROUND_POINTER))] : [])].map(left => boxAt(middle, left)).find(box => isFree(box, texts))
        if (near) return near
    }
    const beside = boxAt(middle)
    if (isFree(beside, texts)) return beside
    if (around) {
        const under = Math.max(line.bottom, ...texts.map(({ bottom }) => bottom)) + GAP
        const next = around.filter(box => box.top < under + height && box.bottom > under)
        const below = boxAt(under, next.length ? Math.min(edge, Math.max(...next.map(({ right }) => right)) + BEHIND_WORD) : edge)
        // Between two lines there is a little air, which belongs to their boxes as well
        const words = [...texts, ...around].map(box => ({ ...box, top: box.top + AIR, bottom: box.bottom - AIR }))
        const free = [below, boxAt(line.top - height)].find(box => isFree(box, words))
        if (free) return free
    }
    const last = marked.length ? Math.max(...marked.map(({ bottom }) => bottom)) : line.bottom
    const places = [boxAt(line.top - height - GAP), boxAt(last + GAP), boxAt(line.top - 2 * height - GAP)]
    return places.find(box => isFree(box, [line])) ?? places[0]
}
