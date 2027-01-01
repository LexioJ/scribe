/**
 * Files as Buzz 1.4.5 writes them: write_output() and to_timestamp() in buzz/transcriber/file_transcriber.py, by their rules.
 * The version after it (6d4c868) writes the same form.
 *
 * @param {Array<{start: number, end: number, text: string, speaker?: string}>} segments times in milliseconds
 * @param {'srt'|'vtt'|'txt'} format
 */
export function buzz(segments, format) {
    const pad = (number, length = 2) => String(number).padStart(length, '0')
    const time = (ms, sign) => `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${sign}${pad(ms % 1000, 3)}`
    const content = ({ text, speaker }) => speaker ? `${speaker}: ${text.trim()}` : text.trim()
    if (format === 'txt') return segments.map((one, i) => `${i && one.start - segments[i - 1].end >= 2000 ? '\n\n' : ''}${content(one)} `).join('')
    const sign = format === 'srt' ? ',' : '.'
    return (format === 'vtt' ? 'WEBVTT\n\n' : '') + segments.map((one, i) => `${format === 'srt' ? `${i + 1}\n` : ''}${time(one.start, sign)} --> ${time(one.end, sign)}\n${content(one)}\n\n`).join('')
}

/**
 * The same talk with "Word-level timings" (whisper_file_transcriber.py, line 366): one word for each piece. That is chosen
 * before the transcription there, not when exporting.
 */
export const wordByWord = segments => segments.flatMap(({ start, end, text }) => {
    const words = text.split(' ')
    const length = words.reduce((sum, word) => sum + word.length, 0)
    let at = start
    return words.map((word) => {
        const from = at
        at += (end - start) * word.length / length
        return { start: Math.round(from), end: Math.round(at), text: ` ${word}` }
    })
})
