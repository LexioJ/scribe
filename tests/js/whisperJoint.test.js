import { describe, it, expect } from 'vitest'
import { createJoint } from '../../src/utils/whisperJoint.js'
import cases from '../whisperJoints.json'

const textOf = (ready) => (ready?.words ?? []).map(({ text }) => text).join(' ')
const chunk = (text, ...timestamp) => ({ text: ` ${text}`, timestamp })
/** Words with their times in the recording, as a window that begins at `start` hears them */
const hear = (words, start) => words.map(([text, from, to]) => chunk(text, from - start, to - start))
const FIRST = { start: 0, end: 12, stitchFrom: 0, goesOn: true }
const SECOND = { start: 7, end: 19, stitchFrom: 12 }

describe('real joints: Whisper Base and Cohere Nano with artificial voices, what they said in both windows', () => {
    it.each(cases.map(joint => [joint.is, joint]))('%s', (_, { is, never, windows }) => {
        const joint = createJoint()
        const text = windows.map(({ words, ...window }, i) => textOf(joint.add(words.map(([word, from, to]) => ({ text: word, timestamp: [from, to] })), { ...window, goesOn: i === 0 }))).join(' ')
        expect(text).toContain(is)
        for (const wrong of never) expect(text).not.toContain(wrong)
    })
})

