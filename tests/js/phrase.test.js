import { describe, expect, it } from 'vitest'
import { phrase, withDigits } from '../../src/utils/phrase.js'

const MONDAY = new Date(2026, 11, 14)

describe('numbers, as people write them', () => {
    it.each([
        ['Der Umzug ist am zweiten Februar', 'Der Umzug ist am 2. Februar'],
        ['Das nächste Treffen ist am achten Jänner um neun Uhr', 'Das nächste Treffen ist am 8. Jänner um 9 Uhr'],
        ['Für den Umzug sind fünftausend Euro reserviert', 'Für den Umzug sind 5.000 Euro reserviert'],
        ['Das erste kostet zwölftausend Euro im Jahr, das zweite achttausend Euro', 'Das erste kostet 12.000 Euro im Jahr, das zweite 8.000 Euro'],
        ['Tische und Sessel kosten zweiundzwanzigtausend Euro', 'Tische und Sessel kosten 22.000 Euro'],
        ['Es haben sich fünfunddreißig Personen angemeldet', 'Es haben sich 35 Personen angemeldet'],
        ['Das sind hundertzwanzig Plätze', 'Das sind 120 Plätze'],
        ['Es kostet eintausendfünfhundert Euro', 'Es kostet 1.500 Euro'],
        ['Es kostet fünfzehnhundert Euro', 'Es kostet 1.500 Euro'],
        ['Die Griffe kosten so zwölfhundertfünfzig Euro mehr', 'Die Griffe kosten so 1.250 Euro mehr'],
        ['am zehnten und am achtzehnten Februar', 'am 10. und am 18. Februar'],
        ['am ersten, dritten und fünften März oder vom siebten bis zum neunten April', 'am 1., 3. und 5. März oder vom 7. bis zum 9. April'],
        ['beim zweiten und dritten Punkt am vierten Mai', 'beim zweiten und dritten Punkt am 4. Mai'],
        ['Wir sparen zehn Prozent', 'Wir sparen 10 Prozent'],
    ])('%s', (text, expected) => expect(withDigits(text)).toBe(expected))

    it.each([
        'Wir brauchen zwei Angebote', 'Das erste Programm ist besser', 'Einen Moment noch', 'Der Wert ist gestiegen', 'Ich achte darauf', 'Das ist die dritte Schulung',
        'Eine Million Mal gesagt', 'Der Hundertste hat gewonnen', 'We need fifteen chairs',
    ])('leaves alone: %s', (text) => expect(withDigits(text)).toBe(text))
})

describe('a task, short and to the point', () => {
    it.each([
        // Promises
        ['Ja, ich hole die drei Angebote bis Mittwoch ein.', 'Die drei Angebote einholen (by Wed, Dec 16, 2026)'],
        ['Ja, ich schreibe die Presseaussendung bis spätestens Mittwoch.', 'Die Presseaussendung schreiben (by Wed, Dec 16, 2026)'],
        ['Ja, ich bestelle die Tische bis spätestens fünfzehnten Jänner.', 'Die Tische bestellen (by Fri, Jan 15, 2027)'],
        ['ich rufe die Firma für die Lüftung heute noch an', 'Die Firma für die Lüftung anrufen (by Mon, Dec 14, 2026)'],
        ['Und ich reserviere bis morgen den großen Saal für beide Tage.', 'Den großen Saal für beide Tage reservieren (by Tue, Dec 15, 2026)'],
        ['Ich verschicke heute noch die Einladungen an alle Angemeldeten.', 'Die Einladungen an alle Angemeldeten verschicken (by Mon, Dec 14, 2026)'],
        ['Ich melde das morgen bei der Technik.', 'Das bei der Technik melden (by Tue, Dec 15, 2026)'],
        ['Die Einladungen verschicke ich heute noch.', 'Die Einladungen verschicken (by Mon, Dec 14, 2026)'],
        ['Ich kümmere mich um die Schilder', 'Um die Schilder kümmern'],
        ['Ich sammle die Rückmeldungen von allen', 'Die Rückmeldungen von allen sammeln'],
        ['Ich werde die Räume für die Schulung buchen', 'Die Räume für die Schulung buchen'],
        ['ich kann das Protokoll bis Freitag verschicken', 'Das Protokoll verschicken (by Fri, Dec 18, 2026)'],
        ['Ich kläre mit der Technik, ob die Anmeldung mit dem Handy funktioniert', 'Mit der Technik klären, ob die Anmeldung mit dem Handy funktioniert'],
        ['Ich hole den Vertrag ein und schicke ihn an alle', 'Den Vertrag einholen und ihn an alle schicken'],
        ['Ich verschiebe das Treffen auf morgen.', 'Das Treffen auf morgen verschieben'],
        // Requests
        ['Jonas, kannst du bitte drei Angebote von Umzugsfirmen einholen?', 'Drei Angebote von Umzugsfirmen einholen'],
        ['Miriam, schickst du bitte die neue Adresse an die Druckerei?', 'Die neue Adresse an die Druckerei schicken'],
        ['Lukas, klärst du mit der Technik, ob das mit dem Handy geht?', 'Mit der Technik klären, ob das mit dem Handy geht'],
        ['Rufst du die Firma an?', 'Die Firma anrufen'],
        ['Übernimmst du bitte die Einladung?', 'Die Einladung übernehmen'],
        ['kümmerst du dich um den Beamer', 'Um den Beamer kümmern'],
        ['Meldest du das Telefon bei der Technik?', 'Das Telefon bei der Technik melden'],
        ['Schaust du dir die Zahlen an?', 'Die Zahlen anschauen'],
        ['Könnten Sie bitte die Unterlagen vorbereiten?', 'Die Unterlagen vorbereiten'],
        ['Kannst du dich um die Räume kümmern, Jonas?', 'Um die Räume kümmern'],
        ['Die Texte kann ich schreiben bis zum fünfzehnten Jänner', 'Die Texte schreiben (by Fri, Jan 15, 2027)'],
    ])('%s', (text, expected) => expect(phrase('task', text, MONDAY)).toBe(expected))

    it.each([
        // Nothing to go by, or too little left
        ['Ja, das mache ich bis Freitag.', 'Ja, das mache ich. (by Fri, Dec 18, 2026)'],
        ['Das kannst du wieder herausnehmen.', 'Das kannst du wieder herausnehmen.'],
        [`Kannst du ${'so weiter und '.repeat(9)}kommen`, `Kannst du ${'so weiter und '.repeat(9)}kommen`],
        ['Ja, das mache ich.', 'Ja, das mache ich.'],
        ['Gut, dann sage ich der Leasingfirma Bescheid.', 'Der Leasingfirma Bescheid sagen'],
        ['Wer ruft dort an?', 'Wer ruft dort an?'],
        ['Hast du die Schlüssel dabei?', 'Hast du die Schlüssel dabei?'],
        ['Bist du bei der Schulung dabei?', 'Bist du bei der Schulung dabei?'],
        ['Ich bin morgen im Außendienst.', 'Ich bin morgen im Außendienst.'],
        ['Die Firma muss die Lüftung reparieren.', 'Die Firma muss die Lüftung reparieren.'],
        ['I will send the offers', 'I will send the offers'],
        ['', ''],
    ])('%s → %s', (text, expected) => expect(phrase('task', text, MONDAY)).toBe(expected))
})

