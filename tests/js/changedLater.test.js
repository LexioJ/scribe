import { describe, expect, it } from 'vitest'
import { listChangeable, partSince, readChanged, renameChange, versionOf } from '../../src/utils/changedLater.js'
import { buildChangedPrompt } from '../../src/utils/minutes.js'

const DAY = new Date(2027, 1, 9)
const passages = [
    { name: 'Eva', start: 600, end: 620, text: 'Das Fest ist am 3. Mai, das passt allen.' },
    { name: 'Paul', start: 2400, end: 2420, text: 'Am 3. Mai ist der Saal weg. Dann nehmen wir doch den 4. Mai.' },
    { name: 'Eva', start: 2421, end: 2430, text: 'Gut. Und die Tombola lassen wir weg.' },
    { name: 'Paul', start: 2500, end: 2520, text: 'Der Eintritt kostet dann fünfzehn Euro statt zwanzig.' },
]
const entries = [
    { kind: 'decision', text: 'Das Fest ist am 3. Mai', person: '', at: 600 },
    { kind: 'decision', text: 'Es gibt eine Tombola in der Pause', person: '', at: 700 },
    { kind: 'decision', text: 'Der Eintritt kostet 20 Euro für alle Erwachsenen im großen Saal am Abend', person: '', at: 800 },
    { kind: 'task', text: 'Den Saal reservieren', person: 'Paul', at: 900 },
]
const answer = (...lines) => `### 1 Später geändert\n${lines.join('\n')}`
const read = (...lines) => readChanged(answer(...lines), passages, entries)

describe('what the AI is asked', () => {
    it('names the entries with their number, person and time, in front of what was said', () => {
        const prompt = buildChangedPrompt('Text', null, entries)
        expect(prompt).toContain('1: Das Fest ist am 3. Mai [00:10:00]')
        expect(prompt).toContain('4: Paul: Den Saal reservieren [00:15:00]')
        expect(prompt.indexOf('=== Entries so far')).toBeLessThan(prompt.indexOf('=== Transcript ==='))
    })
    it('reads what was said since the last time, with a little before it', () => {
        const talk = Array.from({ length: 30 }, (_, i) => ({ name: 'Eva', start: i * 60, end: i * 60 + 50, text: `Satz ${i}. ${'Wort '.repeat(100)}`.trim() }))
        const first = partSince(talk, 0)
        expect(first).toMatchObject({ isLong: true, passages: expect.any(Array) })
        expect(first.text.length).toBeLessThanOrEqual(12_000)
        const next = partSince(talk, first.until)
        expect(next.passages[0].start).toBeLessThan(first.until)
        expect(next.passages.some(({ end }) => end > first.until)).toBe(true)
        expect(partSince(talk, 28 * 60)).toMatchObject({ isLong: false })
        expect(partSince(talk, 30 * 60)).toBeNull()
    })
    it('is only about decisions and tasks with a time that lie before the end of what it reads', () => {
        const list = [...entries, { kind: 'point', text: 'x', at: 5 }, { kind: 'decision', text: 'y', at: null }, { kind: 'decision', text: 'z', at: 9999 }]
        expect(listChangeable(list, passages)).toEqual(entries)
    })
    it('does not grow without end: of many entries the latest ones', () => {
        const many = Array.from({ length: 80 }, (_, i) => ({ kind: 'decision', text: `Punkt ${i}`, person: '', at: i }))
        const list = listChangeable(many, passages)
        expect(list).toHaveLength(60)
        expect(list.at(-1).text).toBe('Punkt 79')
        // What somebody has written down counts more than what nobody has looked at
        expect(listChangeable([entries[0]], passages, many.map(note => ({ ...note, at: 1000 })))).toContain(entries[0])
    })
})

