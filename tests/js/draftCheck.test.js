import { describe, expect, it } from 'vitest'
import { findForeignWords, findNewNumbers, resembles } from '../../src/utils/draftCheck.js'

describe('words of another script', () => {
    it('are named, unless the conversation has some of that kind', () => {
        expect(findForeignWords('Sie sehen der 繁忙zeit gelassen entgegen', 'Die Zeit ist gut')).toEqual(['繁忙zeit'])
        expect(findForeignWords('Das Lokal heißt 繁忙', 'Es heißt 繁忙 und ist gut')).toEqual([])
        expect(findForeignWords('Größe, Café, naïve – 5 µm', '')).toEqual([])
    })
})

describe('numbers nobody has said', () => {
    const said = 'Anna Berger (00:01:55 - 00:02:00)\nNoch kurz zum Geld. Für den Umzug sind fünftausend Euro reserviert.\n'
        + 'Jonas Wolf (00:02:02 - 00:17:04)\nDer Umzug ist am zweiten Februar. Es haben sich fünfunddreißig Personen angemeldet, um 9 Uhr geht es los.'

    it.each([
        ['Für den Umzug sind fünfzigtausend Euro reserviert.', ['50.000 Euro']],
        ['Für den Umzug sind 50.000 Euro reserviert, es kommen 53 Personen.', ['50.000 Euro', '53']],
        ['Der Umzug ist am 3. Februar.', ['3. Februar']],
        ['Der Umzug ist am dritten Februar um 10 Uhr.', ['3. Februar', '10 Uhr']],
        ['The move is on February 2, with 80 people.', ['80']],
        // The time in front of what was said is no number somebody has named
        ['Es sind 17 Personen.', ['17']],
    ])('%s', (text, expected) => expect(findNewNumbers(text, said)).toEqual(expected))

    it.each([
        'Für den Umzug sind 5.000 Euro reserviert, und 35 Personen kommen um neun Uhr.',
        'Der Umzug ist am zweiten Februar 2027.',
        'Der Umzug ist am 2. Februar.',
        // Whoever sums up counts as well
        'Es wurden drei Aufgaben verteilt und 2 Beschlüsse gefasst.',
        '1. Umzug\n2. Budget\n3. Technik',
        '',
    ])('nothing to check: %s', text => expect(findNewNumbers(text, said)).toEqual([]))

    it('speech recognition writes "fünf tausend", which is the same', () => {
        expect(findNewNumbers('Es sind 5.000 Euro.', 'Es sind fünf tausend Euro')).toEqual([])
        expect(findNewNumbers('Es sind 5000 Euro und 1.500 Stück.', 'Es sind 5.000 Euro und eintausend fünfhundert Stück')).toEqual([])
    })

    it('… and only in its month: "den ersten März" is no 1. Jänner', () => {
        // The best of 14 models wrote this into the minutes, and nothing was marked
        const lost = 'können wir den ersten März halten. Das erste Programm kostet mehr. Das nächste Treffen ist am Jan um neun Uhr.'
        expect(findNewNumbers('Das nächste Treffen findet am 1. Januar um neun Uhr statt.', lost)).toEqual(['1. Januar'])
        expect(findNewNumbers('Den 1. März schaffen wir nicht.', lost)).toEqual([])
        // Januar and Jänner are the same, and a day without a month fits all of them
        expect(findNewNumbers('Treffen am 8. Januar', 'am achten jänner um zehn')).toEqual([])
        expect(findNewNumbers('Treffen am 8. Januar', 'am 8.1. um zehn')).toEqual([])
        expect(findNewNumbers('Treffen am 8. März', 'am 8.1. um zehn')).toEqual(['8. März'])
        // The month came from the next person, or only once for both days
        expect(findNewNumbers('Der Umzug ist am 2. Februar.', 'der Umzug ist am 2.\nJonas Wolf (00:00:32 - 00:00:36)\nFebruar. Einverstanden.')).toEqual([])
        expect(findNewNumbers('Am 10. Februar und am 18. Februar.', 'am zehnten und am achtzehnten Februar')).toEqual([])
    })

    it('knows days in English, whatever stands first', () => {
        expect(findNewNumbers('The deadline is 15 March.', 'the deadline is March 15')).toEqual([])
        expect(findNewNumbers('We meet on 19 January.', 'we meet on the 19th of January')).toEqual([])
        expect(findNewNumbers('We meet on 19 January.', 'we meet on the nineteenth of January')).toEqual([])
        expect(findNewNumbers('We meet on 9 March.', 'the deadline is March 15 at 9')).toEqual(['9 March'])
    })

    it('knows numbers however speech recognition has written them', () => {
        // Real transcripts: 13 of 34 marks were about these, and all of them were right
        expect(findNewNumbers('Es haben sich 35 Personen angemeldet.', 'Fünf und dreißig Personen gerechnet hatten wir mit zwanzig.')).toEqual([])
        expect(findNewNumbers('Der Weg ist bis 7 Uhr geräumt.', 'das geht sich bis halb sieben aus')).toEqual([])
        // … but not whatever is made of them
        expect(findNewNumbers('Es sind 53 Personen.', 'fünf und dreißig Personen')).toEqual(['53'])
        expect(findNewNumbers('Es sind 38 Personen.', 'drei Leute und dreißig Sessel, acht Tische')).toEqual(['38'])
    })

    it('a day counts only if somebody has named it as a day: "um neun Uhr" is no 9. Jänner', () => {
        // Speech recognition had lost the day, and five of eight models made one up from the time
        const lost = 'Das nächste Treffen ist am Jan um neun Uhr. Am ersten März geht es los, die Schulungen sind am zehnten und am achtzehnten Februar.'
        expect(findNewNumbers('Das nächste Treffen ist am 9. Jänner um 9 Uhr.', lost)).toEqual(['9. Jänner'])
        expect(findNewNumbers('Es geht am 1. März los, die Schulungen sind am 10. Februar und am 18. Februar.', lost)).toEqual([])
        // Other ways to write a day
        for (const said of ['Treffen am 9 Jänner', 'Treffen am 9. Jänner', 'Treffen am 9.1. um zehn', 'Treffen am neunten', 'Treffen am 9ten']) expect(findNewNumbers('Treffen am 9. Jänner', said)).toEqual([])
        expect(findNewNumbers('Treffen am 5. Jänner', 'Es kostet 5.000 Euro, also 5 Prozent')).toEqual(['5. Jänner'])
    })
    it('"5 000" is the same as "5.000": in Austria, the standard for letters asks for the space', () => {
        expect(findNewNumbers('Es sind 5 000 Euro.', said)).toEqual([])
        expect(findNewNumbers('Es sind 1 250 000 Euro.', 'eine Million zweihundertfünfzigtausend, also 1.250.000')).toEqual([])
        // … and in Switzerland an apostrophe
        expect(findNewNumbers('Es sind 5\'000 Euro, also 5’000 Euro.', said)).toEqual([])
        expect(findNewNumbers('Es sind 6 000 Euro.', said)).toEqual(['6 000 Euro'])
        // Two numbers side by side
        expect(findNewNumbers('Am 2. Februar 35 Personen, Raum 9 35 Sessel', said)).toEqual([])
    })
    it('"zwölfhundert" are 1.200, and "hundert" is 100: what is right must not be marked', () => {
        expect(findNewNumbers('Die Griffe kosten 1.200 Euro mehr.', 'Die kosten alles zusammen so zwölfhundert Euro mehr.')).toEqual([])
        expect(findNewNumbers('1.250 Euro für die Tore', 'zwölfhundertfünfzig für beide')).toEqual([])
        expect(findNewNumbers('Die Viertelseite kostet 100 Euro.', 'hundertfünf ist über der Schmerzgrenze. Dann hundert.')).toEqual([])
        expect(findNewNumbers('1.000 Euro Förderung', 'die Gemeinde gibt tausend Euro')).toEqual([])
        expect(findNewNumbers('Die Griffe kosten 1.300 Euro mehr.', 'Die kosten alles zusammen so zwölfhundert Euro mehr.')).toEqual(['1.300 Euro'])
    })

    it('a day is one in English as well, whatever stands behind it', () => {
        expect(findNewNumbers('The donation day moved to February 20th.', "And the market's on the twentieth, so there's more people in town.")).toEqual([])
        expect(findNewNumbers('The donation day moved to February 21st.', "And the market's on the twentieth, so there's more people in town.")).toEqual(['February 21st'])
    })

    it.each([
        ['A basic one costs 250 pounds.', 'A basic one is about two hundred and fifty pounds, I think.'],
        ['We need 35 chairs and 2 percent more money.', 'We need thirty-five chairs, and two percent more.'],
        ['The hall costs 12,500 euros.', 'The hall is twelve thousand five hundred.'],
        ['The hall costs 1,200 euros.', 'The hall is twelve hundred, and a hundred for the keys.'],
        ['It costs 100 pounds.', 'The hall is twelve hundred, and a hundred for the keys.'],
        ['It was built in 1990 and costs 27 euros.', 'In nineteen ninety, and it is twenty seven now.'],
    ])('knows how numbers are said in English: %s', (text, source) => {
        expect(findNewNumbers(text, source)).toEqual([])
    })

    it('… and still finds the wrong ones', () => {
        expect(findNewNumbers('It costs 350 pounds.', 'A basic one is about two hundred and fifty pounds, I think.')).toEqual(['350 pounds'])
        expect(findNewNumbers('We need 45 chairs.', 'We need thirty-five chairs.')).toEqual(['45'])
        expect(findNewNumbers('The hall costs 13,500 euros.', 'The hall is twelve thousand five hundred.')).toEqual(['13,500 euros'])
    })

    it.each([
        // From conversations somebody else had invented: 21 of 458 lines were marked, and all of them were right
        ['Das Formular gilt ab dem 1. April.', 'Erster April, passt.'],
        ['Nimbolt startet am 13. April.', 'dann lieber nach Ostern dreizehnter April'],
        ['Der Umzug ist am 6. und 7. März.', 'erstes Märzwochenende also sechster und siebter passt'],
        ['Redaktionsschluss ist Montag, 18. Jänner.', 'dann Montag der achtzehnte aber da ist wirklich Schluss um zwölf'],
        ['Das Sommerfest findet am 20. Juni statt.', 'Zwanzigster Juni?'],
        ['Die Schulung ist um 14 Uhr.', 'Sechsundzwanzigster, um zwei.'],
        ['Dienstag bis 19:30 Uhr, Freitag bis 14:00 Uhr', 'na gut dann Dienstag bis halb acht und Freitag bis zwei'],
        ['The open day is from 11:00 to 15:00.', 'Sixteenth of May it is, eleven till three.'],
        ['Ein Foto aus den 50er Jahren', 'das ist aus den Fünfzigern'],
    ])('knows days and times as people say them: %s', (text, source) => {
        expect(findNewNumbers(text, source)).toEqual([])
    })

    it('… but "das erste kostet mehr" is no day, and "um zwei" is not 15 Uhr', () => {
        expect(findNewNumbers('Treffen am 1. Jänner', 'das erste kostet mehr als das zweite')).toEqual(['1. Jänner'])
        expect(findNewNumbers('Um 15 Uhr geht es los, bis 19:30 Uhr.', 'um zwei geht es los')).toEqual(['15 Uhr', '19:30 Uhr'])
    })

    it('names each one once', () => {
        expect(findNewNumbers('Es sind 80 Personen, also 80 Sessel, 90 Tische, 91 Lampen und 92 Kabel.', 'Es sind acht')).toEqual(['80', '90', '91', '92'])
    })
})