describe('the last words of a window', () => {
    const begin = [['Wir', 9, 9.4], ['haben', 9.5, 10], ['noch', 10.1, 10.5], ['900', 11.2, 11.9]]
    const start = () => {
        const joint = createJoint()
        expect(textOf(joint.add(hear(begin, 0), FIRST))).toBe('Wir haben noch')
        return joint
    }

    it('are replaced by what the next one hears', () => {
        expect(textOf(start().add(hear([...begin.slice(1, 3), ['970', 11.2, 12.2], ['Euro.', 12.2, 12.6]], 7), SECOND))).toBe('970 Euro.')
    })
    it('a long number that was cut in the middle is the same one, also if its middle lies far behind', () => {
        const joint = createJoint()
        joint.add(hear([['das', 9, 9.2], ['Sommerfest?', 9.3, 10.2], ['2000', 11, 11.6]], 0), FIRST)
        expect(textOf(joint.add(hear([['Sommerfest?', 9.3, 10.2], ['2345,60', 11, 14.1], ['Euro', 14.1, 14.4]], 7), SECOND))).toBe('2345,60 Euro')
    })
    it('… but another number is not, even if it seems to begin there', () => {
        const joint = createJoint()
        joint.add(hear([['Nummer', 9.5, 10.2], ['0664', 10.6, 11.7]], 0), FIRST)
        expect(textOf(joint.add(hear([['Nummer', 9.5, 10.2], ['12345678', 10.7, 14.4]], 7), SECOND))).toBe('0664 12345678')
    })
    describe('an amount that was cut, and the recognizer has added its “Euro.” by itself', () => {
        const joined = (first, second) => {
            const joint = createJoint()
            return `${textOf(joint.add(hear(first, 0), FIRST))} ${textOf(joint.add(hear(second, 7), SECOND))}`.trim()
        }
        it.each([
            // What stood in the text after an hour, with times that are made up. The real ones are in whisperJoints.json.
            ['Um 2234,60 Euro, ja,', [['Um', 10.4, 10.7], ['2000', 10.8, 11.4], ['Euro.', 11.4, 11.7]], [['Um', 10.4, 10.7], ['2234,60', 10.8, 13.8], ['Euro,', 13.8, 14.1], ['ja,', 14.2, 14.4]]],
            ['769,60 Euro. 759,60 Euro, glaube', [['769,60', 7.6, 9.9], ['Euro.', 9.9, 10.2], ['769', 10.8, 11.4], ['Euro.', 11.4, 11.7]], [['769,60', 7.6, 9.9], ['Euro.', 9.9, 10.2], ['759,60', 10.8, 13.4], ['Euro,', 13.4, 13.7], ['glaube', 13.8, 14.1]]],
            // The piece of it seems to end earlier than what is held back
            ['Um 2234,60 Euro', [['Um', 8.6, 8.8], ['2000', 8.9, 10.7], ['Euro.', 11.1, 11.7]], [['Um', 8.6, 8.8], ['2234,60', 8.9, 12.6], ['Euro', 12.6, 12.9]]],
            // Real windows of the better recognizer, its last word 0.3 s earlier. German says the 5 of 45 first.
            ['kostet sicher 500 Euro, und', [['kostet', 10.76, 11.21], ['sicher', 11.21, 11.4], ['5', 11.5, 11.6], ['Euro.', 11.6, 11.7]], [['kostet', 10.76, 11.22], ['sicher', 11.22, 11.4], ['500', 11.5, 12.29], ['Euro,', 12.29, 12.64], ['und', 12.77, 12.96]]],
            // The word in front of it was heard to its end
            ['das andere sind 740 Euro', [['das', 9.9, 10.1], ['andere', 10.1, 10.4], ['sind', 10.4, 11.05], ['7', 11.05, 11.4], ['Folgo.', 11.4, 11.7]], [['sind', 9.7, 10.4], ['740', 10.7, 12.5], ['Euro', 12.5, 12.9]]],
            ['stehen nur 45.000.', [['stehen', 10.77, 11.21], ['nur', 11.21, 11.37], ['25.000', 11.37, 11.6], ['Euro.', 11.6, 11.7]], [['stehen', 10.77, 11.21], ['nur', 11.21, 11.37], ['45.000.', 11.37, 13.01]]],
        ])('%s', (text, first, second) => expect(joined(first, second)).toBe(text))

        it('what somebody has really said twice stays', () => {
            const first = [['Es', 7.5, 7.7], ['sind', 7.7, 8], ['2000', 9.5, 10.6], ['Euro,', 10.7, 11.2]]
            expect(joined(first, [...first, ['nein,', 12.1, 12.4], ['2300', 12.6, 14], ['Euro.', 14, 14.4]])).toBe('Es sind 2000 Euro, nein, 2300 Euro.')
            // … also if the next window has not heard the first one again
            expect(joined(first, [['2300', 12.2, 13.6], ['Euro.', 13.6, 14]])).toBe('Es sind 2000 Euro, 2300 Euro.')
            expect(joined([['2000,', 10.2, 11], ['nein,', 11.2, 11.7]], [['2300', 12.1, 13.5], ['Euro.', 13.5, 14]])).toBe('2000, nein, 2300 Euro.')
        })
        it.each([
            // The next window has heard both, so the first one is no piece.
            ['um 5, um 50 Leute', [['um', 9.9, 10.1], ['5,', 10.2, 10.6], ['um', 10.8, 11]], [['um', 9.9, 10.1], ['5,', 10.2, 10.6], ['um', 10.8, 11], ['50', 11.1, 12.2], ['Leute', 12.3, 12.6]]],
            ['Zimmer 1, Zimmer 12 ist', [['Zimmer', 10.2, 10.6], ['1,', 10.7, 11], ['Zimmer', 11.1, 11.5]], [['Zimmer', 10.2, 10.6], ['1,', 10.7, 11], ['Zimmer', 11.1, 11.5], ['12', 11.6, 12.3], ['ist', 12.4, 12.6]]],
            ['at 2, at 2:30 then', [['at', 10.5, 10.7], ['2,', 10.8, 11.1], ['at', 11.2, 11.4]], [['at', 10.5, 10.7], ['2,', 10.8, 11.1], ['at', 11.2, 11.4], ['2:30', 11.5, 12.4], ['then', 12.5, 12.8]]],
            ['von 1 von 12 Leuten', [['von', 10.7, 10.9], ['1', 11, 11.3], ['von', 11.4, 11.6]], [['von', 10.7, 10.9], ['1', 11, 11.3], ['von', 11.4, 11.6], ['12', 11.7, 12.3], ['Leuten', 12.4, 12.7]]],
            ['um 20 Euro, um 200 Euro', [['um', 10, 10.2], ['20', 10.3, 10.7], ['Euro,', 10.7, 10.9]], [['um', 10, 10.2], ['20', 10.3, 10.7], ['Euro,', 10.7, 10.9], ['um', 11, 11.2], ['200', 11.3, 12.2], ['Euro', 12.2, 12.5]]],
            // … or in other words
            ['um 20, um 25 Leute', [['um', 10.2, 10.4], ['20,', 10.5, 10.9], ['um', 11, 11.2]], [['um', 10.2, 10.4], ['zwanzig,', 10.5, 10.9], ['um', 11, 11.2], ['25', 11.3, 12.3], ['Leute', 12.4, 12.7]]],
        ])('both stay where the same word stands before each of them: %s', (text, first, second) => expect(joined(first, second)).toBe(text))
        it('no number is lost in random talks that say the same word before each of them', () => {
            const talks = ['um 2000, um 2300', 'um 5, um 50', 'von 20 bis 200', 'von 1 von 12', 'Zimmer 1, Zimmer 12, Zimmer 14', 'je 5, je 50', 'um 20 Euro, um 200 Euro', 'at 2, at 2:30', 'die 1 die 11 die 1']
            for (let seed = 1; seed <= 3000; seed++) {
                const next = random(seed)
                let at = 9 + next() * 2.5
                const said = ['ja', 'also', ...talks[seed % talks.length].split(' '), 'das', 'passt', 'dann', 'so'].map((word) => {
                    const length = 0.12 + 0.2 * (word.match(/\d/g)?.length ?? 0) + 0.03 * word.length
                    const from = at
                    at += length + next() * 0.12
                    return [word, from, from + length]
                })
                const jitter = () => (next() - 0.5) * 0.2
                const hearAll = (from, to) => said.filter(([, start, end]) => start >= from && end <= to).map(([word, start, end]) => [word, start + jitter(), end + jitter()])
                const numbers = (words) => words.filter((word) => /\d/.test(word)).join(' ')
                const written = joined(hearAll(0, 12), hearAll(7, 19)).split(' ')
                expect(numbers(written), `seed ${seed}: ${written.join(' ')}`).toBe(numbers(said.map(([word]) => word)))
            }
        })
        it('another number is not the end of this one: rather twice than lost', () => {
            expect(joined([['Nummer', 9, 9.7], ['0664', 9.8, 11.2], ['Danke.', 11.3, 11.7]], [['Nummer', 9, 9.7], ['12345678', 9.9, 14.4]])).toBe('Nummer 0664 Danke. 12345678')
        })
    })
    it('are written if the next one leaves them out', () => {
        expect(textOf(start().add(hear([['Danke.', 14, 14.4]], 7), SECOND))).toBe('900 Danke.')
        expect(textOf(start().add([], SECOND))).toBe('900')
    })
    it('… or has one long word there instead of several', () => {
        const joint = createJoint()
        joint.add(hear([['nicht.', 10, 10.4], ['Genau.', 11.1, 11.4], ['Am', 11.5, 11.6], ['Handy', 11.6, 12]], 0), FIRST)
        expect(textOf(joint.add(hear([['Das', 7, 12.6], ['ist', 12.6, 13]], 7), SECOND))).toBe('Genau. Am Handy Das ist')
    })
    it('are written if the next window was dropped on a busy computer', () => {
        const ready = start().add(hear([['Danke.', 20, 20.4]], 14), { start: 14, end: 26, stitchFrom: 19 })
        expect(ready.words).toEqual([{ text: '900', start: 11.2, end: 11.9 }, { text: 'Danke.', start: 20, end: 20.4 }])
    })
    it('are there for whoever ends the recording, once', () => {
        const joint = start()
        expect(textOf(joint.waiting())).toBe('900')
        expect(joint.release()).toEqual({ words: [{ text: '900', start: 11.2, end: 11.9 }], start: 11.2, end: 12 })
        expect(joint.release()).toBe(null)
        expect(textOf(joint.add(hear([['Euro.', 12.2, 12.6]], 12), { start: 12, end: 15, stitchFrom: 12 }))).toBe('Euro.')
    })
    it('are not held back in the last window', () => {
        expect(textOf(createJoint().add(hear(begin, 0), { ...FIRST, goesOn: false }))).toBe('Wir haben noch 900')
    })
    it('are written before a window whose times are lost, and nothing twice in the same words', () => {
        const lost = ['noch', '900', 'Euro.', 'Gut.'].map(text => chunk(text, 24, 24))
        const ready = start().add(lost, SECOND)
        expect(ready.words.at(-1)).toEqual({ text: 'Gut.', start: null, end: null })
        expect(textOf(ready)).toBe('900 Euro. Gut.')
    })
    it('the window behind one without times does not repeat it either', () => {
        const joint = start()
        joint.add(['900', 'Euro.', 'Gut.', 'Danke.'].map(text => chunk(text, 24, 24)), { ...SECOND, goesOn: true })
        expect(textOf(joint.add(hear([['Gut.', 17, 17.4], ['Danke.', 18, 18.5], ['Bitte.', 20, 20.5]], 14), { start: 14, end: 26, stitchFrom: 19 }))).toBe('Bitte.')
    })
})

