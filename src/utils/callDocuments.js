import { loadState } from '@nextcloud/initial-state'
import { generateUrl } from '@nextcloud/router'

const folderOf = (path = '') => path.split('/').slice(0, -1).join('/')
const scribeFolder = () => (loadState('scribe', 'config', {}).defaultFolder || '/Scribe').replace(/^\/+|\/+$/g, '')

/**
 * The documents of one call as the server tells them, see CallDocumentsService::list().
 * Scribe opens one's own transcripts, as long as they are in its folder. Everything else opens in Files.
 */
export function findOwnTranscript({ documents }) {
    const folder = scribeFolder()
    return documents.find(({ kind, isOwn, path }) => kind === 'transcript' && isOwn && folderOf(path) === folder)
}

/** With a hash, because some servers drop query strings */
export const linkToTranscript = ({ fileId }) => `${generateUrl('/apps/scribe/')}#transcript=${fileId}`

/** Where to create minutes of a call. null if that is not possible, or if there are some already. */
export function linkToMinutes(call) {
    const transcript = findOwnTranscript(call)
    return transcript && !call.isRunning && call.documents.length === 1 ? `${linkToTranscript(transcript)}&minutes` : null
}
