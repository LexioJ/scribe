import { describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
import { checkTidied, correctTidied, listPeople } from '../../src/utils/tidyCheck.js'
import { correctPlace, listTexts, readTidied } from '../../src/utils/tidyText.js'

const check = (answer, body) => checkTidied(readTidied(answer, body), body)
const missing = (answer, body) => check(answer, body).missing.map(({ kind, text }) => [kind, text])
const places = (answer, body) => check(answer, body).places.map(({ written, instead }) => [written, instead])

// With the four mistakes of the first round of tests: two of them had no hint
const SPOKEN = `Also, ähm, es geht um den Lesetag in der Bücherei Ahornfeld. Der ist am 17. April, und wir machen um Viertel nach zwei auf, nicht um zwei, weil vorher noch die Schulklasse da ist.

Für die Bücherkisten haben wir tausendachthundert Euro, nein, Moment, tausendsechshundert Euro sind es, weil der Verein heuer weniger gibt.

Ich muss noch die Bühne bei der Firma Rosner bestellen, bis spätestens 12. März. Dann muss ich noch, ähm, Herrn Adamek fragen, ob er wieder vorliest.

Frau Selim bringt für alle Kinder Apfelsaft und frische Brezeln mit, und der Elternverein kümmert sich um das Aufräumen.`
const DRAFT = `Der Termin ist am 17. April. Wir öffnen um 15:15 Uhr und nicht um 14 Uhr, weil vorher noch die Schulklasse da ist.

Für die Bücherkisten haben wir 1.600 Euro, weil der Verein heuer weniger gibt.

- [ ] die Bühne bei der Firma Rosner bestellen, **bis spätestens 21. März**
- [ ] Herrn Adamek fragen, ob er wieder vorliest

Der Elternverein kümmert sich um das Aufräumen.`

describe('a dictation with four mistakes', () => {
    it('says beside a wrong number what was said, and offers it', () => {
        expect(places(DRAFT, SPOKEN)).toEqual([['15:15', '14:15'], ['21. März', '12. März']])
        const [time, day] = check(DRAFT, SPOKEN).places
        expect(time.said).toBe('Viertel nach zwei')
        expect(day.said).toContain('bis spätestens 12. März')
    })

    it('names what is missing: what it is about, and Ms Selim. Not the withdrawn amount, and not the right day a second time.', () => {
        expect(missing(DRAFT, SPOKEN)).toEqual([['person', 'Frau Selim bringt für alle Kinder Apfelsaft und frische Brezeln mit,'], ['subject', 'es geht um den Lesetag in der Bücherei Ahornfeld.']])
    })

    it('says nothing about a right text', () => {
        const right = `Es geht um den Lesetag in der Bücherei Ahornfeld am 17. April. Wir öffnen um 14:15 Uhr, weil vorher noch die Schulklasse da ist.\n\nFür die Bücherkisten haben wir 1.600 Euro, weil der Verein heuer weniger gibt.\n\n- [ ] Bühne bei Rosner bestellen, bis 12. März\n- [ ] Herrn Adamek fragen, ob er vorliest\n\nFrau Selim bringt Apfelsaft und Brezeln für alle Kinder mit. Der Elternverein räumt auf.`
        expect(check(right, SPOKEN)).toEqual({ places: [], missing: [], more: 0 })
    })
})

describe('numbers', () => {
    it.each([
        ['Das kostet 500 Euro bis 3. März.', 'Das kostet fünfhundert Euro bis dritten März', []],
        ['Das kostet 900 Euro.', 'Das kostet fünfhundert Euro', [['900 Euro', '500 Euro']]],
        ['Das ist 繁忙.', 'Das ist viel', [['繁忙.', null]]],
        ['Finance has approved 50,000 euros.', 'Finance has approved 50 thousand euros', []],
        ['We took the 2:15 train.', 'We took the two fifteen train', []],
        ['We took the 15:15 train.', 'We took the two fifteen train', [['15:15', '14:15']]],
        ['Vom 14. April bis 16. April.', 'das ist vom 14 bis zum 16 april', []],
        ['Canapés are at 12:45 PM.', "The ceremony's at two, canapés at quarter to three", [['12:45', '2:45']]],
    ])('%s', (answer, body, expected) => { expect(places(answer, body)).toEqual(expected) })

    it('only the last one of a correction counts', () => {
        expect(missing('Die Kosten sind 178 Euro pro Kind.', 'Die Kosten sind 165 Euro pro Kind, nein, Moment, das war letztes Jahr, 178 Euro.')).toEqual([])
        expect(missing('We sit them down at five.', 'We sit them down at half four. Actually, no, they want to sit at five, because of the photos.')).toEqual([])
        // The model has kept the wrong one, and that was said as well, so there is no mark
        const [[kind, text]] = missing('Die Kosten sind 165 Euro pro Kind.', 'Die Kosten sind 165 Euro pro Kind, nein, Moment, das war letztes Jahr, 178 Euro.')
        expect([kind, text]).toEqual(['number', '178 Euro.'])
    })

    it('a time that is gone', () => {
        expect(missing('Die Sitzung war am Montag.', 'Die Sitzung war am Montag. Ende war um Viertel nach neun.')).toEqual([['number', 'Ende war um Viertel nach neun.']])
        expect(missing('Die Sitzung war am Montag. Ende: 21:15 Uhr.', 'Die Sitzung war am Montag. Ende war um Viertel nach neun.')).toEqual([])
    })
})

describe('what is left out', () => {
    it('a number that differs is named once, where it stands, and one that is gone beside it still is', () => {
        const said = 'Also die Bühne kostet vierhundertfünfzig Euro'
        expect([places('Die Bühne kostet 540 Euro.', `${said}.`), missing('Die Bühne kostet 540 Euro.', `${said}.`)]).toEqual([[['540 Euro', '450 Euro']], []])
        expect(missing('Die Bühne kostet 540 Euro.', `${said} und wir brauchen dreißig Stühle.`)).toEqual([['number', 'und wir brauchen dreißig Stühle.']])
        // Two of the same kind: nobody knows which one the line is about
        expect(missing('Die Bühne kostet 540 Euro.', `${said} und die Musik zweihundert Euro.`)).toHaveLength(1)
    })
    it('a warning, also if it is short', () => {
        const body = 'The forklift number 3 is out of action. Hydraulic leak, don\'t touch it. The service guy is booked for Thursday morning.'
        expect(missing('Forklift number 3 is out of action because of a hydraulic leak. The service guy is booked for Thursday morning.', body)).toEqual([['warning', "don't touch it."]])
        expect(missing('Forklift number 3 is out of action because of a hydraulic leak. Do not touch it. The service guy is booked for Thursday morning.', body)).toEqual([])
    })

    it('the half of a sentence, with the words around it', () => {
        const [part] = check('Wir müssen den Mietvertrag kündigen.', 'Wir müssen den Mietvertrag kündigen, sonst verrechnet die Hausverwaltung drei zusätzliche Monate.').missing
        expect(part).toEqual({ kind: 'warning', before: 'Wir müssen den Mietvertrag kündigen,', text: 'sonst verrechnet die Hausverwaltung drei zusätzliche Monate.', after: '' })
    })

    it('not what people say to themselves, and not what stands there in other words', () => {
        for (const [answer, body] of [
            ['Die Bühne ist zu bestellen. Regnet es, weichen wir in die Turnhalle aus.', 'Okay, ich sprech das jetzt drauf, solange ich es noch im Kopf habe. Die Bühne muss ich bestellen. Bei Regen müssen wir in die Turnhalle ausweichen.'],
            ['Der Lift ist gesperrt.', 'Ganz wichtig, der Lift ist gesperrt. Das darf auf keinen Fall untergehen.'],
            ['Für die Stelle gibt es 37 Bewerbungen.', 'Auf die Ausschreibung haben sich siebenunddreißig Leute gemeldet, was mich sehr gefreut hat.'],
            ['The door is broken.', "Right, what else. I honestly don't remember the whole story behind it. The door is broken."],
        ]) expect(check(answer, body)).toEqual({ places: [], missing: [], more: 0 })
    })
})

it('people, without a dictionary', () => {
    expect(listPeople('Frau Selim kommt. Der Marek soll das Holz bestellen, und die Renate kümmert sich um die Kuchen. Der Termin ist im April.')).toEqual(['Selim', 'Marek', 'Renate'])
    expect(listPeople('frau petschnig bringt die erklärungen mit')).toEqual(['petschnig'])
    expect(listPeople('Tell Marcus that Mrs. Abernathy called. I want Kofi to chase the lab.')).toEqual(['Abernathy', 'Kofi', 'Marcus'])
})

describe('a right time or number never gets another one', () => {
    it.each([
        ['The coach leaves at 8:15. Be there at 8:00.', 'The coach leaves at quarter past eight, so tell them to be there for eight.', []],
        ['Be there at 8:00.', 'The coach leaves at quarter past eight, so tell them to be there for eight.', []],
        // Counted by the AI, and right: only what was said, without a button
        ['Abfahrt ist um 7:45 Uhr, Treffen um 7:35 Uhr.', 'Abfahrt ist um viertel vor acht, bitte zehn Minuten früher da sein', [['7:35', null]]],
        // Two that fit: nobody knows which one is meant
        ['Es beginnt um 9:05 Uhr.', 'Einlass ist um viertel vor neun, und es beginnt um viertel nach neun', [['9:05', null]]],
        ['Das macht 700 Euro.', 'Der Saal kostet fünfhundert Euro und die Musik neunhundert Euro', [['700 Euro', null]]],
        ['Das macht 2.500 Euro.', 'Das macht zweieinhalbtausend Euro', [['2.500 Euro', null]]],
        ['The lift is at 3:00.', "It's at quarter to three", [['3:00', '2:45']]],
    ])('%s', (answer, body, expected) => { expect(places(answer, body)).toEqual(expected) })
})

describe('no hint without need', () => {
    it.each([
        ['60 chairs.', 'They want the quote for 60 chairs, not 50, sorry, I mean 60 is right, 50 was the old one.'],
        ['There are 18 tables.', "There are 17 tables. No, sorry, 18, I forgot the kids' table."],
        ['Phone the mother on Thursday.', "Oh, completely different thing, phone the mother on Wednesday. No, not Wednesday, I've got parents' evening, do it Thursday."],
        ['The ceremony moves to 3:30. Dinner is at 6:30.', "I'm driving, so this is going to be all over the place, bear with me. The ceremony moves to half past three. That means everything shifts. Dinner is at six thirty."],
        ['The room costs 450 pounds a day.', 'The room costs four hundred and fifty pounds a day.'],
        ['Wir öffnen um 14 Uhr.', 'Wir öffnen um zwei, weil die Turnhalle vorher belegt ist.'],
        ['Die Kasse hat 3150 Euro.', 'Ich sprech dir das ein, während ich mit dem Hund gehe. Apropos Kasse, da sind 3150 Euro drauf.'],
    ])('%s', (answer, body) => { expect(missing(answer, body)).toEqual([]) })
})

describe('what matters most', () => {
    it('comes first, and never more than three', () => {
        const body = 'Der Umzug kostet 4300 Euro. Die Miete steigt auf 980 Euro. Die Kaution ist 1960 Euro. Bitte den Schlüsseldienst beauftragen. Die Leiter niemals ohne Sicherung benutzen. Frau Selim bringt den Vertrag.'
        const { missing: shown, more } = check('Alles Weitere folgt.', body)
        expect(shown.map(({ kind }) => kind)).toEqual(['task', 'warning', 'person'])
        expect(more).toBe(3)
    })

    it.each([
        ['Bier holen.', 'Du musst Bier holen, weil morgen die Oma Gerlinde kommt.', 'person'],
        ['We have a band.', 'Hi Marcus, we have a band.', 'person'],
        ['i open the gate.', 'i open the gate because bethan has the school run.', 'person'],
        ['Die Genehmigung holen.', 'Die Genehmigung holen, und zwar vier Wochen vorher.', 'number'],
        ['The cake is ours.', 'The cake is ours. They drop it off at eleven.', 'number'],
        ['Pay the invoice.', 'Pay the invoice, otherwise we lose the room booking.', 'warning'],
    ])('%s', (answer, body, kind) => { expect(missing(answer, body).map(([found]) => found)).toEqual([kind]) })
})

// From three more authors: digits one by one, and people who think while they speak
describe('people correct themselves', () => {
    it.each([
        ['Room 407. Her number is 079 112 034 456.', "Room four oh seven. Her number is oh seven nine double one two oh three four four five six."],
        ['Direct line: +49 30 417698010.', 'his direct line is plus four nine thirty forty one seventy six ninety eight oh one oh'],
        ['Unsere Nummer ist DE 13 14 22.', 'Unsere Nummer ist DE dreizehn vierzehn zweiundzwanzig.'],
        ['The 400-ton crane.', 'The four-hundred-ton crane.'],
        ['Materials 9,650.', 'materials nine thousand six fifty'],
        ['Lieferung am 14. März.', 'Lieferung am zwölften März, nein warte, am vierzehnten März.'],
        ['Das neue Mittel hat 150 mg, das alte 50 mg.', 'das neue mittel zweihundertfünfzig milligramm und das alte fünfzig milligramm nein moment das war falsch das neue sind nur hundertfünfzig milligramm'],
        ['Es kostet 8.200 Euro.', 'Es kostet ungefähr achttausend Euro, also genau achttausendzweihundert Euro.'],
        ['He is 48.', 'He is forty seven, no, forty eight.'],
        ['The target install date is Monday the 22nd.', "So our target install date is now the 21st. Hold on, the 21st is a Sunday, isn't it? Let's move that to Monday the 22nd."],
        ['Delivery is at 15:20 on Tuesday.', "Delivery slot is 14:15 on Tuesday. Actually, hold on, I just got a text. They have a late slot, so make the delivery 15:20."],
        ['The budget is 475,000 pounds.', 'so the total budget for this phase is four hundred and fifty thousand pounds no actually scrap that it is four hundred and seventy five thousand pounds'],
        ['Der Termin wurde auf den 14. Mai verschoben.', 'Der Termin wurde auf den 14. April verschoben. Nein, Moment, nicht April, der 14. Mai ist richtig.'],
        ['Frau Schröder hat angerufen.', 'Frau Schneider, nein warte, Frau Schröder hat angerufen.'],
        ['Wir fragen Herrn Kraus.', 'Wir fragen Herrn Krause.'],
        ['Rechnung zahlen.', 'Wie heißt die, die Firma heißt, na, Rechnung zahlen.'],
    ])('%s', (answer, body) => { expect(check(answer, body)).toEqual({ places: [], missing: [], more: 0 }) })

    it.each([
        ['Call her.', 'Call her. Her number is oh seven nine double one two oh three four.', 'number'],
        ['The foreman has a list of all the things we have to do.', 'The foreman has a list of all the things we have to do, he is a guy called Big Joe.', 'person'],
    ])('but not everything is a correction: %s', (answer, body, kind) => { expect(missing(answer, body).map(([found]) => found)).toEqual([kind]) })

    it('writes an amount like the one it replaces', () => {
        expect(places('The final quote came in at $43,200, and they are thrilled.', 'The final quote came in at forty-three thousand two hundred and fifty dollars, and they are thrilled.')).toEqual([['$43,200', '$43,250']])
    })
})

/** What stands there after somebody has pressed every "Put in …" */
function putIn(answer, body) {
    let blocks = readTidied(answer, body)
    let { places: open } = checkTidied(blocks, body)
    for (let i = 0; i < open.length; i++) if (open[i].instead) ({ blocks, places: open } = correctPlace(blocks, open, open[i]))
    return blocks.flatMap(listTexts).join('\n')
}

describe('"Put in …" only changes the number it stands beside', () => {
    it.each([
        ['an amount, German', 'Die Rechnung über 1450 Euro ist bezahlt. Frau Huber bekommt noch 540 Euro zurück.', '540 Euro', '450 Euro'],
        ['an amount, English', 'The invoice of 1450 euros is paid. Mrs. Huber still gets 540 euros back.', '540 euros', '450 euros'],
        ['with a full stop', 'Die Rechnung über 1.450 Euro ist bezahlt. Frau Huber bekommt noch 540 Euro zurück.', '540 Euro', '450 Euro'],
        ['with a space', 'Die Rechnung über 1 450 Euro ist bezahlt. Frau Huber bekommt noch 540 Euro zurück.', '540 Euro', '450 Euro'],
        ['a time, German', 'Der Bus fährt um 12:15 Uhr. Das Treffen ist um viertel nach drei am Bahnhof.', 'viertel nach drei', '2:15 Uhr', '3:15 Uhr'],
        ['a time, English', 'The bus leaves at 12:15. The meeting is at quarter past three at the station.', 'quarter past three', '2:15', '3:15'],
        ['a time with a full stop', 'Der Bus fährt um 12.15 Uhr. Das Treffen ist um viertel nach drei am Bahnhof.', 'viertel nach drei', '2.15 Uhr', '3.15 Uhr'],
        ['a day', 'Am 12. März kommt der Maler. Frau Huber kommt am 3. März vorbei.', '3. März', '2. März'],
    ])('%s', (name, body, said, wrong, right = said) => {
        const answer = body.replace(said, wrong)
        expect(check(answer, body).places).toHaveLength(1)
        expect(putIn(answer, body)).toBe(body.replace(said, right))
    })

    it('in a heading, a list and a table', () => {
        const body = 'Der Saal in Wien kostet 1450 Euro und fasst 90 Leute. Der Saal in Graz kostet 540 Euro und fasst 80 Leute.'
        for (const answer of ['- Wien: 1450 Euro, 90 Leute\n- Graz: 450 Euro, 80 Leute', '| Saal | Preis | Leute |\n|---|---|---|\n| Wien | 1450 Euro | 90 |\n| Graz | 450 Euro | 80 |', '## Der Saal in Graz für 450 Euro\n\nWien kostet 1450 Euro und fasst 90 Leute.']) {
            expect(places(answer, body)).toEqual([['450 Euro', '540 Euro']])
            expect(putIn(answer, body)).toContain('540 Euro')
            expect(putIn(answer, body)).toContain('1450 Euro')
        }
    })

    it('two in one line, the first one with other letters', () => {
        const body = 'Der Saal kostet 1200 Euro, und wir treffen uns um zehn nach drei.'
        expect(putIn('Der Saal kostet 990 Euro, und wir treffen uns um 2:10 Uhr.', body)).toBe('Der Saal kostet 1200 Euro, und wir treffen uns um 3:10 Uhr.')
    })

    it.each([
        ['the same mistake twice in a line', 'Frau Huber bekommt 450 Euro, also 450 Euro zurück.', 'Frau Huber bekommt 540 Euro zurück.', ['450 Euro']],
        ['the same mistake in two lines', 'Frau Huber bekommt 450 Euro zurück.\n\nFrau Huber bekommt die 450 Euro bar.', 'Frau Huber bekommt 540 Euro zurück, und zwar bar.', ['450 Euro']],
        ['two mistakes and one number', 'Frau Huber bekommt 450 Euro zurück.\n\nFrau Huber bekommt 460 Euro bar.', 'Frau Huber bekommt 540 Euro zurück, und zwar bar.', ['450 Euro', '460 Euro']],
        ['two times and one that was said', 'Das Treffen ist um 2:15 Uhr. Das Essen ist um 4:15 Uhr.', 'Das Treffen ist um viertel nach drei, danach gibt es Essen.', ['2:15', '4:15']],
        ['a part of a decimal number', 'Die Latte ist 22,5 Meter lang.', 'Die Latte ist 25 Meter lang.', ['22,5']],
        ['a day with its ending', 'It is on the 21st.', 'It is on the 22nd.', ['21st']],
        ['a number of things and a day', 'We need 35 chairs.', 'We need chairs on the 22nd.', ['35']],
    ])('no button: %s', (name, answer, body, expected) => { expect(places(answer, body)).toEqual(expected.map(written => [written, null])) })

    it('marks a mistake wherever it stands, with one hint', () => {
        const [{ spots }, ...others] = check('- Frau Huber bekommt 450 Euro zurück\n- Die 450 Euro bekommt sie bar', 'Frau Huber bekommt 540 Euro zurück, und zwar bar.').places
        expect([spots, others]).toEqual([[{ at: '0 0', start: 19 }, { at: '0 1', start: 4 }], []])
    })

    it('says nothing about a day in words that is right', () => {
        expect(places('The membrane went down on the twenty-third of March.', 'The membrane went down on the twenty third of March.')).toEqual([])
    })

    it('finds a number in words', () => {
        const body = 'Die Rechnung über 1450 Euro ist bezahlt. Frau Huber bekommt noch 540 Euro zurück.'
        expect(putIn(body.replace('540 Euro', 'vierhundertfünfzig Euro'), body)).toBe(body)
    })
})

describe('English dates in a dictation', () => {
    const body = 'I still have to order the stage from Rosner, by March twelfth. We open at two fifteen.'
    const look = (answer) => checkTidied(readTidied(answer, body), body).places.map(({ written, instead }) => [written, instead])
    it('there is no 21 in "two fifteen"', () => {
        expect(look('- [ ] Order the stage from Rosner by March 21\n\nWe open at 2:15.')).toEqual([['March 21', 'March 12']])
        expect(look('Order the stage from Rosner by the 21st of March. We open at 2:15.')).toEqual([['21st of March', '12th of March']])
        expect(look('Order the stage from Rosner by March 12. We open at 2:15.')).toEqual([])
    })
    it('a room is no time', () => {
        const room = 'Room two eighteen has a leak, and maintenance is coming at nine.'
        expect(checkTidied(readTidied('Room 218 has a leak. Maintenance comes at 9:00.', room), room)).toMatchObject({ places: [], missing: [] })
    })
    it('"fourteen fifty" is no time if $1,450 stands there', () => {
        const money = 'They get the second half of their money, that\'s fourteen fifty, by April 30th.'
        for (const amount of ['$1,450', '$1450', '1,450 dollars']) expect(checkTidied(readTidied(`They get the second half of their money, ${amount}, by April 30.`, money), money), amount).toMatchObject({ places: [], missing: [] })
        // … but it is missing if there is only a part of another number
        expect(checkTidied(readTidied('They get the second half of their money, $21,450, by April 30.', money), money).missing).toHaveLength(1)
    })
    it('the button does not put in what somebody has withdrawn', () => {
        const floor = 'The floor is 340 square feet at, what was it, 11 dollars, no, 12 dollars a square foot, so that comes to 4,080.'
        expect(checkTidied(readTidied('The floor has 340 square feet at $12 a square foot, which comes to $4,800.', floor), floor).places.map(({ written, instead }) => [written, instead])).toEqual([['$4,800', '$4,080']])
    })
    it('no button for a number the quote cuts in two', () => {
        const body = 'okay the fence down by the river needs fixing about forty metres along the lower field where the cattle got out twice last week and kevin said he would do that on the friday if it is dry and he wants a hundred and twenty for the day so that is all right with me'
        for (const { instead } of checkTidied(readTidied('Kevin fixes the fence by the river on Friday if it is dry, and he wants €150 for the day.', body), body).places) expect([null, '€120']).toContain(instead)
    })
})

describe('a day that was dictated, but for something else', () => {
    const body = `This is about Linden Court. The roof people come on April 8th, at seven thirty.
Please don't let anybody park in front of the gate on the 8th, the crane needs that space.
Mrs. Kowalski has no hot water in the kitchen.
The new tenants in 2A get their keys on March 1st at noon.`
    const tidy = (day) => check(`Linden Court.\n\n- April 8, 7:30 a.m.: the roof people come.\n- ${day}, noon: the new tenants in 2A get their keys.\n\nDon't let anybody park in front of the gate on April 8, the crane needs that space. Mrs. Kowalski has no hot water in the kitchen.`, body)
    it('is marked, with what was said and without a button', () => {
        const { places, missing } = tidy('March 8')
        expect(places).toMatchObject([{ written: 'March 8', instead: null, spots: [{ start: 0 }] }])
        expect(places[0].said).toContain('March 1st')
        expect(missing).toEqual([]) // it stands beside the mark already
    })
    it('and nothing if it is right', () => expect(tidy('March 1')).toMatchObject({ places: [], missing: [] }))
})

describe('no button puts in half a number, or one that belongs to something else', () => {
    it.each([
        ['a phone number', 'Ruf den Installateur an. Die Nummer ist 0664 123 45 67.', 'Ruf den Installateur an. Die Nummer ist 0664 123 45 76.'],
        ['an English one', 'Call Dana at 555 014 2368 before noon.', 'Call Dana at 555 014 2386 before noon.'],
        ['an invoice', 'Die Rechnungsnummer ist 2026 0815 42.', 'Die Rechnungsnummer ist 2026 0815 24.'],
        ['an account', 'Bitte auf AT61 1904 3002 3457 3201 überweisen.', 'Bitte auf AT61 1904 3002 3457 3210 überweisen.'],
        ['a lost group', 'Der Bus kostet 12 500 Euro.', 'Der Bus kostet 12 30 Euro.'],
        ['people for an account', 'Die Musik von Huber steht mit neun null null neun fünf sechs im Plan. Die Bühne bei Rosner ist mit 47 Leute eingeplant.', 'Die Musik von Huber steht mit 900959 im Plan.'],
        ['people for euros', 'Die Bühne steht mit fünfundsechzigtausendsiebenhundertdreiundzwanzig Euro im Plan.\nDas Essen von Selim steht mit 62 Leute im Plan.', 'Die Bühne steht mit 65.Euro im Plan.'],
        ['the other half of the day', 'Die Bühne bei Rosner steht mit 14:05 Uhr im Plan.', 'Die Bühne bei Rosner steht mit 1:05 Uhr im Plan.'],
        ['midnight for noon', 'The bus to Dayton is in the plan with 12:05 so far.', 'The bus to Dayton is in the plan with 1:05 so far.'],
    ])('%s', (name, body, answer) => {
        expect(places(answer, body)).toEqual([[expect.any(String), null]])
        expect(putIn(answer, body)).toBe(answer)
    })
    it.each([
        ['a thousand with a space', 'Der Bus kostet 12 500 Euro.', 'Der Bus kostet 12 300 Euro.', 'Der Bus kostet 12 500 Euro.'],
        ['with a narrow one', 'Der Bus kostet 12\u202f500 Euro.', 'Der Bus kostet 12\u202f300 Euro.', 'Der Bus kostet 12 500 Euro.'],
        ['in English', 'The bus costs $12 500 a year.', 'The bus costs $12 300 a year.', 'The bus costs $12 500 a year.'],
        ['a postal code', 'Das Paket für Frau Huber und die Musik geht nach 1010 Wien.', 'Das Paket für Frau Huber und die Musik geht nach 1001 Wien.', 'Das Paket für Frau Huber und die Musik geht nach 1010 Wien.'],
    ])('but %s keeps its button', (name, body, answer, right) => expect(putIn(answer, body)).toBe(right))

    it('not if the number that was said looks more like another wrong one', () => {
        const body = 'Der Saal in Wien ist mit 74,93 Euro eingeplant. Die Musik von Huber steht mit 22.515 Euro im Plan.'
        expect(putIn('Der Saal in Wien ist mit 7496 Euro eingeplant. Die Musik von Huber steht mit 22.55 Euro im Plan.', body)).toContain('Wien ist mit 7496 Euro')
    })

    it('reads the text anew when it is pressed', () => {
        const body = 'Der Bus kostet 12 500 Euro.'
        const blocks = readTidied('Der Bus kostet 12 300 Euro.', body)
        const { places: open } = checkTidied(blocks, body)
        expect(correctTidied(blocks, open, open[0], body).blocks.flatMap(listTexts)).toEqual([body])
        // Something else stands there meanwhile
        const other = readTidied('Der Bus kostet 12 300 Euro. Und noch einmal 12 500 Euro.', body)
        expect(correctTidied(other, open, open[0], body)).toEqual({ blocks: other, places: [{ ...open[0], instead: null }] })
    })
})

describe('a sentence nobody has dictated', () => {
    const DE = 'Sehr geehrte Frau Huber, die Fliesen im Badezimmer sind fertig verlegt. Der Installateur montiert morgen um neun das Waschbecken. Die Rechnung über 450 Euro schicke ich Ihnen nächste Woche.'
    const EN = 'The tiles in the bathroom are done. Tell Marcus that the plumber comes tomorrow at nine and brings the new basin. The invoice is 450 dollars.'
    const marked = (text, body) => checkTidied(readTidied(text, body), body).places.filter(({ isInvented }) => isInvented).map(({ written }) => written)

    it.each([
        ['Bitte senden Sie uns außerdem ein Foto der Baustelle.', DE],
        ['Für Fragen steht unser freundliches Team jederzeit bereit.', DE],
        ['Expenses must be monitored closely to avoid exceeding the limit.', EN],
        ['This process involves dangerous materials and heavy machinery.', EN],
    ])('is marked: %s', (sentence, body) => {
        expect(marked(`${body} ${sentence}`, body)).toEqual([sentence])
        expect(marked(`- ${body.split('. ')[0]}\n- ${sentence}`, body)).toEqual([sentence])
    })

    it.each([
        ['the same in other words', 'Im Bad ist das Verlegen der Fliesen abgeschlossen. Das Waschbecken wird morgen montiert.', DE],
        ['a number that was said', 'Der Gesamtbetrag beläuft sich auf 450 Euro.', DE],
        ['what leads to a list', 'Folgende Schritte stehen bevor:', DE],
        ['a heading', '## Offene Punkte und Termine\n\nDie Fliesen sind verlegt.\n\n## Bezahlung und Versand\n\nDie Rechnung kommt nächste Woche.', DE],
        ['a remark with a single word', 'Vielen herzlichen Dank!', DE],
        ['a language whose words Scribe does not know', 'Les photos doivent arriver rapidement.', 'Le carrelage est posé dans la salle de bains et le plombier est là pour le lavabo, mais pas avec la facture.'],
    ])('but not %s', (name, text, body) => {
        expect(marked(text, body)).toEqual([])
    })
})
