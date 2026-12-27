import { onScopeDispose, ref, watch } from 'vue'
import { QUIET_LEVEL } from './useLevelHint.js'

/** Between two sentences it is quiet for a moment as well */
const QUIET_AFTER_MS = 3000
const LATE_AFTER_MS = 2500
const LOOK_MS = 500

/**
 * Whoever does not hear needs to know whether nobody speaks or the text is only late: both look the same.
 *
 * @param {object} options
 * @param {import('vue').Ref<number>} options.level of the sound, 0..1
 * @param {import('vue').Ref<any>} options.words changes with every new word
 * @param {import('vue').Ref<boolean>} options.isActive
 * @returns {import('vue').Ref<'soon'|'quiet'|null>} null: the text arrives
 */
export function useHearing({ level, words, isActive }) {
    const hearing = ref(null)
    let heardAt = 0
    let writtenAt = 0
    let timer = null

    function look() {
        const now = Date.now()
        if (now - heardAt > QUIET_AFTER_MS) hearing.value = 'quiet'
        else hearing.value = now - writtenAt > LATE_AFTER_MS ? 'soon' : null
    }

    watch(level, (value) => { if (value >= QUIET_LEVEL) heardAt = Date.now() }, { flush: 'sync' })
    watch(words, () => { writtenAt = Date.now() }, { flush: 'sync' })
    watch(isActive, (is) => {
        clearInterval(timer)
        hearing.value = null
        heardAt = writtenAt = Date.now()
        if (is) timer = setInterval(look, LOOK_MS)
    }, { immediate: true })
    onScopeDispose(() => clearInterval(timer))

    return hearing
}
