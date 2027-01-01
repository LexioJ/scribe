import { findMeant } from '../../src/utils/proposal.js'
import { describe, it, expect } from 'vitest'
import { cutPassages, findPassage, findOtherMeaning, findSaid, findTimeOf, findTwin, isSameNote, pairUp, quoteFor, readSuggestions, similarity, updateSuggestions, windowFrom } from '../../src/utils/notes.js'

const passage = (name, start, text) => ({ name, start, end: start + 9, text })
const PASSAGES = [
    passage('Anna Berger', 100, 'Guten Morgen zusammen. Beschließen wir den Start am 1. März? Gut, dann ist das beschlossen.'),
    passage('Jonas Wolf', 712, 'Ich übernehme die Abstimmung mit der Personalabteilung bis Freitag.'),
    passage('Miriam Kaya', 740, 'Ich habe die Zahlen geprüft. Aus meiner Sicht fehlen uns noch zwei Angebote von den Lieferanten. Die könnte ich bis Mittwoch einholen. Sonst passt alles.'),
]
const MONDAY = new Date(2026, 11, 14)
const note = (kind, text, at, person = '') => ({ kind, text, person, at })
const withoutIds = (list) => list.map(({ id, ...suggestion }) => suggestion)

it('a suggestion whose time lies within a passage, or at its end, leads there if its words stand elsewhere as well', () => {
    const passages = [
        { name: 'Anna', start: 0, end: 14, text: 'Wir haben heute den Tag der offenen Tür und den Umbau im Lesesaal.' },
        { name: 'Anna', start: 75, end: 82, text: 'Der Tag der offenen Tür findet am 17. April statt.' },
        { name: 'Jonas', start: 186, end: 198, text: 'Das Angebot für den Umbau ist da, es sind 48.000 Euro.' },
        { name: 'Anna', start: 199, end: 205, text: 'Kann man da etwas einsparen?' },
        { name: 'Anna', start: 448, end: 456, text: 'Der Tag der offenen Tür findet am 24. April statt.' },
    ]
    const placeOf = line => readSuggestions(`### 1 x\n${line}`, passages)[0]?.at
    expect(placeOf('Der Tag der offenen Tür findet im April statt [00:07:34].')).toBe(448)
    expect(placeOf('Umbau im Lesesaal: Angebot [00:03:18]')).toBe(186)
    // Where clearly more of it was said counts more than the time
    expect(placeOf('Das Angebot für den Umbau sind 48.000 Euro [00:00:10]')).toBe(186)
})

describe('the same note', () => {
    const task = note('task', 'zwei Angebote von Lieferanten einholen, bis Mittwoch', 740, 'Miriam Kaya')

    it('is one about the same place with mostly the same words', () => {
        expect(isSameNote(task, note('task', 'Zwei Angebote für die Schulung einholen, bis Mittwoch, 30. Dezember', 740))).toBe(true)
        expect(isSameNote(task, note('task', 'zwei Angebote der Lieferanten bis Mittwoch einholen', 712))).toBe(true) // the passage right before
    })

    it('is not one of another kind, about something else, or much later', () => {
        expect(isSameNote(task, { ...task, kind: 'point' })).toBe(false)
        expect(isSameNote(task, note('task', 'Zahlen prüfen', 740))).toBe(false)
        expect(isSameNote(task, { ...task, at: 1900 })).toBe(false)
        expect(isSameNote(task, { ...task, at: null })).toBe(true) // somebody removed the time in the document
    })

    it('does not depend on until when a task has to be done', () => {
        const book = note('task', 'Raum buchen (bis 30. Dez. 2026)', 740)
        expect(isSameNote(book, note('task', 'Einladung schicken (bis 30. Dez. 2026)', 740))).toBe(false)
        expect(isSameNote(book, note('task', 'Einladung schicken (bis Mittwoch, 30. Dezember 2026).', 740))).toBe(false)
        expect(isSameNote(note('task', 'Raum buchen (bis 30. Dez. 2026), bald', 740), note('task', 'Einladung schicken (bis 30. Dez. 2026), auch extern', 740))).toBe(false)
        expect(isSameNote(book, note('task', 'Raum buchen (bis 8. Jan. 2027)', 740))).toBe(true)
        expect(isSameNote(book, note('task', 'Raum buchen', 740))).toBe(true)
        expect(isSameNote(note('task', 'get a room (by Dec 30, 2026)', 740), note('task', 'send the invitation (by Dec 30, 2026)', 740))).toBe(false)
    })
})

