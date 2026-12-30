import { describe, expect, it } from 'vitest'
import { correctLine, findContradiction } from '../../src/utils/contradiction.js'

const PEOPLE = ['Anna Huber', 'Ben Kaya', 'Clara Novak', 'David Lang', 'Sofia Novak', 'Petra Wallner', 'Lena Mai', 'Jan Freitag']
/** [['Name', 'what was said'], …] as createEvidence() finds it */
const said = (...passages) => passages.map(([name, text], i) => ({ name, at: i * 10, text }))
const check = (line, kind, ...passages) => findContradiction(line, kind, said(...passages), PEOPLE)

describe('a line does not fit to what was said', () => {
    it('if another month or another day of the week was named', () => {
        expect(check('Ab Februar werden drei Tage Homeoffice ausprobiert.', 'decision', ['Anna Huber', 'wir probieren drei Tage ab März für ein halbes Jahr aus das ist beschlossen'])).toEqual({ type: 'date', written: 'Februar', said: 'März' })
        expect(check('Ben Kaya: Angebot einholen (bis Freitag)', 'task', ['Ben Kaya', 'ich hole das Angebot bis Mittwoch ein'])).toEqual({ type: 'date', written: 'Freitag', said: 'Mittwoch' })
        expect(check('The branches move in June.', 'decision', ['Anna Huber', 'Good, then we postpone the branches to May.'])).toEqual({ type: 'date', written: 'June', said: 'May' })
    })

    it('if somebody else has promised it', () => {
        expect(check('David Lang: Messestand in Graz reservieren (bis morgen)', 'task', ['David Lang', 'für die Messe in Graz brauchen wir einen Stand'], ['Ben Kaya', 'dann reserviere ich den Stand gleich morgen'])).toEqual({ type: 'person', written: 'David Lang', said: 'Ben Kaya' })
    })

    it('if the person is not even mentioned', () => {
        expect(check('Anna Huber: Anmeldung mit dem Handy klären', 'task', ['Petra Wallner', 'Klär du mit der Technik, ob die Anmeldung mit dem Handy funktioniert'])).toEqual({ type: 'absent', written: 'Anna Huber' })
    })

    it('if it was only proposed', () => {
        expect(check('Die Telefonanlage wird auf einen anderen Anbieter umgestellt.', 'decision', ['David Lang', 'bei der Telefonanlage läuft der Vertrag im Sommer aus wir könnten zu einem anderen Anbieter wechseln'])).toEqual({ type: 'proposal' })
        expect(check('A raffle will be held.', 'decision', ['Anna Huber', 'Maybe we could do a raffle.'])).toEqual({ type: 'proposal' })
    })

    it('if somebody has said no to it', () => {
        expect(check('Der Drucker im zweiten Stock wird durch einen neuen ersetzt.', 'decision', ['Clara Novak', 'der Drucker im zweiten Stock ist dauernd kaputt vielleicht sollten wir einen neuen kaufen'], ['Anna Huber', 'nein kein neuer Drucker heuer wir lassen ihn reparieren'])).toEqual({ type: 'no' })
    })

    it('if it was left open', () => {
        expect(check('Die Klientinnen und Klienten werden nächste Woche informiert.', 'decision', ['Anna Huber', 'Wer informiert eigentlich die Klientinnen und Klienten?'], ['Ben Kaya', 'das ist noch offen, das klären wir nächste Woche'])).toEqual({ type: 'open' })
    })

    it('if others have decided it some time ago', () => {
        for (const text of ['die Personalabteilung hat ja beschlossen dass Schulungen nur noch dienstags stattfinden', 'im Gemeinderat haben wir dann beschlossen dass wir auf einer Seite einen Radweg bauen', 'Beim Land haben sie voriges Monat beschlossen, dass alle Formulare barrierefrei sein müssen.', 'The parish council voted last month to give us the grant.', 'Did you know head office has decided to close on Sundays?']) {
            expect(check('Alle Formulare und Schulungen, ein Radweg, a grant', 'decision', ['Anna Huber', text])).toEqual({ type: 'told' })
        }
    })
})

