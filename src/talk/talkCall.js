import axios from '@nextcloud/axios'
import { getRequestToken } from '@nextcloud/auth'
import { generateOcsUrl } from '@nextcloud/router'
import { error, warn } from '../utils/logger.js'

/**
 * The only place that reaches into a running call.
 *
 * OCA.Talk.SimpleWebRTC is no promised interface. If a part is missing, Scribe
 * offers nothing; it must never disturb the call. Checked with Talk 25, with
 * and without the high-performance backend.
 */
const findTalk = () => window.OCA?.Talk?.SimpleWebRTC

/** An error in a handler of ours would stop Talk's own handlers after it */
const guarded = (handler) => (...args) => {
    try {
        handler(...args)
    } catch (err) {
        error('Failed to handle an event of Talk', err)
    }
}

/** Before the first call only the address of the page tells which conversation is open */
const openToken = () => window.location.pathname.match(/\/call\/([a-z0-9]+)\/?$/i)?.[1] ?? null

/**
 * Which conversation is open, and whether the user is in a call there. During a call it
 * stays the conversation of the call, whatever the user looks at meanwhile.
 *
 * @param {(now: {token: string|null, isInCall: boolean}) => void} onChange
 * @returns {() => void} stops watching
 */
export function watchTalk(onChange) {
    let last = { token: null, isInCall: false }
    const timer = setInterval(guarded(() => {
        const call = findTalk()?.connection?.currentCallToken ?? null
        const now = { token: call ?? openToken(), isInCall: call !== null }
        if (now.token === last.token && now.isInCall === last.isInCall) return
        last = now
        onChange(now)
    }), 1000)
    return () => clearInterval(timer)
}

const TAB_HEADER = 'X-Nextcloud-Talk-Session-Tab-Id'

/**
 * Talk tells several tabs with the same conversation apart by this header. Without it, Talk
 * takes any tab it remembers, also one that was closed long ago, and refuses the captions.
 */
function tabHeader() {
    try {
        const key = Object.keys(sessionStorage).find(name => name.endsWith(TAB_HEADER.toLowerCase()))
        const tab = key ? sessionStorage.getItem(key) : ''
        return /^[a-zA-Z0-9]{64}$/.test(tab) ? { [TAB_HEADER]: tab } : {}
    } catch {
        return {} // The browser may refuse to store anything
    }
}

/** Requests to Talk's own interface, which needs no call */
/** Of Talk: owner and moderator. A guest may moderate as well, but gets no part in Scribe. */
const MODERATORS = [1, 2]

function createApi(token) {
    const url = (path) => generateOcsUrl(`/apps/spreed/api/${path}`, { token })

    async function ask(method, path, body) {
        const response = await fetch(url(path), {
            method,
            headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'OCS-APIRequest': 'true', requesttoken: getRequestToken(), ...tabHeader() },
            body: body && JSON.stringify(body),
        })
        if (!response.ok) throw new Error(`Talk refused ${path}: ${response.status}`)
    }

    /** Everybody who belongs to the conversation, with their sessions if they are there */
    async function readPeople() {
        const { data } = await axios.get(url('v4/room/{token}/participants'), { headers: tabHeader() })
        return data.ocs.data.map(({ actorType, actorId, displayName, participantType, sessionIds = [], inCall = 0 }) => {
            const isUser = actorType === 'users'
            return {
                sessionIds,
                isInCall: inCall > 0,
                isPerson: isUser || actorType === 'guests',
                person: {
                    // Guests get a new id every time they join
                    key: isUser ? `users/${actorId}` : `guests/${displayName || actorId}`,
                    name: displayName,
                    user: isUser ? { id: actorId, displayName } : null,
                    isModerator: isUser && MODERATORS.includes(participantType),
                },
            }
        })
    }

    return {
        url,
        ask,
        readPeople,
        getRoom: async () => (await axios.get(url('v4/room/{token}'), { headers: tabHeader() })).data.ocs.data,
        /** In the name of the user */
        sendMessage: (message) => ask('POST', 'v1/chat/{token}', { message }),
    }
}

/** The same as a call, as far as that is possible without one */
export function openConversation(token) {
    const { getRoom, readPeople, sendMessage } = createApi(token)
    let people = []
    return {
        token,
        isActive: () => false,
        getRoom,
        async loadPeople() {
            people = (await readPeople()).filter(({ isPerson }) => isPerson).map(({ person }) => person)
        },
        listPeople: () => people,
        listPresent: () => [],
        sendMessage,
    }
}

/**
 * @param {string} token
 * @returns {object|null} null if Talk has changed too much
 */
