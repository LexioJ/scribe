import { expect, it } from 'vitest'
import { findWhole, listSentences } from '../../src/utils/wholeSentence.js'

const find = (beginning, now, before = '') => findWhole(beginning, [{ text: now }], listSentences([{ text: before }]))?.text ?? null

it.each([
    ['its end has come', 'Wir nehmen den Saal am', 'Gut. Wir nehmen den Saal am Montag. Danke.', 'Wir nehmen den Saal am Montag.'],
    ['a word was cut off', 'Wir feiern im Stadtp', 'Wir feiern im Stadtpark.', 'Wir feiern im Stadtpark.'],
    ['one word was corrected', 'Wir nehmen den Turmsaal am 23. Jänner', 'Wir nehmen den Turnsaal am 23. Jänner um zehn.', 'Wir nehmen den Turnsaal am 23. Jänner um zehn.'],
    ['there was no full stop before it', 'gut dann ist das beschlossen wir nehmen den siebzehnten', 'Gut, dann ist das beschlossen. Wir nehmen den siebzehnten April.', 'Wir nehmen den siebzehnten April.'],
    ['the next one begins with the same words', 'Wir nehmen den Saal am', 'Wir nehmen den Saal am Montag. Wir nehmen den Saal am Dienstag.', 'Wir nehmen den Saal am Montag.'],
    ['it is not there yet, only another short one', 'Wir nehmen den Saal', 'Wir nehmen den Zaun.', null],
    ['only the beginning of it is there', 'Wir nehmen den Saal am Montag', 'Wir nehmen den.', null],
])('%s', (what, beginning, now, expected) => { expect(find(beginning, now)).toBe(expected) })

it('what stood there before is another one, also with the very same words', () => {
    const before = 'Wir nehmen den Saal am Montag.'
    expect(find('Wir nehmen den Saal am', before, before)).toBeNull()
    expect(find('Wir nehmen den Saal am', `${before} Wir nehmen den Saal am Dienstag.`, before)).toBe('Wir nehmen den Saal am Dienstag.')
    expect(find('Wir nehmen den Saal am', `${before} ${before}`, before)).toBe(before)
})
