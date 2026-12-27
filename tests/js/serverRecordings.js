/**
 * Answers of a real WhisperLiveKit 0.2.17 (Whisper small, Sortformer) to a
 * conversation of three artificial voices, recorded on 2026-12-25.
 *
 * Only the changes: [seconds, lag, lines, characters without a speaker yet].
 * A line is [speaker, end of its text], or -2 for silence. The text only ever
 * grows, so every answer shows a part of `text`.
 */
export const WITH_SPEAKERS = {
    text: ' Guten Morgen zusammen. Wir beginnen mit dem Büdreh für das nächste Jahr. Ich habe die Zahlen gestern noch einmal geprüft. Es fehlen noch zwei Angebote. Bis wann brauchen wir die Angebote? Bätestens bis Freitag Gut, dann kümmere ich mich darum, danach sprechen wir über die neuen Räume. Gibt es dazu noch Fragen? Ja, wer übernimmt eigentlich die Planung? Das mache',
    changes: [
        [0, 0, []],
        [0.04, 0, [-2]],
        [0.71, 0, []],
        [3.32, 1.6, [[1, 13]]],
        [5.47, 1.7, [[1, 47]]],
        [6.72, 2, [[1, 67]]],
        [7.73, 1.9, [[1, 73], [2, 82]]],
        [7.83, 2, [[1, 73], [2, 82], -2]],
        [9.01, 2.3, [[1, 73], [2, 101]]],
        [10.01, 1.7, [[1, 73], [2, 117]]],
        [10.11, 1.8, [[1, 73], [2, 117], -2]],
        [11.43, 2.1, [[1, 73], [2, 132]]],
        [12.57, 1.1, [[1, 73], [2, 148]]],
        [12.67, 1.2, [[1, 73], [2, 148], -2]],
        [14.07, 1.5, [[1, 73], [2, 152], [1, 170]]],
        [15.26, 0.6, [[1, 73], [2, 152], [1, 184]]],
        [15.32, 0.7, [[1, 73], [2, 152], [1, 184], -2]],
        [16.2, 0.5, [[1, 73], [2, 152], [1, 188], [1, 190], -2], 2],
        [17.19, 1, [[1, 73], [2, 152], [1, 188], [1, 206], -2], 18],
        [18.07, 1.9, [[1, 73], [2, 152], [1, 188], [1, 210], -2], 22],
        [24.55, 0.3, [[1, 73], [2, 152], [1, 188], [2, 210], -2]],
        [26.75, 0.9, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 225]]],
        [27.88, 0.2, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 260], -2]],
        [28.81, 0, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 279], -2]],
        [29.65, 0.8, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 285], -2]],
        [32.91, 0, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 286]]],
        [33.99, 0.8, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 286], -2]],
        [34.3, 1.1, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 286]]],
        [35.37, 1.4, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 299]]],
        [36.57, 1.3, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 311]]],
        [37.57, 2.3, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 311], -2]],
        [37.67, 2.4, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 311]]],
        [37.73, 1.1, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 286], [3, 326]]],
        [39.04, 'stop'],
        [39.38, 1, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 286], [3, 312], [2, 345]]],
        [40.12, 1.2, [[1, 73], [2, 152], [1, 188], [2, 210], -2, [1, 286], [3, 312], [2, 354], [1, 364]], 10],
        [40.12, 'ready'],
    ],
}

