import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { personKey } from './transcriptDocument.js'

const MAX_CONTACTS = 20

/** The same people as in the contacts menu at the top of the page: accounts and own address books */
export async function findContacts(filter) {
    const { data } = await axios.post(generateUrl('/contactsmenu/contacts'), { filter })
    return Object.values(data.contacts).slice(0, MAX_CONTACTS).map((contact, index) => {
        const userId = contact.isUser && contact.uid ? contact.uid : null
        return {
            key: userId === null ? `contact:${index}` : personKey({ userId }),
            name: contact.fullName,
            userId,
            avatar: contact.avatar,
            email: contact.emailAddresses?.[0] ?? '',
            detail: contact.emailAddresses?.[0] ?? '',
        }
    }).filter(contact => contact.name)
}
