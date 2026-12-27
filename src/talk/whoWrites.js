import { shallowRef } from 'vue'
import { newId } from '../utils/notes.js'

/** Whoever has a form open says so again this often … */
const BEAT_MS = 20_000
/** … and is gone after so long without a word, e.g. because the browser has crashed */
const GONE_MS = 50_000

/**
 * Who is writing something down right now, so that two people do not write the same.
 * Others get to know what it is and who shall do it, but not the words: nobody has to read half a sentence.
 *
 * @param {object} options
 * @param {string} options.name of this user
 * @param {(apply: (state: object) => object|null) => Promise} options.change of the state everybody has, see createSharedNotes()
 */
export function createWhoWrites({ name, change }) {
    const OWN = newId()
    /** { id, by, kind, person, beat } */
    const others = shallowRef([])
    const heard = new Map() // id → { beat, at }: the clocks of other computers may be wrong, so this one counts
    let latest = []
    let own = null
    let beat = 0
    let timer = null
    let later = null

    const isGone = ({ id }) => heard.has(id) && Date.now() - heard.get(id).at >= GONE_MS

    /** @param {Array} writing what the state says; without it only time has passed */
    function show(writing = latest) {
        latest = writing
        for (const entry of writing) if (heard.get(entry.id)?.beat !== entry.beat) heard.set(entry.id, { beat: entry.beat, at: Date.now() })
        const now = writing.filter(entry => entry.id !== OWN && !isGone(entry))
        if (JSON.stringify(now) !== JSON.stringify(others.value)) others.value = now
        // After the end of the call nobody else looks again
        clearTimeout(later)
        if (now.length) later = setTimeout(() => show(), BEAT_MS)
    }

    function send() {
        beat++
        const entry = own && { id: OWN, by: name, ...own, beat }
        change((state) => {
            const rest = state.writing.filter(other => other.id !== OWN && !isGone(other))
            if (!entry && rest.length === state.writing.length) return null
            return { ...state, writing: entry ? [...rest, entry] : rest }
        }).catch(() => {}) // only a courtesy
    }

    return {
        others,
        show,
        /** @param {{kind: string, person: string}|null} note in the form right now, null once it is closed */
        tell(note) {
            const next = note && { kind: note.kind, person: note.kind === 'task' ? note.person : '' }
            if (JSON.stringify(next) === JSON.stringify(own)) return
            own = next
            clearInterval(timer)
            if (own) timer = setInterval(send, BEAT_MS)
            send()
        },
    }
}
