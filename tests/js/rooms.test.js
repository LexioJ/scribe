import { describe, it, expect } from 'vitest'
import { canTranscribe, isPublic } from '../../src/talk/rooms.js'
import { titleWithDay } from '../../src/utils/purposes.js'

// As returned by Talk 25
const room = (values = {}) => ({ participantType: 1, type: 2, attributes: 0, objectType: '', displayName: 'Budgetrunde', ...values })

describe('conversations', () => {
    it.each([
        ['owner', {}, true],
        ['moderator', { participantType: 2 }, true],
        ['participant', { participantType: 3 }, false],
        ['guest', { participantType: 4 }, false],
        ['guest who moderates', { participantType: 6 }, false],
        ['classified', { attributes: 4 }, false],
        ['classified and kept', { attributes: 6 }, false],
        ['breakout room', { objectType: 'room' }, false],
        ['on another server', { remoteServer: 'https://cloud.example.org' }, false],
    ])('%s', (name, values, expected) => {
        expect(canTranscribe(room(values))).toBe(expected)
    })

    it('are public if guests can join with a link', () => {
        expect(isPublic(room())).toBe(false)
        expect(isPublic(room({ type: 3 }))).toBe(true)
    })

    it('give the transcript its name', () => {
        expect(titleWithDay('Budgetrunde', new Date(2026, 11, 25), 'de')).toBe('Budgetrunde, 25. Dez. 2026')
    })
})