describe('the answer of the AI', () => {
    const answer = [
        '### 1 Beschlüsse', '- Die Einführung startet am 1. März. [00:01:40]', '- Das hat niemand gesagt [00:09:59]', '- Ohne Stelle',
        '### 2 Aufgaben', 'Miriam Kaya: zwei Angebote einholen, bis Mittwoch [00:12:20]', 'Jonas: Abstimmung mit der Personalabteilung, bis Freitag (00:11:52)', 'Hinweis: Raum buchen [00:12:20]',
        '### 3 Kernpunkte', '-',
    ].join('\n')

    it('counts only where the place exists', () => {
        expect(readSuggestions(answer, PASSAGES, [], MONDAY)).toEqual([
            note('decision', 'Die Einführung startet am 1. März.', 100),
            note('task', 'zwei Angebote einholen (by Wed, Dec 16, 2026)', 740, 'Miriam Kaya'),
            note('task', 'Abstimmung mit der Personalabteilung (by Fri, Dec 18, 2026)', 712, 'Jonas Wolf'),
            note('task', 'Hinweis: Raum buchen', 740),
        ])
    })

    it('is no sign that stands between two times: small models write the place as in the text they were given, from when to when', () => {
        const read = (lines) => readSuggestions(`### 1 Beschlüsse\n${lines}`, PASSAGES, [], MONDAY)
        expect(read('Start ist am 1. März (00:01:40 - 00:01:49)\n(00:11:52 - 00:12:01)')).toEqual([note('decision', 'Start ist am 1. März', 100)])
        expect(read('- [00:01:40] – [00:01:49]: Start ist am 1. März [00:01:40]').map(({ text }) => text).filter(text => !/\p{L}/u.test(text))).toEqual([])
        // Several of them in one line stay
        expect(read('Start ist am 1. März (00:01:40). Zwei Angebote einholen (00:12:20)')).toHaveLength(2)
    })

    it('knows the person and the date also with the narrow spaces some models write', () => {
        const line = '### 2 Aufgaben\n- Miriam\u202fKaya: zwei Angebote einholen, bis zum 15.\u202fJänner [00:12:20]'
        expect(readSuggestions(line, PASSAGES, [], MONDAY)).toEqual([note('task', 'zwei Angebote einholen (by Fri, Jan 15, 2027)', 740, 'Miriam Kaya')])
    })

    it('has a date only for a task, and only if somebody has named the day', () => {
        const lines = '### 1 Beschlüsse\nDie Angebote gelten bis Mittwoch [00:12:20]\n### 2 Aufgaben\nMiriam Kaya: Angebote bis nächste Woche einholen [00:12:20]\nMiriam Kaya: Zahlen prüfen [00:12:20]'
        expect(readSuggestions(lines, PASSAGES, [], MONDAY).map(({ text }) => text)).toEqual(['Die Angebote gelten bis Mittwoch', 'Angebote bis nächste Woche (KW 52) einholen', 'Zahlen prüfen'])
    })

    it('“next week” gets its number, whatever it is about, and stays the same note with it', () => {
        const [found] = readSuggestions('### 1 Beschlüsse\nDie Schulung ist nächste Woche [00:12:20]', PASSAGES, [], MONDAY)
        expect(found.text).toBe('Die Schulung ist nächste Woche (KW 52)')
        expect(similarity(found, { ...found, text: 'Die Schulung ist nächste Woche' })).toBe(1)
        // What they have in common is only the week
        expect(similarity(note('task', 'Lager räumen diese Woche (KW 51)', 740), note('task', 'Saal buchen diese Woche (KW 51)', 740))).toBe(0)
    })

    it('leads to the passage next to the named one if that fits better', () => {
        const passages = [passage('Anna', 100, 'Wir probieren drei Tage ab März aus, das ist beschlossen.'), passage('Ben', 110, 'Da muss ich kurz ausholen.'), passage('Anna', 120, 'Gut. Dann zum Messestand.')]
        const place = text => readSuggestions(`### 1 Beschlüsse\n${text} [00:01:50]`, passages)[0].at
        expect(place('Ab März werden drei Tage Homeoffice probiert')).toBe(100)
        expect(place('Der Messestand wird klein')).toBe(120)
        expect(place('Etwas anderes')).toBe(110)
        // Little words tell nothing
        expect(place('So ist das ab da, wir und ich')).toBe(110)
    })

    it('is found by its words if the AI names some time in between', () => {
        // A small model did that for nearly everything, in two of three attempts with the same conversation
        const passages = [
            passage('Anna', 5, 'Jonas, kannst du bitte die Angebote der Speditionen einholen? Bis Mittwoch wäre gut.'),
            passage('Jonas', 33, 'Ja, das mache ich gern.'),
            passage('Anna', 144, 'Ich selber schreibe die Einladung an alle Mitarbeiter, die geht bis Ende der Woche raus.'),
            passage('Miriam', 202, 'Die IT muss die neuen Anschlüsse bestellen, ich gebe denen Bescheid.'),
        ]
        const read = (line) => readSuggestions(`### 2 Tasks\n${line}`, passages).map(({ text, at }) => [text, at])
        expect(read('Jonas: Angebote der Speditionen einholen [00:00:09]')).toEqual([['Angebote der Speditionen einholen', 5]])
        // … even if that time belongs to somebody else
        expect(read('Anna: Einladung an alle Mitarbeiter schreiben [00:03:26]')).toEqual([['Einladung an alle Mitarbeiter schreiben', 144]])
        // Nobody gets to see what was never said
        expect(read('Anna: Kuchen für die Feier backen [00:03:26]')).toEqual([])
        expect(read('Anna: Einladung zur Weihnachtsfeier im Restaurant drucken [00:03:26]')).toEqual([])
    })

    it('may contain several notes in one line', () => {
        const line = '- Der Start ist am 1. März [00:01:40]. Zwei Angebote fehlen noch, [00:12:20]; Freitag ist die Abstimmung fertig (00:11:52)'
        expect(readSuggestions(`### 1 Beschlüsse\n${line}`, PASSAGES).map(({ text, at }) => [text, at])).toEqual([
            ['Der Start ist am 1. März', 100], ['Zwei Angebote fehlen noch', 740], ['Freitag ist die Abstimmung fertig', 712],
        ])
    })

    it.each(['kein Datum angegeben', 'no date mentioned', '(kein Termin genannt)'])('does not tell that nobody mentioned a date (%s)', (nothing) => {
        expect(readSuggestions(`### 2 Aufgaben\nJonas Wolf: Abstimmung mit der Personalabteilung, ${nothing} [00:11:52]`, PASSAGES)[0].text).toBe('Abstimmung mit der Personalabteilung')
    })

    it('may name people who said nothing, but nobody by chance', () => {
        const task = 'Tasks\n### 2 Tasks\n'
        expect(readSuggestions(`${task}Ben: Raum buchen [00:12:20]`, PASSAGES, ['Ben Huber'])[0]).toEqual(note('task', 'Raum buchen', 740, 'Ben Huber'))
        expect(readSuggestions(`${task}Ben: Raum buchen [00:12:20]`, PASSAGES, ['Ben Huber', 'Ben Maier'])[0]).toEqual(note('task', 'Ben: Raum buchen', 740))
    })

    it('may be empty or nonsense', () => {
        expect(readSuggestions('Ich kann dazu nichts sagen.', PASSAGES)).toEqual([])
        expect(readSuggestions('', PASSAGES)).toEqual([])
    })
})

