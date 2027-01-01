/**
 * Reads what other programs have written: SRT, WebVTT, and plain text without times.
 *
 * Subtitles have no field for who speaks, so every program has its own way. Known from their source or documentation:
 * - "<v Anna>": Teams, noScribe, whisper.cpp (VTT)          - "Anna: …" in front of a line: Buzz, Zoom, MacWhisper
 * - "[SPEAKER_00]: …": WhisperX, and "(speaker 0)": whisper.cpp (SRT)     - 1 "Anna" (1234) above the times: Webex
 * Only plain text comes out of here. Tags go before signs like "&lt;" are read, so nothing can become a tag afterwards.
 */

/** Twenty hours of subtitles have about 2 MB. The server reads transcripts up to this size, see TranscriptController. */
export const MAX_BYTES = 5_000_000
const MAX_CUES = 100_000
const MAX_NAME = 100

const TIME = String.raw`(?:(\d+):)?(\d{1,2}):(\d\d)[.,](\d{1,3})`
const TIMING = new RegExp(String.raw`^\s*${TIME}\s*-->\s*${TIME}(?:\s.*)?$`)
const toSeconds = ([hours = 0, minutes, seconds, fraction]) => Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(`0.${fraction}`)

/** SRT says nowhere how it is encoded: what is no UTF-8 is taken for Windows-1252 */
export function decode(bytes) {
    const read = (encoding, fatal = false) => new TextDecoder(encoding, { fatal }).decode(bytes)
    if (bytes[0] === 0xFF && bytes[1] === 0xFE) return read('utf-16le')
    if (bytes[0] === 0xFE && bytes[1] === 0xFF) return read('utf-16be')
    // Without a mark: every second byte of Western text is zero
    const start = bytes.subarray(0, 2000)
    const [even, odd] = [0, 1].map(rest => start.filter((byte, i) => i % 2 === rest && byte === 0).length)
    if (Math.abs(even - odd) > start.length / 5) return read(odd > even ? 'utf-16le' : 'utf-16be')
    try {
        return read('utf-8', true)
    } catch {
        // A single damaged byte, for example where a file was cut off, must not spoil every "ü" in it
        const text = read('utf-8')
        const count = pattern => text.match(pattern)?.length ?? 0
        return count(/\uFFFD/g) < count(/[^\0-\x7F\uFFFD]/g) ? text : read('windows-1252')
    }
}

const SIGNS = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: '\'', lrm: '', rlm: '' }
const readSign = (all, decimal, hex, name) => {
    const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : null
    if (code === null) return SIGNS[name.toLowerCase()] ?? all
    return code > 0 && code <= 0x10FFFF && (code < 0xD800 || code > 0xDFFF) ? String.fromCodePoint(code) : ''
}
const toPlain = (text) => text
    .replace(/<\/?[a-z][^<>]*>|<\d[\d:.]*>|\{\\[^{}]*\}/gi, '')
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,6}));/gi, readSign)
    .replace(/(?!\u200D)\p{Cf}/gu, '') // without a sign of its own, but what joins the parts of an emoji stays
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()

/** @returns {Array<{id: string, start: number, end: number, lines: string[]}>} as they stand in the file. `id`: the line above the times */
function readCues(content) {
    const lines = content.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
    const isVtt = lines[0].startsWith('WEBVTT')
    const cues = []
    let cue = null
    let isOpen = false
    // "NOTE" and the like up to the next blank line
    let isRemark = false
    for (const [i, line] of lines.entries()) {
        const match = line.match(TIMING)
        if (match) {
            const above = i > 0 && !TIMING.test(lines[i - 1]) ? lines[i - 1].trim() : ''
            // Without a blank line in between, its number was taken for the last line of the one before
            if (above && isOpen && /^\d+$/.test(above) && cue.lines.length > 1) cue.lines.pop()
            const start = toSeconds(match.slice(1, 5))
            cue = { id: above, start, end: Math.max(start, toSeconds(match.slice(5, 9))), lines: [] }
            cues.push(cue)
            isOpen = true
            isRemark = false
            if (cues.length > MAX_CUES) throw new SubtitleError('large')
        } else if (!line.trim()) {
            isOpen = isRemark = false
        } else if (isVtt && !isOpen && /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(line)) {
            isRemark = true
        } else if (isOpen || (cue && !isRemark && !TIMING.test(lines[i + 1] ?? ''))) {
            // Some programs write blank lines in the middle of a text, and nothing of it shall get lost
            cue.lines.push(line)
        }
    }
    return cues
}

/**
 * YouTube lets its lines roll: each one begins with the last line of the one before. That goes only if it is how the whole
 * file is made, because people do say "Ja." twice.
 */
