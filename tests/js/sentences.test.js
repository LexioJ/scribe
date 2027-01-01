import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { assignWords, createSentences } from '../../src/talk/sentences.js'

/** One word per second, starting at `from` */
const words = (text, from = 0) => text.split(' ').map((word, i) => ({ text: word, start: from + i, end: from + i + 1 }))
/** Who has the floor from which second on */
const floor = (...turns) => (from, to) => {
    const seconds = {}
    for (let t = from; t < to; t += 0.1) {
        const who = turns.findLast(([start]) => start <= t + 0.01)?.[1]
        seconds[who] = (seconds[who] ?? 0) + 1
    }
    return Object.entries(seconds).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}
const short = (pieces) => pieces.map(({ session, text }) => `${session}: ${text}`)

describe('names for mixed sound', () => {
    it('gives every sentence to the person who spoke longest in it', () => {
        // The change comes one word too late
        const pieces = assignWords(words('Ich mache das. Danke dir sehr. Gern.'), floor([0, 'anna'], [4, 'ben'], [6, 'anna']))
        expect(short(pieces)).toEqual(['anna: Ich mache das.', 'ben: Danke dir sehr.', 'anna: Gern.'])
        expect(pieces[1]).toMatchObject({ start: 3, end: 6 })
    })

    it('joins sentences of the same person', () => {
        expect(short(assignWords(words('Eins ist da. Zwei ist da.'), () => 'anna'))).toEqual(['anna: Eins ist da. Zwei ist da.'])
    })

    it('puts a number together that two windows have cut', () => {
        expect(short(assignWords(words('Das kostet 48 .000 Euro per E -Mail. Um 9 .30 Uhr.'), () => 'anna'))).toEqual(['anna: Das kostet 48.000 Euro per E-Mail. Um 9.30 Uhr.'])
    })

    it('does not take a date for the end of a sentence', () => {
        const pieces = assignWords(words('Start ist am 1. März nächsten Jahres.'), floor([0, 'anna'], [4, 'ben']))
        expect(short(pieces)).toEqual(['anna: Start ist am 1. März nächsten Jahres.'])
    })

    it('cuts text without punctuation where the speaker changes', () => {
        const pieces = assignWords(words('ich mache das dann bis freitag danke dir das ist gut'), floor([0, 'anna'], [6, 'ben']))
        expect(short(pieces)).toEqual(['anna: ich mache das dann bis freitag', 'ben: danke dir das ist gut'])
    })

    it('ignores a cough in the middle of such text', () => {
        const pieces = assignWords(words('ich mache das dann bis freitag fertig'), floor([0, 'anna'], [3, 'ben'], [4, 'anna']))
        expect(short(pieces)).toEqual(['anna: ich mache das dann bis freitag fertig'])
    })
})

describe('collecting sentences', () => {
    let pieces
    let sentences
    let waiting
    beforeEach(() => {
        vi.useFakeTimers()
        pieces = []
        sentences = createSentences({
            mainSpeaker: () => 'anna', onSentence: piece => pieces.push(piece.text), onWaiting: text => { waiting = text }, waitMs: 3000,
        })
    })
    afterEach(() => vi.useRealTimers())

    it('hands over a sentence as soon as it is complete', () => {
        sentences.add(words('Das ist fertig. Und das'))
        expect(pieces).toEqual(['Das ist fertig.'])
        expect(waiting).toBe('Und das')
        sentences.add(words('auch. Aber', 5))
        expect(pieces).toEqual(['Das ist fertig.', 'Und das auch.'])
    })

    it('hands over the rest after a pause', () => {
        sentences.add(words('das ist ohne punkt'))
        expect(pieces).toEqual([])
        vi.advanceTimersByTime(3000)
        expect(pieces).toEqual(['das ist ohne punkt'])
        expect(waiting).toBe('')
    })

    it('does not wait any longer because of news without words', () => {
        sentences.add(words('Wir beginnen'))
        for (let i = 0; i < 20; i++) {
            vi.advanceTimersByTime(500)
            sentences.add([])
        }
        expect(pieces).toEqual(['Wir beginnen'])
    })

    it('does not collect endless text without punctuation', () => {
        sentences.add(words(Array.from({ length: 70 }, (_, i) => `wort${i}`).join(' ')))
        expect(pieces).toHaveLength(1)
    })

    it('hands over everything at the end, once', () => {
        sentences.add(words('Der Rest'))
        sentences.flush()
        vi.advanceTimersByTime(5000)
        expect(pieces).toEqual(['Der Rest'])
    })
})

describe('where a topic begins', () => {
    /** [text, start] of words that take 0.3 s each */
    const at = (...parts) => parts.flatMap(([text, start]) => text.split(' ').map((word, i) => ({ text: word, start: start + i * 0.3, end: start + (i + 1) * 0.3 })))
    const cut = (words, topics, who = () => 'anna') => assignWords(words, who, topics).map(({ text, start }) => [text, Number(start.toFixed(1))])

    it('without full stops, what one person says is divided at the next pause', () => {
        const words = at(['dafür fehlt uns noch die Zustimmung', 10], ['das nächste Treffen ist im Jänner', 15])
        expect(cut(words, [11])).toEqual([['dafür fehlt uns noch die Zustimmung', 10], ['das nächste Treffen ist im Jänner', 15]])
        expect(cut(words, [])).toEqual([['dafür fehlt uns noch die Zustimmung das nächste Treffen ist im Jänner', 10]])
        // That one began later, or so long before that the pause has nothing to do with it
        expect(cut(words, [16])).toHaveLength(1)
        expect(cut(words, [2])).toHaveLength(1)
    })

    it('without a pause it stays as it is: nobody cuts a sentence in the middle', () => {
        expect(cut(at(['das war es und jetzt reden wir über das Fest', 10]), [11])).toHaveLength(1)
    })

    it('with full stops the sentence that has begun before stands above it', () => {
        expect(cut(at(['Das war es. Gut. Zum Fest.', 10]), [10.2])).toEqual([['Das war es.', 10], ['Gut. Zum Fest.', 10.9]])
    })
})
