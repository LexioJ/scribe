import { translate as t } from '@nextcloud/l10n'
import { tellError } from './tell.js'
import { saysItself } from './updates.js'

let isTold = false

// Whatever is only loaded when it is needed has another name after an update of Scribe. Without this, a button did nothing
// at all. Vite tells it for everything it loads. Never reload the page: somebody may be recording.
window.addEventListener('vite:preloadError', ({ payload }) => {
    // Other apps on the page may be built in the same way
    if (isTold || saysItself() || !/\/scribe\//.test(payload?.message ?? '')) return
    isTold = true
    tellError(t('scribe', 'This part could not be loaded, probably because Scribe has just been updated. Please reload the page, but finish your recording first.'))
    setTimeout(() => { isTold = false }, 1000) // one part may consist of several files
})
