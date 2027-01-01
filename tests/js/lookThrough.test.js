import { describe, expect, it } from 'vitest'
import { buildCheckPrompts, buildLastPrompt, buildPartPrompts, cutParts, readFound, readFoundChanges } from '../../src/utils/lookThrough.js'
import { cutPassages } from '../../src/utils/notes.js'

const DAY = new Date(2026, 8, 29)
const NAMES = ['Anna Huber', 'Ben Kaya']
const talk = Array.from({ length: 60 }, (_, i) => ({ name: NAMES[i % 2], start: i * 30, end: i * 30 + 29, text: `About item ${i} there was a lot to say, and everybody has a view of it. `.repeat(6).trim() }))
const said = [
    { name: 'Anna Huber', start: 0, end: 9, text: 'So we take the small booth on March 12.' },
    { name: 'Ben Kaya', start: 10, end: 19, text: 'I will order the posters on Saturday.' },
    { name: 'Anna Huber', start: 900, end: 909, text: 'The small booth is on March 19 now, we have just decided that.' },
    { name: 'Ben Kaya', start: 910, end: 919, text: 'Who has the key for the hall? The council has decided to close it.' },
]
const PART = '### 1 Decisions\nThe small booth is on March 12 [00:00:00]\n\n### 2 Tasks\nBen Kaya: Order the posters on Saturday [00:00:10]\n\n### 3 Key points\n-\n\n### 4 Open questions\n-'
const NEXT = '### 1 Decisions\nThe small booth is on March 19 [00:15:00]\n\n### 2 Tasks\n-\n\n### 3 Key points\n-\n\n### 4 Open questions\nWho has the key for the hall? [00:15:10]'
const LAST = '### 1 Decisions\nThe small booth is on March 19 [00:15:00]\n\n### 2 Tasks\nBen Kaya: Order the posters on Saturday [00:00:10]\n\n### 3 Key points\n-\n\n### 4 Open questions\nWho has the key for the hall? [00:15:10]'
const texts = (notes) => notes.map(({ kind, person, text }) => `${kind}: ${person && `${person}: `}${text}`)

describe('the parts of a long transcript', () => {
    it('nothing is missing, none is too long or very short, and each begins with the end of the one before', () => {
        const parts = cutParts(talk)
        expect(parts.length).toBeGreaterThan(2)
        expect([...new Set(parts.flat())]).toEqual(talk)
        const lengths = parts.map(part => part.reduce((sum, { text }) => sum + text.length + 40, 0))
        expect(Math.max(...lengths)).toBeLessThan(12_001)
        expect(Math.min(...lengths)).toBeGreaterThan(5000)
        for (const [i, part] of parts.slice(1).entries()) expect(parts[i]).toContain(part[0])
    })
    it('a short one is read at once', () => { expect(cutParts(said)).toEqual([said]) })
    it('two hours take a moment and not a minute', () => {
        const long = cutPassages(Array.from({ length: 900 }, (_, i) => ({ ...talk[i % 60], start: i * 8, end: i * 8 + 7 })))
        const begin = Date.now()
        cutParts(long)
        expect(Date.now() - begin).toBeLessThan(15_000)
    }, 30_000)
})

describe('what the AI is asked', () => {
    it('for decisions, tasks, facts and open questions, each with its time', () => {
        const [prompt] = buildPartPrompts(talk, null)
        for (const heading of ['### 1 Decisions', '### 2 Tasks', '### 3 Key points', '### 4 Open questions']) expect(prompt).toContain(heading)
        expect(prompt).toContain('Anna Huber (00:00:00 - 00:00:29)')
        expect(prompt).not.toContain('at most ten in all')
    })
    it('for ten facts at most, where people see the answer', () => {
        expect(buildLastPrompt([PART, NEXT], null)).toContain('at most ten in all')
        expect(buildLastPrompt([PART, NEXT], null)).toContain('If a later part changes something, the later version counts')
        expect(buildPartPrompts(said, null)[0]).toContain('at most ten in all')
    })
    it('in the language of the conversation', () => {
        document.documentElement.lang = 'en'
        expect(buildPartPrompts(said, 'German')[0]).toContain('### 4 Offene')
        document.documentElement.lang = ''
    })
})

