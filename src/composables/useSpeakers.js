import { ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { warn } from '../utils/logger.js'
import { withPrimary } from '../utils/personColors.js'
import { validateSpeakerName, sanitizeUserId } from '../utils/validation.js'

// Readable with white text; people are always shown with their name as well
const COLORS = ['#00679e', '#7a3e9d', '#8a4b08', '#1d6b34', '#a3254a', '#3f51a5', '#5d5b00', '#00696b']

/** A server gives its voices the first letters. Whoever is only expected must not take one of these places. */
const FIRST_EXPECTED = 1000

/** 0 → A, 25 → Z, 26 → AA */
function idAt(index) {
    return index < 26
        ? String.fromCharCode(65 + index)
        : idAt(Math.floor(index / 26) - 1) + String.fromCharCode(65 + index % 26)
}

/**
 * The people in one recording. Names are deliberately not remembered across
 * recordings: "B" is a different person next time.
 */
export function useSpeakers() {
    const speakers = ref([])
    const selectedId = ref(null)
    let colors = withPrimary(COLORS)

    const find = (id) => speakers.value.find(speaker => speaker.id === id)

    /** @param {{withUser?: boolean}} options false: the user does not speak here, so nobody gets their color before the others are used up */
    function reset({ withUser = true } = {}) {
        speakers.value = []
        const [first, ...others] = withPrimary(COLORS)
        colors = withUser ? [first, ...others] : [...others, first]
        selectedId.value = null
    }

    /**
     * @param {{id?: string, name?: string, user?: {id: string, displayName: string}, isNew?: boolean}} person
     *   isNew marks a voice detected by the engine that nobody has named yet,
     *   isExpected somebody entered beforehand, of whom no voice is known yet. With hasText they have got a section by hand.
     * @returns {object} The person, existing or added
     */
    function add({ id, name, user = null, isNew = false, isExpected = false } = {}) {
        if (id && find(id)) return find(id)
        let index = isExpected ? FIRST_EXPECTED : speakers.value.length
        while (!id) {
            const candidate = idAt(index++)
            if (!find(candidate)) id = candidate
        }
        speakers.value.push({
            id,
            name: t('scribe', 'Person {number}', { number: speakers.value.filter(person => !person.isExpected).length + 1 }),
            color: colors[speakers.value.length % colors.length],
            assignedUser: null,
            isNew,
            isExpected,
        })
        if (name || user) rename(id, name, user)
        return find(id)
    }

    /** @returns {boolean} False if the name was rejected */
    function rename(id, name, user = null) {
        const speaker = find(id)
        const checked = validateSpeakerName(name || user?.displayName || user?.id)
        if (!speaker || !checked.valid) {
            warn('Rejected speaker name', checked.error)
            return false
        }
        speaker.name = checked.sanitized
        const userId = user ? sanitizeUserId(user.id) : ''
        speaker.assignedUser = userId ? { id: userId, displayName: checked.sanitized } : null
        speaker.isNew = false
        // Somebody entered beforehand is heard now
        const isSame = other => other.name === speaker.name && other.assignedUser?.id === speaker.assignedUser?.id
        speakers.value = speakers.value.filter(other => other === speaker || !other.isExpected || !isSame(other))
        return true
    }

    /** @returns {{person: object, place: number}} for bringBack() */
    function remove(id) {
        const place = speakers.value.findIndex(speaker => speaker.id === id)
        return { person: speakers.value.splice(place, 1)[0], place }
    }

    /** @returns {object} The person. With another ID if somebody else has got it meanwhile, or if they are there already. */
    function bringBack({ person, place }) {
        // Somebody has added them anew meanwhile
        const again = speakers.value.find(other => other.name === person.name && other.assignedUser?.id === person.assignedUser?.id)
        if (again) return again
        const isTaken = Boolean(find(person.id))
        if (isTaken) return add({ name: person.name, user: person.assignedUser, isExpected: person.isExpected })
        speakers.value.splice(place, 0, person)
        return find(person.id)
    }

    return { speakers, selectedId, reset, add, rename, remove, bringBack, find }
}
