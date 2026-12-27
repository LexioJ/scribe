import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createServerText } from '../../src/utils/serverText.js'

let seconds
let chosen
let delay
let pieces
let live
let server
const pass = (duration) => { seconds += duration; return vi.advanceTimersByTime(duration * 1000) }
const said = () => pieces.map(({ speaker, text }) => `${speaker}: ${text}`)
const line = (speaker, text) => ({ type: 'segment', speaker, text })
const silence = { type: 'silence' }

beforeEach(() => {
    vi.useFakeTimers()
    seconds = 10
    chosen = null
    delay = 0
    pieces = []
    live = null
    server = createServerText({ now: () => seconds, delay: () => delay, chosenPerson: () => chosen, onText: piece => pieces.push(piece), onLive: text => { live = text } })
})
afterEach(() => vi.useRealTimers())

describe('text that is sent completely every time', () => {
    it('hands over a sentence once, as soon as the next one begins', () => {
        server.read([line('A', ' Guten Morgen zus')])
        server.read([line('A', ' Guten Morgen zusammen.')])
        expect(said()).toEqual([])
        expect(live).toEqual({ speaker: 'A', text: 'Guten Morgen zusammen.' })
        server.read([line('A', ' Guten Morgen zusammen. Wir')])
        server.read([line('A', ' Guten Morgen zusammen. Wir beginnen')])
        expect(said()).toEqual(['A: Guten Morgen zusammen.'])
        expect(live).toEqual({ speaker: 'A', text: 'Wir beginnen' })
    })

    it('hands over the last words after three seconds, however often the server repeats itself', () => {
        for (let i = 0; i < 29; i++) {
            server.read(i % 2 ? [line('A', ' Bis Freitag')] : [line('A', ' Bis Freitag'), silence])
            pass(0.1)
        }
        expect(said()).toEqual([])
        pass(0.2)
        expect(said()).toEqual(['A: Bis Freitag'])
        expect(live).toEqual({ speaker: null, text: '' })
        server.read([line('A', ' Bis Freitag'), silence])
        pass(10)
        expect(said()).toEqual(['A: Bis Freitag'])
    })

    it('goes on after words that are written already', () => {
        server.read([line('A', ' Bis Freitag')])
        pass(4)
        server.read([line('A', ' Bis Freitag. Danach')])
        server.read([line('A', ' Bis Freitag. Danach das Budget.')])
        pass(4)
        expect(said()).toEqual(['A: Bis Freitag', 'A: .', 'A: Danach das Budget.'])
    })

    it('loses nothing when only a part of a word was written', () => {
        server.read([line('A', ' Bis Fre')])
        pass(4)
        server.read([line('A', ' Bis Freitag.')])
        pass(4)
        expect(said()).toEqual(['A: Bis Fre', 'A: itag.'])
    })

    it('does not wait for the end of a sentence forever', () => {
        const words = Array.from({ length: 70 }, (_, i) => `w${i}`)
        for (let i = 1; i <= 70; i++) {
            server.read([line('A', words.slice(0, i).join(' '))])
            pass(0.4)
        }
        expect(pieces).toHaveLength(1)
        expect(pieces[0].text.split(' ')).toHaveLength(60)
        server.finish()
        expect(pieces.map(({ text }) => text).join(' ')).toBe(words.join(' '))
    })

    it('does not tear a word apart if the server is slow', () => {
        delay = 4
        server.read([line('A', ' Bis Donnerstagn')])
        pass(4)
        expect(said()).toEqual([])
        server.read([line('A', ' Bis Donnerstagnachmittag')])
        pass(7)
        expect(said()).toEqual(['A: Bis Donnerstagnachmittag'])
    })

    it('finds its place if hardly anything is left of what is written, and new text came with it', () => {
        server.read([line('A', ' Guten Morgen. Wir beginnen. Zuerst')])
        server.read([line('A', ' Wir beginnen. Zuerst das Budget für das nächste Jahr. Dann')])
        server.read([line('A', ' Zuerst das Budget für das nächste Jahr. Dann die Räume. Gut')])
        // Everything is gone, also what is written
        server.read([line('A', ' Nach der Pause')])
        pass(4)
        expect(said()).toEqual(['A: Guten Morgen.', 'A: Wir beginnen.', 'A: Zuerst das Budget für das nächste Jahr.', 'A: Dann die Räume.', 'A: Nach der Pause'])
    })

    it('does not begin again if the first and the last word are the same', () => {
        server.read([line('A', ' Gut. Wir beginnen mit dem Büdget. Gut. Dann')])
        server.read([line('A', ' Gut. Wir beginnen mit dem Budget. Gut. Dann')]) // corrected
        server.read([line('A', ' Gut. Wir beginnen mit dem Budget. Gut. Dann reden wir. So')])
        expect(said()).toEqual(['A: Gut.', 'A: Wir beginnen mit dem Büdget.', 'A: Gut.', 'A: Dann reden wir.'])
    })

    it('finds its place if the server drops the oldest text', () => {
        // 0.2.20 to 0.2.22 only keep the last five minutes
        const sentences = Array.from({ length: 60 }, (_, i) => ` Das ist der ${i}. Satz in diesem Gespräch.`)
        for (let i = 1; i <= 60; i++) {
            server.read([line('A', sentences.slice(Math.max(0, i - 20), i).join(''))])
            pass(5)
        }
        expect(pieces.map(({ text }) => text).join(' ')).toBe(sentences.map(text => text.trim()).join(' '))
        // Five minutes of silence, everything is gone
        server.read([])
        server.read([line('A', ' Weiter geht es.')])
        pass(5)
        expect(said().at(-1)).toBe('A: Weiter geht es.')
        expect(pieces).toHaveLength(61)
    })

    it('does not write everything again if the server corrects something old', () => {
        server.read([line('A', ' Guten Morgen zusammen. Wir beginnen mit dem Budget. Dann kommt die Schulung.')])
        pass(5)
        const count = pieces.length
        server.read([line('A', ' Guten Morgen, zusammen. Wir beginnen mit dem Budget! Dann kommt die Schulung. Gut.')])
        pass(5)
        expect(pieces.slice(count).map(({ text }) => text).join(' ')).toMatch(/^(\. )?Gut\.$/)
    })

    it('knows the full stops of other scripts', () => {
        server.read([line('A', '今日は予算から始めます。次に')])
        expect(said()).toEqual(['A: 今日は予算から始めます。'])
    })

    it('starts over with a new connection', () => {
        server.read([line('A', ' Erster Teil')])
        server.restart()
        server.read([line('A', ' Zweiter Teil')])
        pass(4)
        expect(said()).toEqual(['A: Erster Teil', 'A: Zweiter Teil'])
    })

    it('forgets everything for a new recording', () => {
        server.read([line('A', ' Alter Text')])
        server.clear()
        pass(4)
        expect(said()).toEqual([])
        expect(live).toEqual({ speaker: null, text: '' })
    })
})

