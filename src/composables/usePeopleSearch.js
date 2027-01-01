import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { currentPerson } from '../utils/currentPerson.js'
import { warn } from '../utils/logger.js'
import { personKey } from '../utils/transcriptDocument.js'

const SEARCH_MS = 250

/**
 * People to choose from: those of this conversation, and whoever the server finds.
 *
 * @param {object} options
 * @param {() => Array} options.people [{ key, name, userId }]
 * @param {(words: string) => Promise<Array>} options.search everybody else who matches: [{ key, name, userId, avatar, email, detail }]
 * @param {() => Array<string>} [options.without] keys of those who are not offered
 */
export function usePeopleSearch({ people, search, without = () => [] }) {
    const query = ref('')
    const contacts = shallowRef([])
    const hasFailed = ref(false)
    const answered = ref(null) // which query the contacts belong to
    const isAnswered = () => answered.value === query.value
    let timer = null
    let latest = 0

    // Nextcloud leaves out the user who is searching
    const user = currentPerson()
    const me = user && { ...user, detail: t('scribe', 'You') }

    /** Contacts without an account have no key of their own, only a number: there it is the name */
    const isLeftOut = ({ key, name, userId = null }) => without().includes(key) || without().includes(personKey({ name, userId }))
    const matches = ({ email = '', ...person }) => !isLeftOut(person) && [person.name, email].some(text => text.toLowerCase().includes(query.value.toLowerCase()))
    const present = computed(() => people().filter(matches))
    // The server finds more than that, but until it has answered nobody wants to see those from before
    const found = computed(() => (isAnswered() ? contacts.value.filter(person => !isLeftOut(person)) : contacts.value.filter(matches))
        .filter(({ key }) => !people().some(person => person.key === key)))

    async function find() {
        const request = ++latest
        const filter = query.value
        try {
            const people = await search(filter)
            if (request !== latest) return
            hasFailed.value = false
            answered.value = filter
            contacts.value = people
        } catch (err) {
            warn('Contact search failed', err)
            if (request === latest) hasFailed.value = true
        }
    }
    const stop = () => clearTimeout(timer)
    function searchFor(words) {
        query.value = words.trim()
        hasFailed.value = false // that was about other words
        stop()
        timer = setTimeout(find, SEARCH_MS)
    }
    onBeforeUnmount(stop)

    return { query, me, matches, present, found, contacts, hasFailed, isAnswered, find, stop, searchFor }
}
