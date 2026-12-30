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

    it('nor if all of them lie at its end: in a call, only then the text is compared with the window before', () => {
        const words = newWords([chunk(' das', 11.98, 11.98), chunk(' nächste', 11.98, 11.98), chunk(' Jahr.', 11.98, 12)], { windowStart: 7, stitchFrom: 12, windowLength: 12 })
        expect(words.map(({ text, start }) => [text, start])).toEqual([['das', null], ['nächste', null], ['Jahr.', null]])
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

describe('what Whisper cuts off', () => {
    const texts = (pieces, options) => newWords(pieces.map((text, i) => chunk(text, i, i + 1)), { windowStart: 0, stitchFrom: 0, ...options }).map(word => word.text)
    it('belongs to the word before it: only a space begins a new one', () => {
        expect(texts([' kostet', ' 48', '.000', ' Euro,', ' 1', '.250', ',50', ' am', ' 8.', ' um', ' 20', ':30', ' und', ' 15', '%', ' per', ' E', '-Mail']))
            .toEqual(['kostet', '48.000', 'Euro,', '1.250,50', 'am', '8.', 'um', '20:30', 'und', '15%', 'per', 'E-Mail'])
        expect(texts([' mit', ' .NET', ' –', ' -5', ' "so"', ' 2025.', ' 30'])).toEqual(['mit', '.NET', '–', '-5', '"so"', '2025.', '30'])
    })
    it('has the times of all its pieces', () => {
        expect(newWords([chunk(' 48', 1, 1.5), chunk('.000', 1.5, 2.2)], { windowStart: 7, stitchFrom: 7 })).toEqual([{ text: '48.000', start: 8, end: 9.2 }])
    })
    it('is judged by its own time, so nothing else is kept or dropped than before', () => {
        // "48" is written already, and only its end is new
        expect(texts([' kostet', ' 48', '.000', ' Euro'], { stitchFrom: 2 })).toEqual(['.000', 'Euro'])
        expect(texts([' 48', '.000', ',50', ' Euro'], { stitchFrom: 1 })).toEqual(['.000,50', 'Euro'])
    })
    it('stays together without times as well', () => {
        expect(newWords([chunk(' 9', 99, 99), chunk('.30', 99, 99)], { windowStart: 7, stitchFrom: 12, windowLength: 12 })).toEqual([{ text: '9.30', start: null, end: null }])
    })
    it('two words without a space between them stay two', () => {
        expect(texts([' Ja', 'Nein'])).toEqual(['Ja', 'Nein'])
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

it('the first word seems to begin with the window, however late it was said: only its end counts', () => {
    const texts = (...times) => newWords([chunk(' Dafür', ...times), chunk(' reicht', times[1], times[1] + 0.4)], { windowStart: 14, stitchFrom: 19 }).map(({ text }) => text)
    expect(texts(0, 7.74)).toEqual(['Dafür', 'reicht'])
    expect(texts(0, 4.94)).toEqual(['reicht'])
})

it('a first word that was said late does not begin with the window: its sentence would go to whoever spoke before', () => {
    const words = newWords([chunk(' Dafür', 0, 7.74), chunk(' reicht', 7.74, 8.1)], { windowStart: 14, stitchFrom: 19 })
    expect(words[0]).toEqual({ text: 'Dafür', start: 21.24, end: 21.74 })
})
