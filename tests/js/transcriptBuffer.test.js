import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useTranscriptBuffer } from '../../src/composables/useTranscriptBuffer.js'

let buffer
beforeEach(() => {
    vi.useFakeTimers()
    buffer = useTranscriptBuffer()
})
afterEach(() => {
    buffer.clearAll()
    vi.useRealTimers()
})
const hear = (...texts) => {
    texts.forEach((text, i) => buffer.appendSegment({ text, speaker: 'A' }, i + 1))
    return buffer.activeSegment.value.text
}

it('a number that two windows have cut is whole', () => {
    expect(hear('Das kostet 48', '.000 Euro')).toBe('Das kostet 48.000 Euro')
})
it('whole sentences keep their space, also if one ends and the next one begins with a number', () => {
    expect(hear('Es waren 48', '30 kamen später', 'Um 9', '... dann')).toBe('Es waren 48 30 kamen später Um 9 ... dann')
})

it('somebody is clicked in the middle of a sentence, and the final result ends before that: nothing stands twice', () => {
    buffer.updateInterim('Das passt. Dann fangen wir', 1, 'A')
    buffer.finalizeBuffer()
    buffer.clearBuffer()
    buffer.startNewSegment(1)
    // With full stops, Chrome only finishes whole sentences. The rest comes once more.
    buffer.appendSegment({ text: 'Das passt.', speaker: 'B', isSentence: true }, 2)
    buffer.updateInterim('Dann fangen wir', 2, 'B')
    buffer.updateInterim('Dann fangen wir jetzt an', 3, 'B')
    buffer.appendSegment({ text: 'Dann fangen wir jetzt an.', speaker: 'B' }, 4)
    buffer.finalizeBuffer()
    expect(buffer.finalizedSegments.value.map(({ speaker, text }) => [speaker, text])).toEqual([['A', 'Das passt. Dann fangen wir'], ['B', 'jetzt an.']])
})

it('a browser without full stops: a shorter final result is the end of it, and the next words are new', () => {
    buffer.updateInterim('das ist der saal ben', 1, 'A')
    buffer.finalizeBuffer()
    buffer.appendSegment({ text: 'das ist der saal', speaker: 'A' }, 2)
    buffer.appendSegment({ text: 'ben kommt am montag', speaker: 'A' }, 3)
    buffer.finalizeBuffer()
    expect(buffer.finalizedSegments.value.map(({ text }) => text)).toEqual(['das ist der saal ben', 'ben kommt am montag'])
})

it('after a pause, Chrome sets the full stop together with the next words: they begin a sentence, although the one before stands there without it', () => {
    const isNew = () => buffer.liveCaptionBuffer.value.isNewSentence
    buffer.updateInterim('Bin ich da', 1, 'A')
    buffer.finalizeBuffer()
    buffer.clearBuffer()
    buffer.updateInterim('Bin ich da. Gut', 9, 'A')
    expect([buffer.interimText.value, isNew()]).toEqual(['Gut', true])
    buffer.finalizeBuffer()
    buffer.clearBuffer()
    // The same with a final result, and without a full stop
    buffer.appendSegment({ text: 'Bin ich da. Gut.', speaker: 'A', isSentence: true }, 10)
    expect(isNew()).toBe(true)
    buffer.updateInterim('Das kostet', 11, 'A')
    buffer.finalizeBuffer()
    buffer.clearBuffer()
    buffer.updateInterim('Das kostet 9000', 19, 'A')
    expect([buffer.interimText.value, isNew()]).toEqual(['9000', false])
})
