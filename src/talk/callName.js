import axios from '@nextcloud/axios'
import { generateOcsUrl } from '@nextcloud/router'
import { cutToBytes } from '../utils/cutToBytes.js'
import { debug } from '../utils/logger.js'
import { titleWithDay, titleWithTime } from '../utils/purposes.js'
import { isOneToOne } from './rooms.js'

/** The transcript does not wait for a slow calendar */
const TIMEOUT_MS = 3000
/** Day and time have to fit into the name of the file as well, and the words around it for minutes */
const MAX_BYTES = 150
/** People often start a little early */
const AHEAD_S = 10 * 60

/** The appointment that takes place now, with this conversation as its location. Nextcloud leaves out those that are over. */
async function findAppointment(token, now) {
    const { data } = await axios.get(generateOcsUrl('/apps/dav/api/v1/events/upcoming'), { params: { location: `/call/${token}` }, timeout: TIMEOUT_MS })
    return Object.values(data.ocs.data.events)
        .filter(({ summary, start }) => summary?.trim() && start <= now / 1000 + AHEAD_S)
        .sort((a, b) => b.start - a.start)[0] ?? null
}

/** A conversation of two people has the name of the other one, for both of them. But they read the same document. */
const nameRoom = (room, ownName) => isOneToOne(room) && ownName
    ? new Intl.ListFormat(document.documentElement.lang || undefined).format([ownName, room.displayName])
    : room.displayName

/**
 * Names for the transcript of a call, the best one first. A conversation can have many of
 * them, even on one day and at one appointment.
 *
 * @param {{token: string, type: number, displayName: string}} room
 * @param {Date} now
 * @param {string} ownName of the user
 * @returns {Promise<string[]>} never rejects
 */
export async function nameCall(room, now = new Date(), ownName = '') {
    const appointment = await findAppointment(room.token, now).catch(err => debug('The calendar does not answer', err))
    const name = cutToBytes(appointment?.summary.trim() ?? nameRoom(room, ownName), MAX_BYTES)
    return appointment ? [titleWithDay(name, now), titleWithTime(name, now)] : [titleWithTime(name, now)]
}
