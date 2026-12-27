/** The part of OCA.Talk.SimpleWebRTC that Scribe uses, as found in Talk 25 */
function emitter() {
    const handlers = {}
    return {
        on(event, handler) { (handlers[event] ??= []).push(handler) },
        off(event, handler) { handlers[event] = (handlers[event] ?? []).filter(other => other !== handler) },
        emit(event, ...args) { (handlers[event] ?? []).forEach(handler => handler(...args)) },
        count: (event) => handlers[event]?.length ?? 0,
    }
}

export const soundTrack = (id, values = {}) => ({ id, kind: 'audio', readyState: 'live', ...values })
const stream = (...tracks) => ({ getAudioTracks: () => tracks })

export function createFakeTalk({ token = 'abc', hasBackend = true } = {}) {
    const talk = {
        ...emitter(),
        connection: {
            ...emitter(),
            currentCallToken: token,
            currentRoomToken: token,
            // Only with the high-performance backend; there are no display names in it
            ...(hasBackend ? { joinedUsers: { s1: { sessionid: 's1', roomsessionid: 'room1', userid: 'anna', user: {} } } } : {}),
            getSessionId: () => 's1',
        },
        webrtc: { ...emitter(), peers: [{ id: 's1', type: 'video', stream: null }], localStreams: [stream(soundTrack('own'))] },
        join(session, roomSession) {
            if (hasBackend) talk.connection.joinedUsers[session] = { sessionid: session, roomsessionid: roomSession, userid: '', user: {} }
            talk.webrtc.peers.push({ id: session, type: 'video', stream: stream(soundTrack(`sound-${session}`)) })
        },
        leave(session) {
            delete talk.connection.joinedUsers?.[session]
            talk.webrtc.peers = talk.webrtc.peers.filter(({ id }) => id !== session)
        },
        /** What Talk receives while others speak */
        signal(session, type) {
            if (session === talk.connection.getSessionId()) talk.webrtc.emit(type)
            else talk.emit('channelMessage', { id: session }, 'status', { type })
        },
        caption(session, message, final = false) {
            talk.connection.emit('message', { type: 'transcript', speakerSessionId: session, message, final, langId: 'de' })
        },
    }
    return talk
}

/** Answer of Talk's API for the people in a conversation */
export const participant = (actorType, actorId, displayName, ...sessionIds) => ({ actorType, actorId, displayName, sessionIds, participantType: 3 })