describe('what holds now', () => {
    it('comes with the place where it was said', () => {
        expect(read('1: Das Fest ist am 4. Mai [00:40:00]')).toEqual([{
            note: entries[0], now: 'Das Fest ist am 4. Mai', at: 2400,
            quote: { name: 'Paul', at: 2400, text: '', around: expect.arrayContaining([{ name: 'Paul', text: 'Am 3. Mai ist der Saal weg. Dann nehmen wir doch den 4. Mai.', isIt: true }]) },
        }])
    })
    it('is nothing if it was dropped', () => {
        expect(read('2: dropped [00:40:21]')[0]).toMatchObject({ note: entries[1], now: null })
        expect(read('2: entfällt [00:40:21]')[0]).toMatchObject({ now: null })
    })
    it('may differ in a single number of a long line', () => {
        expect(read('3: Der Eintritt kostet 15 Euro für alle Erwachsenen im großen Saal am Abend [00:41:40]')).toHaveLength(1)
    })
    it('may be a short word: March and May', () => {
        const said = [{ name: 'Eva', start: 900, end: 910, text: 'Im Mai geht es doch besser.' }]
        expect(readChanged(answer('1: Der Umzug ist im Mai [00:15:00]'), said, [{ kind: 'decision', text: 'Der Umzug ist im März', person: '', at: 3 }])).toHaveLength(1)
    })
    it('may be half an hour later, but 19:00 is 19 Uhr', () => {
        const said = [{ name: 'Eva', start: 900, end: 910, text: 'Fangen wir doch um 19:30 Uhr an, nicht um 19:00 Uhr.' }]
        const evening = [{ kind: 'decision', text: 'Der Infoabend beginnt um 19 Uhr', person: '', at: 3 }]
        expect(readChanged(answer('1: Der Infoabend beginnt um 19:30 Uhr [00:15:00]'), said, evening)).toHaveLength(1)
        expect(readChanged(answer('1: Der Infoabend beginnt um 19:00 Uhr [00:15:00]'), said, evening)).toEqual([])
    })
    it('keeps the person of a task apart', () => {
        expect(read('4: Eva: Den Saal reservieren [00:40:21]')[0]).toMatchObject({ now: 'Den Saal reservieren', person: 'Eva' })
    })
    it.each([
        ['an entry that does not exist', '9: Das Fest ist am 4. Mai [00:40:00]'],
        ['no place', '1: Das Fest ist am 4. Mai'],
        ['a place before the entry', '1: Das Fest ist am 4. Mai [00:10:00]'],
        ['a number nobody has said', '1: Das Fest ist am 7. Juni [00:40:00]'],
        ['the same once more', '1: Das Fest ist am 3. Mai [00:40:00]'],
        ['only something added', '1: Das Fest ist am 3. Mai, das passt allen [00:40:00]'],
        ['that it stays', '4: Paul: Den Saal reservieren bleibt [00:40:21]'],
        ['another matter', '1: Der Eintritt kostet fünfzehn Euro [00:41:40]'],
        ['the empty section', '-'],
    ])('does not count: %s', (_, line) => {
        expect(read(line)).toEqual([])
    })
    it('is the last word if the same entry stands there twice', () => {
        expect(read('1: Das Fest fällt auf den 3. Mai in den Hof [00:10:00]', '1: Das Fest ist am 4. Mai [00:40:00]', '1: dropped [00:40:21]')).toMatchObject([{ now: null, at: 2421 }])
    })
    it('needs no heading', () => {
        expect(readChanged('2: dropped [00:40:21]', passages, entries)).toHaveLength(1)
    })
})