function withoutRolling(cues) {
    const plain = cues.map(cue => ({ ...cue, lines: cue.lines.map(toPlain).filter(Boolean) }))
    const repeats = plain.map(({ lines }, i) => i > 0 && lines.length > 0 && lines[0] === plain[i - 1].lines.at(-1))
    const count = repeats.filter(Boolean).length
    // Rolling lines have something new below the old one, there in every second one. "Ja." said three times has not. In doubt all of it stays.
    const withNews = plain.filter(({ lines }, i) => repeats[i] && lines.length > 1).length
    if (count <= cues.length * 0.3 || withNews < count / 4) return cues
    return plain.map((cue, i) => repeats[i] ? { ...cue, lines: cue.lines.slice(1) } : cue)
}

/** "Speaker 0", "SPEAKER_01", "Sprecherin 2", "S03": a voice, and nobody's name */
const NUMBERED = /^(?:speakers?|sprecher(?:[:*]?in)?|person|voice|stimme|spk|s)[ _-]?(?:\d{1,3}|\?)$/i
const LABEL = /^\s*(\p{L}(?:[^:<>.!?\n]|(?<=\b\p{L}{1,5})\.(?=\s)|(?<=\w)[*:](?=in\b)){0,99}?)\s*:\s+(?=\S)/u
const VOICE = /^\s*(?:\[([^\]:]{1,30})\]\s*:?|\(([^):]{1,30})\)\s*:?)\s*/

/** The name in front of a line, or null. "[Musik]" is no voice, "[SPEAKER_00]" is. */
function readLabel(line) {
    const inBrackets = line.match(VOICE)
    if (inBrackets && NUMBERED.test((inBrackets[1] ?? inBrackets[2]).trim())) return { name: (inBrackets[1] ?? inBrackets[2]).trim(), length: inBrackets[0].length }
    const label = line.match(LABEL)
    const name = label ? toPlain(label[1]) : ''
    return name && name.length <= 60 && name.split(' ').length <= 6 ? { name, length: label[0].length } : null
}

/**
 * Which words in front of a colon are names. "Achtung: …" looks the same, but names come back, and where a program writes
 * them they stand in front of nearly every line. It stays a guess, so people can say which is none.
 */
function findNames(cues) {
    const counts = new Map()
    let labelled = 0
    for (const { lines } of cues) {
        const name = lines.length ? readLabel(lines[0])?.name : null
        if (!name) continue
        counts.set(name, (counts.get(name) ?? 0) + 1)
        labelled++
    }
    const isInFrontOfAll = labelled > cues.length * 0.9 && (cues.length > 1 || counts.size > 1)
    const areThere = labelled >= cues.length / 3 && [...counts.values()].some(count => count > 1)
    return new Set([...counts].filter(([name, count]) => NUMBERED.test(name) || isInFrontOfAll || (areThere && count > 1)).map(([name]) => name))
}

/** One cue may have several voices: "<v Anna>Ja.</v> <v Ben>Nein.</v>" */
function splitVoices({ id, lines }, names) {
    const webex = id.match(/^(?:\d+\s+)?"(.+)"\s+\(\d+\)$/)?.[1] ?? null
    return lines.join('\n').split(/(?=<v[\s.])/i).map((part) => {
        const voice = part.match(/^<v(?:\.[^\s>]*)?\s+([^>]*)>/i)
        let name = voice ? toPlain(voice[1]) : webex
        let text = voice ? part.slice(voice[0].length) : part
        const label = name ? null : readLabel(text)
        if (label && names.has(label.name)) {
            name = label.name
            text = text.slice(label.length)
        }
        // Somebody else speaks from here on, but nobody knows who
        const isOther = /^\s*(?:>>|&gt;&gt;)/.test(text)
        // A line for each person, with a dash in front
        text = toPlain(text.replace(/^\s*(?:>>|&gt;&gt;)\s*/, '').replace(/^\s*[-–]\s+/gm, ''))
        return { name: name || null, text, isOther }
    }).filter(({ text }) => text)
}

const CHINESE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u
/** With times for each word, Buzz writes one letter after the other in languages without spaces */
const belongsTogether = (last, next) => last && last.speaker === next.speaker && next.startTime - last.endTime < 1
    && [...next.text].length <= 2 && CHINESE.test(next.text) && CHINESE.test([...last.text].at(-1))

export class SubtitleError extends Error {
    /** @param {'large'|'unknown'|'empty'} reason */
    constructor(reason) {
        super(`Not readable: ${reason}`)
        this.reason = reason
    }
}

/**
 * @typedef {object} Subtitles
 * @property {Array<{speaker: string|null, text: string, startTime: number, endTime: number}>} segments as groupSections() takes them
 * @property {string[]} names as they stand in the file, in the order in which they speak. Empty if it does not say who speaks
 * @property {string[]} guessed words in front of a colon that look like names, also those somebody has said are none
 * @property {boolean} hasTimes false for a plain text: then all segments begin at 0
 */

