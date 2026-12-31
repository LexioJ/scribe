import { describe, it, expect } from 'vitest'
import cases from '../sections.json'
import { cutLong, endsSentence, groupSections, joinPieces, joinText, dropRepeatedStart, dropWrittenStart, splitSentences } from '../../src/utils/sections.js'

const seg = (speaker, text, startTime, endTime) => ({ speaker, text, startTime, endTime })

describe('groupSections', () => {
    it('joins pieces of one speaker separated by less than 5 seconds', () => {
        const result = groupSections([seg('A', 'Wir beginnen jetzt mit', 0, 4), seg('A', 'dem Budget.', 8, 10)])
        expect(result).toEqual([seg('A', 'Wir beginnen jetzt mit dem Budget.', 0, 10)])
    })

    it('starts a new section after 5 seconds of silence', () => {
        const result = groupSections([seg('A', 'Das war der Bericht.', 0, 4), seg('A', 'Nächster Punkt bitte.', 9, 11)])
        expect(result.map(s => s.startTime)).toEqual([0, 9])
    })

    it('starts a new section when the speaker changes, even for a single word', () => {
        const result = groupSections([seg('A', 'Einverstanden?', 0, 1), seg('B', 'Ja.', 1, 2), seg('A', 'Gut.', 2, 3)])
        expect(result.map(s => s.speaker)).toEqual(['A', 'B', 'A'])
    })

    it('does not leave a fragment standing alone after a long pause', () => {
        const result = groupSections([seg('A', 'würde', 36, 36), seg('A', 'ja und hier liebe Grüße', 44, 46)])
        // The silence is no speech, see cutLong()
        expect(result).toEqual([{ ...seg('A', 'würde ja und hier liebe Grüße', 36, 46), speaksSince: 44 }])
    })

    it('leaves the input untouched', () => {
        const input = [seg('A', 'eins', 0, 1), seg('A', 'zwei', 1, 2)]
        groupSections(input)
        expect(input[0].text).toBe('eins')
    })
})

describe('joinText', () => {
    it.each([
        ['bis Freitag', 'und danach', 'bis Freitag und danach'],
        ['bis Freitag', '. Danach', 'bis Freitag. Danach'],
        ['bis Freitag', ', und', 'bis Freitag, und'],
        ['Wer macht das', '?', 'Wer macht das?'],
        ['er sagte', '„Ja“', 'er sagte „Ja“'],
        ['', 'Anfang', 'Anfang'],
        ['bis Freitag.', '. Danach', 'bis Freitag. Danach'],
        ['Gern!', '.', 'Gern!'],
    ])('%s + %s', (before, after, expected) => expect(joinText(before, after)).toBe(expected))
})

it.each([['Ende.', true], ['„Ende.“', true], ['Wirklich?', true], ['1.', false], ['Ende', false], ['始めます。', true]])('endsSentence %s: %s', (text, expected) => {
    expect(endsSentence(text)).toBe(expected)
})

describe('a word that was cut at the end of a window', () => {
    it.each([['kostet 48', '.000 Euro', 'kostet 48.000 Euro'], ['um 20', ':30 Uhr', 'um 20:30 Uhr'], ['also 15', '% mehr', 'also 15% mehr'], ['per E', '-Mail bitte', 'per E-Mail bitte']])('%s | %s', (before, after, whole) => {
        expect([joinPieces([before, after]), joinText(before, after)]).toEqual([whole, whole])
    })
    it.each([['Es waren 48', '30 Leute'], ['Es waren 48', '-5 Grad'], ['Ja', '- Nein.'], ['Ja.', '-Nein'], ['mit', '.NET'], ['Es waren 48.', 'Dann'], ['Es sind 2025', '"so"']])('not here: %s | %s', (before, after) => {
        expect(joinPieces([before, after])).toBe(`${before} ${after}`)
    })
    it('leaves nothing out', () => {
        expect(joinPieces(['Es waren 48', '...', 'dann', '', 'nichts'])).toBe('Es waren 48 ... dann  nichts')
        expect(joinPieces([])).toBe('')
    })
})

describe('dropRepeatedStart', () => {
    it('removes words recognized in both windows', () => {
        expect(dropRepeatedStart('schlage ich vor, dass', 'dass wir die Mittel')).toBe('wir die Mittel')
        expect(dropRepeatedStart('in das nächste', 'Das nächste, Jahr')).toBe('Jahr')
    })
    it('removes a whole repeated sentence', () => {
        expect(dropRepeatedStart('Hier. Das ist eine wichtige Debatte.', 'Das ist eine wichtige Debatte. Dann sehen wir'))
            .toBe('Dann sehen wir')
    })
    it('finds a number that the first window has cut in half', () => {
        expect(dropRepeatedStart('das kostet 48', '48.000 Euro')).toBe('.000 Euro')
        expect(joinText('das kostet 48', '.000 Euro')).toBe('das kostet 48.000 Euro')
        expect(dropRepeatedStart('das kostet 48.000', '48.000 Euro und 9.30 Uhr')).toBe('Euro und 9.30 Uhr')
        expect(dropRepeatedStart('per E', 'E-Mail, also 15% mehr')).toBe('-Mail, also 15% mehr')
    })
    it.each([
        ['es waren 15%', '% mehr als letztes Jahr', 'mehr als letztes Jahr'],
        ['es waren 15 %', '%, also mehr', 'also mehr'],
        ['es waren 15 %', '15 % mehr', 'mehr'],
        ['es kostet 20 €', '€ im Monat', 'im Monat'],
        // The first window has heard only the number, and "80%" is no repetition of "15%"
        ['es waren 15', '% mehr', '% mehr'],
        ['es waren 15%', '80% davon', '80% davon'],
    ])('a sign both windows have heard stands there once: %s | %s', (before, after, expected) => expect(dropRepeatedStart(before, after)).toBe(expected))
    it('does not take a number for the end of the one before', () => {
        expect(dropRepeatedStart('um 9.30', '30 Leute kommen')).toBe('30 Leute kommen')
        expect(dropRepeatedStart('kostet 1.250', '250 Euro')).toBe('250 Euro')
        expect(dropRepeatedStart('die E-Mail', 'Mail an alle')).toBe('Mail an alle')
    })
    it('but finds a repetition that begins within a number', () => {
        expect(dropRepeatedStart('um 9.30 Leute kommen', '30 Leute kommen sicher')).toBe('sicher')
        expect(dropRepeatedStart('es sind 1.250,50 Euro', '50 Euro und mehr')).toBe('und mehr')
    })
    it('keeps everything else', () => {
        expect(dropRepeatedStart('schlage ich vor', 'dass wir')).toBe('dass wir')
        expect(dropRepeatedStart('', 'dass wir')).toBe('dass wir')
    })
})