describe('who spoke', () => {
    it('is only taken over when it is certain', () => {
        server.read([line('A', ' Wer macht das? Ich mache')])
        expect(said()).toEqual(['A: Wer macht das?'])
        server.read([line('A', ' Wer macht das?'), line('B', ' Ich mache das.')])
        expect(live).toEqual({ speaker: 'B', text: 'Ich mache das.' })
        server.read([line('A', ' Wer macht das?'), line('B', ' Ich mache das.'), line('A', ' Danke')])
        expect(said()).toEqual(['A: Wer macht das?', 'B: Ich mache das.'])
    })

    it('waits for a speaker, also through a long pause', () => {
        server.read([line('A', ' Bis wann?'), line(null, ' Bis')])
        expect(said()).toEqual([])
        server.read([line('A', ' Bis wann?'), line(null, ' Bis Freitag')])
        pass(4)
        expect(said()).toEqual(['A: Bis wann?'])
        expect(live).toEqual({ speaker: null, text: 'Bis Freitag' })
        pass(20)
        expect(said()).toEqual(['A: Bis wann?'])
        server.read([line('A', ' Bis wann?'), line('B', ' Bis Freitag'), silence, line('A', ' Gut,')])
        expect(said()).toEqual(['A: Bis wann?', 'B: Bis Freitag'])
    })

    it('takes the person before if the server never says', () => {
        server.read([line('B', ' Bis Freitag.'), line(null, ' Gern.')])
        server.finish()
        expect(said()).toEqual(['B: Bis Freitag.', 'B: Gern.'])
        server.restart()
        const endless = Array.from({ length: 13 }, () => ' Das ist ein ganzer Satz.').join('')
        server.read([line(null, endless)])
        expect(pieces.slice(2).map(({ speaker }) => speaker)).toEqual(Array(12).fill('B'))
    })

    it('has a name even if nobody is known at all', () => {
        server.read([line(null, ' Hallo')])
        server.finish()
        expect(said()).toEqual(['A: Hallo'])
    })

    it('stays as written if the server changes its mind later', () => {
        server.read([line('A', ' Wer macht das? Ich mache das. Gut.')])
        server.read([line('A', ' Wer macht das?'), line('B', ' Ich mache das. Gut. Also')])
        server.finish()
        expect(said()).toEqual(['A: Wer macht das?', 'A: Ich mache das.', 'B: Gut.', 'B: Also'])
    })

    it('is cut where the speaker changes in the middle of a sentence', () => {
        server.read([line('A', ' Ich glaube wir'), line('B', ' Nein! Doch')])
        server.finish()
        expect(said()).toEqual(['A: Ich glaube wir', 'B: Nein!', 'B: Doch'])
    })

    it('does not depend on how the server cuts the text', () => {
        server.read([line('A', ' Es sind 3.5 Prozent. Und')])
        server.read([line('A', ' Es sind 3.'), line('B', '5 Prozent. Und mehr')])
        server.finish()
        expect(said()).toEqual(['A: Es sind 3.5 Prozent.', 'B: Und mehr'])
    })
})

