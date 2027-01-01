import { getCurrentUser } from '@nextcloud/auth'
import axios from '@nextcloud/axios'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { generateOcsUrl } from '@nextcloud/router'
import { PERMISSION_READ, PERMISSION_UPDATE } from './shareWithConversation.js'
import { personKey } from './transcriptDocument.js'
import { isUnclear } from './unclear.js'

// As defined by Nextcloud
const PERSON = 0
const GROUP = 1
const LINK = 3
const MAX_FOUND = 20

/** Those nobody knows about: the answer got lost */
const unclear = new Set()

const url = (path) => generateOcsUrl(`/apps/files_sharing/api/v1/${path}`)
const keyOf = (type, id) => type === PERSON ? personKey({ userId: id }) : `share:${type}:${id}`

const read = ({ id, share_type: type, share_with: shareWith, share_with_displayname: name, permissions }) => ({
    id,
    key: keyOf(type, shareWith),
    name: type === LINK ? t('scribe', 'Everybody with the link') : name || shareWith,
    userId: type === PERSON ? shareWith : null,
    canEdit: (permissions & PERMISSION_UPDATE) > 0,
})

/**
 * With whom a file of the user is shared.
 *
 * @param {string} path relative to the user's home
 * @returns {Promise<Array<{id: string, key: string, name: string, userId: string|null, canEdit: boolean}>>}
 */
export async function listShares(path) {
    const { data } = await axios.get(url('shares'), { params: { path: `/${path}`, reshares: true } })
    return data.ocs.data.map(read)
}

/** People and groups with whom the user may share. What the server lists here follows the rules of the administrators. */
export async function findReaders(search) {
    const { data } = await axios.get(url('sharees'), { params: { search, itemType: 'file', perPage: MAX_FOUND, lookup: false, shareType: [PERSON, GROUP] } })
    const { exact, users, groups } = data.ocs.data
    return [...exact.users, ...users, ...exact.groups, ...groups].map(({ label, value: { shareType, shareWith } }) => ({
        key: keyOf(shareType, shareWith),
        name: label,
        userId: shareType === PERSON ? shareWith : null,
        groupId: shareType === GROUP ? shareWith : null,
        detail: shareType === GROUP ? t('scribe', 'Group') : '',
    })).filter(({ userId }) => userId !== getCurrentUser().uid)
}

/** Whether this user may create links for people without an account. If Nextcloud does not say, no. */
export const mayShareLinks = () => loadState('core', 'capabilities', null)?.files_sharing?.public?.enabled === true

/**
 * They get to know it by a notification of Nextcloud. For a share that is there already it sends one more, so after a lost answer
 * Scribe looks first.
 */
export async function shareForReading(path, { userId, groupId }) {
    const [shareType, shareWith] = userId === null ? [GROUP, groupId] : [PERSON, userId]
    const id = JSON.stringify([path, shareType, shareWith])
    const find = async () => (await listShares(path)).find(({ key }) => key === keyOf(shareType, shareWith))
    const before = unclear.has(id) ? await find() : null
    unclear.delete(id)
    if (before) return before
    try {
        const { data } = await axios.post(url('shares'), { path: `/${path}`, shareType, shareWith, permissions: PERMISSION_READ })
        return read(data.ocs.data)
    } catch (err) {
        if (!isUnclear(err)) throw err
        const own = await find().catch(() => null)
        if (own) return own
        unclear.add(id)
        throw err
    }
}

/** Not there any more: that is what somebody wanted */
export const removeShare = ({ id }) => axios.delete(url(`shares/${id}`)).catch((err) => { if (err.response?.status !== 404) throw err })
