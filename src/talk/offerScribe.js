import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { debug, error } from '../utils/logger.js'
import { findTranscripts } from './findTranscripts.js'
import { canTranscribe } from './rooms.js'
import { openCall, watchTalk } from './talkCall.js'

const LOOK_MS = 30_000

/** Somebody else writes down this call and wants help with the notes */
async function isInvited(token) {
    try {
        const { data } = await axios.get(generateUrl('/apps/scribe/api/talk/{token}', { token }))
        return Boolean(data.transcript?.canJoin)
    } catch (err) {
        debug('Could not ask whether somebody wants help', err)
        return false
    }
}

/**
 * Show Scribe in every conversation that has transcripts, and during a call to moderators
 * and to those who are invited to work on the notes. The interface is only loaded then:
 * most visits to Talk never need it.
 *
 * @param {() => Promise<(options: {token: string, first: object|null, onEmpty: () => void}) =>
 *   {enterCall: (options: object) => Promise<void>, close: () => Promise<void>}>} load see mountTalk()
 */
export function offerScribe(load) {
    let visit = null
    let latest = 0
    let queue = Promise.resolve()

    // One after the other: finishing takes a while, and people come and go
    function enqueue(work) {
        queue = queue.then(work).catch(err => error('Could not show Scribe in Talk', err))
        return queue
    }

    watchTalk(({ token, isInCall }) => {
        const id = ++latest
        return enqueue(async () => {
            if (id !== latest) return // the user has gone on already
            if (visit?.token !== token) {
                await visit?.end()
                visit = token === null ? null : createVisit(token, { load, enqueue })
                visit?.look()
            }
            if (isInCall) await visit.enterCall()
        })
    })
}

/** As long as the user stays in one conversation. There is one tab at most. */
function createVisit(token, { load, enqueue }) {
    let isOver = false
    let tab = null
    let stopWaiting = () => {} // for an invitation

    async function open(first = null) {
        const mount = await load()
        if (!isOver) tab ??= mount({ token, first, onEmpty: () => { tab = null } })
        return tab
    }

    async function show(options) {
        if (isOver || !options.call.isActive()) return
        await (await open())?.enterCall(options)
    }

    function awaitInvitation(call, room) {
        let isBusy = false // asking, or shown
        const look = async () => {
            if (!call.isActive()) return stopWaiting()
            if (isBusy) return
            isBusy = true
            const free = () => { isBusy = false }
            if (!await isInvited(token)) return free()
            await enqueue(() => show({ call, room, onGone: free }).catch((err) => {
                free()
                throw err
            }))
        }
        const timer = setInterval(look, LOOK_MS)
        stopWaiting = () => clearInterval(timer)
        look()
    }

    return {
        token,

        /** Nothing waits for this. During a call the tab asks by itself. */
        async look() {
            const first = await findTranscripts(token).catch(err => debug('Could not look for transcripts', err))
            if (first?.transcripts.length && !isOver) enqueue(() => open(first))
        },

        async enterCall() {
            stopWaiting() // somebody hung up and came back
            const call = openCall(token)
            if (!call) return
            const room = await call.getRoom()
            if (canTranscribe(room)) await show({ call, room, onGone() {} })
            else if (!room.remoteServer) awaitInvitation(call, room)
        },

        async end() {
            isOver = true
            stopWaiting()
            await tab?.close()
        },
    }
}
