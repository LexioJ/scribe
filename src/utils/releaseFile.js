import { getRequestToken } from '@nextcloud/auth'
import { generateUrl } from '@nextcloud/router'

/**
 * Nextcloud Text does not unlock a file when the tab is closed, so it could
 * never be renamed or deleted. Only a beacon still gets through at that point.
 */
export function releaseFile(fileId) {
    const form = new FormData()
    form.append('requesttoken', getRequestToken())
    navigator.sendBeacon(generateUrl('/apps/scribe/api/transcripts/{fileId}/release', { fileId }), form)
}
