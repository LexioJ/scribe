import { describe, expect, it } from 'vitest'
import { decode, isNumbered, readSubtitles, titleOf } from '../../src/utils/subtitles.js'
import { buzz } from './buzz.js'

const bytes = text => new TextEncoder().encode(text)
const read = (text, options) => readSubtitles(bytes(text), options)
const said = ({ segments }) => segments.map(({ speaker, text }) => [speaker, text])
const cue = (n, text) => `${n}\n00:00:0${n},000 --> 00:00:0${n},900\n${text}\n\n`

const TALK = [
    { start: 500, end: 3000, speaker: 'Speaker 0', text: 'Guten Morgen, wir reden über den Zaun.' },
    { start: 3200, end: 5000, speaker: 'Speaker 1', text: 'Achtung: Der kostet 2.980 Euro.' },
    { start: 5200, end: 6000, speaker: 'Speaker 0', text: 'Um 14:00 Uhr?' },
]
const PEOPLE = TALK.map(one => ({ ...one, speaker: { 'Speaker 0': 'Anna Berger', 'Speaker 1': 'Mag. Jonas Wolf' }[one.speaker] }))
const texts = TALK.map(({ text }) => text)

describe('files of Buzz', () => {
    it.each(['srt', 'vtt'])('says who speaks, with the numbers Buzz gives (%s)', (format) => {
        const result = read(buzz(TALK, format))
        expect(result.names).toEqual(['Speaker 0', 'Speaker 1'])
        expect(said(result)).toEqual(TALK.map(({ speaker, text }) => [speaker, text]))
        expect(result.segments[1]).toMatchObject({ startTime: 3.2, endTime: 5 })
        expect(result.hasTimes).toBe(true)
    })
    it.each(['srt', 'vtt'])('says who speaks, with the names somebody has given there (%s)', (format) => {
        expect(said(read(buzz(PEOPLE, format)))).toEqual(PEOPLE.map(({ speaker, text }) => [speaker, text]))
    })
    it('names nobody if Buzz has not told the voices apart, whatever stands in front of a colon', () => {
        const result = read(buzz(TALK.map(one => ({ ...one, speaker: '' })), 'srt'))
        expect(result.names).toEqual([])
        expect(said(result)).toEqual(texts.map(text => [null, text]))
    })
    it('takes two people who have spoken once each', () => {
        expect(read(buzz(PEOPLE.slice(0, 2), 'srt')).names).toEqual(['Anna Berger', 'Mag. Jonas Wolf'])
    })
    it('reads a line for each word', () => {
        const words = texts[0].split(' ').map((text, i) => ({ start: i * 300, end: i * 300 + 250, text }))
        const { segments } = read(buzz(words, 'srt'))
        expect(segments.map(({ text }) => text).join(' ')).toBe(texts[0])
        // One letter each in languages without spaces
        expect(said(read(buzz([...'今天天气很好'].map((text, i) => ({ start: i * 200, end: i * 200 + 200, text })), 'srt')))).toEqual([[null, '今天天气很好']])
    })
    it('takes a text without times as paragraphs, and only where a text is expected', () => {
        const text = buzz([...TALK, { start: 9000, end: 9900, speaker: 'Speaker 1', text: 'Danke.' }], 'txt')
        expect(read(text, { isPlainText: true })).toEqual({
            names: [], guessed: [], hasTimes: false, segments: ['Speaker 0: ' + texts[0], 'Speaker 1: ' + texts[1], 'Speaker 0: ' + texts[2], 'Speaker 1: Danke.'].map(text => ({ speaker: null, text, startTime: 0, endTime: 0 })),
        })
        expect(() => read(text)).toThrow('unknown')
    })
    it('knows a file whose lines all stand at the beginning: some services give Buzz no times', () => {
        const result = read(buzz([{ start: 0, end: 0, text: 'Guten Morgen. Wir reden über den Zaun.' }], 'srt'))
        expect(result).toEqual({ names: [], guessed: [], hasTimes: false, segments: [{ speaker: null, text: 'Guten Morgen. Wir reden über den Zaun.', startTime: 0, endTime: 0 }] })
    })
    it.each(['srt', 'vtt'])('says that nothing stands in it, not even with empty lines (%s)', (format) => {
        expect(() => read(buzz([], format))).toThrow('empty')
        expect(() => read(buzz([{ start: 0, end: 900, text: ' ' }, { start: 1000, end: 1900, text: '' }], format))).toThrow('empty')
        expect(said(read(buzz([{ start: 0, end: 900, text: '' }, TALK[1], { start: 6000, end: 6100, text: '' }], format)))).toEqual([['Speaker 1', TALK[1].text]])
    })
    it.each(['srt', 'vtt'])('keeps line breaks somebody has made in Buzz, also empty lines (%s)', (format) => {
        expect(said(read(buzz([{ start: 0, end: 900, text: 'Eins.\n\nZwei.\nDrei.' }, { start: 1000, end: 1900, text: 'Vier.' }], format)))).toEqual([[null, 'Eins. Zwei. Drei.'], [null, 'Vier.']])
    })
    it('counts on after 99 hours', () => {
        expect(read(buzz([{ start: 500, end: 900, text: 'Eins.' }, { start: 360_000_000, end: 360_001_000, text: 'Zwei.' }], 'srt')).segments[1]).toMatchObject({ startTime: 360_000 })
    })
    it.each([
        ['Sitzung (transcribed on 31-Dec-2026 09-15-02).srt', 'Sitzung'], ['Sitzung (translated on 03-Jän-2026 09-15-02).vtt', 'Sitzung'],
        ['Sitzung (Teil 2).srt', 'Sitzung (Teil 2)'], ['v1.2 Probe.srt', 'v1.2 Probe'],
    ])('leaves out what Buzz adds to the name: %s', (name, title) => expect(titleOf(name)).toBe(title))
})

