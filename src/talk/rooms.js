// Numbers as defined by Talk
const MODERATORS_WITH_ACCOUNT = [1, 2] // owner, moderator; a guest who moderates is 6
const TYPE_ONE_TO_ONE = 1
const TYPE_PUBLIC = 3
const ATTRIBUTE_CLASSIFIED = 4

/** Guests can join with a link, and read what is shared here without logging in */
export const isPublic = (room) => room.type === TYPE_PUBLIC

/** Both people moderate it */
export const isOneToOne = (room) => room.type === TYPE_ONE_TO_ONE

/** With an account: a guest gets no part in Scribe */
export const canModerate = (room) => MODERATORS_WITH_ACCOUNT.includes(room.participantType)

/** Same people as for Talk's own recording, and never in classified conversations */
export function canTranscribe(room) {
    return MODERATORS_WITH_ACCOUNT.includes(room.participantType)
        && !(room.attributes & ATTRIBUTE_CLASSIFIED)
        && room.objectType !== 'room' // breakout rooms
        && !room.remoteServer
}
