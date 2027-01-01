import { DIALOG, FIELD, hasDialog, hearFirst, isHeld } from './firstKeys.js'
import { isComposing } from '../utils/keys.js'
import { hasOwnDialog } from '../utils/ownDialogs.js'
import { hasListOpen, isInText, isShortcut, readKey } from '../utils/shortcuts.js'

/** So long after the last key in a form of Scribe somebody may still be typing, although the form is gone */
const TYPING_MS = 1500
/** … and keys that follow each other as fast as this belong to one word. Whoever means a new entry takes longer. */
const RHYTHM_MS = 300
/** Nobody holds the space bar for so long to write a space */
const HOLD_MS = 500
/** A key that bounces */
const BOUNCE_MS = 40

const FIELDS = 'input:not([type="radio"], [type="checkbox"]), textarea, select'
const isField = (target) => target instanceof Element && (target.matches(FIELDS) || isInText({ target }))
/** Only with a window on the page: if one of ours could not open, Talk hears every key itself, and must not be told as well */
const isBehindOwn = () => hasOwnDialog() && hasDialog()
/** With Shift there are capital letters, with Alt others: they are typed as well */
const isTyped = ({ key, ctrlKey, metaKey }) => [...key].length === 1 && !ctrlKey && !metaKey

/**
 * All keys on the page of Talk, before Talk gets them. It switches the microphone with M and the space bar, the camera with V, raises
 * the hand with R, and only leaves out whatever is typed into a field. So a form of Scribe that closes is dangerous: whoever types on
 * switches on their microphone, whatever has the focus by then.
 *
 * 1. As long as somebody types on, no key gets to Talk, presses a button of ours or opens another form.
 * 2. The five letters write something down or begin a topic, see listen(). Not while somebody holds the space bar to talk.
 * 3. In a form no button passes a letter on, and the space bar on a button of Scribe only presses that button.
 *
 * That holds as long as the tab is there, also after the end of a transcript. Everything else goes to Talk as if Scribe was not
 * there: whoever uses nothing of ours notices nothing. Whatever is decided here when a key goes down also counts when it is let go,
 * see firstKeys.js.
 *
 * @param {...HTMLElement} places where Scribe stands: its tab first, and the button above the call
 */
export function createTalkKeys(...places) {
    const [tab] = places
    let what = null // see listen()
    let last = -Infinity // the last key that was typed into a form of ours, or behind it
    let field = null // the last place in such a form that had the focus
    let pressed = { code: '', at: -Infinity } // the letter that has opened a form
    /** What was typed since the form is gone: how many times the same key in a row, and whether there was another one */
    let run = { key: null, count: 0, isWord: false, at: -Infinity }

    /** @param {number} at the time of the last key in a form, -Infinity: nobody is typing */
    function setTyping(at) {
        last = at
        run = { key: null, count: 0, isWord: false, at: -Infinity }
    }

    /**
     * Whoever presses M once a second wants their microphone, and no word has a letter three times in a row. Only what follows
     * slowly: "mm" may be the middle of "kommen".
     */
    function isMeant(key, now) {
        const count = key === run.key ? run.count + 1 : 1
        return now - run.at >= RHYTHM_MS && count >= (run.isWord ? 3 : 2)
    }

    /** @returns {string|undefined} see hearFirst() */
    function onKeydown(event) {
        const { target, code, key, repeat, timeStamp: now } = event
        if (isComposing(event)) return undefined
        if (code && code === pressed.code && (repeat || now - pressed.at < BOUNCE_MS)) {
            // Otherwise it would take the place of the proposal in the form it has just opened
            pressed.at = now
            event.preventDefault()
            return 'letter'
        }
        const isInTab = tab.contains(target)
        if (isField(target)) {
            setTyping(isInTab ? now : -Infinity)
            field = isInTab ? target : null
            if (key === 'Escape' && isInTab && isInText(event) && what && !hasListOpen()) leaveText()
            return isInTab ? FIELD : undefined
        }
        if (isBehindOwn()) return DIALOG
        const isOurs = places.some(place => place.contains(target))
        const isInForm = isInTab && target.closest('form') !== null
        const since = now - last
        if (isInForm) {
            setTyping(now)
            field = target
        }
        // Alt and a letter can be the menu of the browser, and Talk leaves it out. The space bar ticks a box by itself.
        if (!isTyped(event) || event.altKey || (key === ' ' && target.matches('input'))) return undefined
        const isPress = isOurs && key === ' ' && target.closest('button') !== null
        let isTypingOn = !isInForm && since < TYPING_MS && (isOurs || target === document.body)
        if (repeat) {
            // It was kept from Talk, and is still held after a while: that is somebody who wants to talk
            if (isTypingOn && key === ' ' && run.key === key && !isPress && now - run.at >= HOLD_MS) {
                setTyping(-Infinity)
                return 'hear'
            }
            if (!isTypingOn && !isPress && !isInForm) return undefined
            if (!isPress || isTypingOn) event.preventDefault()
            return 'typed'
        }
        if (isTypingOn && isMeant(key, now)) {
            setTyping(-Infinity)
            isTypingOn = false
        }
        if (isTypingOn && since < RHYTHM_MS) return goOn(event)
        if (isPress) {
            if (isTypingOn) last = now
            return 'button'
        }
        if (isInForm) {
            event.preventDefault()
            return 'button'
        }
        const read = what && !isHeld(' ') && what.canWrite() && isShortcut(event) ? readKey(event, what.letters) : null
        const kind = read?.kind ?? (read?.name === 'topic' ? 'topic' : undefined)
        if (kind) {
            pressed = { code, at: now }
            setTyping(-Infinity)
            event.preventDefault()
            what.write(kind)
            return 'letter'
        }
        return isTypingOn ? goOn(event) : undefined
    }
    function goOn(event) {
        const { key, timeStamp } = event
        run = { key, count: key === run.key ? run.count + 1 : 1, isWord: run.isWord || (run.key !== null && key !== run.key), at: timeStamp }
        last = timeStamp
        event.preventDefault()
        return 'typed'
    }

    /** A form of ours may have taken the focus while somebody was talking */
    function onKeyup({ target, code, timeStamp }) {
        if (code === pressed.code && timeStamp - pressed.at >= BOUNCE_MS) pressed.code = ''
        if (isBehindOwn()) return DIALOG
        return isField(target) && tab.contains(target) ? FIELD : undefined
    }

    /** Whoever is talking has come to a button of ours meanwhile. It must not be pressed. */
    function onHold(event) {
        if (places.some(place => place.contains(event.target)) && event.target.closest('button')) event.preventDefault()
    }

    /** A form may also close later than the last key, for example once the end of its sentence has come */
    function onFocusin({ timeStamp }) {
        if (field && !field.isConnected) {
            setTyping(Math.max(last, timeStamp))
            field = null
        }
    }

    /** In the text of the transcript every key is a letter. Text gets this one first, as in the app. */
    function leaveText() {
        setTimeout(() => {
            if (tab.contains(document.activeElement) && isInText({ target: document.activeElement })) tab.focus({ preventScroll: true })
        })
    }

    const stop = hearFirst({ keydown: onKeydown, keyup: onKeyup, hold: onHold, focusin: onFocusin })

    return {
        /**
         * @param {{letters: object, canWrite: () => boolean, write: (kind: string) => void}|null} is see lettersForTalk(). kind may be 'topic' as well. null: no
         *   letters, for example because keys are switched off
         */
        listen(is) { what = is },
        stop,
    }
}
