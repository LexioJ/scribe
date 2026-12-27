import { generateUrl } from '@nextcloud/router'

/** Address of a file in the Files app, there with everything about sharing if wanted */
export function fileUrl({ path, fileId }, openSharing = false) {
    const params = new URLSearchParams({ dir: `/${path.split('/').filter(Boolean).slice(0, -1).join('/')}` })
    if (openSharing) params.set('opendetails', 'true')
    return `${generateUrl('/apps/files/files/{id}', { id: fileId })}?${params}`
}
