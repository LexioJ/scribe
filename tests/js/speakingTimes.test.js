import { describe, it, expect } from 'vitest'
import { createSpeakingTimes } from '../../src/talk/speakingTimes.js'

/** [who, from, signal for the end] */
function spoken(...turns) {
    const times = createSpeakingTimes()
    for (const [who, from, to] of turns) {
        times.start(who, from)
        if (to !== undefined) times.stop(who, to)
    }
    return times
}

describe('who spoke', () => {
    it('is the person who spoke longest in the period', () => {
        const times = spoken(['anna', 0, 11.5], ['ben', 10, 21.5])
        expect(times.main(2, 6)).toBe('anna')
        expect(times.main(8, 18)).toBe('ben')
    })

    it('takes into account that Talk reports the end 1.5 seconds late', () => {
        const times = spoken(['anna', 0, 6.5], ['ben', 5, 11.5])
        expect(times.main(4, 7)).toBe('ben')
    })

    it('counts somebody who is still speaking', () => {
        const times = spoken(['anna', 0, 3.5], ['ben', 3])
        expect(times.main(2.5, 9)).toBe('ben')
    })

    it('keeps the first start when Talk repeats the signal', () => {
        const times = spoken(['anna', 0], ['ben', 6], ['anna', 9])
        expect(times.main(0, 10)).toBe('anna')
    })

    it('falls back to the person who spoke closest to it', () => {
        const times = spoken(['ben', 3, 6.5], ['anna', 6, 9.5])
        expect(times.main(10, 11)).toBe('anna')
        expect(times.main(1, 2.8)).toBe('ben') // The signal comes a little late
        expect(createSpeakingTimes().main(0, 5)).toBe(null)
    })

    it('prefers the one who started last while the end of the other one is not known yet', () => {
        const times = spoken(['anna', 0], ['ben', 10.2]) // The end of Anna arrives at 11.5
        expect(times.main(10.2, 10.6)).toBe('ben')
    })

    it('does not give a sentence away because of somebody saying "mhm"', () => {
        const times = spoken(['anna', 0], ['ben', 9, 11])
        expect(times.main(8, 12)).toBe('anna')
    })

    it('ignores an end without a start', () => {
        const times = spoken(['anna', 0, 4.5])
        times.stop('ben', 5)
        expect(times.main(0, 5)).toBe('anna')
    })

    it('only takes along who is speaking when the transcript begins', () => {
        const times = spoken(['anna', 0, 4.5], ['ben', 5])
        times.startOver(0)
        expect(times.main(0, 2)).toBe('ben')
        times.stop('ben', 3.5)
        expect(times.main(4, 5)).toBe('ben')
        expect(times.speakers()).toEqual([])
    })

    it('tells speech from a microphone that only hums', () => {
        const times = spoken(['anna', 0])
        expect([1, 4, 6, 60].map(times.isAnyoneTalking)).toEqual([true, true, false, false])
        times.start('anna', 61) // After every short pause Talk says it again
        expect(times.isAnyoneTalking(62)).toBe(true)
        times.stop('anna', 63)
        expect(times.isAnyoneTalking(63)).toBe(false)
        expect(times.main(0, 60)).toBe('anna')
    })

    it('does not know whether somebody talks who counted as speaking before it began', () => {
        const times = spoken(['anna', 7])
        times.startOver(0)
        expect(times.isAnyoneTalking(1)).toBe(false)
        expect(times.main(0, 1)).toBe('anna')
        times.start('anna', 2)
        expect(times.isAnyoneTalking(3)).toBe(true)
    })

    it('knows who is speaking right now', () => {
        const times = spoken(['anna', 0, 4.5])
        expect(times.speakers()).toEqual([])
        times.start('ben', 5)
        expect(times.speakers()).toEqual(['ben'])
        times.leave('ben', 6)
        expect(times.speakers()).toEqual([])
        expect(times.main(5, 6)).toBe('ben')
    })
})

describe('how long somebody has been quiet', () => {
    it('is known since they have spoken for the first time', () => {
        const times = createSpeakingTimes()
        expect(times.quietFor('anna', 10)).toBeNull()
        times.start('anna', 10)
        expect(times.quietFor('anna', 14)).toBe(0)
        times.stop('anna', 15.5) // reported late
        times.start('ben', 16)
        expect(times.quietFor('anna', 44)).toBe(30)
        times.start('anna', 50)
        expect(times.quietFor('anna', 51)).toBe(0)
        // Those who have spoken long ago are forgotten
        times.stop('anna', 60)
        times.start('cleo', 400)
        expect(times.quietFor('anna', 400)).toBeNull()
    })
})
