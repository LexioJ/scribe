import { describe, it, expect } from 'vitest'
import { vi } from 'vitest'
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { buildMergePrompt, buildNotesPrompt, buildPrompt, isProse, parseAnswer, placeholderKind, readTranscript, splitText } from '../../src/utils/minutes.js'

const sections = [{ name: 'Topics', instruction: 'a' }, { name: 'Tasks', instruction: 'b' }]

describe('a text and no list', () => {
    const section = (name, instruction = '') => ({ name, ...placeholderKind({ name, instruction }) })

    it('is the summary, however short it is, and whatever the template tells the AI', () => {
        expect(isProse(section('Zusammenfassung'), 'Es ging um den Umzug.')).toBe(true)
        expect(isProse(section('Summary', 'In one sentence'), 'It was about the move.')).toBe(true)
    })

    it('is what consists of whole paragraphs', () => {
        expect(isProse(section('Verlauf', 'Was geschah?'), 'Zuerst kam das Budget. Dann der Umzug. Am Ende die Feier.')).toBe(true)
        expect(isProse(section('Risiken', 'Welche Risiken?'), 'Der Vertrag läuft aus. Das ist bald.\nDie Räume sind zu klein.')).toBe(false)
        // Full stops of abbreviations
        expect(isProse(section('Kosten', 'Was kostet es?'), 'Die Miete beträgt z. B. ca. 3 Mio. Euro.')).toBe(false)
    })

    it('are no decisions, tasks and questions, even if the AI writes a lot about one of them', () => {
        expect(isProse(section('Beschlüsse'), 'Der Drucker bleibt. Er wird repariert. Einen neuen gibt es nicht.')).toBe(false)
    })
})

describe('placeholderKind', () => {
    it('knows facts, standard sections, own instructions and typing errors', () => {
        expect(placeholderKind({ name: 'Datum', instruction: '' })).toEqual({ kind: 'fact', fact: 'date' })
        expect(placeholderKind({ name: 'BESCHLÜSSE', instruction: '' }).kind).toBe('ai')
        expect(placeholderKind({ name: 'Titel', instruction: 'Finde einen' })).toEqual({ kind: 'ai', instruction: 'Finde einen' })
        expect(placeholderKind({ name: 'Beschlüse', instruction: '' }).kind).toBe('manual')
    })
    it('knows a section for every kind of note from a call, in both languages', () => {
        const sections = { decision: ['Beschlüsse', 'Decisions'], task: ['Aufgaben', 'Tasks'], question: ['Offene Punkte', 'Offene Fragen', 'Open points', 'Open questions'] }
        for (const [note, names] of Object.entries(sections)) {
            for (const name of names) expect(placeholderKind({ name, instruction: '' }), name).toEqual({ kind: 'ai', note, instruction: expect.any(String) })
        }
        // The AI is only asked for what nobody has written down
        expect(placeholderKind({ name: 'Offene Punkte', instruction: 'Was blieb offen?' })).toEqual({ kind: 'ai', instruction: 'Was blieb offen?', note: 'question' })
    })
    it('leaves the notes to people, unless somebody gives the AI an instruction for them', () => {
        for (const name of ['Notizen', 'Notes']) {
            expect(placeholderKind({ name, instruction: '' })).toEqual({ kind: 'notes', note: 'point' })
            expect(placeholderKind({ name, instruction: 'Zahlen und Termine' })).toEqual({ kind: 'ai', instruction: 'Zahlen und Termine', note: 'point' })
        }
    })
})

