/** Somebody is still composing a character: with a dead key, or with a list of Chinese or Japanese ones. All keys belong to that. */
export const isComposing = (event) => event.isComposing || event.keyCode === 229

const AGAIN_MS = 400

/**
 * A key that is held down goes on pressing, whatever has the focus by then: Enter saved an entry, was on the button for the next one,
 * and opened its form. The same if somebody presses it twice. So nobody gets to know about it any more until it has been left alone
 * for a moment, or another key is pressed. As long as the form is there, nothing was saved, and only holding the key down is stopped.
 *
 * @param {KeyboardEvent} event the first press
 * @param {HTMLElement} form
 */
export function countOnce({ key, timeStamp }, form) {
    let last = timeStamp
    function hear(event) {
        if (event.key === key && (event.repeat || (!form.isConnected && event.timeStamp - last < AGAIN_MS))) {
            last = event.timeStamp
            event.preventDefault()
            event.stopImmediatePropagation()
        } else window.removeEventListener('keydown', hear, true)
    }
    window.addEventListener('keydown', hear, true)
}
