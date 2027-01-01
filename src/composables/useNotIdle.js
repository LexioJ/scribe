import { onScopeDispose, ref, watch } from 'vue'
import { loadState } from '@nextcloud/initial-state'

const LOOK_MS = 5000
/** The text is stored first, and only then it turns out what became of the sound */
const CALM_MS = 3000
/** Writing down the last words, storing and sending the sound take up to two minutes on a slow server */
const LONGEST_LEAD_MS = 2 * 60_000
/** If nothing can be stored, somebody stays signed in for one more session lifetime, but never longer than this */
const LONGEST_DELAY_MS = 60 * 60_000
/** A tab that nobody sees may only look once a minute */
const LONGEST_LOOK_MS = 70_000
const KEY = 'lastActive'
/**
 * Scribe writes half a millisecond more while it only holds somebody until all is stored. The mouse always writes whole ones, so
 * another tab with Scribe does not take that for a person: its own recording would not be finished in time.
 */
const HOLD = 0.5
const isHold = at => at % 1 !== 0

/**
 * Administrators can have everybody signed out who has not touched mouse or keyboard for a while (`auto_logout`). In a meeting
 * nobody does. A script of Nextcloud then leads every open tab to /logout, and Edge and Firefox delete everything of this server,
 * also the copy of the recording, see journal.js. All tabs go by the same `lastActive`.
 *
 * - **Whoever is heard is there**, and whoever types here. So the moment of the last words or keys counts like one of the mouse.
 * - **A pause or silence is nobody.** Shortly before the time is over, the recording is finished and stored as always. Only until
 *   that is done somebody stays signed in, with a limit. Then Nextcloud signs out at the moment it would have done it anyway.
 *
 * @param {object} options
 * @param {() => number} options.heardAt when the last words have arrived, in milliseconds; 0: none yet
 * @param {() => boolean} options.isRunning a recording runs or is paused
 * @param {() => boolean} [options.isUnstored] something of it is not on the server yet
 * @param {() => Promise} [options.finish] without it nothing is finished, and only words count
 * @param {() => boolean} [options.isAway] this page is not signed in any more: then it says nothing for whoever is
 * @returns {{hasFinished: import('vue').Ref<boolean>, hasGivenUp: import('vue').Ref<boolean>, storesUntil: import('vue').Ref<number|null>}}
 *   hasFinished: nobody was there, so Scribe has ended the recording. hasGivenUp: not everything could be stored in time.
 *   storesUntil: something is not stored, and that is tried until then if nobody comes, in milliseconds
 */
export function useNotIdle({ heardAt, isRunning, isUnstored = () => false, finish = null, isAway = () => false }) {
    const { auto_logout: isOn = false, session_lifetime: lifetime } = loadState('core', 'config', {})
    // As in Nextcloud
    const lifetimeMs = 1000 * (lifetime ?? 86400)
    const leadMs = Math.min(LONGEST_LEAD_MS, lifetimeMs / 3)
    const hasFinished = ref(false)
    const hasGivenUp = ref(false)
    const storesUntil = ref(null)
    if (!isOn) return { hasFinished, hasGivenUp, storesUntil }

    let timer = null
    let calm = null
    const loadedAt = Date.now()
    let seenAt = 0 // the last moment somebody was there
    let typedAt = 0 // Nextcloud 34.0.7 and 35.0.4 know it themselves, others only the mouse
    let heldAt = 0 // another tab with Scribe is still storing
    let late = 0 // the computer was asleep when the recording should have been finished
    let told = 0
    let isFinishing = false
    let isHolding = false

    /** What the mouse in any tab has written since then */
    function readOthers() {
        try {
            const at = Number(JSON.parse(localStorage.getItem(KEY)))
            if (at === told) return 0
            if (isHold(at)) {
                heldAt = at
                return 0
            }
            return at <= Date.now() ? at : 0
        } catch {
            return 0
        }
    }
    function tell(at) {
        if (at === told) return
        told = at
        const newValue = JSON.stringify(at)
        try {
            localStorage.setItem(KEY, newValue)
        } catch { /* then at least this page stays */ }
        // The browser only tells the other tabs
        window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue }))
    }
    function look() {
        seenAt = Math.max(seenAt, heardAt(), typedAt, readOthers())
        if (isAway()) return
        const now = Date.now()
        const endsAt = seenAt + lifetimeMs
        const needsTime = isFinishing || isUnstored() || (finish !== null && isRunning())
        const mustFinish = finish !== null && !isFinishing && isRunning()
        if (now < endsAt - leadMs) late = 0
        else if (mustFinish) late = Math.max(0, now - endsAt)
        const limit = endsAt + late + Math.min(lifetimeMs, LONGEST_DELAY_MS)
        storesUntil.value = isUnstored() ? limit : null
        if (now < endsAt - leadMs) hasGivenUp.value = isHolding = false
        else if (needsTime && now < limit) {
            isHolding = true
            if (mustFinish) {
                isFinishing = hasFinished.value = true
                Promise.resolve(finish()).catch(() => {}).finally(() => {
                    isFinishing = false
                    clearTimeout(calm)
                    calm = setTimeout(look, CALM_MS)
                })
            }
        } else {
            hasGivenUp.value = needsTime
            isHolding = false
        }
        if (isHolding) tell(now + HOLD)
        else if (seenAt > heldAt || now - heldAt > LONGEST_LOOK_MS || now >= limit) tell(seenAt)
        else {
            // The last one writes the old moment back
            clearTimeout(calm)
            calm = setTimeout(look, CALM_MS)
        }
    }
    const type = () => { typedAt = Date.now() }
    window.addEventListener('keydown', type, true)
    // Nobody waits for the next look: a session of a minute and a half would be over
    watch(() => isRunning() || isUnstored(), (is, was) => {
        clearInterval(timer)
        clearTimeout(calm)
        if (is) {
            // Whoever starts a recording is there. That something is still missing later says nothing about anybody.
            if (!was && isRunning()) seenAt = Date.now()
            else if (!seenAt) seenAt = Math.max(loadedAt, readOthers())
            timer = setInterval(look, Math.min(LOOK_MS, leadMs / 3))
            look()
        } else if (was) calm = setTimeout(look, CALM_MS)
    }, { immediate: true, flush: 'sync' })
    watch(isRunning, (is) => { if (is) hasFinished.value = false }, { flush: 'sync' })
    onScopeDispose(() => {
        clearInterval(timer)
        clearTimeout(calm)
        window.removeEventListener('keydown', type, true)
    })
    return { hasFinished, hasGivenUp, storesUntil }
}
