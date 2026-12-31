import { describe, it, expect } from 'vitest'
import { createDivider } from '../../src/utils/personAt.js'
import conversations from '../personAt.json'

const words = (list) => list.map(([text, start, end]) => ({ text, start, end }))
const textOf = (run) => `${run.id}: ${run.words.map(({ text }) => text).join(' ')}`

/** All pieces one after the other, as the session does it: clicks count from the moment they are there */
function write(pieces, clicks, late = 4) {
    const divide = createDivider()
    let [current, ...waiting] = clicks
    const sections = []
    const times = []
    for (const piece of pieces) {
        const { runs, settled } = divide(piece, current, waiting.filter(({ from }) => from < piece.at(-1).end + late))
        if (settled.length) current = waiting[settled.length - 1]
        waiting = waiting.slice(settled.length)
        times.push(...settled)
        for (const run of runs) {
            const last = sections.at(-1)
            if (last?.id === run.id) last.words.push(...run.words)
            else sections.push({ id: run.id, words: [...run.words] })
        }
    }
    return { sections: sections.map(textOf), times }
}

describe('real conversations, artificial voices: what Whisper heard, and somebody who clicks after each change', () => {
    const [club, room, english] = conversations.map(({ turns, pieces }) => ({ turns, pieces: pieces.map(words) }))
    const clicks = (turns, late) => turns.map(([id, from], i) => ({ id, from: i ? from + late : 0 }))

    it.each([0.3, 1, 1.5])('%s s after the voice', (late) => {
        expect(write(club.pieces, clicks(club.turns, late)).sections).toEqual([
            'A: So, es ist 5 nach 7. Fangen wir an, Peter, wie viel Geld haben wir?',
            'B: 12.840 Euro waren es am 31. Dezember.',
            'C: So viel? Das hätte ich nicht gedacht.',
            'B: Ja, ja, aber wir haben heuer auch einiges vor.',
            'A: Gut, dann so erst die Einnahmen bitte.',
            'B: Wir sind 86 m2 und jeder zahlt 95 Euro.',
            'C: Nein, 84. Zwei sind im November ausgetreten.',
            'B: Stimmt 84.',
        ])
    })
    it.each([0.5, 1.2])('%s s after the voice, in English', (late) => {
        const { sections } = write(english.pieces, clicks(english.turns, late))
        expect(sections.slice(0, 6)).toEqual([
            'A: Morning Harriet, have you got ten minutes to go through the library move?',
            "B: Yes of course, I've got the list right here.",
            'A: Great, so where are we with the boxes?',
            "B: We've packed 240 so far and there are about 90 left. Most of those are the local history books on the second floor.",
            'A: And when are the movers coming?',
            'B: On Friday the 12th of March at 8 in the morning.',
        ])
    })
    it('nobody loses the beginning of an amount, also where Whisper leaves out the full stop', () => {
        const { sections } = write(room.pieces, clicks(room.turns, 1))
        expect(sections).toContain('B: Ich auch.')
        expect(sections.join('\n')).toMatch(/A: .*das um 6\.900\?\nB: /)
        expect(sections.join('\n')).toContain('30% müssen')
        expect(sections.join('\n')).toContain('2.070 Euro.')
    })
    it('the times are those of the voices, not of the clicks', () => {
        const { times } = write(club.pieces, clicks(club.turns, 1.2))
        times.forEach((time, i) => expect(Math.abs(time - club.turns[i + 1][1])).toBeLessThan(0.7))
    })
})

