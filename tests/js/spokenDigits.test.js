import { expect, it } from 'vitest'
import { findDigits, joinDigits } from '../../src/utils/spokenDigits.js'

it.each([
    ['her number is oh seven nine double one two oh three four four five six got it', ['079112034456']],
    ['plus four nine thirty forty one seventy six ninety eight oh one oh', ['4930417698010']],
    ['two-one-four five-five-five oh-eight-seven-six', ['2145550876']],
    ['in room four oh seven that is all', ['407']],
    ['die DE dreizehn vierzehn zweiundzwanzig, ja', ['131422']],
    ['the third of june twenty twenty five', ['2025']],
    ['null sechs sechs vier 12 34', ['06641234']],
    ['forty five thousand two hundred euros', []],
    ['at half past three, or four, or five', []],
    ['we need eight or nine people', []],
])('%s', (text, digits) => { expect(findDigits(text).map(found => found.digits)).toEqual(digits) })

it('joins what is written in groups', () => {
    expect(joinDigits('+49 30 4176-98010, room 4')).toBe('+4930417698010, room 4')
})