describe('the next window only begins behind what was held back, real times', () => {
    const write = (window, words, next, nextWords) => {
        const joint = createJoint()
        const first = joint.add(hear(words, window), { start: window, end: window + 12, stitchFrom: window + 5, goesOn: true })
        return [first, joint.add(hear(nextWords, next), { start: next, end: next + 12, stitchFrom: next + 5 })].map(textOf)
    }
    it.each([
        ['an amount', 98, [['geworden.', 107.76, 108.34], ['Um', 108.78, 109.02], ['12%', 109.02, 109.46]], [['Dann', 108.9, 110.44], ['sind', 110.44, 113.24], ['wir', 113.24, 113.48]], 'geworden.', 'Um 12% Dann sind wir'],
        ['who does it', 161, [['Das', 171.42, 171.68], ['mache', 171.68, 171.9], ['ich.', 171.9, 172.28]], [['brauche', 172.16, 173.2], ['nur', 173.2, 173.4]], 'Das mache', 'ich. brauche nur'],
        ['the end of a verb', 224, [['Streit', 234.56, 235], ['an.', 235, 235.18]], [['Wir', 235.58, 235.74], ['bleiben', 235.74, 236.04], ['heute', 236.04, 236.3]], 'Streit', 'an. Wir bleiben heute'],
    ])('it is written as it is, and so is everything behind it: %s', (_, window, words, nextWords, first, second) => {
        expect(write(window, words, window + 7, nextWords)).toEqual([first, second])
    })
    it('not if the end of the window has cut it off: the whole word is longer, and its middle lies behind', () => {
        expect(write(0, [['kostet', 10.4, 10.9], ['neun', 11.7, 12]], 7, [['neunhundertsiebzig', 11.7, 13.1], ['Euro.', 13.1, 13.5]])).toEqual(['kostet', 'neunhundertsiebzig Euro.'])
    })
    it('the same letters are another hearing all the same, wherever they are cut', () => {
        expect(write(14, [['elf', 24, 24.9], ['vorbei', 24.96, 25.3], ['bringen.', 25.3, 25.62]], 21, [['vorbeibringen.', 24.98, 26.62], ['Sonst', 26.66, 27.22]])).toEqual(['elf', 'vorbeibringen. Sonst'])
        expect(write(14, [['elf', 24, 24.9], ['vorbeibringen.', 25.1, 25.4]], 21, [['vorbei', 25.3, 25.9], ['bringen.', 25.9, 26.3], ['Sonst', 26.66, 27.22]])).toEqual(['elf', 'vorbei bringen. Sonst'])
    })
})

