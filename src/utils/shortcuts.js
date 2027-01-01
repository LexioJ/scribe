import { translate as t } from '@nextcloud/l10n'
import { KINDS } from './noteKinds.js'

/**
 * Nextcloud has a personal setting that switches the keys of all apps off, below "Appearance and accessibility": screen readers and
 * voice control use single keys themselves (WCAG 2.1.4). It is a part of the page, so it counts after the next loading.
 */
export const areKeysOff = () => window.OCP?.Accessibility?.disableKeyboardShortcuts?.() === true

/** Nothing about keys is shown on a phone. One that has a keyboard can use them all the same. */
export const isWithoutKeyboard = () => window.matchMedia?.('(hover: none) and (pointer: coarse)').matches === true

/** They count if a translation is missing, or cannot be used */
const ENGLISH = { decision: 'd', task: 't', question: 'o', point: 'n' }

/**
 * The letter that writes down something of this kind, in the language of the user: mostly the first one of its name.
 *
 * @param {(app: string, text: string) => string} translate
 * @param {(letter: string) => boolean} isAllowed
 * @returns {{decision: string|null, task: string|null, question: string|null, point: string|null}} null: there is no letter left.
 *   A mistake in a translation must not take a key away from something else.
 */
export function kindLetters(translate = t, isAllowed = () => true) {
    const wanted = {
        // TRANSLATORS: A single letter, not a sentence. It is the key that writes down a decision during a recording, mostly the first letter of your word for “Decision”. The four letters have to differ from each other.
        decision: translate('scribe', 'One letter: the key for “Decision” (d in English)'),
        // TRANSLATORS: A single letter, not a sentence. It is the key that writes down a task during a recording, mostly the first letter of your word for “Task”. The four letters have to differ from each other.
        task: translate('scribe', 'One letter: the key for “Task” (t in English)'),
        // TRANSLATORS: A single letter, not a sentence. It is the key that writes down an open question during a recording, mostly the first letter of your words for “Open question”. The four letters have to differ from each other.
        question: translate('scribe', 'One letter: the key for “Open question” (o in English)'),
        // TRANSLATORS: A single letter, not a sentence. It is the key that writes down a note during a recording, mostly the first letter of your word for “Note”. The four letters have to differ from each other.
        point: translate('scribe', 'One letter: the key for “Note” (n in English)'),
    }
    const letters = Object.fromEntries(KINDS.map(kind => [kind, null]))
    const isFree = (letter) => !Object.values(letters).includes(letter) && isAllowed(letter)
    for (const kind of KINDS) {
        const letter = String(wanted[kind]).trim().toLowerCase()
        // Digits, + - ? and the space bar are no letters, so none of them can be taken
        if (/^\p{L}$/u.test(letter) && isFree(letter)) letters[kind] = letter
    }
    for (const kind of KINDS) if (!letters[kind] && isFree(ENGLISH[kind])) letters[kind] = ENGLISH[kind]
    return letters
}

/**
 * The letter that begins a new topic. The four kinds come first: people know them from before, so none of them ever gives way.
 *
 * @param {object} letters see kindLetters()
 * @returns {string|null} null: there is no letter left
 */
export function topicLetter(letters, translate = t, isAllowed = () => true) {
    // TRANSLATORS: A single letter, not a sentence. It is the key that begins a new topic during a recording, if possible the first letter of your word for “Topic”. It has to differ from the four letters for decision, task, open question and note.
    const wanted = String(translate('scribe', 'One letter: the key for “New topic” (p in English)')).trim().toLowerCase()
    return [wanted, 'p'].find(letter => /^\p{L}$/u.test(letter) && !Object.values(letters).includes(letter) && isAllowed(letter)) ?? null
}

/**
 * The same in the tab in Talk (25), which has keys of its own: full screen, chat, microphone, camera, hand. A translation that
 * needs one of them gets the English letter there: Italian “compito” would lead into the chat. Only a to z, because with other
 * alphabets Talk goes by the place of the key, and nobody knows that place from a letter.
 */
export function lettersForTalk(translate = t) {
    const isAllowed = (letter) => /^[a-z]$/.test(letter) && !'fcmvr'.includes(letter)
    const letters = kindLetters(translate, isAllowed)
    return { ...letters, topic: topicLetter(letters, translate, isAllowed) }
}

/** Wherever a key is a letter of a text, or means something else. In a form every key belongs to the form. */
const TYPING = [
    'input:not([type="radio"], [type="checkbox"])', 'textarea', 'select', 'form', '[contenteditable]:not([contenteditable="false"])',
    ...['textbox', 'searchbox', 'combobox', 'listbox', 'menu', 'dialog', 'alertdialog'].map(role => `[role="${role}"]`),
    '#header', // of Nextcloud
].join()
/** They may be open without having the focus */
const OPEN = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .modal-mask'
const isInSight = (element) => element.checkVisibility?.({ visibilityProperty: true }) ?? true

/**
 * Whether a key is meant for the page. useHotKey() of @nextcloud/vue does something similar, but it knows no menus, takes ⌃ on a
 * Mac for nothing, and does not work as long as a choice ("Full text | Overview") has the focus.
 */
export function isShortcut(event) {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return false
    return !event.target.closest?.(TYPING) && ![...document.querySelectorAll(OPEN)].some(isInSight)
}

/** In a text that can be changed */
export const isInText = ({ target }) => target.closest?.('[contenteditable]:not([contenteditable="false"])') != null

/**
 * What a key stands for, whatever the keyboard looks like: + needs Shift on many, and ? on nearly all.
 *
 * @param {object} letters see kindLetters(), and `topic`: see topicLetter()
 * @returns {{name: 'pause'|'choose'|'add'|'remove'|'help'|'write'|'topic', number?: number, kind?: string}|null}
 */
export function readKey({ key, code, shiftKey }, letters) {
    if (key === ' ') return { name: 'pause' }
    if (key === '?') return { name: 'help' }
    // On an American keyboard, + is Shift and =
    if (key === '+' || (key === '=' && code === 'Equal' && !shiftKey)) return { name: 'add' }
    if (key === '-') return { name: 'remove' }
    if (/^[1-9]$/.test(key)) return { name: 'choose', number: Number(key) }
    if (shiftKey) return null // screen readers jump back with it
    const find = (letter) => [...KINDS, 'topic'].find(kind => letter && letters[kind] === letter)
    // Somebody may have English texts and a Greek keyboard. Nextcloud goes by the place of the key then as well.
    const kind = find(key.toLowerCase()) ?? (/^[^\x20-\x7F]$/.test(key) ? find(code?.match(/^Key([A-Z])$/)?.[1].toLowerCase() ?? '') : undefined)
    if (kind === 'topic') return { name: 'topic' }
    return kind ? { name: 'write', kind } : null
}

/** The names Text offers behind an @, and the like */
export const hasListOpen = () => [...document.querySelectorAll('.suggestion-list')].some(isInSight)
