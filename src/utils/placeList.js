const HEIGHT = 260
/** Less than this below the field, and there is a better place */
const MIN_HEIGHT = 180
const WIDTH = 280
/** Two people and a half. With less, whoever is highlighted may be out of sight. */
const LEAST = 80
const GAP = 2
/** To the edge of the page */
const EDGE = 8

const within = (value, min, max) => Math.max(min, Math.min(value, max))

/**
 * Where the list of a field stands. In a small window, for example at 200 %, it must not cover the text and the buttons: then it
 * stands beside the form, as in the sidebar of Talk, or above the text.
 *
 * @param {object} boxes
 * @param {DOMRect} boxes.field
 * @param {DOMRect} boxes.form
 * @param {DOMRect} boxes.text what has to stay in sight above the field
 * @param {number} boxes.width of the page
 * @param {number} boxes.height
 * @returns {{left: number, top: number, width: number, height: number}} as high as this also with few people: nothing moves while the server is asked
 */
export function findPlace({ field, form, text, width, height }) {
    const wide = Math.min(Math.max(field.right - field.left, WIDTH), width - 2 * EDGE)
    const left = within(field.left, EDGE, width - EDGE - wide)
    const below = height - EDGE - field.bottom - GAP
    if (below >= MIN_HEIGHT) return { left, top: field.bottom + GAP, width: wide, height: Math.min(HEIGHT, below) }

    const isLeft = form.left > width - form.right
    const beside = (isLeft ? form.left : width - form.right) - EDGE - GAP
    if (beside >= WIDTH) {
        const high = Math.min(HEIGHT, height - 2 * EDGE)
        return { left: isLeft ? form.left - GAP - WIDTH : form.right + GAP, top: within(field.top, EDGE, height - EDGE - high), width: WIDTH, height: high }
    }
    // At 400 % there is no such room, and the text has to give way
    const bottom = (text.top - GAP - EDGE < LEAST ? field.top : text.top) - GAP
    const high = Math.min(HEIGHT, bottom - EDGE)
    return { left, top: bottom - high, width: wide, height: high }
}

/** The field stands in a form with a text above it, see NoteCard */
export function placeList(list, field) {
    const form = field.closest('form') ?? field
    const row = field.parentElement.getBoundingClientRect()
    const place = findPlace({
        field: row,
        form: form.getBoundingClientRect(),
        text: (form.querySelector('textarea') ?? field.parentElement).getBoundingClientRect(),
        width: document.documentElement.clientWidth,
        height: window.visualViewport?.height ?? window.innerHeight,
    })
    for (const [name, size] of Object.entries(place)) list.style[name] = `${Math.round(size)}px`
}