describe('a newer answer', () => {
    const range = { from: 700, to: 800 }
    const printer = note('task', 'Angebot für den Drucker einholen', 740)
    const server = note('task', 'Angebot für den Server einholen', 740)

    it('replaces what nobody has touched, but not what came from an earlier part', () => {
        const early = note('point', 'Der Start ist geklärt', 100)
        const suggestions = [early, note('task', 'Angebote einholen', 740), note('point', 'Alte Fassung des Themas', 712)]
        const found = [note('task', 'zwei Angebote einholen, bis Mittwoch', 740, 'Miriam Kaya')]
        expect(withoutIds(updateSuggestions({ suggestions, found, handled: [], range }))).toEqual([early, ...found])
    })

    it('does not bring back what was accepted, changed or dismissed', () => {
        const handled = [[note('task', 'zwei Angebote für die Schulung einholen', 740)]]
        const found = [note('task', 'zwei Angebote einholen', 740), note('decision', 'Start im März', 712)]
        expect(withoutIds(updateSuggestions({ suggestions: [], found, handled, range }))).toEqual([found[1]])
    })

    it('recognizes a suggestion in other words, and only that one', () => {
        const withIds = (ids, notes) => notes.map((note, i) => ({ ...note, id: ids[i] }))
        const idsOf = (list) => list.map(({ id }) => id).join('')
        const first = updateSuggestions({ suggestions: [], found: withIds('abc', [printer, server, note('point', 'Budget reicht', 740)]), handled: [], range })
        expect(idsOf(first)).toBe('abc')
        const found = withIds('de', [note('task', 'das Angebot für den Server einholen', 740), note('point', 'Homeoffice bleibt', 740)])
        expect(idsOf(updateSuggestions({ suggestions: first, found, handled: [], range }))).toBe('be')
    })

    it('contains nothing twice', () => {
        const found = [note('point', 'Zwei Angebote fehlen', 740), note('point', 'Es fehlen zwei Angebote', 740)]
        expect(withoutIds(updateSuggestions({ suggestions: [], found, handled: [], range }))).toEqual([found[0]])
    })

    it('keeps similar notes apart', () => {
        expect(withoutIds(updateSuggestions({ suggestions: [], found: [printer, server], handled: [], range }))).toEqual([printer, server])
        // Accepted with other words: these are two versions of one note, not two notes
        const handled = [[printer, note('task', 'Angebot für den Drucker einholen, bis Freitag', 740)]]
        expect(withoutIds(updateSuggestions({ suggestions: [], found: [server, printer], handled, range }))).toEqual([server])
    })
})

describe('a decision or a note that only repeats a task', () => {
    const range = { from: 700, to: 800 }
    const update = (found, more = {}) => withoutIds(updateSuggestions({ suggestions: [], found, handled: [], range, today: MONDAY, ...more })).map(({ kind, text }) => `${kind}: ${text}`)
    const cartons = note('task', 'Umzugskartons bestellen (by Mon, Dec 21, 2026)', 740, 'Miriam Kaya')
    const repeated = note('decision', 'Miriam bestellt die Umzugskartons spätestens am Montag', 740)

    // As a local model wrote it. Either it says who does it, or until when.
    it.each([
        ['Miriam bestellt die Umzugskartons spätestens am Montag', 'Umzugskartons bestellen (by Mon, Dec 21, 2026)', 'Miriam Kaya'],
        ['Miriam Kaya kümmert sich um die Entsorgung der alten Schränke bis morgen', 'Entsorgung der alten Schränke erledigen (by Tue, Dec 15, 2026)', 'Miriam Kaya'],
        ['Lukas Gruber erstellt die Schlüsselliste bis Ende Januar', 'Schlüsselliste fertigstellen (by Sun, Jan 31, 2027)', 'Lukas Gruber'],
        ['Miriam koordiniert die Abnahme der Räume, sodass alle bis zum dritten Februar leer sind', 'Koordination dafür, dass alle Räume leer sind (by Wed, Feb 3, 2027)', 'Miriam Kaya'],
        ['Umzugskartons spätestens am Montag bestellen', 'Umzugskartons bestellen (by Mon, Dec 21, 2026)', 'Miriam Kaya'],
        ['Entsorgung der alten Schränke bis morgen erledigt', 'Entsorgung der alten Schränke erledigen (by Tue, Dec 15, 2026)', ''],
        ['Die Budgetfrage für den Umzug wird in den nächsten zwei Wochen geklärt', 'Budget für den Umzug mit der Leitung klären (by Mon, Dec 28, 2026)', 'Anna Berger'],
    ])('is not shown beside it: %s', (decision, task, person) => {
        expect(update([note('decision', decision, 740), note('task', task, 740, person)])).toEqual([`task: ${task}`])
    })

    it.each([
        // The same topic, but this was decided, whoever has to do it now
        ['Es werden die alten Lizenzen gekündigt', 'Kündigung der alten Lizenzen (by Sun, Jan 31, 2027)', 'Ben Kaya'],
        ['Kündigung der alten Lizenzen', 'Kündigung der alten Lizenzen (by Sun, Jan 31, 2027)', 'Ben Kaya'],
        ['Reparatur des Druckers im zweiten Stock statt Neuerwerb', 'Anruf bei der Technik für die Drucker-Reparatur', 'David Lang'],
        // More than the task
        ['Miriam bestellt die Umzugskartons bis Montag, und die Kosten übernimmt die Abteilung', 'Umzugskartons bestellen (by Mon, Dec 21, 2026)', 'Miriam Kaya'],
        ['Lukas ruft bei der Versicherung an und schickt die Bestätigung bis Dienstag Mittag', 'Versicherung anrufen', 'Lukas Gruber'],
        // The same person or the same day, but something else
        ['Miriam bekommt ein neues Büro', 'neues Telefon bestellen', 'Miriam Kaya'],
        ['Die Anmeldung läuft bis Montag', 'Umzugskartons bestellen (by Mon, Dec 21, 2026)', 'Miriam Kaya'],
    ])('stays: %s', (decision, task, person) => {
        expect(update([note('decision', decision, 740), note('task', task, 740, person)])).toEqual([`decision: ${decision}`, `task: ${task}`])
    })

    it('is also left out if the task was settled before', () => {
        expect(update([repeated], { handled: [[cartons]] })).toEqual([])
        // … or put under another heading
        expect(update([repeated], { handled: [[cartons, { ...cartons, kind: 'point' }]] })).toEqual([])
    })

    it.each([
        ['ja das machen wir die alten Lizenzen werden gekündigt Ben kümmerst du dich bis Ende Jänner', true],
        ['Dann ist das beschlossen: Bis Ende Jänner kündigen wir die alten Lizenzen, Ben macht das.', true],
        ['Agreed. We cancel the old licences by the end of January.', true],
        ['Ben, kündigst du bis Ende Jänner die alten Lizenzen?', false],
    ])('stays in any case if people have decided it: %s', (said, isDecided) => {
        const decision = note('decision', 'Kündigung der alten Lizenzen bis Ende Jänner', 740)
        const task = note('task', 'Kündigung der alten Lizenzen (by Sun, Jan 31, 2027)', 740, 'Ben Kaya')
        expect(update([decision, task], { passages: [passage('Anna', 740, said)] })).toHaveLength(isDecided ? 2 : 1)
    })

    it('goes when the task arrives', () => {
        const suggestions = updateSuggestions({ suggestions: [], found: [repeated], handled: [], range, today: MONDAY })
        expect(suggestions).toHaveLength(1)
        expect(update([repeated, cartons], { suggestions })).toEqual([`task: ${cartons.text}`])
    })

    it('stays if the task was given somewhere else in the conversation', () => {
        expect(update([note('decision', repeated.text, 740), note('task', cartons.text, 200, 'Miriam Kaya')])).toHaveLength(2)
    })

    it('counts for notes as well: they are for what is no task', () => {
        const cabinets = note('task', 'Entsorgung der alten Schränke erledigen (by Tue, Dec 15, 2026)', 740, 'Miriam Kaya')
        expect(update([cabinets, note('point', 'Entsorgung der alten Schränke durch Miriam mit einer Frist bis morgen', 740)])).toHaveLength(1)
        // This one says more
        const budget = note('task', 'Budget mit der Leitung klären', 740, 'Anna Berger')
        expect(update([budget, note('point', 'Budget: Anna klärt es mit der Leitung, für neue Möbel fehlen 8.000 Euro', 740)])).toHaveLength(2)
    })
})

