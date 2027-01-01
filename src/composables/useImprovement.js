import { onScopeDispose, ref, watch } from 'vue'
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { warn } from '../utils/logger.js'

const POLL_MS = 10_000
const WAITING_POLL_MS = 60_000
const url = (path = '', params = {}) => generateUrl(`/apps/scribe/api/recordings${path}`, params)

/**
 * Follows the work on a more accurate transcript for the file on screen.
 *
 * @param {import('vue').Ref<number|null>} fileId transcript on screen, null while recording
 * @param {(id: number) => Promise<void>} onReady called once the new text can be used
 * @param {() => boolean} isWaiting onReady() has not asked for the text yet, because somebody is still writing
 */
export function useImprovement(fileId, onReady, isWaiting = () => false) {
    /** null | 'working' | 'failed' | 'gone': it does not wait here any more. After an hour the server makes a file of its own. */
    const state = ref(null)
    /** Whether the text comes from a recording made elsewhere */
    const isImport = ref(false)
    /** About how long the recording is, null if nobody knows */
    const seconds = ref(null)
    /** Nobody could be heard so far, or it has ended because of that */
    const hasNoVoice = ref(false)
    /** The administrators have switched the service off since then */
    const isOff = ref(false)
    /** Its sound still goes to the service, although this user has chosen “Only on this device” since then: otherwise there would be no text */
    const isSentAnyway = ref(false)
    /** The transcript has a text from the recording already */
    const hasText = ref(true)
    let id = null
    let timer = null
    let run = 0

    async function check(current) {
        let next = null
        let isUnknown = false
        try {
            const { data } = await axios.get(url(), { params: { fileId: fileId.value } })
            if (current !== run) return
            id = data?.id ?? null
            isImport.value = data?.isImport ?? false
            seconds.value = data?.seconds ?? null
            hasNoVoice.value = data?.hasNoVoice ?? false
            isOff.value = data?.isOff ?? false
            isSentAnyway.value = data?.isSentAnyway ?? false
            hasText.value = data?.hasLiveText ?? true
            next = data && { failed: 'failed', ready: 'ready' }[data.status] || (data && 'working')
        } catch (err) {
            warn('Could not ask for the improved transcript', err)
            next = state.value
            isUnknown = true
        }
        if (current !== run) return
        if (next === 'ready') {
            state.value = 'working'
            const watching = setInterval(() => lookWhileWaiting(current), WAITING_POLL_MS)
            try {
                await onReady(id)
                if (current === run) state.value = null
                return
            } catch (err) {
                warn('Could not use the improved transcript yet', err)
                if (current !== run) return
                if (err.response?.status === 404) {
                    state.value = 'gone'
                    return
                }
            } finally {
                clearInterval(watching)
            }
        } else {
            state.value = next
        }
        if (state.value === 'working' || isUnknown) timer = setTimeout(() => check(current), POLL_MS)
    }

    /** Then nobody has to close the document for it */
    async function lookWhileWaiting(current) {
        if (current !== run || !isWaiting()) return
        const answer = await axios.get(url(), { params: { fileId: fileId.value } }).catch(() => null)
        if (!answer || answer.data || current !== run || !isWaiting()) return
        stop()
        state.value = 'gone'
    }

    function stop() {
        clearTimeout(timer)
        run++
        state.value = null
    }

    async function dismiss() {
        const [dismissed, isGone] = [id, state.value === 'gone']
        stop()
        if (isGone) return
        await axios.delete(url('/{id}', { id: dismissed })).catch(err => warn('Could not dismiss', err))
    }

    /** Also when the sound has arrived later than usual */
    function look() {
        stop()
        if (fileId.value !== null) check(run)
    }
    watch(fileId, look, { immediate: true })
    onScopeDispose(stop)

    return { state, isImport, seconds, hasNoVoice, isOff, isSentAnyway, hasText, dismiss, look }
}