describe('files of other programs', () => {
    it.each([
        ['Teams', 'WEBVTT\n\n0f2c/1-0\n00:00:01.000 --> 00:00:02.000\n<v Anna Berger>Ja &amp; nein.</v>\n\n0f2c/1-1\n00:00:02.000 --> 00:00:03.000\n<v Ben>Gut.</v>\n', [['Anna Berger', 'Ja & nein.'], ['Ben', 'Gut.']]],
        ['several voices in one', 'WEBVTT\n\n00:01.000 --> 00:03.000\n<v.laut Anna>Ja.</v> <v Ben>Nein.</v>\n', [['Anna', 'Ja.'], ['Ben', 'Nein.']]],
        ['Webex', 'WEBVTT\n\n1 "Anna Berger (sie/ihr)" (1001)\n00:00:01.000 --> 00:00:02.000\nJa.\n\n2 "Ben" (1002)\n00:00:02.000 --> 00:00:03.000\nGut.\n', [['Anna Berger (sie/ihr)', 'Ja.'], ['Ben', 'Gut.']]],
        ['WhisperX', cue(1, '[SPEAKER_00]: Ja.') + cue(2, '[SPEAKER_01]: Gut.') + cue(3, '[Musik]'), [['SPEAKER_00', 'Ja.'], ['SPEAKER_01', 'Gut.'], ['SPEAKER_01', '[Musik]']]],
        ['whisper.cpp', cue(1, '(speaker 0) Ja.') + cue(2, '(speaker ?) Gut.'), [['speaker 0', 'Ja.'], ['speaker ?', 'Gut.']]],
        ['noScribe', 'WEBVTT\n\nNOTE\nTranskribiert mit noScribe\n\nNOTE media: /a.wav\n\n00:01.000 --> 00:02.000\n<v S00>Ja.\n', [['S00', 'Ja.']]],
        ['a word that comes once is no name', cue(1, 'Anna: Ja.') + cue(2, 'Achtung: Stufe.') + cue(3, 'Anna: Gut.') + cue(4, 'Und weiter.'), [['Anna', 'Ja.'], ['Anna', 'Achtung: Stufe.'], ['Anna', 'Gut.'], ['Anna', 'Und weiter.']]],
    ])('%s', (name, text, expected) => expect(said(read(text))).toEqual(expected))

    it('writes the rolling lines of YouTube once, also after a pause, and keeps what somebody says twice', () => {
        const youtube = `WEBVTT\nKind: captions\n\n${[['Guten', 'Morgen'], ['wir', 'reden']].map(([a, b], i, all) => `00:0${i * 3}.000 --> 00:0${i * 3 + 1}.000 align:start\n${i ? all[i - 1].join(' ') : ' '}\n${a}<00:00:00.500><c> ${b}</c>\n\n00:0${i * 3 + 1}.000 --> 00:0${i * 3 + 1}.010 align:start\n${a} ${b}\n \n\n`).join('')}`
        expect(said(read(youtube))).toEqual([[null, 'Guten Morgen'], [null, 'wir reden']])
        expect(said(read([1, 2, 3, 4, 5, 6].map(n => cue(n, n < 3 ? 'Ja.' : `Satz ${n}.`)).join('')))).toHaveLength(6)
    })
    it('keeps everything somebody really says several times', () => {
        const all = texts => said(read(texts.map((text, i) => cue(i + 1, text)).join(''))).map(([, text]) => text)
        expect(all(['Ja.', 'Ja.', 'Ja.', 'Gut.'])).toEqual(['Ja.', 'Ja.', 'Ja.', 'Gut.'])
        // Once with something new below it is still no rolling line
        expect(all(['Ja.', 'Ja.', 'Ja.', 'Ja.', 'Ja.', 'Ja.\nGut.'])).toEqual(['Ja.', 'Ja.', 'Ja.', 'Ja.', 'Ja.', 'Ja. Gut.'])
    })
    it('begins a new section where somebody else speaks', () => {
        expect(read(cue(1, '>> Ja.') + cue(2, '&gt;&gt; Nein.')).segments).toMatchObject([{ text: 'Ja.', startsSection: true }, { text: 'Nein.', startsSection: true }])
    })
    it('takes away the hour at which films begin', () => {
        expect(read('1\n01:00:02,000 --> 01:00:03,000\nJa.\n').segments).toMatchObject([{ startTime: 2, endTime: 3 }])
    })
})