/** The same conversation, server started without recognition of speakers */
export const WITHOUT_SPEAKERS = {
    text: ' Guten Morgen zusammen. Wir beginnen mit dem Büdreh für das nächste Jahr. Ich habe die Zahlen gestern noch einmal geprüft. Es fehlen noch zwei Angebote. Bis wann brauchen wir die Angebote? Bätestens bis Freitag Gut, dann kümmere ich mich darum. Danach sprechen wir über die neuen Räume. Gibt es dazu noch Fragen? Ja, wir übernehmen eigentlich die Planung. Was mache ich gern?',
    changes: [
        [0, 0, []],
        [0.05, 0, [-2]],
        [0.74, 0, []],
        [2.29, 0.5, [[1, 13]]],
        [3.07, 0.7, [[1, 22]]],
        [4.52, 1, [[1, 22], -2]],
        [4.83, 0.6, [[1, 55], -2]],
        [5.09, 0.8, [[1, 55]]],
        [5.65, 0, [[1, 67]]],
        [6.43, 0, [[1, 73]]],
        [7.31, 0, [[1, 93]]],
        [7.83, 0.3, [[1, 93], -2]],
        [8.19, 0, [[1, 113]]],
        [9.07, 0, [[1, 117]]],
        [10.2, 0, [[1, 132], -2]],
        [10.72, 0.2, [[1, 132]]],
        [11.08, 0, [[1, 148]]],
        [11.91, 0, [[1, 152]]],
        [12.79, 0, [[1, 170], -2]],
        [13.31, 0, [[1, 170]]],
        [13.72, 0, [[1, 184]]],
        [14.65, 0, [[1, 188]]],
        [14.9, 0, [[1, 188], -2]],
        [15.74, 0, [[1, 202], -2]],
        [16.56, 0, [[1, 206], -2]],
        [17.44, 0, [[1, 210], -2]],
        [26.54, 0, [[1, 210], -2, [1, 243]]],
        [27.37, 0, [[1, 210], -2, [1, 251]]],
        [28.2, 0, [[1, 210], -2, [1, 269], -2]],
        [29.03, 0, [[1, 210], -2, [1, 279], -2]],
        [29.86, 0, [[1, 210], -2, [1, 285], -2]],
        [31.96, 0, [[1, 210], -2, [1, 285]]],
        [32.78, 0, [[1, 210], -2, [1, 286]]],
        [33.56, 0, [[1, 210], -2, [1, 291]]],
        [34.44, 0, [[1, 210], -2, [1, 304]]],
        [35.16, 0, [[1, 210], -2, [1, 311]]],
        [36.09, 0, [[1, 210], -2, [1, 316]]],
        [37.07, 0, [[1, 210], -2, [1, 342], -2]],
        [37.9, 0, [[1, 210], -2, [1, 351]]],
        [38.73, 0, [[1, 210], -2, [1, 355]]],
        [39.04, 'stop'],
        [39.61, 0, [[1, 210], -2, [1, 369], -2]],
        [41.22, 0, [[1, 210], -2, [1, 375], -2]],
        [41.22, 'ready'],
    ],
}

const time = (seconds) => new Date(seconds * 1000).toISOString().slice(12, 19)

/**
 * As the server sends them. It repeats itself many times a second, and a silence
 * at the end grows. Newer versions (0.2.29) keep text without a speaker out of the lines.
 *
 * @returns {Array<{at: number, stop?: boolean, data?: object}>}
 */
export function answersOf({ text, changes }, { version = '0.2.17', every = 0.2 } = {}) {
    const answers = []
    changes.forEach(([at, lag, lines, waiting = 0], i) => {
        if (lag === 'stop') return answers.push({ at, stop: true })
        if (lag === 'ready') return answers.push({ at, data: { type: 'ready_to_stop' } })
        const total = lines.findLast(Array.isArray)?.[1] ?? 0
        const until = changes[i + 1]?.[0] ?? at
        for (let now = at; now === at || now < until; now += every) {
            let end = 0
            const shown = lines.map((line) => {
                if (line === -2) return { speaker: -2, text: '', start: time(at), end: time(now) }
                const start = end
                end = line[1]
                return { speaker: line[0], text: text.slice(start, end), start: time(0), end: time(at) }
            })
            const isNew = version !== '0.2.17'
            if (isNew && waiting) shown.splice(lines.findIndex(line => line[1] > total - waiting))
            answers.push({
                at: now,
                data: {
                    status: 'active_transcription',
                    lines: shown,
                    buffer_transcription: '',
                    buffer_diarization: waiting ? text.slice(total - waiting, total) : '',
                    remaining_time_transcription: lag + now - at,
                    remaining_time_diarization: 0,
                },
            })
        }
    })
    return answers
}
