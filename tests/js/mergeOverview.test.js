import { describe, expect, it } from 'vitest'
import { mergeOverview } from '../../src/utils/mergeOverview.js'

const PARK = 'Das Fest ist am 20. Juni im Stadtpark'
const RENT = 'Die Miete kostet 850 Euro'
const MUSIC = 'Musik nur bis zehn Uhr'
const merge = (lines, before, now, drafted) => { const { text, ...news } = mergeOverview(lines.join('\n'), before, now, drafted); return [text.split('\n').filter(Boolean), news] }
const NOTHING = { added: [], changed: [], removed: [], kept: [] }

describe('the overview has changed since the draft', () => {
    it('nothing happens to a draft if it has not', () => {
        expect(merge(['Eigener Satz', PARK], [PARK, RENT], [PARK, RENT])).toEqual([['Eigener Satz', PARK], NOTHING])
    })

    it('what is new stands where it stands in the overview', () => {
        expect(merge([PARK, MUSIC], [PARK, MUSIC], [PARK, RENT, MUSIC])).toEqual([[PARK, RENT, MUSIC], { ...NOTHING, added: [RENT] }])
        expect(merge([], [], [PARK])).toEqual([[PARK], { ...NOTHING, added: [PARK] }])
    })

    it('what the AI has written stays, and what is new comes behind it', () => {
        expect(merge(['Es gibt kein Feuerwerk'], [], [PARK], ['Es gibt kein Feuerwerk'])[0]).toEqual(['Es gibt kein Feuerwerk', PARK])
    })

    it('what has changed takes the place of the old version', () => {
        const now = 'Das Fest ist am 27. Juni im Stadtpark'
        expect(merge([PARK, RENT], [PARK, RENT], [now, RENT])).toEqual([[now, RENT], { ...NOTHING, changed: [now] }])
    })

    it('a correction stays. If the entry has changed as well, both stand there', () => {
        const own = 'Das Sommerfest ist am 20. Juni im Stadtpark, Beginn 14 Uhr'
        const now = 'Das Fest ist am 27. Juni im Stadtpark'
        expect(merge([own, RENT], [PARK, RENT], [PARK, RENT, MUSIC])[0]).toEqual([own, RENT, MUSIC])
        expect(merge([own, RENT], [PARK, RENT], [now, RENT])[0]).toEqual([own, now, RENT])
        expect(merge([now], [PARK], [now])[0]).toEqual([now])
    })

    it('what was removed there goes here, and what was left out here stays out', () => {
        expect(merge([PARK, RENT], [PARK, RENT], [RENT])).toEqual([[RENT], { ...NOTHING, removed: [PARK] }])
        expect(merge([RENT], [PARK, RENT], [PARK, RENT, MUSIC])[0]).toEqual([RENT, MUSIC])
    })

    it('a corrected line stays also if its entry was removed, or says the same in quite different words', () => {
        const [entry, own, other] = ['Anna: Tische bestellen', 'Anna: 30 Tische bestellen, beim Verleih Gruber, höchstens 500 Euro', 'Der Verleih steht fest']
        expect(merge([own, RENT], [entry, RENT], [RENT])).toEqual([[own, RENT], { ...NOTHING, kept: [own] }])
        expect(merge([own], [entry], [other])).toEqual([[own, other], { ...NOTHING, added: [other], kept: [own] }])
    })

    it('a line of the AI that sounds like a removed entry is none', () => {
        const ofAi = 'Das Fest ist im Stadtpark und beginnt um 14 Uhr'
        expect(merge([ofAi], [PARK], [], [ofAi])[0]).toEqual([ofAi])
    })
})
