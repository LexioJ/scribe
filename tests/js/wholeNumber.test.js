import { describe, expect, it } from 'vitest'
import { isWhole, isWholeIn, wholeSpan } from '../../src/utils/wholeNumber.js'

/** Whether the part in square brackets is a whole number there, and what it belongs to */
function look(marked) {
    const from = marked.indexOf('[')
    const to = marked.indexOf(']') - 1
    const text = marked.replace(/[[\]]/g, '')
    return [isWhole(text, from, to), text.slice(...wholeSpan(text, from, to))]
}

describe('a part of a number is no number', () => {
    it.each([
        ['Die Nummer ist 0664 123 45 [76].', '0664 123 45 76'],
        ['Call 555 [014] 2368.', '555 014 2368'],
        ['Call (555) [014-2368].', '555) 014-2368'],
        ['+43 [664] 1234567', '43 664 1234567'],
        ['AT61 1904 3002 3457 [3210]', 'AT61 1904 3002 3457 3210'],
        ['AT[61] 1904', 'AT61 1904'],
        ['Rechnung 2026 0815 [24]', '2026 0815 24'],
        ['Rechnung RE-[2026]', 'RE-2026'],
        ['Rechnung 2026/[081]', '2026/081'],
        ['1 [450 Euro]', '1 450 Euro'],
        ['1\u202f[450 Euro]', '1\u202f450 Euro'],
        ['1[2:15]', '12:15'],
        ['[14 Uhr] 30', '14 Uhr 30'],
        ['[3 Euro] 50', '3 Euro 50'],
        ['14 Uhr [30]', '14 Uhr 30'],
        ['am [12.] 3. 2027', '12. 3. 2027'],
        ['[22],5 Meter', '22,5'],
        ['the [21]st', '21st'],
        ['[10]-15 people', '10-15'],
        ['A-[1010] Wien', 'A-1010'],
    ])('%s', (marked, whole) => expect(look(marked)).toEqual([false, whole]))
    it.each(['four [hundred]', '[four hundred] and fifty', 'null sechs [vier]', '[zwei] komma fünf'])('in words: %s', marked => expect(look(marked)[0]).toBe(false))
})

it.each([
    '[12 500 Euro] im Jahr', 'Das kostet [$12 500], sagt sie.', '[1010] Wien', '[0664 123 45 67].', 'am [12. März] 2027', 'am [12. März] 14 Uhr', '[March 12], 2027', 'Lines 12, [14] and 16',
    '[2:15] Uhr', 'mit [15] Leuten', '([15])', 'kostet [500 Euro]. 12 Leute kommen.',
])('a whole number: %s', marked => expect(look(marked)[0]).toBe(true))

it('has to be whole everywhere', () => {
    expect(isWholeIn('67 Leute, 0664 123 45 67', '67')).toBe(false)
    expect(isWholeIn('67 Leute kommen', '67')).toBe(true)
    expect(isWholeIn('Niemand kommt', '67')).toBe(false)
})