// Corrections of test persons
describe('a line that somebody has corrected', () => {
    it.each([
        ['Ab Februar werden für ein halbes Jahr drei Tage Homeoffice ausprobiert.', 'Ab März werden für ein halbes Jahr drei Tage Homeoffice ausprobiert.'],
        ['David Lang: Messestand in Graz reservieren (bis morgen)', 'Ben Kaya: Messestand in Graz reservieren (bis 22.12.)'],
        ['Der Drucker im zweiten Stock wird durch einen neuen ersetzt.', 'Der Drucker im zweiten Stock wird repariert, heuer wird kein neuer gekauft.'],
    ])('is still the same: %s', (line, corrected) => {
        expect(resembles(line, corrected)).toBe(true)
    })

    it.each([
        ['David Lang: Messestand in Graz reservieren (bis morgen)', 'David Lang: Kuchen backen'],
        ['Die alten Lizenzen werden gekündigt.', 'Die neue Webseite geht am 1. Februar online.'],
        ['Die alten Lizenzen werden gekündigt.', ''],
        ['', ''],
    ])('is another one: %s', (line, other) => {
        expect(resembles(line, other)).toBe(false)
    })
})

describe('English dates, times and amounts are read as German ones are', () => {
    const said = (words) => `I will order the stage ${words}. We also need three people and eleven chairs.`
    it.each(['by March 12', 'by March 12th', 'by the 12th of March', 'by the twelfth of March', 'by march twelfth', 'by March the twelfth', 'by 12 March', 'by Mar. 12', 'by March 12, 2027'])('said: %s', (words) => {
        for (const right of ['March 12', 'March 12th', '12 March', '12th of March', 'Mar. 12', 'March 12, 2027', 'the twelfth of March']) expect(findNewNumbers(`Order the stage by ${right}`, said(words)), right).toEqual([])
        expect(findNewNumbers('Order the stage by March 11', said(words))).toEqual(['March 11'])
        expect(findNewNumbers('Order the stage by April 12', said(words))).toEqual(['April 12'])
        expect(findNewNumbers('Order the stage by the 21st of March', said(words))).toEqual(['21st of March'])
    })
    it.each([
        // A day without its month may be in any
        ['We meet on March 12.', 'Shall we say the twelfth? Yes.'],
        ['From March 12 to 14, and on March 20.', 'It runs from March twelfth to the fourteenth, and again on the twentieth of March.'],
        ['The fete is on April 21.', 'the fete is on the twenty first of april'],
        ['By the second of April', 'the scaffold stays till the second and then it goes'],
        ['In March 12 people came.', 'Twelve people came in March.'],
        ['12 may be too many.', 'Twelve may be too many.'],
        ['It costs $1,450.', 'It is fourteen fifty all in.'],
        ['It costs $1,450.', 'It is fourteen hundred and fifty dollars.'],
        ['It costs $12,000.', 'It is about twelve grand.'],
        ['The set costs $3,500.', 'three and a half thousand for the set'],
        ['Doors open at 7:30 p.m.', 'Doors at half past seven.'],
        ['Doors open at 9:40.', 'Doors at twenty to ten.'],
        ['Doors open at twenty to ten.', 'Doors at 9:40.'],
        ['Reception at 6 pm, speeches at 6:30 pm', 'The reception is at six, with the speeches at half past.'],
        ['We close at 12 noon.', 'We close at noon.'],
        ['It takes 30 minutes.', 'It takes half an hour.'],
    ])('right: %s', (text, source) => expect(findNewNumbers(text, source)).toEqual([]))
    it.each([
        ['We meet on March 2.', 'The second point is the budget. We meet on March 3.', 'March 2'],
        ['It costs $1,540.', 'It is fourteen fifty all in.', '$1,540'],
        ['Doors open at 6:30 p.m.', 'Doors at half past seven.', '6:30 p.m'],
        // Three months are no three o'clock
        ['We start at 3 p.m.', 'We start at five, for three months.', '3 p.m'],
        ['Wir beginnen um 15 Uhr.', 'Wir beginnen um fünf, und drei Personen helfen.', '15 Uhr'],
    ])('wrong: %s', (text, source, marked) => expect(findNewNumbers(text, source)).toEqual([marked]))
    it('in German a number behind a month is no day', () => {
        expect(findNewNumbers('Im Februar 12 Personen, im August 9 Kinder', 'zwölf Personen im Februar, neun Kinder im August')).toEqual([])
    })
})