// Real suggestions of a local model about a meeting of eight, and what two moderators had written down until then
describe('what somebody has written down already', () => {
    const range = { from: 0, to: 600 }
    const contract = note('task', 'Vertrag für das Buchungsprogramm einholen und an alle schicken (bis Fr., 1. Jan. 2027)', 180, 'Jonas Wolf')
    const shown = (found, written, more = {}) => withoutIds(updateSuggestions({ suggestions: [], found, handled: [], written: written.map(note => [note]), range, today: MONDAY, ...more }))

    it.each([
        ['decision', 'Die Eröffnung des neuen Bürgerservice findet am fünfzehnten März statt', 86, '', 'Der neue Bürgerservice eröffnet am 15. März.', 86],
        ['decision', 'Alle sind mit dem ersten Programm einverstanden', 168, '', 'Für die Terminbuchung im Internet nehmen wir das erste Programm (12.000 Euro im Jahr).', 168],
        ['task', 'Presseausendung (bis Mi., 30. Dez. 2026)', 101, 'Sofia Novak', 'Presseaussendung zur Eröffnung schreiben (bis Mi., 30. Dez. 2026)', 101],
        ['task', 'schicke in an alle (bis Fr., 1. Jan. 2027)', 212, 'Jonas Wolf', contract.text, 180],
        // Speech recognition had misunderstood the main word
        ['task', 'rufe die Firma für die Rüstung an (bis Sa., 26. Dez. 2026)', 403, 'Miriam Kaya', 'Firma für die Lüftung anrufen, sie muss vor der Abnahme repariert sein (bis Sa., 26. Dez. 2026)', 403],
        ['point', 'Das Budget beträgt noch 18.000 Euro', 297, '', 'Für heuer sind noch 18.000 Euro da.', 306],
        ['point', 'Das erste Buchungsprogramm kostet zwölftausend Euro im Jahr', 135, '', 'Das erste Programm kostet 12.000 Euro im Jahr, das zweite 8.000.', 150],
    ])('is not suggested in other words: %s “%s”', (kind, text, at, person, own, ownAt) => {
        expect(shown([note(kind, text, at, person)], [note(kind, own, ownAt, person)])).toEqual([])
    })

    it('is no key point either, wherever it stands', () => {
        const sessel = note('point', 'Die alten Sessel bleiben, neue Tische werden gekauft.', 326)
        expect(shown([sessel], [note('decision', 'Die alten Sessel bleiben, gekauft werden nur neue Tische.', 320)])).toEqual([])
        // This one says more
        const more = note('point', 'Die alten Sessel bleiben, dadurch sparen wir ungefähr sechstausend Euro.', 326)
        expect(shown([more], [note('decision', 'Die alten Sessel bleiben.', 320)])).toEqual([more])
    })

    it.each([
        ['a decision that only stands there as a note', note('decision', 'Die alten Sessel bleiben, neue Tische werden gekauft.', 326), note('point', 'Weil die alten Sessel bleiben und wir nur neue Tische kaufen, sparen wir 6.000 Euro.', 326)],
        ['something else about the same topic', note('point', 'Der große Saal ist am 17. Februar schon belegt', 244), note('task', 'Großen Saal für den 10. und 18. Februar reservieren', 268, 'David Lang')],
        ['other numbers', note('point', 'Tische kosten 22.000', 306), note('point', 'Das Budget: 18.000', 306)],
        ['the same words much later', note('decision', 'Der neue Bürgerservice eröffnet im April', 500), note('decision', 'Der neue Bürgerservice eröffnet am 15. März.', 86)],
        ['a task of somebody else', note('task', 'Einladungen an alle Angemeldeten verschicken', 187, 'Anna Berger'), contract],
    ])('does not hide %s', (name, found, written) => {
        expect(shown([found], [written])).toEqual([found])
    })

    it('hides one suggestion each: two tasks of one person may sound alike', () => {
        const invitation = note('task', 'Einladungen an alle schicken', 187, 'Jonas Wolf')
        expect(shown([invitation, note('task', 'Vertrag einholen und schicken', 180, 'Jonas Wolf')], [contract])).toEqual([invitation])
    })

    it('counts as it stands there now, and as it was suggested', () => {
        const suggested = note('point', 'Jeder fünfte Termin verfällt', 150)
        const written = [[suggested, note('point', 'Erinnerungen sind wichtig', 150)]]
        expect(shown([note('point', 'Es verfällt jeder fünfte Termin im Jahr', 150), note('point', 'Die Erinnerungen sind sehr wichtig für uns', 150)], [], { written })).toEqual([])
    })

    it('only hides more than what was dismissed: that may have been wrong, and now it is right', () => {
        const wrong = note('task', 'schicke in an alle (bis Fr., 1. Jan. 2027)', 212, 'Jonas Wolf')
        expect(shown([contract], [], { handled: [[wrong]] })).toEqual([contract])
        expect(shown([contract], [wrong])).toEqual([])
    })
})