describe('readTranscript', () => {
    it('takes as long as start and end say, because both stand beside it', () => {
        const lasts = line => readTranscript(`Budget\n\nScribe - ${line}\n\nAnna (00:00:01 - 00:03:20)\n\nGut.`).seconds / 60
        expect(lasts('27.12.2026, 05:02:30 – 05:06:07')).toBe(4)
        expect(lasts('12/24/2026, 11:30:37 AM – 1:15:02 PM')).toBe(105)
        expect(lasts('27.12.2026, 23:50:00 – 00:10:00')).toBe(20)
        // Without an end, or within one minute, only the times in the text are left
        expect(lasts('27.12.2026, 05:02:30')).toBeCloseTo(200 / 60)
        expect(lasts('27.12.2026, 05:02:30 – 05:02:50')).toBeCloseTo(200 / 60)
    })
    it('reads people and duration, and leaves out the title lines', () => {
        const text = 'Budgetrunde\n\nScribe - 24.12.2026, 08:30\n\n@Anna Huber (00:00:01 - 00:00:15)\n\nHallo.\n\nBen (Extern) (00:59:58 - 01:02:03)\n\nJa.\n\n@Anna Huber (01:02:04 - 01:02:10)\n\nGut.'
        const result = readTranscript(text)
        expect(result.participants).toEqual(['Anna Huber', 'Ben (Extern)'])
        expect(result.seconds).toBe(3730)
        expect(result.date).toBe('24.12.2026')
        expect(result.body).toMatch(/^Anna Huber[\s\S]*Gut\.$/)
    })
    it.each([
        ['24.12.2026, 08:30:37 – 09:15:02', '24.12.2026', '08:30', '09:15'],
        ['24.12.2026, 08:30:37', '24.12.2026', '08:30', ''],
        ['12/24/2026, 8:30:37 AM – 1:05:00 PM', '12/24/2026', '8:30 AM', '1:05 PM'],
        ['2026-12-24 08:30:37', '2026-12-24', '08:30', ''],
        ['24.12.2026', '24.12.2026', '', ''],
    ])('reads date and time from "%s"', (line, date, start, end) => {
        expect(readTranscript(`Titel\n\nScribe - ${line}\n\nText`)).toMatchObject({ date, start, end, body: 'Text' })
    })
    it('reads a dictation and other texts', () => {
        expect(readTranscript('Brief\n\nScribe - 24.12.2026\n\nSehr geehrte Damen').body).toBe('Sehr geehrte Damen')
        expect(readTranscript('Nur Text')).toEqual({ date: '', start: '', end: '', remark: '', participants: [], seconds: 0, body: 'Nur Text', notes: {}, agenda: [] })
    })
    it('takes the notes apart, whatever language they were written down in', () => {
        const read = (...lines) => readTranscript(['x', 'Scribe - 24.12.2026, 08:30', ...lines].join('\n\n'))
        expect(read('Überblick', 'Beschlüsse', 'Start im März (00:12:31)', 'Notizen', 'Saal frei', 'Anna (00:00:01 - 00:00:15)', 'Hallo.'))
            .toMatchObject({ notes: { decision: ['Start im März'], point: ['Saal frei'] }, body: 'Anna (00:00:01 - 00:00:15)\nHallo.' })
        // Nobody has said anything
        expect(read('Überblick', 'Aufgaben', 'Ben: Saal buchen')).toMatchObject({ notes: { task: ['Ben: Saal buchen'] }, body: '' })
    })
    it('takes two overviews for one: two people have written the first entry at the same moment', () => {
        const { notes } = readTranscript(['Budgetrunde', 'Scribe - 24.12.2026, 08:30', 'Overview', 'Notes', 'The oak is old (00:00:02)', 'Overview', 'Decisions', 'The oak stays (00:00:03)', 'Anna (00:00:04 - 00:00:09)', 'Good morning.'].join('\n\n'))
        expect(notes).toEqual({ point: ['The oak is old'], decision: ['The oak stays'] })
    })

    it('takes the notes above it apart, without their times', () => {
        const spoken = ['@Anna Huber (00:00:01 - 00:00:15)', 'Decisions', 'Hallo. (00:00:01)']
        const { notes, body } = readTranscript([
            'Budgetrunde', 'Scribe - 24.12.2026, 08:30', 'Overview',
            'Decisions', 'Start am 1. März. (00:12:31)', 'Homeoffice bleibt',
            'Tasks', 'Miriam Kaya: zwei Angebote einholen (00:12:20)',
            'Open questions', 'Wer schult? (00:13:00)',
            'Notes', 'Das Budget beträgt 40.000 Euro. (00:14:00)', ...spoken,
        ].join('\n\n'))
        expect(notes).toEqual({
            decision: ['Start am 1. März.', 'Homeoffice bleibt'],
            task: ['Miriam Kaya: zwei Angebote einholen'],
            question: ['Wer schult?'],
            point: ['Das Budget beträgt 40.000 Euro.'],
        })
        expect(body).toBe(spoken.join('\n').slice('@'.length)) // which only marks an account
    })
})

