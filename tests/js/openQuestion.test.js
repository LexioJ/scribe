import { describe, expect, it } from 'vitest'
import { toQuestion } from '../../src/utils/openQuestion.js'

describe('a decision that is still open', () => {
    it.each([
        // One of the test persons has written exactly this
        ['Die Telefonanlage wird auf einen anderen Anbieter umgestellt.', 'Wird die Telefonanlage auf einen anderen Anbieter umgestellt?'],
        ['Die alten Lizenzen werden gekündigt.', 'Werden die alten Lizenzen gekündigt?'],
        ['Das nächste Treffen findet am 25. Januar um neun Uhr statt.', 'Findet das nächste Treffen am 25. Januar um neun Uhr statt?'],
        ['Homeoffice wird ab März für ein halbes Jahr ausprobiert.', 'Wird Homeoffice ab März für ein halbes Jahr ausprobiert?'],
        ['Für die Terminbuchung wird das erste Programm gewählt, obwohl es 12.000 Euro im Jahr kostet.', 'Wird für die Terminbuchung das erste Programm gewählt, obwohl es 12.000 Euro im Jahr kostet?'],
        ['Der Umzug des Serverraums wird auf April verschoben, da die Klimaanlage erst im März geliefert wird.', 'Wird der Umzug des Serverraums auf April verschoben, da die Klimaanlage erst im März geliefert wird?'],
        ['Drei Angebote sollen eingeholt werden', 'Sollen drei Angebote eingeholt werden?'],
        ['Neue Tische werden gekauft.', 'Werden neue Tische gekauft?'],
    ])('becomes a question: %s', (line, question) => expect(toQuestion(line)).toBe(question))

    it.each([
        ['Es wird das erste Programm genommen.', 'Wird das erste Programm genommen?'],
        ['Es finden zwei Schulungen statt.', 'Finden zwei Schulungen statt?'],
        ['Es gibt ab März drei Tage Homeoffice.', 'Gibt es ab März drei Tage Homeoffice?'],
        ['Ab März gibt es drei Tage Homeoffice.', 'Gibt es ab März drei Tage Homeoffice?'],
        ['Es bleibt bei zwei Tagen.', 'Bleibt es bei zwei Tagen?'],
        ['Wir kündigen die alten Lizenzen.', 'Kündigen wir die alten Lizenzen?'],
        ['Ab März probieren wir drei Tage Homeoffice aus.', 'Probieren wir ab März drei Tage Homeoffice aus?'],
    ])('with "es" and "wir": %s', (line, question) => expect(toQuestion(line)).toBe(question))

    it('is not about the past: "wurde beschlossen" is no open question', () => {
        expect(toQuestion('Der Umzugstermin wurde auf den 2. Februar festgelegt.')).toBe('Wird der Umzugstermin auf den 2. Februar festgelegt?')
        expect(toQuestion('Zwei Schulungen wurden vereinbart.')).toBe('Werden zwei Schulungen vereinbart?')
    })

    it.each([
        // Without a verb it already reads like a point on a list
        ['Kleinen Messestand für Graz buchen (4.000 Euro)', 'Kleinen Messestand für Graz buchen (4.000 Euro)?'],
        ['Kündigung der alten Lizenzen', 'Kündigung der alten Lizenzen?'],
        // Two main clauses: turning only the first one around would be wrong
        ['Die alten Sessel bleiben im Einsatz, angeschafft werden nur neue Tische.', 'Die alten Sessel bleiben im Einsatz, angeschafft werden nur neue Tische?'],
        ['Das Angebot wird angenommen und der Vertrag wird gekündigt.', 'Das Angebot wird angenommen und der Vertrag wird gekündigt?'],
        ['Es werden neue Tische gekauft, die alten Sessel werden weiterverwendet.', 'Es werden neue Tische gekauft, die alten Sessel werden weiterverwendet?'],
        ['Die Webseite geht am 1. Februar online, das ist fix.', 'Die Webseite geht am 1. Februar online, das ist fix?'],
        ['Die alten Lizenzen werden gekündigt; Ben kümmert sich darum.', 'Die alten Lizenzen werden gekündigt; Ben kümmert sich darum?'],
        ['Messe in Graz: Der kleine Stand wird gebucht.', 'Messe in Graz: Der kleine Stand wird gebucht?'],
        // Whoever knows whether this is a name?
        ['Defekte Geräte werden entsorgt.', 'Defekte Geräte werden entsorgt?'],
        ['Das Servicecenter zieht im März um.', 'Das Servicecenter zieht im März um?'],
    ])('stays as it is where the order of the words is not certain: %s', (line, question) => expect(toQuestion(line)).toBe(question))

    it.each([
        ['Das erste Programm wird genommen, das Erinnerungen senden kann.', 'Wird das erste Programm genommen, das Erinnerungen senden kann?'],
        ['Es werden zwei Schulungen abgehalten, am 10. und am 18. Februar, weil der Saal am 17. schon belegt ist.', 'Werden zwei Schulungen abgehalten, am 10. und am 18. Februar, weil der Saal am 17. schon belegt ist?'],
        ['Es ist ein kleiner Stand geplant.', 'Ist ein kleiner Stand geplant?'],
        ['Es ist geplant, einen Stand zu buchen.', 'Ist es geplant, einen Stand zu buchen?'],
    ])('… but a clause that only belongs to it does no harm: %s', (line, question) => expect(toQuestion(line)).toBe(question))

    it('stays a sentence if it says already that it is open', () => {
        expect(toQuestion('Der Wechsel des Anbieters wurde nicht entschieden.')).toBe('Der Wechsel des Anbieters wurde nicht entschieden')
        expect(toQuestion('Die Frage der Getränke bleibt offen.')).toBe('Die Frage der Getränke bleibt offen')
    })

    it('keeps the names of people', () => {
        expect(toQuestion('Anna Huber wird den Betriebsrat informieren.', ['Anna Huber'])).toBe('Wird Anna Huber den Betriebsrat informieren?')
    })

    it('works in English', () => {
        expect(toQuestion('The printer will be repaired.')).toBe('Will the printer be repaired?')
        expect(toQuestion('The training is on February 10.')).toBe('Is the training on February 10?')
        expect(toQuestion('There will be two trainings.')).toBe('Will there be two trainings?')
        expect(toQuestion('We cancel the old licences.')).toBe('We cancel the old licences?')
    })

    it('leaves alone what is a question already, or nothing', () => {
        expect(toQuestion('Wer hält die Rede?')).toBe('Wer hält die Rede?')
        expect(toQuestion('')).toBe('')
    })
})
