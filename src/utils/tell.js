import { nextTick, ref } from 'vue'
import { showError, showSuccess, showUndo } from '@nextcloud/dialogs'
import { escapeHTML } from './validation.js'

/**
 * For whoever does not see the messages of Nextcloud: these appear together with their text, and then no screen reader
 * reads them. App.vue has this in an element that is always there.
 */
export const announcement = ref('')

/** Also if the same is said twice */
export async function announce(words) {
    announcement.value = ''
    await nextTick()
    announcement.value = words
}

/** Something has worked. The library reads a message as HTML, but not the one of showUndo(). */
export function tell(message) {
    showSuccess(escapeHTML(message))
    announce(message)
}

export function tellError(message) {
    showError(escapeHTML(message))
    announce(message)
}

let latest = null

/**
 * Tell what was changed in the text, with a way back. It replaces the message before: that change can only be taken
 * back as long as nothing else has happened, and a pile of messages lies over what people need next.
 *
 * @param {string} message
 * @param {() => void} takeBack
 * @param {object} options
 * @param {boolean} options.isSaid something else on the page tells it already
 */
export function offerUndo(message, takeBack, { isSaid = false } = {}) {
    latest?.hideToast()
    latest = showUndo(message, takeBack)
    if (!isSaid) announce(message)
}