describe('files nobody should trust', () => {
    it('makes plain text of everything', () => {
        const text = 'WEBVTT\n\n00:01.000 --> 00:02.000\n<v Ben>Hallo <img src=x onerror=alert(1)><script>x</script>&lt;b&gt; {\\an8}&#x1F600;&#0;&bad;\u202E</v>\n'
        expect(said(read(text))).toEqual([['Ben', 'Hallo x<b> 😀&bad;']])
    })
    it('reads blank lines within a text, missing ones between two, and an end before the beginning', () => {
        expect(said(read('1\n00:00:01,000 --> 00:00:00,500\nEins.\n\nZwei.\n2\n00:00:03,000 --> 00:00:04,000\nDrei.'))).toEqual([[null, 'Eins. Zwei.'], [null, 'Drei.']])
        expect(read('1\n00:00:01,000 --> 00:00:00,500\nEins.').segments[0]).toMatchObject({ startTime: 1, endTime: 1 })
    })
    it('sorts what overlaps', () => {
        expect(said(read('00:00:05,000 --> 00:00:06,000\nB\n\n00:00:01,000 --> 00:00:09,000\nA\n'))).toEqual([[null, 'A'], [null, 'B']])
    })
    it('knows old encodings', () => {
        const wide = big => new Uint8Array([...'Größe €'].flatMap(c => { const n = c.charCodeAt(0); return big ? [n >> 8, n & 255] : [n & 255, n >> 8] }))
        expect(decode(new Uint8Array([0x47, 0x72, 0xF6, 0xDF, 0x65, 0x20, 0x80]))).toBe('Größe €')
        expect([decode(wide(false)), decode(wide(true)), decode(bytes('\uFEFFGröße'))]).toEqual(['Größe €', 'Größe €', 'Größe'])
    })
    it('keeps the letters of a file with a damaged byte', () => {
        const text = bytes(cue(1, 'Größe für alle, schöne Grüße.'))
        expect(said(readSubtitles(new Uint8Array([...text, 0xC3])))[0][1]).toContain('Größe für alle, schöne Grüße.')
        expect(decode(new Uint8Array([0x47, 0x72, 0xF6, 0xDF, 0x65]))).toBe('Größe')
    })
    it.each([
        ['a letter and spaces', () => read(cue(1, `a${' '.repeat(300_000)}`))], ['a letter, spaces and a colon', () => read(cue(1, `a${' '.repeat(300_000)}: b`))],
        ['spaces in a text', () => read(`a${' '.repeat(300_000)}b`, { isPlainText: true })], ['line ends in a text', () => read(`a${'\n'.repeat(300_000)}b`, { isPlainText: true })],
        ['signs in a text', () => read(`${'<'.repeat(100_000)}${'&#'.repeat(100_000)}${'{\\'.repeat(100_000)} b`, { isPlainText: true })],
    ])('does not stop the page: %s', (name, readIt) => {
        const start = performance.now()
        readIt()
        // 0.2 s, and more than 80 s with the fault. Generous, because a busy computer has let a release fail before
        expect(performance.now() - start).toBeLessThan(15_000)
    }, 30_000)
    it.each([
        ['another kind of text', bytes('{"a": 1}'), {}, 'unknown'], ['a picture named .txt', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2]), { isPlainText: true }, 'unknown'],
        ['nothing', new Uint8Array(), { isPlainText: true }, 'empty'], ['times without words', bytes(cue(1, ' ')), {}, 'empty'], ['too much', new Uint8Array(5_000_001), {}, 'large'],
    ])('refuses %s', (name, content, options, reason) => expect(() => readSubtitles(content, options)).toThrow(reason))
    it('is quick with 20,000 lines, and with one that never ends', () => {
        const many = Array.from({ length: 20000 }, (_, i) => `${i}\n${String(Math.floor(i / 1800)).padStart(2, '0')}:${String(Math.floor(i / 30) % 60).padStart(2, '0')}:${String(i * 2 % 60).padStart(2, '0')},000 --> 99:00:00,000\nAnna: Satz ${i}.\n`).join('\n')
        const start = performance.now()
        expect(read(many).segments).toHaveLength(20000)
        read(cue(1, `${'a '.repeat(400_000)}<${'<v '.repeat(100_000)}${'('.repeat(100_000)}`))
        expect(performance.now() - start).toBeLessThan(15_000)
    }, 30_000)
})

