import { onScopeDispose, ref, watch } from 'vue'
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from '../utils/logger.js'

const POLL_MS = 10_000
const url = (path = '', params = {}) => generateUrl(`/apps/scribe/api/recordings${path}`, params)

/**
 * Follows the work on a more accurate transcript for the file on screen.
 *
 * @param {import('vue').Ref<number|null>} fileId transcript on screen, null while recording
 * @param {(id: number) => Promise<void>} onReady called once the new text can be used
 */
export function useImprovement(fileId, onReady) {
    /** null | 'working' | 'failed' */
    const state = ref(null)
    /** Whether the text comes from a recording made elsewhere */
    const isImport = ref(false)
    let id = null
    let timer = null
    let run = 0

    async function check(current) {
        let next = null
        try {
            const { data } = await axios.get(url(), { params: { fileId: fileId.value } })
            if (current !== run) return
            id = data?.id ?? null
            isImport.value = data?.isImport ?? false
            next = data && { failed: 'failed', ready: 'ready' }[data.status] || (data && 'working')
        } catch (err) {
            warn('Could not ask for the improved transcript', err)
            next = state.value
        }
        if (current !== run) return
        if (next === 'ready') {
            state.value = 'working'
            try {
                await onReady(id)
                if (current === run) state.value = null
                return
            } catch (err) {
                warn('Could not use the improved transcript yet', err)
                if (current !== run) return
            }
        } else {
            state.value = next
        }
        if (state.value === 'working') timer = setTimeout(() => check(current), POLL_MS)
    }

    function stop() {
        clearTimeout(timer)
        run++
        state.value = null
    }

    async function dismiss() {
        const dismissed = id
        stop()
        await axios.delete(url('/{id}', { id: dismissed })).catch(err => warn('Could not dismiss', err))
    }

    watch(fileId, (value) => {
        stop()
        if (value !== null) check(run)
    }, { immediate: true })
    onScopeDispose(stop)

    return { state, isImport, dismiss }
}