describe('pairs of notes', () => {
    it('are made of the most similar ones, and each is used once', () => {
        const [a, b] = [note('task', 'Angebot für den Drucker einholen', 740), note('task', 'Angebot für den Server einholen', 740)]
        const c = note('task', 'Angebot für den Server einholen, bis Freitag', 740)
        expect(pairUp([a, b], [c, a])).toEqual([[a, a], [b, c]])
        expect(pairUp([a], [c])).toEqual([[a, c]])
        expect(pairUp([a], [note('point', 'Angebot für den Drucker', 740)])).toEqual([])
    })
})

describe('what was said there', () => {
    it('are the sentences that fit best', () => {
        expect(quoteFor(note('task', 'zwei Angebote einholen, bis Mittwoch', 740), PASSAGES))
            .toBe('Aus meiner Sicht fehlen uns noch zwei Angebote von den Lieferanten. Die könnte ich bis Mittwoch einholen.')
        expect(quoteFor(note('decision', 'Start im März', 100), PASSAGES)).toBe('Beschließen wir den Start am 1. März? Gut, dann ist das beschlossen.')
        expect(quoteFor(note('point', 'Etwas ganz anderes', 712), PASSAGES)).toBe('Ich übernehme die Abstimmung mit der Personalabteilung bis Freitag.')
        expect(quoteFor(note('point', 'die Abstimmung', 715), PASSAGES)).toBe('Ich übernehme die Abstimmung mit der Personalabteilung bis Freitag.')
        expect(quoteFor(note('point', 'Vor dem ersten Wort', 5), PASSAGES)).toBe('')
    })
})

describe('the part the AI reads', () => {
    const long = Array.from({ length: 30 }, (_, i) => passage(`P${i % 2}`, i * 60, 'x'.repeat(980)))

    it('is everything as long as it fits', () => {
        const { text, passages, next } = windowFrom(PASSAGES, 0)
        expect(text).toBe('Anna Berger (00:01:40 - 00:01:49)\n' + PASSAGES[0].text + '\nJonas Wolf (00:11:52 - 00:12:01)\n' + PASSAGES[1].text + '\nMiriam Kaya (00:12:20 - 00:12:29)\n' + PASSAGES[2].text)
        expect(passages).toHaveLength(3)
        expect(next).toBeNull()
    })

    it('moves on with a good overlap when the text gets longer', () => {
        const first = windowFrom(long, 0)
        expect(first.text.length).toBeLessThanOrEqual(12_000)
        // Half of it is read again: what the AI overlooks once, it may find the second time
        expect(first.next).toBe(first.passages[6].start)
        const second = windowFrom(long, first.next)
        expect(second.passages[0].start).toBe(first.next)
        const read = new Set()
        let since = 0
        for (let i = 0; since !== null && i < 9; i++) {
            const { passages, next } = windowFrom(long, since)
            passages.forEach(passage => read.add(passage))
            since = next
        }
        expect(since).toBeNull()
        expect(read.size).toBe(long.length)
    })
})

describe('a long speech', () => {
    const sentence = (i) => `Das ist der Satz mit der Nummer ${i} in dieser langen Rede. `
    const speech = (count) => ({ name: 'Anna', start: 100, end: 100 + count * 4, text: Array.from({ length: count }, (_, i) => sentence(i)).join('').trim() })

    it('is cut between sentences, with times in between', () => {
        const pieces = cutPassages([speech(60), PASSAGES[0]])
        expect(pieces.length).toBeGreaterThan(2)
        expect(pieces.at(-1)).toEqual(PASSAGES[0])
        const parts = pieces.slice(0, -1)
        expect(parts.map(({ text }) => text).join(' ')).toBe(speech(60).text)
        parts.forEach(({ text }) => { expect(text.length).toBeLessThanOrEqual(1500); expect(text).toMatch(/\.$/) })
        expect(parts[0].start).toBe(100)
        expect(parts.at(-1).end).toBe(340)
        expect(parts[1].start).toBe(parts[0].end)
        expect(parts[1].start).toBeGreaterThan(180)
        expect(parts[1].start).toBeLessThan(220)
    })

    it('is cut at the same places when it goes on', () => {
        const [first] = cutPassages([speech(60)]), [later] = cutPassages([speech(90)])
        expect(later.text).toBe(first.text)
    })

    it('is also cut without any full stop', () => {
        const pieces = cutPassages([{ name: 'A', start: 0, end: 600, text: 'wort '.repeat(800).trim() }])
        expect(pieces.length).toBeGreaterThan(2)
        expect(pieces.map(({ text }) => text).join(' ')).toBe('wort '.repeat(800).trim())
    })
})

describe('something that is just being written stands there already', () => {
    const CONTRACT = { kind: 'task', text: 'Vertrag für das Buchungsprogramm einholen und an alle schicken (bis Fr., 1. Jan. 2027)', person: 'Jonas Wolf', at: 173 }
    const NOTES = [
        { kind: 'decision', text: 'Für die Terminbuchung im Internet nehmen wir das erste Programm', person: '', at: 158 },
        CONTRACT,
        { kind: 'task', text: 'Neue Tische bestellen (bis Fr., 15. Jan. 2027)', person: 'Miriam Kaya', at: 329 },
    ]
    const twin = (note) => findTwin({ kind: 'task', person: '', at: 175, ...note }, NOTES)

    it('also in other words, whoever is meant to do it', () => {
        expect(twin({ text: 'Vertrag einholen', person: 'Jonas Wolf' })).toBe(CONTRACT)
        expect(twin({ text: 'Den Vertrag einholen und verschicken' })).toBe(CONTRACT)
        expect(twin({ text: CONTRACT.text, person: 'Jonas Wolf' })).toBe(CONTRACT)
    })

    it('but not something else that is said at the same time, by the same person or with one word in common', () => {
        expect(twin({ text: 'Angebote für die Möbel vergleichen', person: 'Jonas Wolf' })).toBeNull()
        expect(twin({ text: 'Mit der Technik klären, ob das Programm auf dem Handy läuft', person: 'Lukas Gruber' })).toBeNull()
        expect(twin({ text: 'Vertrag einholen', kind: 'question' })).toBeNull()
        expect(twin({ text: 'Vertrag einholen', at: 400 })).toBeNull() // that was a long time ago
    })

    it('and one or two words are not enough to know', () => {
        for (const text of ['', 'Ver', 'Vertrag', 'Den Vertrag']) expect(twin({ text })).toBeNull()
    })
})