describe('what was said instead', () => {
    /** The line with what was said in the place of what the AI has written, null if that is not certain */
    const correct = (line, kind, ...passages) => correctLine(line, check(line, kind, ...passages), said(...passages), PEOPLE)

    it('is another month, written as it is written', () => {
        expect(correct('Ab Februar werden drei Tage Homeoffice ausprobiert.', 'decision', ['Anna Huber', 'wir probieren drei tage ab märz aus das ist beschlossen'])).toBe('Ab März werden drei Tage Homeoffice ausprobiert.')
        expect(correct('Die Schulungen finden am 10. und 18. Jänner statt.', 'decision', ['Anna Huber', 'also zwei Schulungen am zehnten und am achtzehnten Februar'])).toBe('Die Schulungen finden am 10. und 18. Februar statt.')
        // Speech recognition hardly knows this word
        expect(correct('Das Treffen ist am 8. März.', 'decision', ['Anna Huber', 'das Treffen ist am achten Jenner'])).toBe('Das Treffen ist am 8. Jänner.')
        expect(correct('The branches move in June.', 'decision', ['Anna Huber', 'Good, then we postpone the branches to May.'])).toBe('The branches move in May.')
    })

    it('… with its day, if that is another one as well', () => {
        expect(correct('Der Umzug ist am 3. Februar.', 'decision', ['Anna Huber', 'der Umzug ist am fünfzehnten März'])).toBe('Der Umzug ist am 15. März.')
        // Nobody has named a 3. März, and which day it is nobody knows
        expect(correct('Der Umzug ist am 3. Februar.', 'decision', ['Anna Huber', 'der Umzug ist im März'])).toBeNull()
    })

    it('is another day of the week, or another person', () => {
        expect(correct('Ben Kaya: Angebot einholen (bis Freitag)', 'task', ['Ben Kaya', 'ich hole das Angebot bis mittwochs ein'])).toBe('Ben Kaya: Angebot einholen (bis Mittwoch)')
        expect(correct('David Lang: Messestand in Graz reservieren (bis morgen)', 'task', ['David Lang', 'für die Messe in Graz brauchen wir einen Stand'], ['Ben Kaya', 'dann reserviere ich den Stand gleich morgen'])).toBe('Ben Kaya: Messestand in Graz reservieren (bis morgen)')
    })

    it('is not known if it was a no, a proposal, or if nothing contradicts', () => {
        expect(correct('A raffle will be held.', 'decision', ['Anna Huber', 'Maybe we could do a raffle.'])).toBeNull()
        expect(correct('Anna Huber: Anmeldung mit dem Handy klären', 'task', ['Petra Wallner', 'Klär du mit der Technik, ob die Anmeldung mit dem Handy funktioniert'])).toBeNull()
        expect(correct('Die alten Lizenzen werden gekündigt.', 'decision', ['Anna Huber', 'die alten Lizenzen werden gekündigt'])).toBeNull()
    })
})

describe('… but nobody is warned without reason', () => {
    it('"let\'s" is no month: without its "s", nothing is left, and that stood for May', () => {
        expect(check('The donation day is moved to February 20th.', 'decision', ['Anna Huber', "Let's move it to the twentieth, then."])).toBeNull()
        expect(check('Miriam: Tische bestellen (bis 10. Februar)', 'task', ['Anna Huber', "Miriam, bestellst's du die Tische?"], ['Miriam', 'ja mach ich'])).toBeNull()
    })

    it.each([
        ['Der Umzug des Serverraums wird auf April verschoben.', 'decision', ['Ben Kaya', 'wir könnten mit mobilen Geräten trotzdem im Februar umziehen'], ['Anna Huber', 'nein das ist mir zu riskant wir verschieben den Umzug auf April einverstanden']],
        ['Der Drucker im zweiten Stock wird repariert.', 'decision', ['Clara Novak', 'der Drucker ist dauernd kaputt vielleicht sollten wir einen neuen kaufen'], ['Anna Huber', 'nein kein neuer Drucker heuer wir lassen ihn reparieren']],
        // The no was about the other one, and then they said yes
        ['Für die Terminbuchung wird das erste Programm gewählt, weil es Erinnerungen verschicken kann.', 'decision', ['Karim Haddad', 'Das günstigere kann aber keine Erinnerungen verschicken.'], ['Petra Wallner', 'Wir nehmen das Programm mit den Erinnerungen.']],
        ['Es wird kein neuer Drucker gekauft.', 'decision', ['Anna Huber', 'nein kein neuer Drucker heuer']],
        ['Der Drucker wird repariert, anstatt einen neuen zu kaufen.', 'decision', ['Anna Huber', 'nein kein neuer Drucker heuer wir lassen ihn reparieren']],
        ['Die Frage zur Schulung wird vertagt.', 'decision', ['Anna Huber', 'das mit der Schulung lassen wir offen']],
        ['Für die Messe in Graz wird der kleine Stand genommen.', 'decision', ['David Lang', 'für die Messe in Graz brauchen wir einen Stand der kleine kostet viertausend'], ['Anna Huber', 'wir nehmen den kleinen Stand']],
        ['Der Bürgerservice eröffnet am 15. März.', 'decision', ['Petra Wallner', 'gut, dann beschließen wir, dass neue Bürgerservice eröffnet am fünfzehnten März. Das ist beschlossen']],
        ['Until the new till arrives, the shop uses a cash tin.', 'decision', ['Anna Huber', 'We could just take card and keep a cash tin.'], ['Ben Kaya', 'Do that until the new one arrives.']],
        ['The library does not close on Saturdays.', 'decision', ['Anna Huber', 'We could just close on Saturdays.']],
        ['Die Fenster werden in Holz-Alu ausgeführt.', 'decision', ['Ben Kaya', 'Bei den Fenstern hätten wir ja Holz-Alu ausgeschrieben.']],
        // Who takes it stands in the answer, or in the request, even if the name was misheard
        ['Sofia Novak: Presseaussendung schreiben (bis Mittwoch)', 'task', ['Petra Wallner', 'Sophia übernimmst du das bitte'], ['Sofia Novak', 'Ja, ich schreibe die Presseaussendung bis Mittwoch']],
        ['Sofia Novak: Presse informieren', 'task', ['Petra Wallner', 'Sophia, kannst du die Presse informieren?']],
        ['Clara Novak: Texte schreiben (bis 15. Jänner)', 'task', ['David Lang', 'es fehlen nur noch die Texte'], ['Clara Novak', 'die Texte kann ich schreiben bis zum fünfzehnten Jänner']],
        ['Ben Kaya: Lizenzen kündigen (bis Ende Jänner)', 'task', ['Anna Huber', 'die alten Lizenzen werden gekündigt Ben kümmerst du dich bis Ende Jänner'], ['Ben Kaya', 'mach ich']],
        // Names that are also a month or a day
        ['Lena Mai leitet die Arbeitsgruppe Schulungen.', 'decision', ['Anna Huber', 'dann machen wir das so Lena Mai leitet ab Februar die Arbeitsgruppe Schulungen']],
        ['Jan Freitag: Angebot einholen', 'task', ['Jan Freitag', 'ich hole das Angebot am Montag ein']],
        // "May" is a month, "may" is none
        ['The branches move in June.', 'decision', ['Anna Huber', 'we may do that, then we move in June']],
        ['Welcher Anbieter macht die Schulung?', 'question', ['Clara Novak', 'vielleicht könnten wir den anderen Anbieter nehmen']],
        ['Etwas ohne Stelle', 'decision'],
        ['Heizung prüfen', undefined, ['', 'Vielleicht könnte man die Heizung prüfen.']],
    ])('%s', (line, kind, ...passages) => {
        expect(check(line, kind, ...passages)).toBeNull()
    })
})

