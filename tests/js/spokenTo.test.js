import { describe, expect, it } from 'vitest'
import { findSpokenTo, listMentioned } from '../../src/utils/spokenTo.js'
import { cases, people } from '../spokenTo.json'

const mark = (text, found) => found.toReversed().reduce((all, { index, length, person }) => `${all.slice(0, index)}[[${person}|${all.slice(index, index + length)}]]${all.slice(index + length)}`, text)

describe('who is spoken to', () => {
    // The same cases as for the more accurate text in tests/php/spokenTo.php
    it.each(cases)('%s', (name, speaker, expected, present = people) => {
        const text = expected.replace(/\[\[.*?\|(.*?)\]\]/g, '$1')
        expect(mark(text, findSpokenTo(text, speaker, present))).toBe(expected)
    })

    it('counts everybody only once in a section', () => {
        const all = listMentioned(['Anna, kannst du das?', 'Danke, Anna. Ben, hast du noch etwas?'], 'Clara Huber', people)
        expect(all.map(found => found.map(({ person }) => person))).toEqual([['Anna Berger'], ['Ben Wolf']])
    })
})