describe('the quote', () => {
    const entry = { kind: 'decision', text: 'Es gibt eine Tombola', person: '', at: 0 }
    const party = { kind: 'decision', text: 'Das Fest ist am 3. Mai', person: '', at: 0 }
    const quote = (note, said, now) => readChanged(`1: ${now} [00:10:00]`, [{ name: 'Eva', start: 600, end: 650, text: said }], [note])[0].quote.text
    const chat = 'und dann haben wir noch über die Straße geredet da kommt im Herbst der Bagger und keiner weiß wie lange das dauert '.repeat(5)

    it('is about what was dropped, not about something else in the same speech', () => {
        expect(quote(entry, 'Die Tombola lassen wir weg. Dann zum Parkplatz. Der wird im Herbst neu gemacht. Das kostet uns nichts.', 'dropped')).toBe('Die Tombola lassen wir weg.')
    })
    it('is left out if nothing in it is about the entry: people would remove it because of that', () => {
        expect(quote({ ...entry, text: 'Wir mieten ein Zelt' }, 'Darauf verzichten wir. Das geht nicht ohne Strom. Ich habe keine Ahnung.', 'dropped')).toBe('')
        expect(quote(entry, 'Das geht nicht ohne Strom. Bei den Tombolas sparen wir uns das. Ich habe keine Ahnung.', 'dropped')).toContain('Tombolas')
    })
    it('is short without full stops as well, and cut around what was said', () => {
        for (const [note, said, now, what] of [
            [entry, 'die tombola lassen wir weg', 'dropped', 'die tombola lassen wir weg'],
        ]) {
            for (const text of [`${chat}${said} ${chat}`.trim(), `${chat}${said}`, `${said} ${chat}`.trim()]) {
                const shown = quote(note, text, now)
                expect(shown).toContain(what)
                expect(shown.length).toBeLessThanOrEqual(204)
                expect(shown.startsWith('… ')).toBe(!text.startsWith(said))
                expect(shown.endsWith(' …')).toBe(!text.endsWith(said))
                expect(text).toContain(shown.replace(/^… | …$/g, ''))
            }
        }
    })
    it('never proves a new version, not even if it names the matter: the form shows what was said around that place', () => {
        for (const [said, what] of [
            ['Das Fest ist jetzt am 4. Mai.', 'Das Fest ist jetzt am 4. Mai.'],
            ['Am 4. Mai hat mein Bruder Geburtstag. Der vierte geht bei mir auch.', 'Der vierte geht bei mir auch.'],
            [`${chat.trim()}. ${chat.trim()}. Dann machen wir es am vierten. ${chat.trim()}.`, 'Dann machen wir es am vierten.'],
            [`${chat}dann nehmen wir doch den 4. mai ${chat}`.trim(), 'dann nehmen wir doch den 4. mai'],
        ]) {
            const [{ quote: { text, around } }] = readChanged('1: Das Fest ist am 4. Mai [00:10:00]', [{ name: 'Eva', start: 600, end: 650, text: said }], [party])
            expect(text).toBe('')
            expect(around).toEqual([{ name: 'Eva', text: expect.stringContaining(what), isIt: true }])
            expect(around[0].text.length).toBeLessThanOrEqual(404)
            expect(around[0].text.length).toBeGreaterThanOrEqual(Math.min(said.length, 350))
        }
        // There is no form for what was dropped
        expect(readChanged('1: dropped [00:10:00]', [{ name: 'Eva', start: 600, end: 650, text: 'Darauf verzichten wir.' }], [party])[0].quote).toEqual({ name: 'Eva', at: 600, text: '' })
    })
    it('has the sentence before, if there is room', () => {
        expect(quote(entry, 'Bei der Tombola fehlen die Preise. Dann machen wir keine Tombola.', 'dropped')).toBe('Bei der Tombola fehlen die Preise. Dann machen wir keine Tombola.')
        expect(quote(entry, `${chat.trim()}. Dann machen wir keine Tombola.`, 'dropped')).toBe('Dann machen wir keine Tombola.')
    })
})

