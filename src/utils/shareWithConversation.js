import axios from '@nextcloud/axios'
import { generateOcsUrl } from '@nextcloud/router'
import { isUnclear } from './unclear.js'

// As defined by Nextcloud
export const SHARE_WITH_CONVERSATION = 10
export const PERMISSION_READ = 1
export const PERMISSION_UPDATE = 2

const url = () => generateOcsUrl('/apps/files_sharing/api/v1/shares')
/** Those nobody knows about: the answer got lost */
const unclear = new Set()

/** @returns {Promise<boolean>} whether this file is shared in this conversation */
export async function isInConversation(path, token) {
    const { data } = await axios.get(url(), { params: { path: `/${path}` } })
    return data.ocs.data.some(share => share.share_type === SHARE_WITH_CONVERSATION && share.share_with === token)
}

/**
 * Share a file of the user in a conversation. It appears there as a message of the user.
 *
 * Talk refuses a second share of the same file (403), but writes the message into the chat once more before that. So whoever tries
 * it again after a lost answer gets a look first, and what is there already has not failed.
 *
 * @param {string} path relative to the user's home
 * @param {{token: string, canEdit?: boolean, message: string}} options
 */
export async function shareWithConversation(path, { token, canEdit = false, message }) {
    const key = `${token} ${path}`
    if (unclear.has(key) && await isInConversation(path, token)) return unclear.delete(key)
    await axios.post(url(), {
        path: `/${path}`,
        shareType: SHARE_WITH_CONVERSATION,
        shareWith: token,
        permissions: canEdit ? PERMISSION_READ + PERMISSION_UPDATE : PERMISSION_READ,
        talkMetaData: JSON.stringify({ caption: message }),
    }).catch(async (err) => {
        if (!isUnclear(err) && err.response?.status !== 403) throw err
        const isThere = await isInConversation(path, token).catch(() => false)
        if (isThere) return
        if (isUnclear(err)) unclear.add(key)
        throw err
    })
    unclear.delete(key)
}
