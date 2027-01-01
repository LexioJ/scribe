import axios from '@nextcloud/axios'
import { generateOcsUrl, generateUrl } from '@nextcloud/router'
import { debug } from './logger.js'

/**
 * What Nextcloud tells this user about somebody else, for the card behind a name. Nothing of it is stored.
 *
 * Two requests: the menu of contacts knows what can be done (a message in Talk, the profile), and the profile what this person does,
 * as far as they show it. Without a profile, or if administrators have switched profiles off, there is no link and the second one
 * answers with 400. For somebody who has left, or whom this user may not see, both say 404. The second one counts wrong accounts as
 * guessing and allows 30 in two minutes, so it is only asked about accounts the first one knows, and once.
 *
 * @typedef {{isKnown: boolean, name: string, isUnclear?: boolean, role: string, organisation: string, profileUrl: string|null, chatUrl: string|null}} Profile
 */
const NOTHING = { isKnown: false, name: '', role: '', organisation: '', profileUrl: null, chatUrl: null }
const known = new Map() // account → promise

/** Only what leads into this Nextcloud or another web page */
const webAddress = (url) => /^(?:https?:\/\/|\/)/i.test(url ?? '') ? url : null
const text = (value) => typeof value === 'string' ? value.trim() : ''

async function ask(userId) {
    const { data } = await axios.post(generateUrl('/contactsmenu/findOne'), { shareType: 0, shareWith: userId })
    const actions = [data?.topAction, ...(data?.actions ?? [])].filter(Boolean)
    const linkOf = (app, isMeant = () => true) => webAddress(actions.find(({ appId, hyperlink }) => appId === app && isMeant(hyperlink ?? ''))?.hyperlink)
    const profile = { ...NOTHING, isKnown: true, name: text(data?.fullName), profileUrl: linkOf('profile'), chatUrl: linkOf('spreed', url => !url.includes('#direct-call')) }
    if (!profile.profileUrl) return profile
    try {
        const { data: { ocs } } = await axios.get(generateOcsUrl('/profile/{userId}', { userId }))
        return { ...profile, role: text(ocs.data?.role), organisation: text(ocs.data?.organisation) }
    } catch (err) {
        debug('No profile', err?.response?.status)
        return profile
    }
}

/** @returns {Promise<Profile>} never fails */
export function loadProfile(userId) {
    if (!known.has(userId)) {
        known.set(userId, ask(userId).catch((err) => {
            // Without an answer it is asked again with the next click
            if (err?.response?.status !== 404) known.delete(userId)
            return { ...NOTHING, isUnclear: err?.response?.status !== 404 }
        }))
    }
    return known.get(userId)
}
export const forgetProfiles = () => known.clear()

export const roleOf = ({ role, organisation }) => [role, organisation].filter(Boolean).join(' · ')