describe('several short speeches, as in a call', () => {
    const race = { kind: 'decision', text: 'The race is on Saturday, June 19', person: '', at: 109 }
    /** Each speech follows the one before: [name, text] or [name, text, seconds of silence before it] */
    const talk = (from, ...speeches) => speeches.reduce((list, [name, text, pause = 0]) => { const start = (list.at(-1)?.end ?? from) + pause; return [...list, { name, text, start, end: start + 4 }] }, [])
    const clock = s => new Date(s * 1000).toISOString().slice(11, 19)
    const read = (note, now, passages, index) => readChanged(`1: ${now} [${clock(passages[index].start)}]`, passages, [note])[0].quote
    const date = talk(320, ['Ben', 'A week later, June 26. The river is free.'], ['Eva', 'The 26th works for me.'], ['Anna', 'Then we’ll move it. The race is on Saturday the 26th of June, not on the 19th.'], ['Ben', 'Good. Better now than in May.'])
    const lengthOf = around => around.reduce((sum, { name, text }) => sum + name.length + text.length, 0)

    it('the form shows who has said what before and after, and which one the AI means', () => {
        expect(read(race, 'The race is on Saturday, June 26', date, 1).around).toEqual([
            { name: 'Ben', text: 'A week later, June 26. The river is free.' },
            { name: 'Eva', text: 'The 26th works for me.', isIt: true },
            { name: 'Anna', text: 'Then we’ll move it. The race is on Saturday the 26th of June, not on the 19th.' },
            { name: 'Ben', text: 'Good. Better now than in May.' },
        ])
    })
    it('400 characters in all: the speech itself is whole, and of the others what is next to it', () => {
        const long = word => Array.from({ length: 60 }, (_, i) => `${word}${i}`).join(' ')
        const { around } = read(race, 'The race is on Saturday, June 26', talk(320, ['Ben', long('davor')], ['Eva', 'The race is on June 26, that works for me.'], ['Anna', long('danach')]), 1)
        expect(around.map(({ name }) => name)).toEqual(['Ben', 'Eva', 'Anna'])
        expect(around[0].text).toMatch(/^… .*davor59$/)
        expect(around[1]).toEqual({ name: 'Eva', text: 'The race is on June 26, that works for me.', isIt: true })
        expect(around[2].text).toMatch(/^danach0 .* …$/)
        expect(lengthOf(around)).toBeLessThanOrEqual(404)
        expect(lengthOf(around)).toBeGreaterThan(330)
    })
    it('a long one takes all of the room, cut far from what matters', () => {
        const chat = 'and then we talked about the road for a while because of the digger '.repeat(9)
        const { around } = read(race, 'The race is on Saturday, June 26', talk(320, ['Ben', 'Hm.'], ['Eva', `${chat}so the race is on June 26 then ${chat}`.trim()], ['Anna', 'Good.']), 1)
        expect(around.find(({ isIt }) => isIt).text).toContain('so the race is on June 26 then')
        expect(lengthOf(around)).toBeLessThanOrEqual(420)
    })
    it('where nobody writes spaces, the speeches beside it are cut as well', () => {
        const long = '我们讨论了很多事情包括场地和饮料'.repeat(40)
        const { around } = read(race, 'The race is on Saturday, June 26', talk(320, ['Wang', long], ['Eva', 'The race is on June 26.'], ['Li', long]), 1)
        expect(around.map(({ name }) => name)).toEqual(['Wang', 'Eva', 'Li'])
        expect(around[0].text).toMatch(/^… .*饮料$/)
        expect(around[2].text).toMatch(/^我们.* …$/)
        expect(lengthOf(around)).toBeLessThanOrEqual(404)
    })
    it('neither a goodbye nor what was said after a break stands beside it', () => {
        const { around } = read(race, 'The race is on Saturday, June 26', talk(320, ['Ben', 'And who buys the milk?'], ['Eva', 'The race is on June 26.', 40], ['Anna', 'Bye, see you on Saturday.']), 1)
        expect(around.map(({ name }) => name)).toEqual(['Eva'])
    })
    it('the names follow a voice that gets its name', () => {
        const [change] = readChanged(`1: The race is on Saturday, June 26 [${clock(date[1].start)}]`, date, [race])
        expect(renameChange(change, 'Ben', 'Ben Carter').quote.around.map(({ name }) => name)).toEqual(['Ben Carter', 'Eva', 'Anna', 'Ben Carter'])
    })
})
it('whoever has the task from now on never has the account of the one before', () => {
    const note = { kind: 'task', text: 'Saal buchen', person: 'Pablo Moser', userId: 'pablo', at: 10 }
    expect(versionOf(note, { now: 'Saal absagen', at: 90 })).toEqual({ ...note, text: 'Saal absagen', at: 90 })
    expect(versionOf(note, { now: 'Saal buchen', person: 'Pablo Moser', at: 90 }).userId).toBe('pablo')
    expect(versionOf(note, { now: 'Saal buchen', person: 'Nadja Lang', at: 90 })).toEqual({ kind: 'task', text: 'Saal buchen', person: 'Nadja Lang', at: 90 })
})
