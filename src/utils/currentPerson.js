import { getCurrentUser } from '@nextcloud/auth'
import { personKey } from './transcriptDocument.js'

/** @returns {{key: string, name: string, userId: string}|null} whoever sits here, as an entry in a list of people */
export function currentPerson() {
    const user = getCurrentUser()
    return user && { key: personKey({ userId: user.uid }), name: user.displayName || user.uid, userId: user.uid }
}