describe('a sign that Whisper cuts off', () => {
    it.each([
        ['written with its number', [['um', 9, 9.3], ['15%', 9.4, 10.4]], [['%', 9.9, 10.9], ['mehr', 11.2, 11.6]], 'um 15% mehr'],
        ['written alone', [['15', 9.4, 9.9], ['%', 9.9, 10.4]], [['%', 10.3, 10.8], ['mehr', 11.2, 11.6]], '15 % mehr'],
        ['the second time with its number', [['15', 9.4, 9.9], ['%', 9.9, 10.4]], [['15%', 9.5, 10.8], ['mehr', 11.2, 11.6]], '15 % mehr'],
        ['held back, and the next window has only the sign', [['um', 9.4, 9.9], ['15%', 11, 11.7]], [['%', 11.3, 11.8], ['mehr', 12.2, 12.6]], 'um 15% mehr'],
        ['another number is no repetition', [['um', 9, 9.3], ['15%', 9.4, 10.4]], [['oder', 10.6, 10.9], ['20%', 11, 11.9]], 'um 15% oder 20%'],
    ])('%s', (_, first, second, expected) => {
        const joint = createJoint()
        const all = [joint.add(hear(first, 0), FIRST), joint.add(hear(second, 7), SECOND)].map(textOf)
        expect(all.filter(Boolean).join(' ')).toBe(expected)
    })
})

