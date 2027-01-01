import { describe, expect, it } from 'vitest'
import { listHeardFrom } from '../../src/utils/heardFrom.js'

const from = (...starts) => listHeardFrom(starts.map(start => ({ start })))

describe('from when on a section is marked', () => {
    it('when it has certainly begun: "0:26" is anything up to 27', () => expect(from(3, 9, 26)).toEqual([4, 10, 27]))
    it('several in the same second come one after the other', () => {
        expect(from(24, 26, 26, 31)).toEqual([25, 26.5, 27, 32])
        expect(from(25, 26, 26, 26)).toEqual([25.5, 26, 26.5, 27])
    })
    it('never before the time that stands there, however many there are', () => expect(from(26, 26, 26, 26)).toEqual([26, 26, 26.5, 27]))
    it('a last word right before the end of the sound', () => {
        const sections = [{ start: 20 }, { start: 26 }]
        expect(listHeardFrom(sections, 26.8)).toEqual([21, 26.3])
        expect(listHeardFrom(sections, 90)).toEqual([21, 27])
        // The text may be longer than the sound
        expect(listHeardFrom(sections, 10)).toEqual([21, 26])
    })
    it('one that somebody has moved by hand, and none', () => {
        expect(from(30, 10, 40)).toEqual([30, 11, 41])
        expect(from()).toEqual([])
    })
})
