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
