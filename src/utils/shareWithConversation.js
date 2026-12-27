import axios from '@nextcloud/axios'
import { generateOcsUrl } from '@nextcloud/router'

// As defined by Nextcloud
export const SHARE_WITH_CONVERSATION = 10
export const PERMISSION_READ = 1
export const PERMISSION_UPDATE = 2

/**
 * Share a file of the user in a conversation. It appears there as a message of the user.
 *
 * @param {string} path relative to the user's home
 * @param {{token: string, canEdit?: boolean, message: string}} options
 */
export async function shareWithConversation(path, { token, canEdit = false, message }) {
    await axios.post(generateOcsUrl('/apps/files_sharing/api/v1/shares'), {
        path: `/${path}`,
        shareType: SHARE_WITH_CONVERSATION,
        shareWith: token,
        permissions: canEdit ? PERMISSION_READ + PERMISSION_UPDATE : PERMISSION_READ,
        talkMetaData: JSON.stringify({ caption: message }),
    })
}
