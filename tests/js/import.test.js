import { describe, it, expect, vi, beforeEach } from 'vitest'

const axios = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))

import { readMoment, toSections, transcriptHeader, useImport } from '../../src/composables/useImport.js'
import { readSubtitles } from '../../src/utils/subtitles.js'
import { buzz, wordByWord } from './buzz.js'

const base = '/apps/scribe/api/recordings'
let files
const run = (options) => useImport(files).importRecording({
    hasHeadings: true, language: 'de', onProgress: vi.fn(), signal: new AbortController().signal, ...options,
})

beforeEach(() => {
    Object.values(axios).forEach(mock => mock.mockReset().mockResolvedValue({ data: { id: 5 } }))
    files = { create: vi.fn(async () => ({ fileId: 9, path: 'Scribe/x.md' })), remove: vi.fn(async () => {}), linkSound: vi.fn(async () => {}) }
})

describe('when a recording was made', () => {
    const changed = new Date(2026, 5, 1, 18, 0)
    const read = name => readMoment({ name, lastModified: changed.getTime() })

    it.each(['Video call_20260113_1415.webm', 'Aufnahme 2026-01-13 um 14.15.30.m4a', '2026-01-13T14:15.mp3', '20260113-141530.wav'])('takes date and time from "%s"', (name) => {
        expect(read(name)).toBe(new Date(2026, 0, 13, 14, 15).toLocaleString())
    })
    it('knows the time zone of Zoom', () => {
        expect(read('GMT20260113-131500_Recording.mp4')).toBe(new Date(Date.UTC(2026, 0, 13, 13, 15)).toLocaleString())
    })
    it('never invents a time', () => {
        expect(read('Sitzung 2026-01-13.mp3')).toBe(new Date(2026, 0, 13).toLocaleDateString())
        for (const name of ['Ton.mp3', 'Akte 20261399_1415.mp3', 'Nr 120260113_1415.mp3']) expect(read(name)).toBe(changed.toLocaleDateString())
    })
})