describe('dropWrittenStart', () => {
    const written = 'wir schauen uns das an und sagen ja toll dass du ein'
    it('keeps only what is new', () => {
        expect(dropWrittenStart('guten Morgen', 'Guten Morgen, Frau Berger')).toBe('Frau Berger')
        expect(dropWrittenStart(written, written)).toBe('')
    })
    it('recognizes the start although words were corrected', () => {
        const added = dropWrittenStart(written, 'Wir schauen uns dass an und sagen ja toll dass du im neuen Projekt mitmachst')
        expect(added).toBe('im neuen Projekt mitmachst')
    })
    it('copes with a word that was added or removed', () => {
        expect(dropWrittenStart(written, 'wir schauen das an und sagen ja toll dass du ein Team hast')).toBe('Team hast')
        expect(dropWrittenStart(written, 'wir schauen uns das mal an und sagen ja toll dass du ein Team hast')).toBe('Team hast')
    })
    it('adds nothing while the recognizer takes words back', () => {
        expect(dropWrittenStart(written, 'wir schauen uns das')).toBe('')
    })
    it('leaves another utterance alone', () => {
        expect(dropWrittenStart(written, 'der nächste Punkt ist das Budget für das kommende Jahr')).toBeNull()
        expect(dropWrittenStart('ja', 'nein')).toBeNull()
    })
})

describe('a short form does not end a sentence for whoever reads it', () => {
    it.each([
        ['Ms. Selim brings juice. Dr. No is late.', ['Ms. Selim brings juice.', 'Dr. No is late.']],
        ['We live on Main St. The house is old.', ['We live on Main St.', 'The house is old.']],
        ['In St. Pölten ist es schön. Dort nicht.', ['In St. Pölten ist es schön.', 'Dort nicht.']],
        ['Bis Fr. Danach nicht. Ich rede mit Fr. Huber darüber.', ['Bis Fr.', 'Danach nicht.', 'Ich rede mit Fr. Huber darüber.']],
        ['Is it ready? No. That is wrong. No. 5 is mine.', ['Is it ready?', 'No.', 'That is wrong.', 'No. 5 is mine.']],
        ['Nr. 12 fehlt. Welche Nr. Das weiß ich nicht.', ['Nr. 12 fehlt.', 'Welche Nr.', 'Das weiß ich nicht.']],
        ['Wir brauchen z. B. Tische. Und z.B. Stühle.', ['Wir brauchen z. B. Tische.', 'Und z.B. Stühle.']],
        ['Prices, e.g. for food. We go at 3 p.m. on Friday. Back at 4 p.m. We walk.', ['Prices, e.g. for food.', 'We go at 3 p.m. on Friday.', 'Back at 4 p.m.', 'We walk.']],
        ['Hr. Berger fragt Dr.', ['Hr. Berger fragt Dr.']],
    ])('%s', (text, expected) => expect(splitSentences(text)).toEqual(expected))
    it('what is written into the document still goes by the full stop alone', () => expect(endsSentence('Dr.')).toBe(true))
})

describe('long sections', () => {
    // The same as in tests/php/transcriptWriter.php
    /** One after the other, as useTextEditor writes them */
    const write = (pieces, options) => groupSections(pieces.reduce((written, piece) => [...written, ...cutLong(groupSections(written).at(-1), piece, options)], []))
    const read = ({ startTime, endTime, text }) => [Math.floor(startTime), Math.floor(endTime), text]

    it.each(cases)('$name', ({ segments, sections }) => {
        expect(write(segments.map(([start, end, text]) => seg('A', text, start, end))).map(read)).toEqual(sections)
    })
    it('nothing is lost or doubled, wherever the pieces end', () => {
        const words = Array.from({ length: 900 }, (_, i) => `w${i}${i % 13 === 12 ? '.' : ''}`).map((word, i) => i % 13 ? word : word.toUpperCase())
        for (const size of [1, 4, 9, 31, 70, 400]) {
            const pieces = Array.from({ length: Math.ceil(words.length / size) }, (_, i) => seg('A', words.slice(i * size, (i + 1) * size).join(' '), i * size / 3, (i + 1) * size / 3))
            const sections = write(pieces)
            expect(sections.map(({ text }) => text).join(' ')).toBe(words.join(' '))
            expect(sections.length).toBeGreaterThan(size === 400 ? 1 : 3)
            sections.forEach(({ startTime, endTime, text }, i) => {
                expect(startTime).toBeGreaterThanOrEqual(i ? sections[i - 1].endTime : 0)
                expect(endTime).toBeGreaterThanOrEqual(startTime)
                if (i < sections.length - 1) expect(text).toMatch(/\.$/)
            })
        }
    })
})
