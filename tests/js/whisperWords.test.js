import { describe, it, expect } from 'vitest'
import { dropSounds, newWords } from '../../src/utils/whisperWords.js'

const chunk = (text, ...timestamp) => ({ text, timestamp })

describe('words of a window', () => {
    it('are only those the window before did not have, with times in the recording', () => {
        // This window starts at 7 s, everything up to 12 s has been written
        const words = newWords([chunk(' das', 3.0, 3.6), chunk(' Budget', 4.8, 5.4), chunk(' ist', 5.6, 6.0)], { windowStart: 7, stitchFrom: 12 })
        expect(words).toEqual([{ text: 'Budget', start: 11.8, end: 12.4 }, { text: 'ist', start: 12.6, end: 13 }])
    })

    it('leave out empty pieces', () => {
        expect(newWords([chunk(' ', 0, 1), chunk(' Ja', 1, 2)], { windowStart: 0, stitchFrom: 0 })).toEqual([{ text: 'Ja', start: 1, end: 2 }])
    })

    it('take silence into account that was put in front', () => {
        expect(newWords([chunk(' Ja', 0.5, 1)], { windowStart: 7, stitchFrom: 7, padding: 0.5 })).toEqual([{ text: 'Ja', start: 7, end: 7.5 }])
    })

    it('have no times if Whisper lost track of them', () => {
        // Then all of them lie behind the end of the window (seen with little speech in it)
        const words = newWords([chunk(' das', 24, 24), chunk(' Jahr.', 24, 24)], { windowStart: 7, stitchFrom: 12, windowLength: 12 })
        expect(words).toEqual([{ text: 'das', start: null, end: null }, { text: 'Jahr.', start: null, end: null }])
    })

    it('follow the word before if only one of them is lost', () => {
        const words = newWords([chunk(' das', 6, 7), chunk(' Jahr.', 24, 24)], { windowStart: 7, stitchFrom: 12, windowLength: 12 })
        expect(words.at(-1)).toEqual({ text: 'Jahr.', start: 14, end: 14 })
    })

    it('are kept without a usable time', () => {
        const words = newWords([chunk(' Guten', 0, 1), chunk(' Morgen', null, null), chunk(' ihr', 2, null)], { windowStart: 0, stitchFrom: 0 })
        expect(words).toEqual([{ text: 'Guten', start: 0, end: 1 }, { text: 'Morgen', start: 1, end: 1 }, { text: 'ihr', start: 2, end: 2 }])
    })
})

describe('what nobody has said', () => {
    it.each([
        ['* Musik *', ''],
        ['*Musik*', ''],
        ['[BLANK_AUDIO]', ''],
        ['[Musik] ♪ ♪', ''],
        ['(Applaus)', ''],
        ['Guten Morgen. * Musik * Wir beginnen.', 'Guten Morgen. Wir beginnen.'],
        ['Das kostet 5 * 3 * 2 Euro', 'Das kostet 5 * 3 * 2 Euro'],
        ['Der Preis (ohne Steuer) steigt', 'Der Preis (ohne Steuer) steigt'],
    ])('is left out: %s', (text, expected) => {
        expect(dropSounds(text)).toBe(expected)
    })
})