it('asks who was chosen when the words were spoken, not when they arrive', () => {
    const asked = []
    server = createServerText({ now: () => seconds, chosenPerson: at => { asked.push(+at.toFixed(1)); return at < 9.5 ? 'A' : 'B' }, onText: piece => pieces.push(piece), onLive() {} })
    server.read([line('C', ' Das war es. Und jetzt ich')])
    server.finish()
    expect(asked).toEqual([7.6, 8, 8.4, 8.8, 9.2, 9.6])
    // Somebody chose B two words after the sentence had begun
    expect(said()).toEqual(['A: Das war es.', 'B: Und jetzt', 'B: ich'])
})

describe('a person chosen by the user', () => {
    it('wins for everything said from then on', () => {
        server.read([line('A', ' Das ist gut. Ich bin da')])
        chosen = 'C'
        server.read([line('A', ' Das ist gut. Ich bin dafür. Wir'), line(null, ' auch.')])
        pass(4)
        expect(said()).toEqual(['A: Das ist gut.', 'A: Ich bin dafür.', 'C: Wir auch.'])
        chosen = null
        server.read([line('A', ' Das ist gut. Ich bin dafür. Wir auch. Danke')])
        server.finish()
        expect(said().at(-1)).toBe('A: Danke')
    })
})

describe('times', () => {
    it('come from the moment at which the words appeared', () => {
        server.read([line('A', ' eins zwei')])
        seconds = 11
        server.read([line('A', ' eins zwei drei.')])
        seconds = 20
        server.read([line('A', ' eins zwei drei.'), silence, line('A', ' vier')])
        server.finish()
        expect(pieces.map(({ text, start, end }) => [text, +start.toFixed(1), +end.toFixed(1)])).toEqual([
            ['eins zwei drei.', 9.2, 11],
            ['vier', 19.6, 20],
        ])
    })

    it('never run backwards', () => {
        server.read([line('A', ' eins zwei. Drei')])
        seconds = 8
        server.read([line('A', ' eins zwei. Drei vier.')])
        server.finish()
        expect(pieces.at(-1).start).toBeGreaterThanOrEqual(pieces[0].end)
        expect(pieces.at(-1).end).toBeGreaterThanOrEqual(pieces.at(-1).start)
    })
})