it('knows numbers of voices from names', () => {
    expect(['Speaker 0', 'SPEAKER_01', 'speaker ?', 'S02', 'Sprecherin 3', 'Person 4'].every(isNumbered)).toBe(true)
    expect(['Anna', 'Speaker', 'S. Huber', 'Person', 'Speaker 0815 Berger'].some(isNumbered)).toBe(false)
})

describe('words that only look like names', () => {
    const text = cue(1, 'Achtung: Stufe.') + cue(2, 'Und weiter.') + cue(3, 'Achtung: Tür.') + cue(4, 'Gut.') + cue(5, 'Ende.')
    it('are told apart from those a program has marked, so people can say which is none', () => {
        expect(read(text)).toMatchObject({ names: ['Achtung'], guessed: ['Achtung'] })
        expect(read(buzz(PEOPLE, 'srt')).guessed).toEqual(['Anna Berger', 'Mag. Jonas Wolf'])
        // Nobody has to check a number, or what stands in a field of its own
        expect(read(buzz(TALK, 'srt')).guessed).toEqual([])
        expect(read('WEBVTT\n\n00:01.000 --> 00:02.000\n<v Anna>Ja.\n').guessed).toEqual([])
    })
    it('stay in the text then, and are still there to be chosen again', () => {
        const result = read(text, { noNames: ['Achtung'] })
        expect(result).toMatchObject({ names: [], guessed: ['Achtung'] })
        expect(said(result).map(([speaker, words]) => [speaker, words])).toEqual([[null, 'Achtung: Stufe.'], [null, 'Und weiter.'], [null, 'Achtung: Tür.'], [null, 'Gut.'], [null, 'Ende.']])
        const talk = cue(1, 'Anna: Ja.') + cue(2, 'Punkt: Zaun.') + cue(3, 'Ben: Nein.') + cue(4, 'Punkt: Tor.')
        expect(said(read(talk, { noNames: ['Punkt'] }))).toEqual([['Anna', 'Ja.'], ['Anna', 'Punkt: Zaun.'], ['Ben', 'Nein.'], ['Ben', 'Punkt: Tor.']])
    })
})