export function openCall(token) {
    const talk = findTalk()
    const { connection, webrtc } = talk ?? {}
    const canListen = [talk, connection, webrtc].every(part => typeof part?.on === 'function' && typeof part.off === 'function')
    if (!canListen || !Array.isArray(webrtc.peers) || typeof connection.getSessionId !== 'function') {
        warn('This version of Talk is not supported')
        return null
    }

    const { url, ask, readPeople, getRoom, sendMessage } = createApi(token)
    const ownSession = () => connection.getSessionId()
    const isActive = () => findTalk()?.connection?.currentCallToken === token
    const isPresent = (session) => session === ownSession() || webrtc.peers.some(({ id }) => id === session)
    // Nobody is forgotten who has left: their text may come late, and they may still have a task
    const people = new Map() // session as known to the server → person
    const sessions = new Map() // with the backend, a call has sessions of its own → session as known to the server

    function noteSessions() {
        for (const [session, { roomsessionid }] of Object.entries(connection.joinedUsers ?? {})) sessions.set(session, roomsessionid)
    }

    let present = [] // when they were loaded last
    async function loadPeople() {
        noteSessions()
        const all = await readPeople()
        for (const { sessionIds, person } of all) sessionIds.forEach(session => people.set(session, person))
        present = all.filter(({ isInCall }) => isInCall).map(({ person }) => person)
    }

    function personOf(session) {
        if (!sessions.has(session)) noteSessions()
        return people.get(sessions.get(session) ?? session) ?? null
    }

    /** Everybody who is or was in the call, once */
    const listPeople = () => [...new Map([...people.values()].map(person => [person.key, person])).values()]

    function listen(source, event, handler) {
        const safe = guarded(handler)
        source.on(event, safe)
        return () => source.off(event, safe)
    }

    function onCaption(callback) {
        return listen(connection, 'message', ({ type, speakerSessionId, message, final, langId }) => {
            if (type === 'transcript') callback({ session: speakerSessionId, text: message, isFinal: final, language: langId })
        })
    }

    function listenToSpeaking(callback) {
        const signals = { speaking: true, stoppedSpeaking: false }
        const stops = [
            listen(talk, 'channelMessage', ({ id }, label, data) => {
                if (data?.type in signals) callback({ session: id, isSpeaking: signals[data.type] })
            }),
            ...Object.entries(signals).map(([event, isSpeaking]) => listen(webrtc, event, () => callback({ session: ownSession(), isSpeaking }))),
        ]
        return () => stops.forEach(stop => stop())
    }

    // Talk only tells when somebody begins to speak. In a noisy room that is long before a transcript starts.
    const speakers = new Set()
    const stopNoting = listenToSpeaking(({ session, isSpeaking }) => {
        if (!isActive()) stopNoting() // The next call brings its own
        else if (isSpeaking) speakers.add(session)
        else speakers.delete(session)
    })

    /** Begins with those who are speaking already */
    function onSpeaking(callback) {
        guarded(() => {
            if (webrtc.isSpeaking?.()) speakers.add(ownSession()) // Perhaps since before this call was opened here
            const present = [...speakers].filter(isPresent)
            present.forEach(session => callback({ session, isSpeaking: true }))
        })()
        return listenToSpeaking(callback)
    }

    /** Tell when somebody uses Talk's caption button. It ends the captions for Scribe as well. */
    function onCaptionButton(callback) {
        const { pathname } = new URL(url('v1/live-transcription/{token}'), window.location.origin)
        const observer = new PerformanceObserver(guarded((list) => {
            // Scribe itself uses fetch
            const isTalk = ({ name, initiatorType }) => initiatorType === 'xmlhttprequest' && new URL(name).pathname === pathname
            if (list.getEntries().some(isTalk)) callback()
        }))
        observer.observe({ type: 'resource' })
        return () => observer.disconnect()
    }

    /** Saves the server work, but not while the user reads the captions in Talk */
    async function releaseCaptions() {
        if (!document.querySelector('#call-container .transcript')) await ask('DELETE', 'v1/live-transcription/{token}')
    }

    /** Sound of everybody; one's own as Talk sends it, so silent while muted */
    function getTracks() {
        const others = webrtc.peers.filter(({ id, type }) => type === 'video' && id !== ownSession()).map(({ stream }) => stream)
        return [...others, ...(webrtc.localStreams ?? [])]
            .flatMap(stream => stream?.getAudioTracks() ?? [])
            .filter(({ readyState }) => readyState === 'live')
    }

    return {
        token,
        isActive,
        isPresent,
        ownSession,
        getRoom,
        loadPeople,
        personOf,
        listPeople,
        /** Everybody in the call when loadPeople() was called last. Not whoever has left, or only reads the chat. */
        listPresent: () => present,
        getTracks,
        onSpeaking,
        onCaption,
        onCaptionButton,
        /** For this browser only; nobody else sees a difference */
        requestCaptions: () => ask('POST', 'v1/live-transcription/{token}'),
        releaseCaptions,
        sendMessage,
        /** Applies to the captions of everybody in the conversation */
        setCaptionLanguage: (languageId) => ask('POST', 'v1/live-transcription/{token}/language', { languageId }),
    }
}