describe('English dates', () => {
    const correct = (line, words) => correctLine(line, check(line, 'decision', ['Anna Huber', words]), said(['Anna Huber', words]), PEOPLE)
    it.each([
        ['The fete is moved to June 17.', 'okay then we\'ll move the fete to the tenth of july', 'The fete is moved to July 10.'],
        ['The fete is moved to June 17th.', 'We\'ll move the fete to July 10th.', 'The fete is moved to July 10th.'],
        ['The fete is moved to 17 June.', 'We\'ll move the fete to July the tenth.', 'The fete is moved to 10 July.'],
        ['The fete is on Feb 10.', 'We\'ll have the fete on March 10.', 'The fete is on March 10.'],
    ])('%s', (line, words, expected) => expect(correct(line, words)).toBe(expected))
    it('"no it stays up" refuses nothing', () => {
        expect(check('The scaffold stays up until 2 April.', 'decision', ['Anna Huber', 'no it stays up we keep the scaffold till the second of april'])).toBeNull()
        expect(check('A new printer will be bought.', 'decision', ['Anna Huber', 'We keep the old one. No new printer.'])).toEqual({ type: 'no' })
    })
})

describe('"Put in …" changes one date and nothing else', () => {
    const correct = (line, words) => correctLine(line, check(line, 'decision', ['Anna Huber', words]), said(['Anna Huber', words]), PEOPLE)
    it.each([
        ['On Mar 9 we move, with 22.6 feet.', 'On Feb 24 we move, with 22.6 feet.', 'On February 24 we move, with 22.6 feet.'],
        ['Der Umzug mit 0664 123 45 67 ist am 9. Februar.', 'Der Umzug mit 0664 123 45 67 ist am 24. März.', 'Der Umzug mit 0664 123 45 67 ist am 24. März.'],
        ['Umzug am 9. Februar 14 Uhr', 'Umzug am 24. März 14 Uhr', 'Umzug am 24. März 14 Uhr'],
        // The 15 was said, but not as a day
        ['We move on June 15 with $15.16.', 'We move on March 27 with $15.16.', 'We move on March 27 with $15.16.'],
        // Nobody knows which one is the day, or which month is meant
        ['Move 17th of March 11 to 25 people', 'Move 22nd of February 11 to 25 people', null],
        ['Der Umzug ist im Februar, die Rechnung kommt im Februar.', 'Der Umzug ist im März.', null],
        ['Der Umzug ist im Februar, die Rechnung kommt im April.', 'Der Umzug ist im März.', null],
    ])('%s', (line, words, expected) => expect(correct(line, words)).toBe(expected))
})
