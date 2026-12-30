/** Something opens by itself. Talk puts the cursor into its chat, and somebody may be writing there. */
export function isWritingElsewhere() {
    const active = document.activeElement
    return Boolean(active?.matches('input, textarea, [contenteditable]') && !active.closest('.scribe-talk-tab'))
}

let isPointing = false // the last thing somebody did was with the mouse or a finger
window.addEventListener('pointerdown', () => { isPointing = true }, true)
window.addEventListener('keydown', () => { isPointing = false }, true)
export const isWithMouse = () => isPointing

/**
 * Whoever works without a mouse has to see where they are: one Enter would press a button out of sight. With the entry it
 * belongs to, if there is room for that. With the mouse nothing moves.
 */
export function showFocused(element = document.activeElement) {
    if (isPointing || !element || element === document.body) return
    element.closest('.note, li')?.scrollIntoView?.({ block: 'nearest' })
    element.scrollIntoView?.({ block: 'nearest' })
}

/** Whether the focus is on nothing in particular: on the page, or on something around this element */
export const isNowhere = (element) => !document.activeElement || document.activeElement.contains(element)

/** Focus something from the code. Browsers would scroll it to the middle, also for the mouse. */
export function focusOn(element) {
    element?.focus({ preventScroll: true })
    showFocused(element)
}
