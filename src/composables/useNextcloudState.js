import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from '../utils/logger.js'

const EVERY_MS = 5_000
/** Nextcloud remembers for a minute which tasks there are. If it takes longer than this, something else is wrong. */
const LONGEST_MS = 180_000

/**
 * What Nextcloud offers for a task, as administrators have it now. They switch it on in another tab or window and come
 * back: all test persons still read "switched off" then, and believed that their change was lost.
 *
 * @param {'speech'|'text'} task
 * @param {object|string} initial as the page was loaded with it
 * @param {(state: object|string) => string} stateOf 'soon' if Nextcloud has not noticed it yet, see NextcloudTasks.php
 */
export function useNextcloudState(task, initial, stateOf) {
    const current = ref(initial)
    let timer = null
    let asksUntil = 0

    async function ask() {
        clearTimeout(timer)
        try {
            const { data } = await axios.get(generateUrl('/apps/scribe/admin/nextcloud-state'))
            current.value = data[task]
        } catch (err) {
            warn('Could not ask what Nextcloud offers', err)
        }
        goOn()
    }
    function goOn() {
        clearTimeout(timer)
        if (stateOf(current.value) === 'soon' && Date.now() < asksUntil) timer = setTimeout(ask, EVERY_MS)
    }
    function comeBack() {
        if (document.visibilityState === 'visible') ask()
    }
    watch(() => stateOf(current.value) === 'soon', (isSoon) => { if (isSoon) asksUntil = Date.now() + LONGEST_MS }, { immediate: true, flush: 'sync' })

    onMounted(() => {
        window.addEventListener('focus', comeBack)
        goOn()
    })
    onBeforeUnmount(() => {
        window.removeEventListener('focus', comeBack)
        clearTimeout(timer)
        asksUntil = 0
    })
    return current
}