describe('what people get to see', () => {
    it('the last version of what was changed, with a date behind the day, in the order of the conversation', () => {
        expect(texts(readFound({ answers: [PART, NEXT], last: LAST }, said, NAMES, DAY))).toEqual([
            'task: Ben Kaya: Order the posters on Saturday (Oct 3)', 'decision: The small booth is on March 19', 'question: Who has the key for the hall?',
        ])
    })
    it('what was found in the parts if merging was not possible', () => {
        const found = texts(readFound({ answers: [PART, NEXT] }, said, NAMES, DAY))
        expect(found).toHaveLength(4)
        expect(found[0]).toBe('decision: The small booth is on March 12')
    })
    it('… or if its answer has no times, or nothing at all', () => {
        for (const last of ['', 'Sorry, I cannot do that.', '### 1 Decisions\nThe booth is on March 19']) expect(readFound({ answers: [PART, NEXT], last }, said, NAMES, DAY)).toHaveLength(4)
    })
    const many = (from, to) => `### 1 Decisions\n${talk.slice(from, to).map(({ start }, i) => `Item number ${from + i} is agreed [${new Date(start * 1000).toISOString().slice(11, 19)}]`).join('\n')}`
    it('… or if its end is missing: rather too many than none', () => {
        expect(readFound({ answers: [many(0, 15), many(15, 30)], last: many(0, 3) }, talk, NAMES, DAY)).toHaveLength(30)
        expect(readFound({ answers: [many(0, 15), many(15, 30)], last: many(0, 20) }, talk, NAMES, DAY)).toHaveLength(20)
    })
    it('… but of a few all may go, in a discussion nothing was decided', () => {
        expect(texts(readFound({ answers: [many(0, 4), many(30, 33)], last: '### 1 Decisions\n-\n\n### 4 Open questions\nWhat about item 3? [00:01:30]' }, talk, NAMES, DAY))).toEqual(['question: What about item 3?'])
    })
    it('not more than ten notes, also without merging', () => {
        const facts = `### 3 Key points\n${talk.slice(0, 25).map(({ start }, i) => `Item number ${i} costs ${i * 7 + 100} euros [${new Date(start * 1000).toISOString().slice(11, 19)}]`).join('\n')}`
        expect(readFound({ answers: [facts, ''] }, talk, NAMES, DAY)).toHaveLength(10)
    })
    it('a voice that has got its name while the AI was reading', () => {
        const named = said.map(passage => ({ ...passage, name: passage.name === 'Ben Kaya' ? 'Eva Roth' : passage.name }))
        expect(texts(readFound({ answers: [], last: LAST.replace('Ben Kaya', '- Person 2'), renames: [{ from: 'Person 2', to: 'Eva Roth' }] }, named, ['Anna Huber', 'Eva Roth'], DAY))[0]).toBe('task: Eva Roth: Order the posters on Saturday (Oct 3)')
    })
    it('nothing about a place that somebody has removed meanwhile, and nothing the AI has made up', () => {
        expect(texts(readFound({ answers: [], last: LAST }, said.slice(0, 2), NAMES, DAY)).some(text => text.includes('key for the hall'))).toBe(false)
        expect(readFound({ answers: ['### 1 Decisions\nThe moon ship flies tomorrow [09:59:59]'] }, said, NAMES, DAY)).toEqual([])
    })
})

describe('entries that stand there already', () => {
    const entries = [{ kind: 'decision', text: 'Das Fest ist am 3. Mai', person: '', at: 0 }]
    const talk = Array.from({ length: 14 }, (_, i) => ({ name: i % 2 ? 'Anna' : 'Paul', start: i * 60, end: i * 60 + 50, text: i === 12 ? 'Am 3. Mai ist der Saal weg. Dann nehmen wir doch den 4. Mai.' : i ? 'Darüber haben wir lange gesprochen. '.repeat(40).trim() : 'Das Fest ist am 3. Mai.' }))

    it('are compared with the whole text in requests of their own', () => {
        const checks = buildCheckPrompts(talk, null, entries)
        expect(checks.length).toBeGreaterThan(1)
        for (const check of checks) expect(check).toContain('1: Das Fest ist am 3. Mai [00:00:00]')
        for (const { text } of talk) expect(checks.some(check => check.includes(text))).toBe(true)
        expect(buildCheckPrompts(talk, null, [])).toEqual([])
    })
    it('not with what was said before they were settled', () => {
        const [first] = buildCheckPrompts(talk, null, [{ ...entries[0], at: 660 }])
        expect(first).toContain('doch den 4. Mai')
        expect(first).not.toContain('(00:05:00')
    })
    it('get the last word, with the names of now', () => {
        const checks = ['1: Das Fest ist am 5. Mai [00:11:00]', '### 1 Später geändert\n1: Das Fest ist am 4. Mai [00:12:00]']
        expect(readFoundChanges({ checks, entries }, talk, ['Anna', 'Paul'])).toMatchObject([{ note: entries[0], now: 'Das Fest ist am 4. Mai', at: 720 }])
        expect(readFoundChanges({ checks, entries, renames: [{ from: 'Paul', to: 'Paula' }] }, talk, ['Anna', 'Paul'])[0].quote.name).toBe('Paula')
    })
})
