import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'

const TIMEOUT_MS = 10_000

/**
 * The calls of a conversation, as far as the user may see their documents, the latest one
 * first. See CallDocumentsService::list().
 *
 * @param {number} offset where to go on, 0 or the last `next`
 * @returns {Promise<{transcripts: Array, next: number|null}>} next: null if there are no more
 */
export async function findTranscripts(token, offset = 0) {
    const { data } = await axios.get(generateUrl('/apps/scribe/api/talk/{token}/transcripts', { token }), { params: { offset }, timeout: TIMEOUT_MS })
    return data
}
