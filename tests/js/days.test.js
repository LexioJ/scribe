import { afterEach, describe, expect, it } from 'vitest'
import { dropDays, nameDays } from '../../src/utils/days.js'

/** Tuesday */
const TODAY = new Date(2026, 8, 29, 17)
const say = (text, today = TODAY) => nameDays(text, today)

describe('a day in a task gets its date, and keeps its words', () => {
    it.each([
        ['Die Preistafel am Samstag umschreiben', 'Die Preistafel am Samstag (3. Okt.) umschreiben'],
        ['Den Auftrag morgen unterschreiben', 'Den Auftrag morgen (30. Sept.) unterschreiben'],
        ['Morgen früh den Schlüssel holen', 'Morgen früh (30. Sept.) den Schlüssel holen'],
        ['Übermorgen anrufen', 'Übermorgen (1. Okt.) anrufen'],
        ['Heute Abend absperren', 'Heute Abend (29. Sept.) absperren'],
        ['Den Dienstplan bis Freitag in einer Woche aushängen', 'Den Dienstplan bis Freitag in einer Woche (9. Okt.) aushängen'],
        ['Einladungen am übernächsten Montag verschicken', 'Einladungen am übernächsten Montag (12. Okt.) verschicken'],
        ['Antrag in 14 Tagen einreichen', 'Antrag in 14 Tagen (13. Okt.) einreichen'],
        ['Antrag in vierzehn Tagen einreichen', 'Antrag in vierzehn Tagen (13. Okt.) einreichen'],
        ['Nächste Woche Donnerstag die Türen ölen', 'Nächste Woche Donnerstag (8. Okt.) die Türen ölen'],
        ['Am zwölften den Raum aufsperren', 'Am zwölften (12. Okt.) den Raum aufsperren'],
        ['Den Bericht bis zum 12. schicken', 'Den Bericht bis zum 12. (12. Okt.) schicken'],
        ['Am Samstagvormittag aufbauen', 'Am Samstagvormittag (3. Okt.) aufbauen'],
        ['Tür richten (am Samstag)', 'Tür richten (am Samstag, 3. Okt.)'],
        ['Call Leonie on Thursday', 'Call Leonie on Thursday (Oct 1)'],
        ['Call Leonie tomorrow morning', 'Call Leonie tomorrow morning (Sep 30)'],
        ['Send the form a week from Friday', 'Send the form a week from Friday (Oct 9)'],
        ['Hang up the plan Friday week', 'Hang up the plan Friday week (Oct 9)'],
        ['Bring the keys in two weeks', 'Bring the keys in two weeks (Oct 13)'],
        ['Meet the plumber on the 12th', 'Meet the plumber on the 12th (Oct 12)'],
        ['Put in the drinks order on the twentieth', 'Put in the drinks order on the twentieth (Oct 20)'],
        ['Print the poster for Saturday', 'Print the poster for Saturday (Oct 3)'],
    ])('%s', (text, expected) => { expect(say(text)).toBe(expected) })

    it('a number this month does not have is in the next one', () => {
        expect(say('Den Bus am 31. reservieren', new Date(2026, 8, 30))).toBe('Den Bus am 31. (31. Okt.) reservieren')
        expect(say('Die Rechnung am 28. bezahlen')).toBe('Die Rechnung am 28. bezahlen')
    })
    it('with the year, if it is another one', () => {
        expect(say('Am Samstag abbauen', new Date(2026, 11, 29))).toBe('Am Samstag (2. Jan. 2027) abbauen')
    })
    it('“next Friday” only where everybody means the same day', () => {
        expect(say('Call the bank next Friday')).toBe('Call the bank next Friday')
        expect(say('Call the bank next Monday')).toBe('Call the bank next Monday (Oct 5)')
        expect(say('Am nächsten Freitag anrufen')).toBe('Am nächsten Freitag anrufen')
    })
    it.each([
        'Jeden Montag den Müll hinausstellen', 'Take out the bins every Monday', 'Das Protokoll vom letzten Dienstag schicken', 'Den Bericht einholen (bis Mi., 30. Sept. 2026)',
        'Das Angebot vom 3. Oktober am Montag prüfen', 'Plan until March 12 on Monday', 'Den Raum reservieren', 'Am Morgen lüften', 'Am nächsten Morgen lüften', 'Den Aufzug zum dritten Stock prüfen', 'Fix the lamp on the 3rd floor', 'Change the lamp on the third floor', 'Lock up on the third attempt', 'Die Ferien vorbereiten',
    ])('nothing happens: %s', (text) => { expect(say(text)).toBe(text) })
    it('or if nobody knows the day of the recording', () => { expect(say('Am Samstag abbauen', null)).toBe('Am Samstag abbauen') })
    it('twice changes nothing', () => { expect(say(say('Am Samstag abbauen'))).toBe('Am Samstag (3. Okt.) abbauen') })
})

