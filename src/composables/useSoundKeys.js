import { onScopeDispose, watch } from 'vue'
import { readSoundKey } from '../utils/soundKeys.js'

/**
 * Listen while writing, without leaving the place. The keys count everywhere on the page of Scribe, also in the text and in every
 * field, but not in the bar of Nextcloud.
 *
 * They are taken before the editor gets them: TipTap has extensions that use both, and Text may add them one day.
 *
 * @param {object} options
 * @param {import('vue').Ref<boolean>} options.isActive there is a sound, and nothing is being recorded
 * @param {() => void} options.play plays or stops
 * @param {() => void} options.back
 */
export function useSoundKeys({ isActive, play, back }) {
    function onKey(event) {
        const wanted = readSoundKey(event)
        if (!wanted || event.target?.closest?.('#header')) return
        event.preventDefault()
        event.stopPropagation()
        // Whoever holds it down wants to stop it once, but may go back several steps
        if (wanted === 'back') back()
        else if (!event.repeat) play()
    }
    const listen = (is) => is ? window.addEventListener('keydown', onKey, true) : window.removeEventListener('keydown', onKey, true)
    watch(isActive, listen, { immediate: true, flush: 'sync' })
    onScopeDispose(() => listen(false))
}
