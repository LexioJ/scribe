import { describe, it, expect } from 'vitest'
import { endsSentence, groupSections, joinText, dropRepeatedStart, dropWrittenStart } from '../../src/utils/sections.js'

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
        expect(result).toEqual([seg('A', 'würde ja und hier liebe Grüße', 36, 46)])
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

describe('dropRepeatedStart', () => {
    it('removes words recognized in both windows', () => {
        expect(dropRepeatedStart('schlage ich vor, dass', 'dass wir die Mittel')).toBe('wir die Mittel')
        expect(dropRepeatedStart('in das nächste', 'Das nächste, Jahr')).toBe('Jahr')
    })
    it('removes a whole repeated sentence', () => {
        expect(dropRepeatedStart('Hier. Das ist eine wichtige Debatte.', 'Das ist eine wichtige Debatte. Dann sehen wir'))
            .toBe('Dann sehen wir')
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