it('numbers in a suggestion are written as people write them, otherwise a repetition is not recognized', () => {
    const passages = [passage('Anna', 129, 'Noch kurz zum Geld: Für den Umzug sind fünftausend Euro reserviert.')]
    const found = readSuggestions('### 3 Key points\nFünftausend Euro sind für den Umzug reserviert [00:02:09]', passages)
    expect(found[0].text).toBe('5.000 Euro sind für den Umzug reserviert')
    const written = [[{ kind: 'point', text: 'Budget: 5.000 Euro', person: '', at: 129 }]]
    expect(updateSuggestions({ suggestions: [], found, handled: [], written, range: { from: 0, to: 200 }, passages })).toEqual([])
})

describe('somebody writes about something else than the proposed sentence', () => {
    const SAID = [
        passage('Petra', 100, 'Jonas, kannst du bitte drei Angebote von Umzugsfirmen einholen?'),
        passage('Anna', 129, 'Noch kurz zum Geld: Für den Umzug sind fünftausend Euro reserviert.'),
        passage('Miriam', 149, 'Und was passiert mit dem alten Kopierer?'),
    ]
    const timeOf = (text, at = 149) => findTimeOf({ kind: 'point', text, person: '', at }, SAID)

    it('then it has the time of what it is about', () => {
        expect(timeOf('Für den Umzug sind 5.000 Euro reserviert')).toBe(129)
        expect(timeOf('Angebote von Umzugsfirmen einholen')).toBe(100)
    })

    it('also with a single word in common, if the person of the task has said it: names of companies are often misheard', () => {
        const passages = [passage('Thomas Reiter', 119, 'Schickst du bitte die neue Adresse an die Druckerei?'), passage('Anna Berger', 161, 'Gut, dann sage ich der Lehrsinnfirma Bescheid.')]
        const task = person => findTimeOf(note('task', 'Der Leasingfirma wegen des Kopierers Bescheid geben', 119, person), passages)
        expect(task('Anna Berger')).toBe(161)
        expect(task('Jonas Wolf')).toBe(119)
    })

    it('but stays where it is if it is about that, or if nothing tells', () => {
        expect(timeOf('Der alte Kopierer wird zurückgegeben')).toBe(149)
        expect(timeOf('Nächstes Treffen am Montag')).toBe(149)
        expect(timeOf('Umzug')).toBe(149) // one word is not enough
        expect(timeOf('Für den Umzug sind 5.000 Euro reserviert', null)).toBeNull()
    })
})

describe('findSaid', () => {
    const passages = [
        passage('Miriam', 60, 'Ja, das mache ich bis Freitag. Die neue Adresse schicke ich an die Druckerei.'),
        passage('Anna', 100, 'Gut, dann sage ich der Leasingfirma Bescheid.'),
    ]
    it('is what somebody writes down in their own words, not what was proposed before', () => {
        expect(findSaid(note('task', 'Der Leasingfirma wegen des Kopierers Bescheid sagen', 60, 'Anna'), passages))
            .toEqual({ at: 100, quote: 'Gut, dann sage ich der Leasingfirma Bescheid.' })
        // Nobody has said that: then nothing stands there instead of something else
        expect(findSaid(note('point', 'Parkplätze fehlen', 60), passages)).toEqual({ at: 60, quote: '' })
    })
})

describe('the AI takes whoever asks for the one who does it', () => {
    const MOVE = [
        { ...passage('Thomas Reiter', 40, 'Jonas, kannst du bitte drei Angebote von Umzugsfirmen einholen?'), end: 45 },
        { ...passage('Jonas Wolf', 47, 'Ja, ich hole die drei Angebote bis Mittwoch ein.'), end: 51 },
        { ...passage('Thomas Reiter', 119, 'Schickst du bitte die neue Adresse an die Druckerei?'), end: 122 },
        { ...passage('Miriam Kaya', 124, 'Ja, das mache ich bis Freitag.'), end: 127 },
        { ...passage('Thomas Reiter', 200, 'Kannst du den Saal reservieren? Ich rufe dann die Technik an.'), end: 206 },
    ]
    const read = lines => readSuggestions(`### 2 Tasks\n${lines.join('\n')}`, MOVE, [], MONDAY)
    const people = lines => read(lines).map(({ person }) => person)

    it('but it is whoever was asked by name, or has answered', () => {
        expect(people(['Thomas Reiter: drei Angebote von Umzugsfirmen einholen [00:00:40]', 'Thomas Reiter: neue Adresse an die Druckerei schicken [00:01:59]'])).toEqual(['Jonas Wolf', 'Miriam Kaya'])
        // Nobody has answered: then nobody knows
        expect(people(['Thomas Reiter: Saal reservieren [00:03:20]'])).toEqual(['Thomas Reiter']) // … but he has promised something as well
        expect(readSuggestions('### 2 Tasks\nThomas Reiter: Adresse schicken [00:01:59]', MOVE.slice(0, 3), [], MONDAY)[0].person).toBe('')
        // Several people are named, and one of them is asked
        const thanks = [{ ...passage('Thomas Reiter', 10, 'Danke, Miriam. Das Budget steht. Und Lukas, kannst du noch den Saal reservieren?'), end: 18 }]
        const ask = line => readSuggestions(`### 2 Tasks\n${line}`, thanks, ['Miriam Kaya', 'Lukas Gruber'], MONDAY)[0].person
        expect(ask('Thomas Reiter: Saal reservieren [00:00:10]')).toBe('Lukas Gruber')
        // … but not for everything he has said
        expect(ask('Thomas Reiter: Budget vorlegen, das steht [00:00:10]')).toBe('Thomas Reiter')
        // Who promises something does it
        expect(people(['Jonas Wolf: drei Angebote einholen [00:00:47]'])).toEqual(['Jonas Wolf'])
    })

    it('also where it names the answer: whoever says “I will” does it', () => {
        // Word for word from a call. Both stood there, and Anna had only asked.
        const HALL = [
            { ...passage('Anna Berger', 49, 'kannst du dich um die Räume kümmern, Jonas'), end: 52 },
            { ...passage('Jonas Wolf', 53, 'Ja, dass übernehme ich. Ich reserviere den großen Saal bis Mittwoch'), end: 58 },
        ]
        const found = readSuggestions('### 2 Tasks\nAnna Berger: Reservierung des großen Saals bis Mittwoch [00:00:53]\nJonas Wolf: Übernahme der Reservierung des großen Saals bis Mittwoch [00:00:53]', HALL, [], MONDAY)
        expect(found.map(({ person }) => person)).toEqual(['Jonas Wolf', 'Jonas Wolf'])
        const shown = updateSuggestions({ suggestions: [], found: found.map((one, i) => ({ ...one, id: `${i}` })), handled: [], range: { from: 0, to: 100 }, passages: HALL, today: MONDAY })
        expect(shown.map(({ person }) => person)).toEqual(['Jonas Wolf'])
    })

    it('… but not where they speak about somebody else, or to them', () => {
        const personOf = (text, task) => readSuggestions(`### 2 Tasks\nAnna Berger: ${task} [00:00:53]`, [{ ...passage('Jonas Wolf', 53, text), end: 58 }], ['Anna Berger'], MONDAY)[0].person
        expect(personOf('Ich reserviere den Saal.', 'Saal reservieren')).toBe('Jonas Wolf')
        expect(personOf('Ich notiere, dass Anna den Saal reserviert.', 'Saal reservieren')).toBe('Anna Berger')
        expect(personOf('Ich notiere, dass du den Saal reservierst.', 'Saal reservieren')).toBe('Anna Berger')
        expect(personOf('Reservierst du den Saal, ich bestelle die Tische.', 'Saal reservieren')).toBe('Anna Berger')
        // A promise, but about something else
        expect(personOf('Ich bestelle die Tische. Der Saal wird auch reserviert.', 'Saal reservieren')).toBe('Anna Berger')
    })

    it('and the same task stands there only once, also if it was read from the question and from the answer', () => {
        const found = read(['Thomas Reiter: drei Angebote von Umzugsfirmen einholen [00:00:40]', 'Jonas Wolf: die drei Angebote einholen, bis Mittwoch [00:00:47]'])
        const update = more => updateSuggestions({ suggestions: [], found: found.map((one, i) => ({ ...one, id: `${i}` })), handled: [], range: { from: 0, to: 300 }, passages: MOVE, today: MONDAY, ...more })
        expect(update().map(({ person, text }) => `${person}: ${text}`)).toEqual([expect.stringMatching(/^Jonas Wolf: die drei Angebote einholen.*2026/)]) // the one with the date
        expect(update({ written: [[note('task', 'Drei Angebote von Umzugsfirmen einholen', 40, 'Jonas Wolf')]] })).toEqual([])
        // Two people who do the same are two tasks
        const both = readSuggestions('### 2 Tasks\nAnna: Team einladen [00:00:47]\nBen: Team einladen [00:00:47]', MOVE, ['Anna', 'Ben'], MONDAY)
        expect(update({ found: both })).toHaveLength(2)
    })
})

