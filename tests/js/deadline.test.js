import { describe, expect, it } from 'vitest'
import { dateLine, takeDeadline, findNextWeekdays } from '../../src/utils/deadline.js'

const MONDAY = new Date(2026, 11, 14, 9, 30)
const THURSDAY = new Date(2026, 11, 17)
const SATURDAY = new Date(2026, 11, 26)
const take = (text, today = MONDAY) => { const { text: rest, due } = takeDeadline(text, today); return [rest, due] }

describe('until when, in the words of a conversation', () => {
    // Most of these are what a local model wrote about a conversation with many deadlines
    it.each([
        ['Angebote der Speditionen einholen bis Mittwoch', 'Angebote der Speditionen einholen', '2026-12-16'],
        ['Entsorgung der alten Schränke erledigen bis morgen', 'Entsorgung der alten Schränke erledigen', '2026-12-15'],
        ['Alte Tische bis morgen aus den Häusern entfernen', 'Alte Tische aus den Häusern entfernen', '2026-12-15'],
        ['Texte bis übermorgen schreiben', 'Texte schreiben', '2026-12-16'],
        ['Mietvertrag für das neue Lager unterschrieben bis zum 15. Januar senden', 'Mietvertrag für das neue Lager unterschrieben senden', '2027-01-15'],
        ['Rücksendung unterschriebener Mietvertrag bis zum fünfzehnten Jänner', 'Rücksendung unterschriebener Mietvertrag', '2027-01-15'],
        ['Kündigung der alten Lizenzen bis einunddreißigsten Jänner', 'Kündigung der alten Lizenzen', '2027-01-31'],
        ['Koordination dafür, dass alle Räume bis zum 3. Februar leer sind', 'Koordination dafür, dass alle Räume leer sind', '2027-02-03'],
        ['Einladung an alle Mitarbeiter schreiben bis Ende der Woche', 'Einladung an alle Mitarbeiter schreiben', '2026-12-18'],
        ['Einladung bis Ende nächster Woche schreiben', 'Einladung schreiben', '2026-12-25'],
        ['Schlüsselliste bis Ende Januar fertigstellen', 'Schlüsselliste fertigstellen', '2027-01-31'],
        ['Kündigung der alten Lizenzen (bis Ende Jänner)', 'Kündigung der alten Lizenzen', '2027-01-31'],
        ['Liste bis Ende Februar 2028 führen', 'Liste führen', '2028-02-29'],
        ['Abrechnung bis Ende des Monats machen', 'Abrechnung machen', '2026-12-31'],
        ['Abrechnung bis Monatsende machen', 'Abrechnung machen', '2026-12-31'],
        ['Abrechnung bis Jahresende machen', 'Abrechnung machen', '2026-12-31'],
        ['Umzugskartons bestellen spätestens am Montag', 'Umzugskartons bestellen', '2026-12-21'],
        ['Umzugskartons spätestens bis Donnerstag bestellen', 'Umzugskartons bestellen', '2026-12-17'],
        ['Protokoll bis kommenden Freitag verschicken', 'Protokoll verschicken', '2026-12-18'],
        ['Protokoll bis Freitag nächster Woche verschicken', 'Protokoll verschicken', '2026-12-25'],
        ['Protokoll bis nächste Woche Mittwoch verschicken', 'Protokoll verschicken', '2026-12-23'],
        ['Protokoll bis Mittwoch nächste Woche verschicken', 'Protokoll verschicken', '2026-12-23'],
        ['Abrechnung bis Ende nächsten Monats machen', 'Abrechnung machen', '2027-01-31'],
        ['Konzept bis in zwei Wochen schreiben', 'Konzept schreiben', '2026-12-28'],
        ['Budget für den Umzug mit der Leitung klären in den nächsten zwei Wochen', 'Budget für den Umzug mit der Leitung klären', '2026-12-28'],
        ['klärt das Budget mit der Leitung in den nächsten zwei Wochen ab', 'klärt das Budget mit der Leitung ab', '2026-12-28'],
        ['innerhalb von drei Tagen antworten', 'antworten', '2026-12-17'],
        ['Antwort innerhalb einer Woche schicken', 'Antwort schicken', '2026-12-21'],
        ['zwei Angebote für die Schulung einholen, bis Mittwoch, 30. Dezember', 'zwei Angebote für die Schulung einholen', '2026-12-30'],
        ['zwei Angebote, bis Mittwoch, den 30.12., einholen', 'zwei Angebote einholen', '2026-12-30'],
        ['Bericht bis 30.12.2026 abgeben', 'Bericht abgeben', '2026-12-30'],
        ['Bericht bis 7.1.27 abgeben', 'Bericht abgeben', '2027-01-07'],
        ['Die hole ich bis Mittwoch ein.', 'Die hole ich ein.', '2026-12-16'],
        ['Bis Freitag die Einladungen an alle verschicken', 'Die Einladungen an alle verschicken', '2026-12-18'],
        ['Ich mache das bis frei Tag', 'Ich mache das', '2026-12-18'],
        ['Ja, das mache ich bis drei Tag', 'Ja, das mache ich', '2026-12-18'],
        ['Freigabe vom Betriebsrat und von Jan bis Freitag einholen', 'Freigabe vom Betriebsrat und von Jan einholen', '2026-12-18'],
        ['Angebote bis Mittwoch einholen, dann vergleichen', 'Angebote einholen, dann vergleichen', '2026-12-16'],
        ['Angebote einholen bis Mittwoch, dann vergleichen', 'Angebote einholen, dann vergleichen', '2026-12-16'],
        ['zwei Angebote einholen und bis Mittwoch an alle schicken', 'zwei Angebote einholen und an alle schicken', '2026-12-16'],
        ['Bilder bis Freitag schicken (bis Freitag)', 'Bilder schicken', '2026-12-18'],
        ['Bilder schicken (bis Freitag, per Mail)', 'Bilder schicken (per Mail)', '2026-12-18'],
        ['Bilder schicken (per Mail, bis Freitag)', 'Bilder schicken (per Mail)', '2026-12-18'],
        ['Ich verschicke heute noch die Einladungen an alle Angemeldeten', 'Ich verschicke die Einladungen an alle Angemeldeten', '2026-12-14'],
        ['ich rufe die Firma für die Lüftung heute noch an', 'ich rufe die Firma für die Lüftung an', '2026-12-14'],
        ['Firma für die Lüftung noch heute anrufen', 'Firma für die Lüftung anrufen', '2026-12-14'],
        // What speech recognition makes of "Jänner"
        ['Ja, ich bestelle die Zische bis spätestens fünfzehnten Jänger', 'Ja, ich bestelle die Zische', '2027-01-15'],
        ['Angebot bis zehnten Nähner schicken', 'Angebot schicken', '2027-01-10'],
        ['Technik klären bis Ende Janer', 'Technik klären', '2027-01-31'],
        // Whoever says so promises it for that day
        ['Ich melde das morgen bei der Technik', 'Ich melde das bei der Technik', '2026-12-15'],
        ['Das erledige ich gleich morgen.', 'Das erledige ich.', '2026-12-15'],
        ['Ich rufe die Firma übermorgen an', 'Ich rufe die Firma an', '2026-12-16'],
        ['Ich schicke das bis morgen', 'Ich schicke das', '2026-12-15'],
    ])('%s', (text, rest, due) => expect(take(text)).toEqual([rest, due]))

    it.each([
        ['get offers from moving companies by Wednesday', 'get offers from moving companies', '2026-12-16'],
        ['take care of disposal of old cabinets by tomorrow', 'take care of disposal of old cabinets', '2026-12-15'],
        ['send signed lease for new storage room by January 15th', 'send signed lease for new storage room', '2027-01-15'],
        ['send signed lease by January fifteenth', 'send signed lease', '2027-01-15'],
        ['send signed lease by the 15th of January', 'send signed lease', '2027-01-15'],
        ['send signed lease by 15 January 2027', 'send signed lease', '2027-01-15'],
        ['write the list by Dec 30, 2026', 'write the list', '2026-12-30'],
        ['send the minutes by Wednesday next week', 'send the minutes', '2026-12-23'],
        ['close the books by the end of next month', 'close the books', '2027-01-31'],
        ['ensure all rooms are empty by February third', 'ensure all rooms are empty', '2027-02-03'],
        ['make list of keys ready by end of January', 'make list of keys ready', '2027-01-31'],
        ['write invitation to all employees out by the end of the week', 'write invitation to all employees out', '2026-12-18'],
        ['order moving boxes no later than Monday', 'order moving boxes', '2026-12-21'],
        ['settle budget for move with management within next two weeks', 'settle budget for move with management', '2026-12-28'],
        ['send the slides (by Friday)', 'send the slides', '2026-12-18'],
        ['send the invitations later today', 'send the invitations', '2026-12-14'],
        ['call the supplier by the end of the day', 'call the supplier', '2026-12-14'],
    ])('%s', (text, rest, due) => expect(take(text)).toEqual([rest, due]))

    it('keeps the words if they tell more than a day', () => {
        for (const text of ['Bestätigung bis Dienstag Mittag verschicken', 'Bestätigung bis Dienstagmittag verschicken', 'Bestätigung bis morgen 17 Uhr schicken', 'Bestätigung bis morgen um 9:30 schicken', 'send the confirmation by Tuesday noon', 'send the confirmation by tomorrow 5 pm']) {
            expect(take(text)).toEqual([text, '2026-12-15'])
        }
        expect(take('Präsentation bis heute Abend schicken')).toEqual(['Präsentation bis heute Abend schicken', '2026-12-14'])
        expect(take('Präsentation noch heute Abend schicken')).toEqual(['Präsentation noch heute Abend schicken', '2026-12-14'])
    })

    it.each([
        // Something else
        'von Montag bis Mittwoch nur vormittags erreichbar sein', 'Dienst Montag bis Mittwoch einteilen', 'Seminar vom 3. bis 5. Februar planen',
        'zwei bis drei Angebote einholen', 'Raum für bis zu 20 Personen suchen', 'Versicherung am Dienstag anrufen', 'Sitzung am Montag vorbereiten',
        'Ich verschiebe das Treffen auf morgen', 'Ich bestelle das Essen für morgen', 'Ich rufe am Montag Morgen an', 'Ich bin morgen im Außendienst', 'Da bin ich morgen nicht da', 'Ich habe morgen einen Termin',
        'Sitzung morgen vorbereiten', 'Ich habe am Morgen Zeit dafür', 'Ich sage allen guten Morgen', 'mich jeden Morgen darum kümmern', 'Die Schlüssel jener Räume bis Ende jener Woche',
        'bis heute nicht bezahlte Rechnungen prüfen', 'Geräte, die heute noch funktionieren, zählen', 'erklären, warum das heute noch nicht geht', 'heute noch keine Entscheidung verlangen', 'heute die Liste durchgehen', 'Umsätze Jänner bis Ende März auswerten', 'innerhalb von zwei Wochen nach Vertragsabschluss zahlen',
        'be available from Monday to Wednesday', 'be on holiday until Friday', 'review the text by Miriam', 'order it by phone',
        // Nobody knows the day
        'Angebote bis nächste Woche einholen', 'Einführungsdatum bis Mitte Januar klären', 'Konzept bis Herbst schreiben', 'bis 2028 Geld beantragen',
        'Plan bis zur nächsten Besprechung zeichnen', 'das in den nächsten Tagen klären', 'finish it by next week',
        // It is tied to something else, and that may be months away
        'Kostüme bis zum Freitag vor der Premiere nähen', 'Saal bis Montag nach dem Fest putzen', 'Karten bis Mittwoch nach Ostern drucken', 'Liste bis Ende der Woche nach den Ferien schreiben', 'Kostüme spätestens am Tag vor der Premiere abholen', 'Bericht bis Freitag danach schicken', 'Plakate bis Ende des Monats vor der Wahl aufhängen',
        'Stand bis Montag im Advent aufbauen', 'Wagen bis Freitag des Umzugs holen', 'Liste bis Freitag in der ersten Ferienwoche schreiben', 'send the list by Monday in Advent',
        'Protokoll bis Montag der Karwoche schicken', 'Protokoll bis Montag in der Woche darauf schicken', 'Protokoll bis Freitag in KW 47 schicken', 'Protokoll bis Montag der übernächsten Woche schicken', 'nach der Begehung innerhalb von 14 Tagen den Bericht schicken',
        'finish the audit by the end of the week after the holidays', 'sew the costumes by the Friday before the premiere', 'send the list by Monday after Easter', 'send the list by the end of the day after tomorrow', 'finish it by the end of the week after next', 'send the list by the end of the month before the election', 'send it by the Friday after that', 'after the inspection, send the report within 14 days',
        // Several, or none that is possible
        'Angebote bis Mittwoch oder Donnerstag einholen', 'Angebote bis Mittwoch oder so einholen', 'Angebote bis 1.2. oder 3.2. einholen', 'Angebote bis Mittwoch und Freitag einholen', 'Angebote bis Mittwoch einholen und bis Freitag verteilen',
        'Liste bis Ende Jänner, Anfang Februar schreiben', 'Angebote bis Dienstag, 30. Dezember einholen', 'Angebote bis 15. Jänner 2025 einholen', 'Angebote bis 31. Februar einholen',
        'Angebote einholen', 'bis Mittwoch', '',
    ])('leaves alone: %s', text => expect(take(text)).toEqual([text, '']))

    it.each([
        // What follows says what has to be done, or at what time
        ['bis Freitag nach dem Schlüssel suchen', 'nach dem Schlüssel suchen', '2026-12-18'], ['bis Freitag nach den Preisen fragen', 'nach den Preisen fragen', '2026-12-18'], ['bis Freitag nach Linz fahren', 'nach Linz fahren', '2026-12-18'],
        ['bis Mittwoch vor Ort nachsehen', 'vor Ort nachsehen', '2026-12-16'], ['Karten bis Freitag vor 10 Uhr abholen', 'Karten vor 10 Uhr abholen', '2026-12-18'], ['bis Freitag der Lehrerin zusagen', 'der Lehrerin zusagen', '2026-12-18'], ['bis Freitag in der Schule anrufen', 'in der Schule anrufen', '2026-12-18'],
        // These have one meaning, whatever follows
        ['Plakate bis zum 12. Januar vor der Sitzung drucken', 'Plakate vor der Sitzung drucken', '2027-01-12'], ['print the posters by January 12 before the meeting', 'print the posters before the meeting', '2027-01-12'], ['bis morgen vor dem Haus kehren', 'vor dem Haus kehren', '2026-12-15'], ['call them by tomorrow after the meeting', 'call them after the meeting', '2026-12-15'],
        ['Liste bis Freitag dieser Woche schreiben', 'Liste schreiben', '2026-12-18'], ['send the list by Friday of this week', 'send the list', '2026-12-18'], ['send the list by Friday this week', 'send the list', '2026-12-18'],
        ['bis Freitag die Woche planen', 'die Woche planen', '2026-12-18'], ['bis Freitag eine Woche Urlaub eintragen', 'eine Woche Urlaub eintragen', '2026-12-18'],
        ['nach dem Schlüssel bis Freitag suchen', 'nach dem Schlüssel suchen', '2026-12-18'], ['call the school by Friday after lunch', 'call the school after lunch', '2026-12-18'], ['send it by Friday before 5', 'send it before 5', '2026-12-18'], ['send the text within two weeks', 'send the text', '2026-12-28'],
    ])('but still a date: %s', (text, rest, due) => expect(take(text)).toEqual([rest, due]))

    it('takes "nächsten Freitag" for the one of next week and "next Friday" for the coming one, but only where somebody looks at it', () => {
        const [text, english] = ['Protokoll bis nächsten Freitag schicken', 'send the minutes by next Friday']
        const guess = (text, today) => { const { text: rest, due } = takeDeadline(text, today, { takesGuesses: true }); return [rest, due] }
        const WEDNESDAY = new Date(2026, 11, 16)
        for (const day of [MONDAY, WEDNESDAY]) {
            expect(guess(text, day)).toEqual(['Protokoll schicken', '2026-12-25'])
            expect(guess(english, day)).toEqual(['send the minutes', '2026-12-18'])
            // Some people mean the other one
            expect([take(text, day), take(english, day)]).toEqual([[text, ''], [english, '']])
        }
        expect(guess('Protokoll bis diesen Freitag schicken', WEDNESDAY)).toEqual(['Protokoll schicken', '2026-12-18'])
        expect(guess('Protokoll bis kommenden Freitag schicken', WEDNESDAY)).toEqual(['Protokoll schicken', '2026-12-18'])
        // Here there is only one
        expect(take(text, SATURDAY)).toEqual(['Protokoll schicken', '2027-01-01'])
        expect(take('Protokoll bis nächsten Mittwoch schicken', THURSDAY)).toEqual(['Protokoll schicken', '2026-12-23'])
        expect(take(english, SATURDAY)).toEqual(['send the minutes', '2027-01-01'])
        // … and here as well: they have said the day
        expect(take('send the minutes by next Friday, the 18th', MONDAY)).toEqual(['send the minutes', '2026-12-18'])
        expect(take('Protokoll bis nächsten Freitag, den 25. schicken', MONDAY)).toEqual(['Protokoll schicken', '2026-12-25'])
        expect(take('Protokoll bis nächsten Freitag, den 20. schicken', MONDAY)[1]).toBe('')
    })

    it('counts a week from a day', () => {
        expect(take('Angebote bis Mittwoch in einer Woche einholen')).toEqual(['Angebote einholen', '2026-12-23'])
        expect(take('get the offers by a week from Wednesday')).toEqual(['get the offers', '2026-12-23'])
        expect(take('Angebote bis Montag in einer Woche einholen')[1]).toBe('') // from today, or from the next one
    })

    it('knows both days', () => {
        const both = [{ said: 'nächsten Freitag', due: '2026-12-25', other: '2026-12-18' }]
        expect(findNextWeekdays('Den schick ich am nächsten Freitag.', MONDAY)).toEqual(both)
        expect(findNextWeekdays('By next Friday.', MONDAY)[0]).toEqual({ said: 'next Friday', due: '2026-12-18', other: '2026-12-25' })
        expect(findNextWeekdays('Bis Freitag, bis nächsten Freitagabend, bis nächste Woche Freitag.', MONDAY)).toEqual([])
        expect(findNextWeekdays('Bis nächsten Freitag.', SATURDAY)).toEqual([])
    })

    it('knows what day it is', () => {
        expect(take('Liste bis Donnerstag schreiben', THURSDAY)).toEqual(['Liste schreiben', '2026-12-24'])
        expect(take('Liste bis diesen Freitag schreiben', THURSDAY)).toEqual(['Liste schreiben', '2026-12-18'])
        expect(take('Liste bis diesen Montag schreiben', THURSDAY)).toEqual(['Liste bis diesen Montag schreiben', ''])
        expect(take('Liste bis Ende November schreiben', THURSDAY)).toEqual(['Liste schreiben', '2027-11-30'])
        expect(take('Liste bis 17. Dezember schreiben', THURSDAY)).toEqual(['Liste schreiben', '2026-12-17'])
        // There is no such day in 2027, and nobody means a day that is more than a year away
        expect(take('Liste bis 29. Februar schreiben', new Date(2027, 0, 5))).toEqual(['Liste bis 29. Februar schreiben', ''])
        expect(take('Liste bis 29. Februar schreiben', new Date(2027, 10, 5))).toEqual(['Liste schreiben', '2028-02-29'])
        // This Monday is over
        expect(take('Liste bis Montag dieser Woche schreiben', THURSDAY)).toEqual(['Liste bis Montag dieser Woche schreiben', ''])
        // On Saturday the week is over, or will be tomorrow
        expect(take('Einladung bis Ende der Woche schreiben', SATURDAY)).toEqual(['Einladung bis Ende der Woche schreiben', ''])
        expect(take('Einladung bis Ende nächster Woche schreiben', SATURDAY)).toEqual(['Einladung schreiben', '2027-01-01'])
    })
})