/** A wrong date is worse than none: whoever reads it later believes it. Found by the final reviewer in 15,870 real answers, or thought up. Thursday */
describe('words that are no day, or not certainly this one, stay as they are', () => {
    const THURSDAY = new Date(2026, 9, 1)
    it.each([
        // A number that counts something
        'Geschenk zum 18. Geburtstag besorgen', 'Zum zweiten Angebot nachfragen', 'Kommentar zum 3. Punkt schreiben', 'Lampe am dritten Fenster tauschen', 'Am dritten großen Fenster die Lampe tauschen', 'Get an offer from the third supplier', 'Correct the typo on the fourth slide', 'Put a lamp on the fifth and sixth table',
        'Zum ersten Schultag nach den Sommerferien 2027 einladen', 'Am ersten Freitag im Monat aufsperren', 'Beim Angebot zum zweiten Mal nachfragen', 'Am zweiten weiterarbeiten', 'Am fünften der Fenster den Griff tauschen',
        // Another week or month
        'Übernächste Woche (KW 42) am Freitag den Raum putzen', 'Am Mittwoch in 14 Tagen liefern', 'Am Montag in einem Monat anrufen', 'Call the plumber two weeks from Monday', 'A week from tomorrow, call the bank', 'Morgen in einer Woche anrufen', 'Mittwoch in einer Woche liefern', 'Am übernächsten Freitag den Raum putzen', 'Pay the rent on Monday in a month', 'Diesen Dienstag abrechnen', 'Am Freitag in KW 44 aufbauen', 'Die Bänke Ende des Monats am Freitag holen', 'Bring the van the week after next on Friday',
        // Something that is over
        'Send out the minutes from Monday', 'Upload the photos from Saturday’s party', "Upload Saturday's photos on Monday's page", 'Rechnung vom Einsatz am Dienstag schicken', 'Klären, warum am Sonntag niemand da war', 'Upload the photos of the party on Saturday', 'Die Fotos der Feier am Samstag hochladen', 'Give back the chairs borrowed on Saturday', 'Die am Samstag geliehenen Stühle zurückgeben', 'Find out who was there on Sunday', 'Den Bericht über das Fest am Samstag schreiben', 'Send the invoice for the job on Tuesday',
        // Again and again
        'Alle zwei Wochen am Donnerstag kommen', 'Hold the Zoom session on Sunday mornings', 'Clean the room on Fridays', 'Zweimal in zwei Wochen gießen', 'Am Montag und jeden weiteren Tag gießen',
        // Beside a day, or one of two
        'Den Saal am Freitag vor Weihnachten schmücken', 'Clean the hall on Saturday after the fair', 'Am Montag oder Dienstag anrufen', 'Call them on Monday or Tuesday', 'Am Tag nach dem Fest am Samstag putzen', 'In zehn Tagen oder so nachfragen',
        // What stands behind it says which one it is
        'Am Samstag im Advent den Stand aufbauen', 'Am Samstag im Dezember aufsperren', 'Am Montag in der Karwoche putzen', 'Für Montag in der ersten Ferienwoche einteilen', 'Am Freitag des Umzugs den Wagen holen', 'Am Samstag in den Osterferien putzen', 'Am Freitag in der Fastenzeit kochen', 'Am Montag im nächsten Monat anrufen', 'Den Saal am Samstag zu Ostern schmücken',
        'Set up the stall on Saturday in Advent', 'Open the hall on Saturday in December', 'Clean the hall on Monday in the first week of the holidays', 'Close the office on Monday during the holidays', 'Decorate the hall on Sunday at Easter',
        // The day is named in words
        'Visit Edith on Sunday the fourteenth of February', 'Visit Edith on Sunday, the fourteenth of February', 'Check who is there for Thursday the eleventh', 'Call them on Monday about March ninth', 'Am Sonntag, dem vierzehnten Februar, aufsperren', 'Am Sonntag, den 14., aufsperren', 'Am Montag wegen dem dritten März anrufen',
        // This day or the one in a week, and a week or eight days
        'Am Donnerstag die Schlüssel abholen', 'Pick up the keys on Thursday', 'In acht Tagen auf die Baustelle kommen', 'In 8 Tagen nachfragen',
        // A time that begins before
        'Von Dienstag bis Donnerstag den Stand betreuen', 'Cover the desk from Monday until Wednesday',
        // Done
        'Lisa hat am Montag schon bezahlt, Mahnung stornieren', 'Rosa already paid the florist on Monday, so cancel the reminder',
        // As long as it takes, a night of two days, and a title
        'Repair the roof in two days, not in five', 'Das Dach in drei Tagen decken', 'Die Nacht auf Samstag durcharbeiten', 'Open the stall at midnight on Saturday', 'Die Broschüre „Energie für übermorgen“ auflegen', 'Put up the poster “See you on Monday”',
        // No day at all
        'Für den Morgen Kaffee kochen', 'Das Frühstück für Morgen und Mittag planen', 'Den Raum in zwei Tagen Arbeit streichen', 'Do it in two days of work',
    ])('%s', (text) => { expect(say(text, THURSDAY)).toBe(text) })
    it.each([
        ['Den Raum am Freitag putzen', 'Den Raum am Freitag (2. Okt.) putzen'],
        ['Am Freitag im Vereinsheim aufsperren', 'Am Freitag (2. Okt.) im Vereinsheim aufsperren'],
        ['Am Freitag in der Werkstatt den Wagen holen', 'Am Freitag (2. Okt.) in der Werkstatt den Wagen holen'],
        ['Meet the plumber on Friday in the hall', 'Meet the plumber on Friday (Oct 2) in the hall'],
        ['Die Fotos am Freitag hochladen', 'Die Fotos am Freitag (2. Okt.) hochladen'],
        ['Send the minutes on Monday', 'Send the minutes on Monday (Oct 5)'],
        ['Close the office\u2019s books on Friday', 'Close the office\u2019s books on Friday (Oct 2)'],
        ['Send the report to the council by the 12th', 'Send the report to the council by the 12th (Oct 12)'],
        ['Call the landlord on the 31st', 'Call the landlord on the 31st (Oct 31)'],
        ['Be there on Sunday at half past six', 'Be there on Sunday (Oct 4) at half past six'],
        ['Freitag in einer Woche liefern', 'Freitag in einer Woche (9. Okt.) liefern'],
        ['Nächste Woche (KW 41) am Donnerstag die Türen ölen', 'Nächste Woche (KW 41) am Donnerstag (8. Okt.) die Türen ölen'],
        ['Den Antrag bis zum 15. abgeben', 'Den Antrag bis zum 15. (15. Okt.) abgeben'],
        ['Am zwölften um acht Uhr aufsperren', 'Am zwölften (12. Okt.) um acht Uhr aufsperren'],
        ['Order the drinks on the twentieth', 'Order the drinks on the twentieth (Oct 20)'],
        ['Send the form by the 12th at noon', 'Send the form by the 12th (Oct 12) at noon'],
        ['Bring the keys in two weeks’ time', 'Bring the keys in two weeks’ time (Oct 15)'],
    ])('but still: %s', (text, expected) => { expect(say(text, THURSDAY)).toBe(expected) })
})