describe('where a note comes from', () => {
    const passages = [
        { name: 'Anna', start: 3, end: 9, text: 'Heute geht es um das Sommerfest.' },
        { name: 'Paul', start: 10, end: 16, text: 'Das Fest findet im Stadtpark statt.' },
        { name: 'Eva', start: 300, end: 310, text: 'Der Stadtpark und das Fest, zum zweiten Mal.' },
    ]
    it('the exact time counts, whatever the words say', () => {
        expect(findPassage({ text: 'Fest im Stadtpark', at: 3 }, passages)).toBe(0)
    })
    it('a time that is a little off leads to the words, but not to the same words much later', () => {
        expect(findPassage({ text: 'Fest im Stadtpark', at: 2 }, passages)).toBe(1)
    })
    it('without a time nobody knows', () => {
        expect(findPassage({ text: 'Fest im Stadtpark', at: null }, passages)).toBe(-1)
        expect(findPassage({ text: 'Fest', at: 3 }, [])).toBe(-1)
    })
})

describe('whoever is asked by name has the task', () => {
    const ALL = ['Ben Wolf', 'Anna Berger', 'Clara Huber']
    const talk = (...lines) => lines.map(([name, text], i) => ({ ...passage(name, 10 + 8 * i, text), end: 15 + 8 * i }))
    const personOf = (lines, person = '', people = ALL, task = 'Tische bestellen') => readSuggestions(`### 2 Tasks\n${person && `${person}: `}${task} [00:00:10]`, talk(...lines), people, MONDAY)[0].person
    const ASKED = ['Ben Wolf', 'Anna, kannst du die Tische bestellen?']

    it.each([
        ['and promises it', [ASKED, ['Anna Berger', 'Ja, mache ich.']]],
        ['and nobody objects', [ASKED, ['Clara Huber', 'Nächster Punkt.']]],
        ['… also in a sentence beside it', [['Ben Wolf', 'Wir brauchen noch jemanden, der die Tische bestellt. Anna, könntest du?']]],
        ['… and formally', [['Ben Wolf', 'Frau Berger, bestellen Sie bitte die Tische.']]],
        ['… and says no at first', [ASKED, ['Anna Berger', 'Heute kann ich nicht, aber morgen mache ich das.']]],
    ])('%s', (_, lines) => {
        expect(personOf(lines)).toBe('Anna Berger')
        expect(personOf(lines, 'Ben Wolf')).toBe('Anna Berger')
        expect(personOf(lines, 'Anna Berger')).toBe('Anna Berger')
    })

    it.each([
        ['somebody only talks about her', [['Ben Wolf', 'Anna bestellt sonst immer die Tische.']]],
        ['somebody else shall ask her', [['Ben Wolf', 'Kannst du Anna fragen, ob sie die Tische bestellt?']]],
        ['we', [['Ben Wolf', 'Wir müssen noch die Tische bestellen.']]],
        ['she says no', [ASKED, ['Anna Berger', 'Nein, das schaffe ich leider nicht.']]],
        ['… shortly', [ASKED, ['Anna Berger', 'Leider nein.'], ['Ben Wolf', 'Gut.']]],
        ['two are asked', [['Ben Wolf', 'Anna, könntest du die Tische bestellen, oder du, Clara?']]],
        ['she is only thanked beside it', [['Ben Wolf', 'Danke, Anna. Könnte jemand bitte die Tische bestellen?']]],
    ])('nobody if %s', (_, lines) => expect(personOf(lines)).toBe(''))

    it('nobody if she says no, whomever the AI has named', () => {
        expect(personOf([ASKED, ['Anna Berger', 'Nein, das schaffe ich nicht.']], 'Anna Berger')).toBe('')
    })

    it.each([
        ['Das mache ich, Anna hat schon so viel.', 'Clara Huber'], ['Ich kann die Tische bestellen.', 'Clara Huber'], ['Lass nur, ich übernehme das.', 'Clara Huber'], ["I'll do it, Anna is swamped.", 'Clara Huber'],
        // In case of doubt nobody
        ['Nein, Anna ist nächste Woche auf Urlaub.', ''], ['Anna ist heute gar nicht da.', ''], ['Wie viele brauchen wir denn?', ''], ['Ich schreibe das gleich auf.', ''], ['Sie hat schon genug zu tun.', ''],
    ])('whoever takes it on, not whoever was asked: %s', (text, expected) => {
        for (const ai of ['', 'Ben Wolf']) expect(personOf([ASKED, ['Clara Huber', text]], ai)).toBe(expected)
    })

    it('… also if she says no, or thanks for it', () => {
        expect(personOf([ASKED, ['Clara Huber', 'Das mache ich.'], ['Anna Berger', 'Super.']], 'Anna Berger')).toBe('Clara Huber')
        expect(personOf([ASKED, ['Anna Berger', 'Da bin ich auf Urlaub.'], ['Clara Huber', 'Dann mache ich es.']], 'Anna Berger')).toBe('Clara Huber')
        expect(personOf([ASKED, ['Anna Berger', 'Nein, tut mir leid.'], ['Ben Wolf', 'Gut, dann mache ich es selbst.']])).toBe('Ben Wolf')
        // Both want to: nobody knows
        expect(personOf([ASKED, ['Clara Huber', 'Das mache ich.'], ['Anna Berger', 'Nein, nein, das mache ich.']])).toBe('')
    })

    it.each([
        'Nein, tut mir leid.', 'Nein, da bin ich auf Urlaub.', 'Leider nein, da habe ich Dienst.', 'Lieber nicht.', 'Eher nicht.', 'Da kann ich nicht.', 'Das schaffe ich nicht.', 'Das schaffe ich leider nicht.', 'Da muss ich passen.', 'Puh, das geht sich nicht aus.', 'Tut mir leid, ich bin krank.', 'Nein, ich fahre da weg.',
        "No, I'm on holiday.", "I'm afraid not.", "Sorry, I can't.", "I can't, sorry.", "I'd rather not.", 'Not me, please.',
    ])('nobody after a no: %s', (text) => {
        for (const ai of ['', 'Ben Wolf', 'Anna Berger']) expect(personOf([ASKED, ['Anna Berger', text]], ai)).toBe('')
        const [asked, answer] = talk(ASKED, ['Anna Berger', text])
        expect(findMeant('task', [asked, answer], ALL, MONDAY)?.person ?? '').toBe('')
    })

    it.each(['Ja, gern.', 'Nein, kein Problem, das mache ich.', 'Klar, bis Freitag.', 'Mach ich.', 'Heute nicht, aber morgen mache ich das.', "Sure, I'll do it.", 'Ja, das schaffe ich.'])('she has it after a yes: %s', (text) => {
        for (const ai of ['', 'Ben Wolf', 'Anna Berger']) expect(personOf([ASKED, ['Anna Berger', text]], ai)).toBe('Anna Berger')
        expect(findMeant('task', talk(ASKED, ['Anna Berger', text]), ALL, MONDAY)?.person).toBe('Anna Berger')
    })

    it('nobody if there are two Annas, but the one with this surname', () => {
        const people = [...ALL, 'Anna Kern']
        expect(personOf([ASKED], '', people)).toBe('')
        expect(personOf([['Ben Wolf', 'Frau Kern, können Sie die Tische bestellen?']], '', people)).toBe('Anna Kern')
    })

    it('not whoever gets it, or is told about it', () => {
        expect(personOf([['Clara Huber', 'Ich warte auf die Liste der Tische, die schaue ich dann durch.']], 'Ben Wolf', ALL, 'Liste der Tische an Clara schicken')).toBe('Ben Wolf')
        expect(personOf([['Ben Wolf', 'Anna, kannst du die Tische sehen?']], '', ALL, 'Tische für Anna bestellen')).toBe('')
        expect(personOf([['Ben Wolf', 'Anna, ich bestelle die Tische.']], 'Ben Wolf')).toBe('Ben Wolf')
        expect(personOf([ASKED], 'Clara Huber')).toBe('Clara Huber')
    })
})

