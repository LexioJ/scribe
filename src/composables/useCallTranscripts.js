import { computed, ref, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { findTranscripts } from '../talk/findTranscripts.js'
import { isPublic } from '../talk/rooms.js'
import { openConversation } from '../talk/talkCall.js'
import { warn } from '../utils/logger.js'
import { shareWithConversation } from '../utils/shareWithConversation.js'

export const NONE = { transcripts: [], next: null }

/**
 * The transcripts and minutes of a conversation, as far as the user may see them.
 *
 * @param {string} token
 * @param {{transcripts: Array, next: number|null}} first what is known already
 */
export function useCallTranscripts(token, first = NONE) {
    const transcripts = shallowRef(first.transcripts)
    /** Where the older ones begin; null: all are shown */
    const next = ref(first.next)
    let queue = Promise.resolve() // never rejects

    /** One after the other, so that no older answer comes last */
    const inOrder = (work) => () => {
        queue = queue.then(work).catch(err => warn('Could not look for transcripts', err))
        return queue
    }

    /** A new one meanwhile moves the others, so one of them may come twice */
    const add = (list, more) => [...list, ...more.filter(({ id }) => !list.some(other => other.id === id))]

    /** Look what is new, as far down as they are shown */
    const load = inOrder(async () => {
        const end = next.value ?? Infinity
        let found = []
        let from = 0
        do {
            const page = await findTranscripts(token, from)
            found = add(found, page.transcripts)
            from = page.next
        } while (from !== null && from < end)
        transcripts.value = found
        next.value = from
    })

    const loadMore = inOrder(async () => {
        if (next.value === null) return
        const page = await findTranscripts(token, next.value)
        transcripts.value = add(transcripts.value, page.transcripts)
        next.value = page.next
    })

    /**
     * Post a document of the user in the chat. Minutes are for reading; a transcript gets
     * the same rights as at the start.
     *
     * @param {{started: number}} call
     * @param {{kind: 'transcript'|'minutes', path: string}} document
     */
    async function share({ id, started }, { fileId, kind, path }) {
        const isTranscript = kind === 'transcript'
        const date = new Intl.DateTimeFormat(document.documentElement.lang || undefined, { dateStyle: 'medium' }).format(started * 1000)
        await shareWithConversation(path, {
            token,
            canEdit: isTranscript && !isPublic(await openConversation(token).getRoom()),
            message: isTranscript ? t('scribe', 'Transcript of the call on {date}', { date }) : t('scribe', 'Minutes of the call on {date}', { date }),
        })
        // So nobody posts it twice, even if the server does not answer any more
        const mark = (item) => item.fileId === fileId ? { ...item, isInChat: true } : item
        transcripts.value = transcripts.value.map(call => call.id === id ? { ...call, documents: call.documents.map(mark) } : call)
        await load()
    }

    return { transcripts, hasMore: computed(() => next.value !== null), load, loadMore, share }
}