/** The AI shortens: "am Donnerstag drauf, also dem fünfzehnten" becomes "am Donnerstag" */
describe('what was said about this day has to agree', () => {
    const WEDNESDAY = new Date(2026, 9, 7), TASK = 'Dem Monteur am Donnerstag aufschließen', DATED = 'Dem Monteur am Donnerstag (8. Okt.) aufschließen'
    it.each([
        'Wir kommen am Donnerstag drauf. Donnerstag, also der fünfzehnte.', 'Am Donnerstag, dem 15., schließe ich auf.', 'Am Donnerstag in einer Woche schließe ich auf.', 'Nächste Woche, da ist er am Donnerstag da.', 'Ich schließe am Donnerstag nach dem Fest auf.',
    ])('no date: %s', (said) => { expect(nameDays(TASK, WEDNESDAY, [said])).toBe(TASK) })
    it.each([
        'Ich schließe dem Monteur am Donnerstag auf. Das Fest ist am Donnerstag in drei Wochen.', 'Ich schließe am Donnerstag um halb acht auf.', 'Am Donnerstag, das ist der achte, schließe ich auf.', 'Ich schließe auf. Nächste Woche ist etwas anderes. Am Freitag, dem 16., auch.', '',
    ])('a date: %s', (said) => { expect(nameDays(TASK, WEDNESDAY, [said])).toBe(DATED) })
    it('something else on the same day, and nobody repeats what the task is about', () => {
        expect(nameDays('Die Zahlen am Montag liefern', WEDNESDAY, ['Bleibt dabei, am Montag hast du sie.', 'Am Montag kommt einmal im Monat die Seniorenrunde.'])).toBe('Die Zahlen am Montag (12. Okt.) liefern')
        expect(nameDays('Die Zahlen am Montag liefern', WEDNESDAY, ['Am Montag in zwei Wochen hast du sie.'])).toBe('Die Zahlen am Montag liefern')
    })
    it('the same in English, and for tomorrow', () => {
        expect(nameDays('Call them on Thursday', WEDNESDAY, ['I will call them on Thursday the fifteenth.'])).toBe('Call them on Thursday')
        expect(nameDays('Call them tomorrow', WEDNESDAY, ['I will call them two weeks from tomorrow.'])).toBe('Call them tomorrow')
        expect(nameDays('Call them on Thursday', WEDNESDAY, ['I will call them on Thursday.'])).toBe('Call them on Thursday (Oct 8)')
    })
})

describe('the date is left out where texts are compared', () => {
    it.each([['Am Samstag (3. Okt.) abbauen', 'Am Samstag abbauen'], ['Call on Friday (Oct 2)', 'Call on Friday'], ['Am Samstag (2. Jan. 2027) abbauen', 'Am Samstag abbauen'], ['Zwei Tische (rund) holen', 'Zwei Tische (rund) holen']])('%s', (text, expected) => { expect(dropDays(text)).toBe(expected) })
})

describe('in the language of the words, not of the page', () => {
    afterEach(() => { document.documentElement.lang = 'en' })
    it('a German page and an English conversation', () => {
        document.documentElement.lang = 'de-AT'
        expect(say('Call Leonie on Thursday')).toBe('Call Leonie on Thursday (Oct 1)')
        expect(say('Am Samstag abbauen', new Date(2026, 11, 29))).toBe('Am Samstag (2. Jän. 2027) abbauen')
    })
})