describe('the beginning of a window', () => {
    it('has the small word the one before has not heard', () => {
        const joint = createJoint()
        joint.add(hear([['Stock.', 10.2, 10.7]], 0), FIRST)
        expect(textOf(joint.add(hear([['Stock.', 10.2, 10.6], ['Der', 11.6, 11.9], ['Boden', 11.9, 12.3]], 7), SECOND))).toBe('Der Boden')
    })
    it('a word said twice stays twice', () => {
        const joint = createJoint()
        joint.add(hear([['Ja,', 10.2, 10.5], ['ja.', 10.6, 10.9]], 0), FIRST)
        expect(textOf(joint.add(hear([['Ja,', 10.25, 10.55], ['ja.', 10.6, 10.95], ['Ja!', 12, 12.4]], 7), SECOND))).toBe('Ja!')
        const other = createJoint()
        other.add(hear([['Ja.', 3.5, 3.9]], 0), { start: 0, end: 4, stitchFrom: 0 })
        expect(textOf(other.add(hear([['Ja.', 4, 4.3]], 4), { start: 4, end: 8, stitchFrom: 4 }))).toBe('Ja.')
    })
    it('Whisper has stopped early: the next one begins there, but only if somebody has spoken', () => {
        for (const [loud, text] of [[2, 'Dann weiter.'], [0.2, 'weiter.']]) {
            const joint = createJoint()
            joint.add(hear([['Stopp.', 7.5, 8]], 0), FIRST)
            expect(textOf(joint.add(hear([['Dann', 9, 9.4], ['weiter.', 12.5, 13]], 7), { ...SECOND, loudSeconds: () => loud }))).toBe(text)
        }
    })
    it('a first word that was said late does not begin with the window: its sentence would go to whoever spoke before', () => {
        const [word] = createJoint().add([chunk('Dafür', 0, 7.74), chunk('reicht', 7.74, 8.1)], { start: 14, end: 26, stitchFrom: 19 }).words
        expect(word.start).toBeGreaterThan(20.9)
        expect(word.end).toBe(21.74)
    })
    it('segments follow one another without a gap, so no section ends there', () => {
        const joint = createJoint()
        const one = joint.add(hear([['Eins', 10, 10.4], ['zwei', 11.5, 11.9]], 0), FIRST)
        const two = joint.add(hear([['Eins', 10, 10.4], ['zwei', 11.5, 11.9], ['drei', 13, 13.4]], 7), SECOND)
        expect([one.start, one.end, two.start, two.end]).toEqual([0, 11.5, 11.5, 19])
    })
})