describe('recordings made elsewhere', () => {
    it('sends a file from this device in pieces', async () => {
        const source = new File([new Uint8Array(8_000_000)], 'Call_mit Anna.mp4', { lastModified: 0 })
        const onProgress = vi.fn()
        await run({ source, onProgress })
        expect(axios.put.mock.calls.map(([url, part]) => [url, part.size])).toEqual([
            [`${base}/5/chunks/0`, 3_500_000], [`${base}/5/chunks/1`, 3_500_000], [`${base}/5/chunks/2`, 1_000_000],
        ])
        expect(onProgress).toHaveBeenLastCalledWith(100)
        expect(axios.post).toHaveBeenLastCalledWith(`${base}/5/finish`, expect.objectContaining({ fileId: 9, chunks: 3, source: 'Call_mit Anna.mp4' }), expect.anything())
        expect(files.create.mock.calls[0][0]).toBe('Call_mit Anna')
        expect(files.create.mock.calls[0][1]).toContain('# Call\\_mit Anna\n\n*Scribe - ')
    })

    it('lets the server copy a file that is already there', async () => {
        await run({ source: { fileId: 77, name: 'Ton.mp3', lastModified: 0 } })
        expect(axios.put).not.toHaveBeenCalled()
        expect(axios.post.mock.calls[1].slice(0, 2)).toEqual([`${base}/5/copy`, { fileId: 77 }])
    })

    it('leaves nothing behind after a problem', async () => {
        axios.post.mockImplementation(async (url) => {
            if (url.endsWith('/finish')) throw new Error('500')
            return { data: { id: 5 } }
        })
        await expect(run({ source: { fileId: 77, name: 'Ton.mp3', lastModified: 0 } })).rejects.toThrow('500')
        expect(axios.delete).toHaveBeenCalledWith(`${base}/5`)
        expect(files.remove).toHaveBeenCalledOnce()
    })

    it('writes a header the server recognizes', () => {
        expect(transcriptHeader('A', new Date())).toMatch(/^# A\n\n\*Scribe - .+\*\n\n---\n\n$/)
    })
})

describe('transcripts of other programs', () => {
    const importText = (text, options = {}) => useImport(files).importText({ source: { name: 'Sitzung (transcribed on 31-Dec-2026 09-15-02).srt', lastModified: new Date(2026, 11, 31).getTime() }, subtitles: readSubtitles(new TextEncoder().encode(text), { isPlainText: true }), hasHeadings: true, onProgress: vi.fn(), ...options })
    const body = () => files.create.mock.calls[0][1].split('\n---\n\n')[1]
    const talk = [
        { start: 0, end: 2000, speaker: 'Speaker 1', text: 'Guten Morgen.' }, { start: 2100, end: 4000, speaker: 'Speaker 1', text: 'Es geht um den *Zaun*.' },
        { start: 4100, end: 6000, speaker: 'Speaker 0', text: 'Der Connect X kostet 20 Euro.' }, { start: 20000, end: 21000, speaker: 'Speaker 0', text: 'Mehr weiß ich nicht.' },
    ]

    it('writes sections with names and times, as after a recording', async () => {
        await importText(buzz(talk, 'srt'), { correct: text => text.replace('Connect X', 'ConnectX') })
        expect(files.create.mock.calls[0][0]).toBe('Sitzung')
        expect(files.create.mock.calls[0][1]).toBe(transcriptHeader('Sitzung', new Date(2026, 11, 31).toLocaleDateString()) + body())
        // Numbers of voices get names that Scribe asks for
        expect(body()).toBe([
            '**Person 1** *(00:00:00 - 00:00:04)*', 'Guten Morgen. Es geht um den \\*Zaun\\*.', '**Person 2** *(00:00:04 - 00:00:06)*', 'Der ConnectX kostet 20 Euro.',
            '**Person 2** *(00:00:20 - 00:00:21)*', 'Mehr weiß ich nicht.'].join('\n\n'))
        expect(axios.post).not.toHaveBeenCalled()
    })
    it('keeps names, except those that are none', async () => {
        await importText(buzz(talk.map((one, i) => ({ ...one, speaker: i < 2 ? 'Anna Berger' : 'javascript: x' })), 'vtt').replaceAll('javascript: x: ', '<v javascript:x>'))
        expect(body()).toContain('**Anna Berger** *(')
        expect(body()).not.toContain('javascript')
    })
    it('cuts what a program has joined into one long piece', async () => {
        const text = Array.from({ length: 60 }, (_, i) => `Das ist der Satz Nummer ${i} in einer langen Rede.`).join(' ')
        await importText(buzz([{ start: 0, end: 300_000, speaker: 'Speaker 0', text }], 'srt'))
        const parts = body().split(/\*\*Person 1\*\* \*\((.+?)\)\*/).filter(part => part.trim())
        expect(parts.length / 2).toBeGreaterThan(2)
        expect(parts.filter((_, i) => i % 2).map(part => part.trim()).join(' ')).toBe(text)
    })
    it.each([true, false])('makes the same of a talk with a line for each word (headings: %s)', (hasHeadings) => {
        // Three minutes in one go, a long pause, short answers, numbers and short forms at the end of a sentence
        const texts = ['Guten Morgen, wir fangen am 3. März an.', 'Ja.', 'Das kostet z. B. 2.980,50 Euro, also rund 15% mehr!', 'Frau Dr. Huber fragt: Wer macht das?', 'Um 14:00 Uhr geht es weiter, und zwar im großen Saal.']
        let at = 0
        const talk = Array.from({ length: 150 }, (_, i) => {
            const text = texts[i % texts.length]
            at += i % 23 === 22 ? 8000 : 200
            const start = at
            at += text.length * 65
            return { start, end: at, text }
        })
        const [lines, words] = [talk, wordByWord(talk)].map(one => toSections(readSubtitles(new TextEncoder().encode(buzz(one, 'srt'))), hasHeadings))
        expect(words.map(({ text }) => text)).toEqual(lines.map(({ text }) => text))
        expect(lines.length).toBeGreaterThan(3)
        expect(lines.map(({ text }) => text).join(' ')).toBe(talk.map(({ text }) => text).join(' '))
        words.forEach((section, i) => {
            expect(Math.abs(section.startTime - lines[i].startTime)).toBeLessThan(0.1)
            expect(Math.abs(section.endTime - lines[i].endTime)).toBeLessThan(0.1)
        })
    })
    it('writes a text without names and times, if somebody wants that or there are none', async () => {
        await importText(buzz(talk, 'srt'), { hasHeadings: false })
        expect(body()).toBe('Guten Morgen. Es geht um den \\*Zaun\\*. Der Connect X kostet 20 Euro.\n\nMehr weiß ich nicht.')
        files.create.mockClear()
        await importText('Erster Absatz.\n\nZweiter.', { hasHeadings: false })
        expect(body()).toBe('Erster Absatz.\n\nZweiter.')
    })
    it('takes the day from the name of the recording, if only that has one', async () => {
        await importText(buzz(talk, 'srt'), { sound: { fileId: 77, name: 'Call_20260113_1415.webm' } })
        expect(files.create.mock.calls[0][1]).toContain(`*Scribe - ${new Date(2026, 0, 13, 14, 15).toLocaleString()}*`)
        expect(files.linkSound).toHaveBeenCalledWith(9, 77, 'import')
    })
    it('has the day of the recording, not of the text that was made of it later', async () => {
        files.createAudio = vi.fn(async () => ({ fileId: 12 }))
        await importText(buzz(talk, 'srt'), { sound: new File(['x'], 'Ton.mp3', { lastModified: new Date(2026, 11, 28, 18).getTime() }) })
        expect(files.create.mock.calls[0][1]).toContain(`*Scribe - ${new Date(2026, 11, 28).toLocaleDateString()}*`)
    })
    it('stores a recording from this device beside it', async () => {
        files.createAudio = vi.fn(async () => ({ fileId: 12 }))
        const sound = new File(['x'], 'Ton.MP3', { type: 'audio/mpeg' })
        await importText(buzz(talk, 'srt'), { sound })
        expect(files.createAudio).toHaveBeenCalledWith('Sitzung', sound, expect.any(Function), expect.objectContaining({ extension: 'mp3', type: 'audio/mpeg' }))
        expect(files.linkSound).toHaveBeenCalledWith(9, 12, 'import')
    })
    it('keeps the text if the recording could not be stored, and nothing if somebody has cancelled', async () => {
        files.createAudio = vi.fn(async () => { throw new Error('507') })
        const sound = new File(['x'], 'Ton.mp3')
        expect(await importText(buzz(talk, 'srt'), { sound })).toMatchObject({ fileId: 9, lacksSound: true })
        expect(files.remove).not.toHaveBeenCalled()
        await expect(importText(buzz(talk, 'srt'), { sound, signal: AbortSignal.abort() })).rejects.toThrow()
        expect(files.remove).toHaveBeenCalledOnce()
    })
})
