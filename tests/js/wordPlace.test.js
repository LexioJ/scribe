import { expect, it } from 'vitest'
import { findWordPlace } from '../../src/utils/wordPlace.js'

const SECTIONS = [
    { start: 0, end: 10, text: 'Die Halle kostet fünfzehn Euro.' },
    { start: 12, end: 18, text: 'Fünfzehn Tische, sagt Georg.' },
    { start: 20, end: 80, text: `${'Und noch etwas anderes dazu. '.repeat(10)}Am Dienstag. ${'Und noch etwas anderes dazu. '.repeat(10)}` },
]
it('the section with the word somebody has marked', () => expect(findWordPlace(SECTIONS, 'fünfzehn', 1)).toEqual({ from: 12, to: 18 }))
it('without a mark only if it stands there once: otherwise nobody knows which one is meant', () => {
    expect(findWordPlace(SECTIONS, 'fünfzehn')).toBe(null)
    expect(findWordPlace(SECTIONS, 'Halle')).toEqual({ from: 0, to: 10 })
})
it('only what is around it in a long section', () => {
    const { from, to } = findWordPlace(SECTIONS, 'Dienstag')
    expect([from > 40, to < 60, Math.round(to - from)]).toEqual([true, true, 14])
})
it('twice in one section: a short one is heard as a whole, in a long one nobody knows which of both was marked', () => {
    const twice = end => [{ start: 0, end, text: `Selim kommt. ${'Und noch etwas dazu. '.repeat(20)}Dann ruft Selim an.` }]
    expect([findWordPlace(twice(20), 'Selim', 0), findWordPlace(twice(90), 'Selim', 0), findWordPlace(twice(90), 'Selim')]).toEqual([{ from: 0, to: 20 }, null, null])
})
it('a word that is not there', () => expect([findWordPlace(SECTIONS, 'Garten', 0), findWordPlace(SECTIONS, ''), findWordPlace([], 'x')]).toEqual([null, null, null]))