describe('splitText', () => {
    it('keeps every word and the limit', () => {
        const text = ['kurz', 'wort '.repeat(30).trim(), 'x'.repeat(45), 'ende'].join('\n')
        const parts = splitText(text, 20)
        expect(parts.every(part => part.length <= 20)).toBe(true)
        expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
    })
    it('leaves no short rest at the end', () => {
        const lengths = splitText('ein kurzer Satz\n'.repeat(130).trim(), 1000).map(part => part.length)
        expect(lengths).toHaveLength(3)
        expect(Math.min(...lengths)).toBeGreaterThan(500)
    })
    it('leaves a short text whole', () => {
        expect(splitText('')).toEqual([])
        expect(splitText('a\nb')).toEqual(['a\nb'])
    })
})

it('the summary is asked for last, when the AI has already written down the facts, whatever the template begins with', () => {
    const wanted = ['Zusammenfassung', 'Beschlüsse', 'Nächster Termin'].map(name => ({ name, instruction: `i-${name}` }))
    for (const prompt of [buildPrompt(wanted, 'Hallo'), buildMergePrompt(wanted, ['Hallo'])]) {
        expect(prompt.match(/^### .*$/gm)).toEqual(['### 1 Beschlüsse', '### 2 Nächster Termin', '### 3 Zusammenfassung'])
    }
    // Everything gets back to its place in the template
    expect(parseAnswer('### 1 Beschlüsse\nUmzug im Februar\n### 2 Nächster Termin\nMontag\n### 3 Zusammenfassung\nEs ging um den Umzug.', wanted))
        .toEqual(['Es ging um den Umzug.', 'Umzug im Februar', 'Montag'])
})

it('a summary ends where the AI begins to list the notes it was given: they have sections of their own', () => {
    const wanted = ['Zusammenfassung', 'Nächste Schritte'].map(name => ({ name, instruction: `i-${name}` }))
    const answer = '### 1 Nächste Schritte\nDecisions:\nAlles prüfen\n### 2 Zusammenfassung\nEs ging um den Umzug.\nEr ist im Februar.\n**Decisions:**\n- Der Umzug ist am 2. Februar.\nTasks:\n- Jonas Wolf: Angebote einholen'
    // Only a summary: somebody may want just this list in a section of their own
    expect(parseAnswer(answer, wanted)).toEqual(['Es ging um den Umzug.\nEr ist im Februar.', 'Decisions:\nAlles prüfen'])
})

describe('parseAnswer', () => {
    it('ends where a small model begins once more: the summary stood there twice, with "###" and the tasks behind it', () => {
        const SUMMARY = { name: 'Zusammenfassung', instruction: 'Worum ging es?' }
        const text = 'Es ging um den Umzug am 2. Februar, dafür sind 5.000 Euro reserviert.'
        expect(parseAnswer(`${text}\n### Zusammenfassung\n${text}\n### Aufgaben\nJonas: Angebote einholen`, [SUMMARY])).toEqual([text])
        expect(parseAnswer(`### Zusammenfassung\n${text}\n\n**### Zusammenfassung**\n${text}`, [SUMMARY])).toEqual([text])
        expect(parseAnswer(`### 1 Zusammenfassung\n${text}\n### Offene Fragen\nWer informiert die Leute?`, [SUMMARY])).toEqual([text])
        // Without any heading
        expect(parseAnswer(`${text}\n\n${text}`, [SUMMARY])).toEqual([text])
    })

    it('every decision gets a line of its own, although small models forget that now and then', () => {
        const DECISIONS = { name: 'Beschlüsse', instruction: 'x', note: 'decision' }
        const both = 'Der Umzug findet am 2. Februar statt. Der alte Kopierer wird zurückgegeben.'
        expect(parseAnswer(`### 1 Beschlüsse\n- ${both}`, [DECISIONS])).toEqual(['Der Umzug findet am 2. Februar statt.\nDer alte Kopierer wird zurückgegeben.'])
        // Not at abbreviations, not in what is no list, and not if the model has thought of it
        expect(parseAnswer('### 1 Beschlüsse\nDr. Kaya bestellt z. B. ca. 20 Tische.', [DECISIONS])).toEqual(['Dr. Kaya bestellt z. B. ca. 20 Tische.'])
        expect(parseAnswer(`### 1 Zusammenfassung\n${both}`, [{ name: 'Zusammenfassung', instruction: 'x' }])).toEqual([both])
        expect(parseAnswer(`### 1 Beschlüsse\n${both}\nDie Schilder kommen im März.`, [DECISIONS])).toEqual([`${both}\nDie Schilder kommen im März.`])
    })

    it('… but headings within a section of the organisation are kept, without the marks', () => {
        const TOPICS = { name: 'Themen', instruction: 'Nach Themen gegliedert' }
        expect(parseAnswer('### 1 Themen\n### Budget\n- 5.000 Euro\n### Umzug\n- am 2. Februar\n### Themen\n### Budget', [TOPICS])).toEqual(['Budget\n5.000 Euro\nUmzug\nam 2. Februar'])
    })

    it('reads the sections and removes list signs', () => {
        expect(parseAnswer('### 1 Topics\nAlles gut.\n\n### 2 Tasks\n- **Anna**: Angebot\n* Ben: Raum\n', sections))
            .toEqual(['Alles gut.', 'Anna: Angebot\nBen: Raum'])
    })
    it('reads the narrow spaces and long hyphens of some models like normal ones', () => {
        // gpt-oss writes them. Otherwise "15. Jänner" is no deadline and "Jonas Wolf" nobody who takes part
        expect(parseAnswer('### 2 Tasks\n- Jonas\u202fWolf: E\u2011Mail bis 15.\u202fJänner, 5.000\u00a0Euro', sections)[1]).toBe('Jonas Wolf: E-Mail bis 15. Jänner, 5.000 Euro')
    })
    it('copes with other headings, thinking and missing sections', () => {
        expect(parseAnswer('<think>### 1 x\nfalsch</think>**## 2. Tasks**\n1. Anna: Angebot', sections)).toEqual(['', 'Anna: Angebot'])
    })
    it('treats a dash as nothing', () => {
        expect(parseAnswer('### 1 Topics\n-\n### 2 Tasks\n–', sections)).toEqual(['', ''])
    })
    it('drops a repeated instruction', () => {
        expect(parseAnswer('### 1 Topics\na\n### 2 Tasks\nb\nAnna: Angebot', sections)).toEqual(['', 'Anna: Angebot'])
    })
    it('keeps numbers that belong to the text', () => {
        expect(parseAnswer('### 1 Topics\n5 % mehr\n2026 geht es weiter', sections)[0]).toBe('5 % mehr\n2026 geht es weiter')
    })
    it('drops a date in brackets only if the task already says it', () => {
        const tasks = lines => parseAnswer(`### 2 Tasks\n${lines.join('\n')}`, sections)[1].split('\n')
        expect(tasks(['Anna: Bilder schicken bis Mittwoch (bis Mittwoch)', 'Ben: Umleitung bis zum 15. Januar einrichten (bis 15. Januar)']))
            .toEqual(['Anna: Bilder schicken bis Mittwoch', 'Ben: Umleitung bis zum 15. Januar einrichten'])
        const kept = ['Anna: Angebot (bis Mittwoch)', 'Ben: Treffen am Montag vorbereiten (bis Montag)', 'Test am 15. Januar (bis 5. Januar)']
        expect(tasks(kept)).toEqual(kept)
    })
    it('writes a date in one language: models copy the "(by date)" of the request into German minutes', () => {
        const task = line => parseAnswer(`### 2 Tasks\n${line}`, sections)[1]
        for (const date of ['Mittwoch', 'morgen', 'Ende Jänner', '31. Jänner', '15. Januar', 'nächste Woche', 'spätestens Freitag', 'zum 3. Februar']) expect(task(`Sofia: Text schreiben (by ${date})`)).toBe(`Sofia: Text schreiben (bis ${date})`)
        expect(task('Anna: Bilder schicken bis Mittwoch (by Mittwoch)')).toBe('Anna: Bilder schicken bis Mittwoch')
        const english = ['Anna: send it (by Friday)', 'Ben: ask the council by January 31', 'Ben: finish it by tomorrow', 'Anna: Text by Mitterer übersetzen']
        for (const line of english) expect(task(line)).toBe(line)
    })
    it('a section that was asked for with its name in the other language is still the one of the template', () => {
        const german = [{ name: 'Beschlüsse', instruction: 'x', note: 'decision' }]
        expect(parseAnswer('### 1 Decisions\n### Decisions\nWe move in March', german)).toEqual(['We move in March'])
    })
    it('accepts an answer without heading for a single section', () => {
        expect(parseAnswer('Alles gut.', [sections[0]])).toEqual(['Alles gut.'])
    })
})

it('puts instructions and text into the prompt', () => {
    expect(buildPrompt(sections, 'Hallo')).toMatch(/### 1 Topics\na\n\n### 2 Tasks\nb[\s\S]*=== Transcript ===\nHallo/)
})

describe('the request for notes during a call', () => {
    it('names the sections in the language of the user, so that the answer comes in it too', () => {
        const prompt = buildNotesPrompt('Anna (00:00:01 - 00:00:05)\nHallo.')
        expect(prompt).toContain('### 1 Decisions')
        expect(prompt).toContain('### 2 Tasks')
        // People see them as notes, but with this name the AI writes down half as much
        expect(prompt).toContain('### 3 Key points')
        // Not the topics: "Welcome and introduction" helps nobody
        expect(prompt).toContain('Important facts somebody mentioned')
        expect(prompt.match(/in square brackets/g).length).toBeGreaterThanOrEqual(2)
        // Models copy a placeholder for a date nobody mentioned
        expect(prompt).not.toMatch(/task, date/)
    })
})

describe('what people have written down during the call', () => {
    const SECTIONS = [{ name: 'Zusammenfassung', instruction: 'Summarize.' }]
    const NOTES = { decision: ['Der Umzug ist am 2. Februar.'], task: ['Jonas Wolf: drei Angebote einholen (bis Mi., 30. Dez. 2026)'] }

    it('is told to the AI, because it is right where speech recognition was wrong', () => {
        for (const prompt of [buildPrompt(SECTIONS, 'Der Umzug ist am zwanzigsten.', NOTES), buildMergePrompt(SECTIONS, ['Umzug am 20.', 'Angebote'], NOTES)]) {
            expect(prompt).toContain('- Der Umzug ist am 2. Februar.')
            expect(prompt).toContain('- Jonas Wolf: drei Angebote einholen (bis Mi., 30. Dez. 2026)')
            expect(prompt).toMatch(/They are right, also where the text .* says something else/)
        }
    })

    it('is not mentioned if there is nothing', () => {
        const prompt = buildPrompt(SECTIONS, 'Der Umzug ist am zwanzigsten.')
        expect(buildPrompt(SECTIONS, 'Der Umzug ist am zwanzigsten.', {})).toBe(prompt)
        expect(prompt).not.toContain('Checked')
        expect(buildMergePrompt(SECTIONS, ['a', 'b'], {})).toBe(buildMergePrompt(SECTIONS, ['a', 'b']))
    })
})