/** The same numbers in every run */
function random(seed) {
    return () => {
        seed = (seed * 1103515245 + 12345) % 2147483648
        return seed / 2147483648
    }
}
describe('random talks, heard with times that jitter', () => {
    /** Every window that is not dropped hears each whole word in it. One that is cut off is guessed. */
    function run(seed, { drops = 0, pauses = false } = {}) {
        const next = random(seed)
        const said = []
        for (let t = 0.3, i = 0; t < 120; i++) {
            const length = 0.15 + next() * 0.6
            said.push([`w${i}`, t, t + length])
            t += length + (next() < 0.15 ? next() * 4 : 0.02)
        }
        const end = 121
        const heard = []
        const joint = createJoint()
        const text = []
        for (let stitchFrom = 0, start = 0; stitchFrom < end;) {
            const isPause = pauses && next() < 0.3
            const to = Math.min(end, isPause ? stitchFrom + 1 + next() * 6 : start + 12)
            const goesOn = to < end && !isPause
            if (next() >= drops) {
                heard.push([start, to])
                const words = said.filter(([, , until]) => until > start + 0.2 && until <= to).concat(said.filter(([, from, until]) => from < to - 0.1 && until > to).map(([, from]) => ['wrong', from, to]))
                    .filter(([, from]) => from >= start - 0.1).map(([word, from, until]) => [word, from + (next() - 0.5) * 0.2, until + (next() - 0.5) * 0.2])
                text.push(...joint.add(hear(words, start), { start, end: to, stitchFrom, goesOn }).words)
            }
            stitchFrom = to
            start = goesOn ? to - 5 : to
        }
        text.push(...joint.release()?.words ?? [])
        // What lies whole in a window that was heard
        const possible = said.filter(([, from, until]) => heard.some(([a, b]) => from >= a + 0.3 && until <= b - 0.3)).map(([word]) => word)
        return { text: text.map(word => word.text), possible }
    }
    it.each([['', {}], ['every fifth window dropped', { drops: 0.2 }], ['cut at pauses, as in calls', { pauses: true }], ['both', { drops: 0.2, pauses: true }]])('nothing is lost and nothing stands there twice %s', (_, options) => {
        for (let seed = 1; seed <= 150; seed++) {
            const { text, possible } = run(seed, options)
            const words = text.filter(word => word !== 'wrong')
            expect(words, `seed ${seed}`).toEqual([...new Set(words)])
            expect(possible.filter(word => !words.includes(word)), `seed ${seed}`).toEqual([])
            expect(words.map(word => +word.slice(1))).toEqual(words.map(word => +word.slice(1)).sort((a, b) => a - b))
        }
    })
    it('a word that was cut off is guessed nowhere, as long as the next window hears it', () => {
        for (let seed = 1; seed <= 150; seed++) expect(run(seed).text).not.toContain('wrong')
    })
})

describe('a window without times for its words', () => {
    const lost = (text) => text.split(' ').map(word => chunk(word, 23.98, 23.98))
    const timed = (text, from, each = 0.4) => text.split(' ').map((word, i) => [word, from + i * each, from + (i + 1) * each])

    it('does not repeat what the one before has heard in other words', () => {
        const joint = createJoint()
        const first = textOf(joint.add(hear(timed('Ja, ja, aber wir haben heute auch ein Gisofr.', 8), 0), FIRST))
        const second = textOf(joint.add(lost('aber wir haben heute ein Liss vor. Gut, dann zuerst die Einnahmen, bitte. Wir sind 86 Mitglieder.'), SECOND))
        // Nobody knows whether "Liss vor" was heard before: rather two words too many than one lost
        expect(`${first} ${second}`).toBe('Ja, ja, aber wir haben heute auch ein Gisofr. Liss vor. Gut, dann zuerst die Einnahmen, bitte. Wir sind 86 Mitglieder.')
    })
    it('… also if another sentence stands in between, and the next one does not repeat it either', () => {
        const joint = createJoint()
        const first = textOf(joint.add(hear(timed('Dann sind das 7.980 Euro im Jahr. Und was kommt von der Gemeinde?', 6), 0), FIRST))
        const second = textOf(joint.add(lost('Euro in Jahr. Und was kommt von der Gemeinde? Voriges Jahr waren es 1.800 Euro. Und heuer kommt gar nichts'), { ...SECOND, goesOn: true }))
        expect(`${first} ${second}`).toBe('Dann sind das 7.980 Euro im Jahr. Und was kommt von der Gemeinde? Voriges Jahr waren es 1.800 Euro. Und heuer kommt gar nichts')
        const third = textOf(joint.add(hear(timed('waren es 1.800 Euro. Und heute kommt gar nichts mehr. Das ist sehr schade.', 14.2), 14), { start: 14, end: 26, stitchFrom: 19 }))
        expect(third).toBe('mehr. Das ist sehr schade.')
    })
    it('keeps everything if nothing is the same: rather twice than lost', () => {
        const joint = createJoint()
        joint.add(hear(timed('Wir fangen um sieben an.', 9), 0), FIRST)
        const text = 'Und der Schlüssel liegt bei der Nachbarin, sie ist den ganzen Tag da.'
        expect(textOf(joint.add(lost(text), SECOND))).toBe(text)
    })
    it('what somebody says twice much later stays', () => {
        const joint = createJoint()
        joint.add(hear(timed('Das machen wir so.', 9), 0), FIRST)
        const text = 'Die Farbe ist grün und das Tor ist blau, sagt Peter. Das machen wir so.'
        expect(textOf(joint.add(lost(text), SECOND))).toBe(text)
    })
})