describe('a decision, without the words that announce it', () => {
    it.each([
        ['Gut, dann beschließen wir: Das neue Bürgerservice eröffnet am fünfzehnten März.', 'Das neue Bürgerservice eröffnet am 15. März.'],
        ['gut dann beschließen wir das neue Bürgerservice eröffnet am fünfzehnten März', 'Das neue Bürgerservice eröffnet am 15. März'],
        ['Wir beschließen also: Der Umzug ist am zweiten Februar.', 'Der Umzug ist am 2. Februar.'],
        ['Dann nehmen wir das erste Programm.', 'Wir nehmen das erste Programm.'],
        ['Okay, wir nehmen das erste Programm.', 'Wir nehmen das erste Programm.'],
        ['Wir haben beschlossen, dass die alten Sessel bleiben.', 'Wir haben beschlossen, dass die alten Sessel bleiben.'],
        ['Den geben wir zurück.', 'Den geben wir zurück.'],
        ['Gut, dann ist das beschlossen.', 'Dann ist das beschlossen.'],
        ['Dann ist das beschlossen: Wir machen zwei Schulungen, am zwölften und am neunzehnten Jänner.', 'Wir machen zwei Schulungen, am 12. und am 19. Jänner.'],
        ['Dann beschließen wir das so: Die alten Schreibtische werden weiterverwendet.', 'Die alten Schreibtische werden weiterverwendet.'],
        ['Dann könnten wir Ende Jänner übersiedeln.', 'Dann könnten wir Ende Jänner übersiedeln.'],
        ['Dann nehmen wir das erste Programm, sind alle einverstanden', 'Wir nehmen das erste Programm'],
        ['Ja, wir nehmen das erste Programm. Seid ihr damit einverstanden?', 'Wir nehmen das erste Programm.'],
        // Speech recognition hears no colon
        ['gut, dann beschließen wir, dass neue Bürgerservice eröffnet am fünfzehnten März', 'Das neue Bürgerservice eröffnet am 15. März'],
        ['Wir beschließen, dass das Bürgerservice im März eröffnet', 'Wir beschließen, dass das Bürgerservice im März eröffnet'],
        ['We decided to take the first one', 'We decided to take the first one'],
        ['Einverstanden', 'Einverstanden'],
    ])('%s', (text, expected) => expect(phrase('decision', text)).toBe(expected))
})

describe('everything else', () => {
    it('keeps its words, only the numbers are written as usual', () => {
        expect(phrase('point', 'Noch kurz zum Geld: Für den Umzug sind fünftausend Euro reserviert.')).toBe('Noch kurz zum Geld: Für den Umzug sind 5.000 Euro reserviert.')
        expect(phrase('question', 'Wer hält am zweiten Februar die Rede?')).toBe('Wer hält am 2. Februar die Rede?')
    })
})

describe('whoever says twice that they do it', () => {
    const day = new Date(2026, 11, 28)
    it.each([
        ['Ich rufe den Elektriker an, das mache ich.', 'Den Elektriker anrufen'],
        ['Ich rufe den Elektriker an, das mache ich bis zum 8. Jänner.', /^Den Elektriker anrufen \(/],
        ['Ich buche den Saal, und das mache ich gleich.', 'Den Saal buchen'],
        ['I\'ll call the electrician, I\'ll do that by March the twelfth.', /^I'll call the electrician \(/],
        // Without it, nobody knows what to do
        ['Die Einladungen, das mache ich.', 'Die Einladungen, das mache ich.'],
        ['Das mache ich.', 'Das mache ich.'],
    ])('%s', (said, expected) => typeof expected === 'string' ? expect(phrase('task', said, day)).toBe(expected) : expect(phrase('task', said, day)).toMatch(expected))
    it('an English decision without its announcement', () => {
        expect(phrase('decision', 'So we decide that the opening is on February 27.')).toBe('The opening is on February 27.')
        expect(phrase('decision', 'We agree on that.')).toBe('We agree on that.')
    })
})
