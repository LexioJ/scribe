import { describe, it, expect, beforeEach } from 'vitest'
import { createDelayWatch } from '../../src/talk/delayWatch.js'

describe('text that comes much later than the voice', () => {
    let watch
    /** A sentence of four seconds */
    const TEXT = 'Am siebzehnten Februar ist der große Saal schon belegt'
    const quiet = (who, quietFor, at) => watch.heard(who, { quietFor, from: at - 4, to: at, text: TEXT })
    const slow = (who, took, at, text = TEXT) => watch.heard(who, { quietFor: 0, from: at - took, to: at, text })
    beforeEach(() => { watch = createDelayWatch() })

    it('is noticed by people who have been quiet for a while', () => {
        quiet('lukas', 32, 250)
        expect(watch.isLate()).toBe(false) // maybe only a signal got lost
        quiet('karim', 25, 252)
        expect(watch.isLate()).toBe(true)
    })

    it('is also noticed if everybody speaks again and again: then a short sentence takes very long', () => {
        slow('david', 19, 53)
        expect(watch.isLate()).toBe(false)
        slow('lukas', 21, 79)
        expect(watch.isLate()).toBe(true)
    })

    it('is normal for a few seconds, and for those who think while they speak', () => {
        for (const [i, who] of ['lukas', 'karim', 'anna'].entries()) quiet(who, 6, 250 + i)
        expect(watch.isLate()).toBe(false)
        for (const [i, who] of ['lukas', 'karim', 'anna'].entries()) slow(who, 60, 300 + 60 * i, `${TEXT} `.repeat(6))
        expect(watch.isLate()).toBe(false)
    })

    it('is not hidden by those who speak again, or whose voice nobody has reported', () => {
        quiet('lukas', 32, 250)
        quiet('petra', 0, 251)
        quiet('phone', null, 251)
        quiet('karim', 25, 252)
        quiet('anna', 9, 253)
        expect(watch.isLate()).toBe(true)
    })

    it('ends when their next words are in time, or when everybody else has been for a while', () => {
        quiet('lukas', 32, 250)
        quiet('karim', 25, 252)
        quiet('karim', 3, 270)
        expect(watch.isLate()).toBe(false)
        quiet('karim', 40, 300)
        quiet('lukas', 40, 300)
        quiet('anna', 4, 330)
        expect(watch.isLate()).toBe(true)
        for (let i = 0; i < 7; i++) quiet('anna', 4, 340 + 5 * i)
        expect(watch.isLate()).toBe(false)
    })

    it('is remembered while hardly any text arrives: the slower it is, the longer that takes', () => {
        slow('david', 19, 53)
        slow('lukas', 21, 79)
        slow('anna', 88, 240)
        expect(watch.isLate()).toBe(true)
    })

    it('is noticed as long as nothing arrives at all, although people speak', () => {
        for (let i = 0; i < 7; i++) watch.wait()
        expect(watch.isLate()).toBe(false)
        watch.wait()
        expect(watch.isLate()).toBe(true)
        // Once is no proof that everything is slow …
        watch.arrive()
        quiet('anna', 4, 300)
        expect(watch.isLate()).toBe(false)
        // … but together with late text it is
        for (let i = 0; i < 9; i++) watch.wait()
        watch.arrive()
        quiet('lukas', 25, 330)
        expect(watch.isLate()).toBe(true)
    })

    it('is simply measured if the source knows when it was said. Whisper in the browser always takes its time.', () => {
        watch = createDelayWatch({ patience: 30 })
        watch.measure(20)
        for (let i = 0; i < 29; i++) watch.wait()
        expect(watch.isLate()).toBe(false)
        watch.arrive()
        watch.measure(55)
        expect(watch.isLate()).toBe(true)
        watch.measure(20)
        expect(watch.isLate()).toBe(false)
    })

    it('does not need a second person if somebody gives a talk', () => {
        slow('anna', 20, 100)
        slow('anna', 24, 126)
        expect(watch.isLate()).toBe(false)
        slow('anna', 28, 156)
        expect(watch.isLate()).toBe(true)
    })
})