describe('a task "bis nächsten Freitag"', () => {
    const WEDNESDAY = new Date(2026, 11, 30)
    const talk = (said) => [{ ...passage('Anna Berger', 10, said), end: 15 }]
    const read = (said, task) => readSuggestions(`### 2 Tasks\nAnna Berger: ${task} [00:00:10]`, talk(said), [], WEDNESDAY)[0].text

    it('comes with the date, and what else it may mean is known', () => {
        const said = 'Das Protokoll schicke ich bis nächsten Freitag.'
        expect(read(said, 'Protokoll bis nächsten Freitag schicken')).toBe('Protokoll schicken (by Fri, Jan 8, 2027)')
        const both = { said: 'nächsten Freitag', due: '2027-01-08', other: '2027-01-01' }
        expect(findOtherMeaning('2027-01-08', 10, talk(said), WEDNESDAY)).toEqual(both)
        expect(findOtherMeaning('2027-01-01', 10, talk(said), WEDNESDAY)).toEqual(both)
        expect(findOtherMeaning('2027-01-09', 10, talk(said), WEDNESDAY)).toBeNull()
        expect(findOtherMeaning('2027-01-08', 100, talk(said), WEDNESDAY)).toBeNull()
    })

    it('… also if only the answer says so, after a long speech', () => {
        const long = [
            { ...passage('Ben Wolf', 10, 'Anna, kannst du das Protokoll schicken? Und dann noch zu den Bänken.'), end: 70 },
            { ...passage('Anna Berger', 72, 'Ja, das mache ich bis nächsten Freitag.'), end: 76 },
        ]
        expect(readSuggestions('### 2 Tasks\nBen Wolf: Protokoll bis nächsten Freitag schicken [00:00:10]', long, [], WEDNESDAY)[0]).toMatchObject({ text: 'Protokoll schicken (by Fri, Jan 8, 2027)', person: 'Anna Berger' })
    })

    it('keeps its words if nobody has said it like this: then nobody could tell why', () => {
        expect(read('Das Protokoll schicke ich in den nächsten Tagen.', 'Protokoll bis nächsten Freitag schicken')).toBe('Protokoll bis nächsten Freitag schicken')
    })
})