/**
 * @param {Uint8Array} bytes
 * @param {{isPlainText?: boolean, noNames?: string[]}} options isPlainText: a file that may be any text, and not only
 *   subtitles. noNames: those of `guessed` that are none, and stay in the text
 * @returns {Subtitles}
 */
export function readSubtitles(bytes, { isPlainText = false, noNames = [] } = {}) {
    if (bytes.length > MAX_BYTES) throw new SubtitleError('large')
    const content = decode(bytes)
    const cues = withoutRolling(readCues(content))
    if (!cues.length) return readPlain(content, isPlainText)
    const names = findNames(cues)
    const guessed = [...names].filter(name => !isNumbered(name))
    noNames.forEach(name => names.delete(name))
    const segments = []
    let speaker = null
    for (const cue of cues) {
        const parts = splitVoices(cue, names)
        const length = parts.reduce((sum, { text }) => sum + text.length, 0)
        let at = cue.start
        for (const { name, text, isOther } of parts) {
            // Where a program names people, a line without a name goes on with the one before
            speaker = name?.slice(0, MAX_NAME) ?? speaker
            const end = at + (cue.end - cue.start) * text.length / length
            const segment = { speaker, text, startTime: at, endTime: end, ...(isOther ? { startsSection: true } : {}) }
            const last = segments.at(-1)
            if (belongsTogether(last, segment)) {
                last.text += text
                last.endTime = end
            } else {
                segments.push(segment)
            }
            at = end
        }
    }
    if (!segments.length) throw new SubtitleError('empty')
    // Some services only send a text, and then a program writes everything at 00:00:00
    if (segments[0].startTime === 0 && segments.every(({ startTime, endTime }) => startTime === endTime)) return withoutTimes(segments.map(({ text }) => text))
    // Before the first name
    const first = segments.find(segment => segment.speaker)?.speaker ?? null
    segments.forEach((segment) => { segment.speaker ??= first })
    segments.sort((a, b) => a.startTime - b.startTime)
    // Programs for films let the first hour begin at 01:00:00
    const hours = Math.floor(segments[0].startTime / 3600) * 3600
    if (hours) segments.forEach((segment) => { segment.startTime -= hours; segment.endTime -= hours })
    return { segments, names: [...new Set(segments.map(segment => segment.speaker).filter(Boolean))], guessed, hasTimes: true }
}

function readPlain(content, isPlainText) {
    // Zeros and the like: a picture or a program with the wrong name
    if (!isPlainText || /[\0-\x08\x0E-\x1A]/.test(content)) throw new SubtitleError(/^\uFEFF?(?:WEBVTT[^\r\n]*)?\s*$/.test(content) ? 'empty' : 'unknown')
    const paragraphs = content.replace(/^\uFEFF/, '')
        // Buzz writes everything into one line
        .replace(/\s(?=(?:Speaker|SPEAKER)[ _]\d{1,3}: )/g, '\n\n')
        .split(/(?:\r\n|\r|\n)\s*(?:\r\n|\r|\n)/)
        .map(paragraph => paragraph.replace(/[\p{C}\s]+/gu, ' ').trim())
        .filter(Boolean)
    if (!paragraphs.length) throw new SubtitleError('empty')
    return withoutTimes(paragraphs)
}

const withoutTimes = texts => ({ segments: texts.map(text => ({ speaker: null, text, startTime: 0, endTime: 0 })), names: [], guessed: [], hasTimes: false })

/** What the browser or Files says about a file. A program for subtitles is rarely known there, so its name decides first. */
export const isTextFile = ({ name, type = '' }) => /\.(?:srt|vtt|txt)$/i.test(name) || /^text\/|subrip/.test(type)
export const isSoundFile = ({ name, type = '' }) => !isTextFile({ name, type }) && (/^(?:audio|video)\//.test(type) || /\.(?:mp3|m4a|m4b|mp4|m4v|mov|mkv|avi|wav|flac|ogg|oga|opus|webm|aac|aiff?|wma)$/i.test(name))

/** Whether these are only numbers of voices, and people have to say who that was */
export const isNumbered = (name) => NUMBERED.test(name)

/** What a program has added to the name of the recording: "Sitzung (transcribed on 31-Dec-2026 09-15-02).srt" by Buzz */
export const titleOf = (fileName) => fileName.replace(/\.[^.]+$/, '').replace(/\s*\((?:transcribe|translate)d? on \d{1,2}-[^\s()]+-\d{4} \d\d-\d\d-\d\d\)/i, '').trim() || fileName
