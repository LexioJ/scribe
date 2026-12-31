import { showError, showInfo, showSuccess, showUndo } from '@nextcloud/dialogs'
import { announce } from './announce.js'
import { focusOn } from './focus.js'
import { escapeHTML } from './validation.js'

/** Those that are only news. An error stays, whatever comes next. */
let shown = []

/** They lie over the page, and in a small window over the very place people have to look at next */
export function hideMessages() {
    shown.forEach(message => message?.hideToast?.())
    shown = []
}

/** Something has worked. The library reads a message as HTML, but not the one of showUndo(). */
export function tell(message) {
    shown.push(showSuccess(escapeHTML(message)))
    announce(message)
}

/**
 * Something is under way that nobody has asked for
 *
 * @param {string} message
 * @returns {{hideToast: () => void}|undefined} for one that is over before
 * @param {number} [forMs] how long it stays, for a long one that comes together with something else. Otherwise 7 s.
 */
export function tellNews(message, forMs) {
    const toast = forMs ? showInfo(escapeHTML(message), { timeout: forMs }) : showInfo(escapeHTML(message))
    shown.push(toast)
    announce(message)
    return toast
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
    let cameFrom = null // before somebody went to the message
    latest = showUndo(message, async () => {
        takeBack()
        // The message goes, and with it the focus. Whoever has a place for it has put it there.
        await new Promise(resolve => setTimeout(resolve))
        const { activeElement } = document
        if (!activeElement || activeElement === document.body || activeElement.closest('.toastify')) focusOn(cameFrom?.isConnected ? cameFrom : null)
    })
    latest?.toastElement?.addEventListener('focusin', ({ relatedTarget }) => { if (!relatedTarget?.closest('.toastify')) cameFrom = relatedTarget })
    shown.push(latest)
    if (!isSaid) announce(message)
}