describe('where a piece is cut', () => {
    const talk = words([['Das', 1, 1.2], ['kostet', 1.2, 1.6], ['15', 1.6, 2.1], ['Euro', 2.1, 2.5], ['und', 2.5, 2.7], ['geht.', 2.7, 3], ['Gut.', 3.8, 4.1], ['Danke', 4.3, 4.6]])
    const cut = (from, list = talk) => createDivider()(list, { id: 'A' }, [{ id: 'B', from }]).runs.map(textOf)

    it('behind the sentence, wherever close to it somebody clicks', () => {
        for (const from of [3.3, 4, 4.8, 5.5]) expect(cut(from)).toEqual(['A: Das kostet 15 Euro und geht.', 'B: Gut. Danke'])
    })
    it('never between a number and what belongs to it, or in the middle of one', () => {
        const amount = words([['Es', 0.5, 0.7], ['sind', 0.7, 1], ['13.000', 1, 1.8], ['714', 2.3, 3], ['Euro', 3, 3.4]])
        for (let from = 0.6; from < 6; from += 0.1) {
            const text = cut(from, amount).join(' ')
            expect(text).not.toMatch(/13\.000 B|714 B/)
        }
    })
    it.each([
        [['am', '3.', 'März', 'treffen'], /3\. [BC]:|3\.$/],
        [['wir', 'brauchen', '240', 'Stühle', 'dort'], /240$/],
        [['bis', '20.', 'Nähner', 'fertig'], /20\.$/],
        [['zahlen', '15', 'Prozent', 'davon'], /15$/],
    ])('never between a number and its word, whenever somebody clicks: %j', (list, wrong) => {
        for (const pause of [0, 0.5]) {
            const spoken = list.map((text, i) => ({ text, start: 1 + i * 0.4 + (/^\D/.test(text) && /\d/.test(list[i - 1] ?? '') ? pause : 0), end: 1.4 + i * 0.4 + (i > 0 && list.slice(0, i).some(word => /\d/.test(word)) ? pause : 0) }))
            for (let from = 0.6; from < 6; from += 0.1) expect(createDivider()(spoken, { id: 'A' }, [{ id: 'B', from }]).runs[0].words.map(({ text }) => text).join(' ')).not.toMatch(wrong)
        }
    })
    it('… also if Whisper makes the word longer than it was, and in English', () => {
        const amount = words([['sent', 47.28, 47.58], ['over', 47.58, 47.9], ['900', 47.9, 48.36], ['pounds.', 48.36, 50.76], ["We've", 51.86, 52.22]])
        const day = words([['the', 109.28, 109.5], ['27th', 110.85, 112.2], ['of', 112.2, 112.26], ['February', 112.26, 112.72]])
        for (let late = -1; late < 5; late += 0.1) {
            expect(cut(48 + late, amount).join(' ')).not.toMatch(/900 B/)
            expect(cut(112 + late, day).join(' ')).not.toMatch(/27th B/)
        }
    })
    it('… but behind an hour with a pause somebody else may begin', () => {
        const list = words([['Fangen', 1, 1.3], ['wir', 1.3, 1.5], ['um', 1.5, 1.7], ['7.', 1.7, 2.1], ['Geht', 3, 3.3], ['auch', 3.3, 3.6], ['halb', 3.6, 3.9], ['acht?', 3.9, 4.3]])
        expect(cut(4.4, list)).toEqual(['A: Fangen wir um 7.', 'B: Geht auch halb acht?'])
    })
    it('waits for the next words if the click belongs to them', () => {
        const divide = createDivider()
        const click = { id: 'B', from: 7.4 }
        expect(divide(talk, { id: 'A' }, [click])).toMatchObject({ settled: [] })
        const { runs, settled } = divide(words([['Ich', 6, 6.3], ['auch.', 6.3, 6.6]]), { id: 'A' }, [click])
        expect(runs.map(textOf)).toEqual(['B: Ich auch.'])
        expect(settled).toEqual([6.5])
    })
    it('takes whoever was chosen last if several clicks came long before the words', () => {
        const clicks = [{ id: 'B', from: 10 }, { id: 'C', from: 10.5 }, { id: 'D', from: 20 }]
        const { runs, settled } = createDivider()(words([['Wer', 60, 60.2], ['fängt', 60.2, 60.5], ['an?', 60.5, 60.8]]), { id: 'A' }, clicks)
        expect(runs.map(textOf)).toEqual(['D: Wer fängt an?'])
        expect(settled).toHaveLength(3)
    })
    it('nobody waits for ever, and nothing is lost', () => {
        const divide = createDivider()
        const clicks = [{ id: 'B', from: 3 }, { id: 'A', from: 3.1 }, { id: 'C', from: 3.2 }]
        divide(talk.slice(0, 3), { id: 'A' }, clicks.slice(0, 1))
        const { runs, settled } = divide(words([['Also', 30, 30.4], ['gut.', 30.4, 30.8]]), { id: 'A' }, clicks)
        expect(settled).toHaveLength(3)
        expect(runs.map(textOf)).toEqual(['C: Also gut.'])
    })
})