// What models have written into minutes
describe('a task in the minutes', () => {
    it.each([
        ['Jonas Wolf: Angebote einholen (bis Mittwoch)', 'Jonas Wolf: Angebote einholen (by Wed, Dec 16, 2026)'],
        ['Karim Haddad: Telefon bei der Technik melden (morgen)', 'Karim Haddad: Telefon bei der Technik melden (by Tue, Dec 15, 2026)'],
        ['Anna Berger: Einladungen verschicken (heute noch).', 'Anna Berger: Einladungen verschicken (by Mon, Dec 14, 2026)'],
        ['Anna Berger: Einladungen verschicken (heute)', 'Anna Berger: Einladungen verschicken (by Mon, Dec 14, 2026)'],
        ['Ben Kaya: reserve the stand (tomorrow)', 'Ben Kaya: reserve the stand (by Tue, Dec 15, 2026)'],
        // No full stop in front of the brackets
        ['Jonas: drei Angebote von Umzugsfirmen bis Mittwoch einholen.', 'Jonas: drei Angebote von Umzugsfirmen einholen (by Wed, Dec 16, 2026)'],
    ])('has a date: %s', (line, dated) => {
        expect(dateLine(line, MONDAY)).toBe(dated)
    })

    it.each([
        'Clara: Angebote einholen (bis nächste Woche)', 'Karim: Telefon morgen bei der Technik melden', 'Anna: Homepage prüfen.', 'Anna: Kurse anbieten (jeden Morgen)', '',
    ])('stays as it is where the day is not certain: %s', (line) => {
        expect(dateLine(line, MONDAY)).toBe(line)
    })
})