it('shows words that are not confirmed yet, but does not write them', () => {
    server.preview('und dann')
    expect(live).toEqual({ speaker: null, text: 'und dann' })
    server.read([line('A', ' Erst das')])
    server.preview('und dann')
    expect(live).toEqual({ speaker: 'A', text: 'Erst das und dann' })
    pass(4)
    expect(said()).toEqual(['A: Erst das'])
    server.preview('')
    expect(live).toEqual({ speaker: null, text: '' })
})

describe('the server notices a word too early or too late that somebody else speaks', () => {
    /** Word by word, as they arrive */
    const hear = (...lines) => {
        for (let i = 0; i < lines.length; i++) {
            const before = lines.slice(0, i)
            if (lines[i] === silence) { server.read([...before, silence]); continue }
            const words = lines[i].text.trim().split(' ')
            words.forEach((_, n) => server.read([...before, line(lines[i].speaker, ` ${words.slice(0, n + 1).join(' ')}`)]))
        }
        pass(4)
    }

    it('nobody else says the last word of a sentence', () => {
        hear(line('B', 'Der Umzug ist am 2.'), line('C', 'Februar. Einverstanden. Das passt.'))
        expect(said()).toEqual(['B: Der Umzug ist am 2.', 'B: Februar.', 'C: Einverstanden.', 'C: Das passt.'])
    })

    it('… or the first one', () => {
        hear(line('A', 'Das ist gut. Dann'), line('B', 'machen wir es später.'))
        expect(said()).toEqual(['A: Das ist gut.', 'B: Dann', 'B: machen wir es später.'])
    })

    it('a short answer in between stays with whoever gave it, also without a full stop', () => {
        hear(line('A', 'Ist das fertig?'), line('B', 'Ja'), line('A', 'dann gehen wir weiter.'))
        expect(said()).toEqual(['A: Ist das fertig?', 'B: Ja', 'A: dann gehen wir weiter.'])
        server.clear()
        pieces = []
        hear(line('A', 'Der Umzug ist am'), line('B', 'Montag!'), line('A', 'Genau.'))
        expect(said()).toEqual(['A: Der Umzug ist am', 'B: Montag!', 'A: Genau.'])
    })

    it('more than two words are no mistake, and neither is a word after a pause', () => {
        hear(line('A', 'Schickst du bitte'), line('B', 'die Adresse gleich? Ja. Gern.'))
        expect(said()).toEqual(['A: Schickst du bitte', 'B: die Adresse gleich?', 'B: Ja.', 'B: Gern.'])
        server.clear()
        pieces = []
        hear(line('A', 'Und dann noch'), silence, line('B', 'Danke. Bis morgen.'))
        expect(said()).toEqual(['A: Und dann noch', 'B: Danke.', 'B: Bis morgen.'])
    })

    it('an answer some seconds later is no mistake either, although the server has heard no question mark', () => {
        server.read([line('A', ' Passt das für alle so')])
        pass(6)
        server.read([line('A', ' Passt das für alle so'), line('B', ' Niemals. Dann')])
        server.read([line('A', ' Passt das für alle so'), line('B', ' Niemals. Dann gehen wir weiter.')])
        pass(4)
        expect(said()).toEqual(['A: Passt das für alle so', 'B: Niemals.', 'B: Dann gehen wir weiter.'])
    })

    it('whoever has chosen a person knows better', () => {
        server.read([line('A', ' Der Umzug ist am 2.')])
        chosen = 'C'
        server.read([line('A', ' Der Umzug ist am 2.'), line('A', ' Februar. Das')])
        server.read([line('A', ' Der Umzug ist am 2.'), line('A', ' Februar. Das passt.')])
        pass(4)
        expect(said()).toEqual(['A: Der Umzug ist am 2.', 'C: Februar.', 'C: Das passt.'])
    })
})
