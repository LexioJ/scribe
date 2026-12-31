/**
 * The first one on the page to hear a key. Talk listens at the window as well, and in the same early phase (`useHotKey()` hands
 * `passive: true` on as `capture`). There, only the order in which both have begun to listen decides who can keep a key from the other
 * one. So this is a script of its own that Nextcloud loads before all apps, see TalkPageListener. It needs no other file: the
 * browser runs these scripts in the order of the page, so everybody waits for this one.
 *
 * **Talk never gets half a key because of us.** It switches the microphone when the space bar goes down, and once more when it is let
 * go. With only one of both, the microphone stays on and nobody knows. So this script remembers what has become of each key that
 * went down, and what Scribe has taken away it makes good:
 *
 * - Scribe has kept it from Talk: then Talk does not hear either that it was let go.
 * - It was typed into a field of ours, and that is gone: the same.
 * - Talk has heard it, and it is let go in a field or behind a dialog of ours, where Talk does not listen: then Talk is told.
 *
 * Nothing else. Talk has two faults of its own there (the window loses the focus, or ⌘ is pressed, while the space bar is held), and
 * they stay as they are without Scribe: only Talk knows whether the microphone is on, and somebody may hold the key to be silent.
 */
const TYPES = ['keydown', 'keyup', 'focusin', 'blur']
const RETRY_MS = 100
/** The answers of a hearer for a field and a dialog of ours. Talk listens to nothing there by itself, so nothing has to be stopped. */
export const FIELD = 'field'
export const DIALOG = 'dialog'

// These two as useHotKey() of @nextcloud/vue does it, which Talk uses: with another answer than Talk itself, it would get half a key
const isMac = /mac|ipad|iphone|darwin/i.test(navigator.userAgent)
export const hasDialog = () => [...document.getElementsByClassName('modal-mask')].some(dialog => dialog.checkVisibility?.() ?? true)
/** What Talk does not react to, wherever the focus is … */
const hasModifier = ({ metaKey, ctrlKey, altKey }) => (isMac ? metaKey : ctrlKey) || altKey
/** … and there */
const isLeftOut = (event) => hasModifier(event) || hasDialog() || !(event.target instanceof HTMLElement) || event.target.matches('input, textarea, select') || event.target.isContentEditable
const isLetter = ({ key }) => [...key ?? ''].length === 1

function begin() {
    const hearers = new Set()
    /** By the place on the keyboard → { fate, key, isLost }. fate: 'heard', 'left-out' by Talk itself, or what a hearer has said */
    const fates = new Map()
    const told = new WeakSet() // our own events
    const idOf = ({ code, key }) => code || key.toLowerCase()

    /** Talk gets this wherever the cursor is */
    function tell(type, { key, code }) {
        const event = new KeyboardEvent(type, { key, code, bubbles: true, cancelable: true })
        told.add(event)
        document.body.dispatchEvent(event)
    }
    /** What was let go behind a dialog of ours. Talk listens to nothing as long as any dialog is open. */
    const owed = []
    let timer = null
    function pay() {
        clearTimeout(timer)
        if (!owed.length) return
        if (hasDialog()) timer = setTimeout(pay, RETRY_MS)
        else owed.splice(0).forEach(key => tell('keyup', key))
    }

    /** @returns {string|undefined} what the first one says that wants something */
    function ask(type, event) {
        for (const hearer of hearers) {
            try {
                const answer = hearer[type]?.(event)
                if (answer) return answer
            } catch (err) {
                // A mistake here must never keep anybody from talking
                console.warn('[Scribe] Could not look at a key', err)
            }
        }
    }

    const hear = {
        keydown(event) {
            const { key, code, repeat } = event
            const id = idOf(event)
            const before = fates.get(id)
            if (repeat && before?.fate === 'heard') {
                before.isLost = false
                ask('hold', event)
                return
            }
            const answer = ask('keydown', event)
            const isKept = answer && ![FIELD, DIALOG].includes(answer)
            if (isKept) event.stopImmediatePropagation()
            const isHeardNow = answer === 'hear' && !hasDialog()
            if (repeat && !isHeardNow) return
            if (isHeardNow) tell('keydown', event)
            fates.set(id, { key, code, isLost: false, fate: isHeardNow ? 'heard' : answer ?? (isLeftOut(event) || event.isComposing ? 'left-out' : 'heard') })
        },
        keyup(event) {
            const id = idOf(event)
            const { fate } = fates.get(id) ?? {}
            fates.delete(id)
            const place = ask('keyup', event)
            // On a Mac nobody gets to know what is let go while ⌘ is held
            if (event.key === 'Meta') lose()
            if (!isLetter(event)) return
            if (fate === 'heard') {
                // With Ctrl, or behind a dialog of Talk, it would not have heard it without us either
                if (!hasModifier(event) && (place === DIALOG || (place === FIELD && !hasDialog()))) {
                    owed.push({ key: event.key, code: event.code })
                    pay()
                }
            } else if (fate && fate !== 'left-out' && !isLeftOut(event)) event.stopImmediatePropagation()
        },
        focusin: event => { ask('focusin', event) },
        // The window, not a field
        blur: ({ target, currentTarget }) => { if (target === currentTarget) lose() },
    }
    /** Nobody knows any more what is still held, until it repeats itself */
    function lose() {
        for (const own of fates.values()) own.isLost = true
    }
    for (const type of TYPES) {
        window.addEventListener(type, (event) => {
            if (told.has(event)) return
            pay()
            // Browsers send such an event when they fill in a field
            if (type.startsWith('key') && !event.key) return
            hear[type](event)
        }, true)
    }

    return { hearers, isHeld: (key) => [...fates.values()].some(own => own.key === key && own.fate === 'heard' && !own.isLost) }
}
// At the window, not in this module: Nextcloud loads it with “?v=…” and the other scripts without, so there are two of it
const first = window.scribeFirstKeys ??= begin()

/**
 * @param {object} hearer
 * @param {(event: KeyboardEvent) => string|undefined} hearer.keydown anything it returns keeps the key from Talk, both halves of it.
 *   'hear': Talk shall hear it from now on, for a key that was kept at first and is still held
 * @param {(event: KeyboardEvent) => string|undefined} [hearer.keyup] FIELD, DIALOG, or nothing
 * @param {(event: KeyboardEvent) => void} [hearer.hold] a key Talk has heard is still held
 * @param {(event: FocusEvent) => void} [hearer.focusin]
 * @returns {() => void} stops it
 */
export function hearFirst(hearer) {
    first.hearers.add(hearer)
    return () => first.hearers.delete(hearer)
}

/** Whether Talk has heard this key go down, and not up */
export const isHeld = (key) => first.isHeld(key)
