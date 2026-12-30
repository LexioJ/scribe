import { describe, it, expect } from 'vitest'
import { findMeant, latestFor, soundsLike, listRecent, withoutHint } from '../../src/utils/proposal.js'

const passage = (name, start, text) => ({ name, start, end: start + 9, text })
const PEOPLE = ['Petra Wallner', 'Karim Haddad', 'Anna Berger', 'Jonas Wolf', 'Miriam Kaya', 'Sofia Novak', 'Lukas Gruber', 'David Lang']

// As the captions of Talk wrote it: without question marks
describe('an open question', () => {
    const rede = passage('Anna Berger', 107, 'und wer hält bei der Eröffnung die Rede.')
    const later = passage('Petra Wallner', 118, 'das wissen wir noch nicht, das klären wir beim nächsten Mal')
    const proposed = (...passages) => latestFor('question', passages)

    it('is what somebody has asked, not the answer that shows that it is open', () => {
        expect(proposed(rede, later)).toEqual({ text: 'Wer hält bei der Eröffnung die Rede?', person: 'Anna Berger', at: 107 })
        expect(latestFor('task', [rede, later])).toEqual({ text: '', person: '', at: 118 })
        const money = passage('Karim Haddad', 279, 'Ob das Geld dafür reicht, weiß ich noch nicht. Lassen wir das Bitte offen')
        expect(proposed(passage('Miriam Kaya', 276, 'Können wir den Leuten auch Getränke anbieten'), money).text).toBe('Können wir den Leuten auch Getränke anbieten?')
    })

    it('is the latest one, and none from long ago', () => {
        const signs = passage('Sofia Novak', 346, 'Und was ist mit neuen Schildern für den Eingang')
        const february = passage('Petra Wallner', 351, 'Die Schilder verschieben wir darüber reden wir im Februar.')
        expect(proposed(rede, later, signs, february).text).toBe('Was ist mit neuen Schildern für den Eingang?')
        expect(proposed(rede, later, february).text).toBe(february.text)
        expect(proposed(passage('Anna Berger', 100, 'Wer hält die Rede? Und wer macht die Fotos?'), later).text).toBe('Wer macht die Fotos?')
    })

    it('may also be what somebody says about it', () => {
        const open = passage('Petra Wallner', 118, 'Offen ist noch, wer die Getränke bestellt.')
        expect(proposed(rede, open).text).toBe('Offen ist noch, wer die Getränke bestellt.')
    })
})

// People press the button some seconds later. Then somebody else is speaking already.
describe('a task', () => {
    const proposed = (...passages) => latestFor('task', passages, PEOPLE)
    const next = passage('Anna Berger', 107, 'und wer hält bei der Eröffnung die Rede.')

    it('is what somebody has promised, with that person', () => {
        const press = passage('Sofia Novak', 101, 'Ja, ich schreibe die Presseaussendung bis spätestens Mittwoch')
        expect(proposed(passage('Petra Wallner', 98, 'Sofia übernimmst du das bitte'), press, next)).toEqual({ text: press.text, person: 'Sofia Novak', at: 101 })
        expect(proposed(press, passage('Lukas Gruber', 112, 'Dann ist das ja geklärt.'), passage('Karim Haddad', 160, 'Nächstes Thema, die Terminbuchung im Internet'))).toMatchObject({ person: '', at: 160 }) // long ago
    })

    it('is what somebody was asked for, if the answer says no more than yes', () => {
        const asked = passage('Petra Wallner', 214, 'Danke, Jonas. Lukas, klärst du mit der Technik, ob die Anmeldung mit dem Handy funktioniert?')
        const answer = passage('Lukas Gruber', 224, 'Ja, das mache ich.')
        const task = { text: 'Lukas, klärst du mit der Technik, ob die Anmeldung mit dem Handy funktioniert?', person: 'Lukas Gruber', at: 214 }
        expect(proposed(asked, answer, next)).toEqual(task)
        // … and before the answer: whoever is asked, but never whoever asks
        expect(proposed(asked)).toEqual(task)
        expect(proposed(passage('Petra Wallner', 214, 'Bestellst du bitte die neuen Tische?'))).toEqual({ text: 'Bestellst du bitte die neuen Tische?', person: '', at: 214 })
        // Nobody was asked by name
        expect(proposed(passage('Miriam Kaya', 214, 'Und wer spricht mit der Feuerwehr wegen der Fluchtwege?'), passage('Jonas Wolf', 224, 'Das übernehme ich.'))).toEqual({ text: 'Und wer spricht mit der Feuerwehr wegen der Fluchtwege?', person: 'Jonas Wolf', at: 214 })
    })

    it('has to be done until when the answer says, whoever is written down as the one who does it', () => {
        const today = new Date(2026, 11, 27) // a Sunday
        const task = (asked, answer, start = 224) => latestFor('task', [passage('Petra Wallner', 214, asked), passage('Miriam Kaya', start, answer), next].slice(0, 2), PEOPLE, today)
        const address = 'Miriam, schickst du bitte die neue Adresse an die Druckerei?'
        expect(task(address, 'Ja, das mache ich bis Freitag.')).toEqual({ text: address, person: 'Miriam Kaya', at: 214, due: '2027-01-01' })
        // Misheard: "ich hole die drei Angebote … ein"
        expect(task('Miriam, kannst du bitte drei Angebote von Umzugsfirmen einholen', 'Ja, ich ohne die drei Angebote bis Mittwoch ein.')).toMatchObject({ person: 'Miriam Kaya', due: '2026-12-30' })
        for (const short of ['Ja, bis Freitag.', 'Gerne. Das geht sich bis Freitag aus.', 'Bis Freitag hast du das.']) expect(task(address, short)).toMatchObject({ person: 'Miriam Kaya', due: '2027-01-01' })
        // Something else has a date, in the same breath …
        expect(task(address, 'Ja, das mache ich. Die Anmeldungen laufen noch bis Freitag.')).not.toHaveProperty('due')
        // … or later
        expect(task(address, 'Die Räume brauchen wir bis Freitag.', 240)).not.toHaveProperty('due', '2027-01-01')
    })

    it('is no holiday: whoever is away tomorrow has promised nothing', () => {
        const [promise, away] = [passage('Jonas Wolf', 100, 'Ich schicke die Unterlagen an alle.'), passage('Karim Haddad', 110, 'Ich bin morgen im Außendienst.')]
        expect(proposed(promise, away)).toMatchObject({ person: 'Jonas Wolf', at: 100 })
    })
    it('may only have a date until when. Then nobody knows who does it, unless somebody is named.', () => {
        expect(proposed(passage('Petra Wallner', 100, 'Die Unterlagen brauchen wir bis Freitag.'), next)).toEqual({ text: 'Die Unterlagen brauchen wir bis Freitag.', person: '', at: 100 })
        expect(proposed(passage('Petra Wallner', 100, 'Miriam koordiniert das bis Ende Jänner.'), next)).toMatchObject({ person: 'Miriam Kaya', at: 100 })
    })

    it('is the last sentence if it only settles something, but then nobody knows whose it is', () => {
        expect(proposed(passage('Petra Wallner', 100, 'Na gut, dann Dienstag bis halb acht.'))).toEqual({ text: 'Na gut, dann Dienstag bis halb acht.', person: '', at: 100 })
        expect(latestFor('task', [], PEOPLE)).toEqual({ text: '', person: '', at: 0 })
    })
})

describe('a goodbye', () => {
    const said = (kind, ...texts) => latestFor(kind, texts.map((text, i) => passage(['Miriam Kaya', 'Jonas Wolf'][i % 2], 100 + i * 5, text)), PEOPLE)

    it.each(['task', 'decision', 'question'].flatMap(kind => ['Danke euch, bis Samstag.', 'Dann bis Samstag um zehn.', 'Danke, bis zum nächsten Mal.', 'Thanks everyone, see you Friday.'].map(text => [kind, text])))('is no %s: “%s”', (kind, text) => expect(said(kind, text).text).toBe(''))
    it('what was promised before it is the task, without the day of the goodbye', () => {
        expect(said('task', 'Ich schicke euch die Liste mit den Tischen.', 'Danke euch, bis Samstag.')).toMatchObject({ text: 'Ich schicke euch die Liste mit den Tischen.', person: 'Miriam Kaya' })
        expect(said('task', 'Kannst du die Liste mit den Tischen schicken?', 'Danke euch, bis Samstag.').due).toBeUndefined()
        expect(said('task', 'Ich schicke euch die Liste mit den Tischen. Danke euch, bis Samstag.').text).toBe('Ich schicke euch die Liste mit den Tischen.')
    })
    it('but a day that belongs to it stays', () => {
        expect(said('task', 'Bis Samstag schicke ich die Liste.').text).toBe('Bis Samstag schicke ich die Liste.')
        expect(said('task', 'Kannst du die Liste mit den Tischen schicken?', 'Ja, bis Samstag.').due).toMatch(/^\d{4}-/)
    })
})

describe('the form stays empty instead of proposing just the last sentence', () => {
    const proposed = (kind, text) => latestFor(kind, [passage('Miriam Kaya', 100, text)], PEOPLE).text

    it.each(['Und Anna Berger bestellt die Unterlagen für die Schulung.', 'Das wäre dann so weit fertig.', 'And Anna Berger is ordering the handouts.'])('nobody has asked: “%s”', text => expect(proposed('question', text)).toBe(''))
    it.each(['Das müssen wir noch klären, bevor wir abdrehen.', "I'm not sure the insurance says anything either way.", 'Wer bestellt die Unterlagen?'])('but this is about a question: “%s”', text => expect(proposed('question', text)).not.toBe(''))

    it.each(['Der Kaffee ist übrigens schon wieder aus.', 'Nine hundred visitors came last year.'])('nobody does anything: “%s”', text => expect(proposed('task', text)).toBe(''))
    it('unless somebody is still about to say who does it', () => {
        expect(withoutHint('task', { text: 'Und die Unterlagen für die Schulung', at: 100, isOver: false }).text).toBe('Und die Unterlagen für die Schulung')
        expect(withoutHint('task', { text: 'Und die Unterlagen für die Schulung', at: 100, isOver: true }).text).toBe('')
    })
})

describe('a decision', () => {
    const proposed = (...passages) => latestFor('decision', passages, PEOPLE).text
    const next = passage('Jonas Wolf', 340, 'Der Kaffee ist übrigens schon wieder aus.')

    it('is the sentence that says what, not the one that says that', () => {
        expect(proposed(passage('Petra Wallner', 326, 'Dann machen wir das so. Die alten Sessel bleiben, wir kaufen nur neue Tische.'), next)).toBe('Die alten Sessel bleiben, wir kaufen nur neue Tische.')
        expect(proposed(passage('Petra Wallner', 326, 'Also zwei Schulungen, am zehnten und am achtzehnten Februar. Das ist beschlossen.'), next)).toBe('Also zwei Schulungen, am zehnten und am achtzehnten Februar.')
        expect(proposed(passage('Karim Haddad', 320, 'Dann nehmen wir das erste Programm. Sind alle einverstanden?'), passage('Anna Berger', 330, 'Einverstanden.'), next)).toBe('Dann nehmen wir das erste Programm.')
    })

    it('may be the shorter one of two sentences', () => {
        const copier = [passage('Anna Berger', 151, 'Und was passiert mit dem alten Kopierer?'), passage('Petra Wallner', 156, 'Den geben wir zurück. Das ist hiermit beschlossen.')]
        expect(latestFor('decision', copier).text).toBe('Den geben wir zurück.')
    })

    it('is just being said if somebody presses at once, whatever was said before', () => {
        const before = passage('Lukas Gruber', 80, 'Das passt auch besser zu den Lieferterminen für die Möbel.')
        const running = { ...passage('Petra Wallner', 86, 'gut dann beschließen wir das'), isOver: false }
        expect(proposed(before, running)).toBe('gut dann beschließen wir das')
        expect(proposed(before, { ...running, isOver: true })).toBe(before.text)
    })

    it('was said before if somebody only confirms it', () => {
        const room = passage('Miriam Kaya', 300, 'Dann sperren wir den Lesesaal und stellen zwölf Arbeitsplätze in den ersten Stock. Sind alle dafür?')
        expect(proposed(room, passage('Anna Berger', 310, 'Ja, von mir aus.'), passage('Miriam Kaya', 320, 'Gut, dann beschließen wir das so.'), next)).toBe('Dann sperren wir den Lesesaal und stellen zwölf Arbeitsplätze in den ersten Stock.')
    })
})

// From a call with eight people, as the captions of Talk wrote it
describe('what was proposed wrongly', () => {
    const at = (name, start, end, text, more = {}) => ({ name, start, end, text, ...more })
    const moebel = at('Lukas Gruber', 62, 66, 'das passt auch besser zu den Lieferterminen für die Möbel')
    const decided = at('Petra Wallner', 67, 73, 'Gut, dann beschließen wir, dass neue Bürgerservice eröffnet am fünfzehnten März.')
    const presse = at('Jonas Wolf', 75, 79, 'Wer informiert eigentlich die Presse')
    const sofia = at('Petra Wallner', 80, 83, 'Sophia, übernimmst du das bitte')
    const mache = at('Sofia Novak', 85, 89, 'Ja, ich schreibe die Presseausendung des spätestens Mittwoch')
    const rede = at('Anna Berger', 91, 94, 'und wer hält bei der Eröffnung die Rede')
    const offen = at('Petra Wallner', 96, 100, 'das wissen wir noch nicht. Das klären wir beim nächsten Mal')
    const today = new Date(2026, 11, 27)

    it('whoever has only announced a decision is about to say it: nobody means the sentence before that', () => {
        for (const isOver of [true, false]) expect(latestFor('decision', [moebel, { ...decided, end: 70, text: 'Gut, dann beschließen wir,', isOver }]).text).toBe('Gut, dann beschließen wir,')
        expect(latestFor('decision', [moebel, { ...decided, text: 'Wir beschließen also, dass', isOver: true }]).text).toBe('Wir beschließen also, dass')
        // … but not if it is about what was said before
        expect(latestFor('decision', [moebel, { ...decided, text: 'Gut, dann beschließen wir das.', isOver: true }]).text).toBe(moebel.text)
    })

    it('a question that somebody has answered is not open any more', () => {
        expect(latestFor('question', [presse, sofia, mache, rede, offen]).text).toBe('Wer hält bei der Eröffnung die Rede?')
        // The captions had lost that one: then nothing is better than one that is settled
        expect(latestFor('question', [presse, sofia, mache, offen]).text).toBe('Das klären wir beim nächsten Mal')
        expect(latestFor('question', [at('Petra Wallner', 49, 52, 'können wir den ersten März halten?'), at('Miriam Kaya', 54, 60, 'Nein, den ersten März schaffen wir nicht.')]).text).not.toContain('halten')
        const school = at('Petra Wallner', 49, 54, 'Offen ist noch, ob die Musikschule wieder mitmacht. Weiß da jemand etwas?')
        expect(latestFor('question', [school, at('Anna Berger', 55, 60, 'Nein, ich habe vorige Woche nachgefragt.')]).at).toBe(49)
        // Nobody has answered this one, although somebody promises something right after it
        expect(latestFor('question', [rede, offen, at('David Lang', 102, 106, 'Ich reserviere bis morgen den großen Saal')]).text).toBe('Wer hält bei der Eröffnung die Rede?')
        expect(latestFor('question', [rede, at('Petra Wallner', 96, 100, 'Nein, das wissen wir noch nicht')]).text).toBe('Wer hält bei der Eröffnung die Rede?')
    })

    it('whoever says “Ja, das mache ich” means what was said before, also if speech recognition has spoiled it', () => {
        const technik = at('Petra Wallner', 177, 184, 'Danke Jonas Lukas Cleo mit der Technik, ob die Anmeldung mit dem Handy funktioniert.')
        const ja = at('Lukas Gruber', 188, 192, 'ja, das mache ich. Dafür brauche ich aber Zeit bis Ende Jänner.')
        expect(latestFor('task', [technik, ja], PEOPLE, today)).toEqual({ text: technik.text, person: 'Lukas Gruber', at: 177, due: '2027-01-31' })
        // Too long ago
        expect(latestFor('task', [{ ...technik, start: 100, end: 110 }, ja], PEOPLE, today).text).toBe('ja, das mache ich.')
    })

    it('"That is decided" says nothing by itself, so nobody is offered it as a task or a note', () => {
        const decided = { name: 'Petra Wallner', start: 90, end: 92, text: 'Das ist hier mit beschlossen' }
        expect(latestFor('task', [decided]).text).toBe('')
        expect(latestFor('point', [decided]).text).toBe('')
        // … but what is decided is worth it
        expect(latestFor('decision', [{ ...decided, text: 'Den alten Kopierer geben wir zurück. Das ist hiermit beschlossen.' }]).text).toBe('Den alten Kopierer geben wir zurück.')
        expect(latestFor('task', [{ ...decided, text: 'Damit ist beschlossen, dass Anna die Tische bestellt' }]).text).toContain('Anna die Tische bestellt')
    })

    it('a question is no decision and no task: then the form stays empty', () => {
        expect(latestFor('decision', [moebel, presse])).toEqual({ text: '', person: '', at: 75 })
        expect(latestFor('decision', [moebel]).text).toBe('')
        expect(latestFor('task', [moebel, rede]).text).toBe('')
        expect(latestFor('point', [presse]).text).toBe(presse.text)
    })
})

describe('a note is a fact: in 17 presses from tests, the last sentence was the right one only 4 times', () => {
    const said = (...lines) => lines.map(([name, start, text]) => ({ name, start, end: start + 4, text }))
    const [MONEY, ENOUGH, REQUEST, PROMISE] = [
        ['Anna', 100, 'Noch kurz zum Geld: Für den Umzug sind fünftausend Euro reserviert.'], ['Jonas', 107, 'Das sollte reichen.'],
        ['Thomas', 110, 'Miriam, schickst du bitte die neue Adresse an die Druckerei?'], ['Miriam', 116, 'Ja, das mache ich bis Freitag.'],
    ]

    it('no request and no promise, no question and no decision: those have buttons of their own', () => {
        const wanted = { text: MONEY[2], person: 'Anna', at: 100 }
        for (const count of [1, 2, 3, 4]) expect(latestFor('point', said(MONEY, ENOUGH, REQUEST, PROMISE).slice(0, count))).toMatchObject(wanted)
        expect(latestFor('point', said(MONEY, ENOUGH, REQUEST, PROMISE, ['Anna', 124, 'Und was passiert mit dem alten Kopierer?'], ['Thomas', 129, 'Den geben wir zurück. Das ist hiermit beschlossen.']))).toMatchObject(wanted)
    })

    it('nor a goodbye, and not what stands there already', () => {
        const MEETING = ['Petra', 200, 'Das nächste Treffen ist am achten Jänner um neun Uhr.']
        const LIGHT = ['Lukas', 206, 'Eines noch: Vor der Abnahme muss die Lüftung repariert sein.']
        const passages = said(MEETING, LIGHT, ['Miriam', 212, 'Stimmt. Ich rufe die Firma für die Lüftung heute noch an.'], ['Petra', 218, 'Sehr gut. Dann danke an alle und einen schönen Tag noch.'], ['Karim', 223, 'Danke, auf Wiederhören.'])
        expect(findMeant('point', passages).text).toBe(LIGHT[2])
        expect(findMeant('point', passages, [], new Date(), ({ text }) => text.includes('Lüftung')).text).toBe(MEETING[2])
    })

    it('of several sentences, the one with the number: the next one only says what somebody thinks of it', () => {
        expect(latestFor('point', said(['Anna', 100, 'Für den Umzug sind 5.000 Euro reserviert. Das sollte für alles zusammen reichen.'])).text).toBe('Für den Umzug sind 5.000 Euro reserviert.')
        expect(latestFor('point', said(['Karim', 100, 'Dann gleich zum Budget. Wir haben für heuer noch achtzehntausend Euro. Mehr bekommen wir sicher nicht.'])).text).toBe('Wir haben für heuer noch achtzehntausend Euro.')
        expect(latestFor('point', said(['Sofia', 100, 'Der Aufzug ist kaputt. Die Leute müssen über die Treppe gehen.'])).text).toBe('Die Leute müssen über die Treppe gehen.')
    })

    it('also in short words, as long as it names something', () => {
        expect(latestFor('point', said(MONEY, ['Jonas', 110, 'Der Saal ist da noch frei.'])).text).toBe('Der Saal ist da noch frei.')
        expect(latestFor('point', said(MONEY, ['Jonas', 110, 'Ja, das geht so für mich.'])).text).toBe(MONEY[2])
    })

    it('if there was none for a while, it is the last sentence after all', () => {
        expect(latestFor('point', said(MONEY, ['Miriam', 160, 'Ja, das mache ich bis Freitag.'])).text).toBe('Ja, das mache ich bis Freitag.')
    })
})

it('a sentence sounds like something or not', () => {
    expect(['task', 'decision', 'question', 'point'].map(kind => soundsLike(kind, 'Ja, ich bestelle die Tische'))).toEqual([true, false, false, false])
    expect(soundsLike('task', 'Bestellst du die Tische?')).toBe(true)
    expect(soundsLike('decision', 'Dann verschieben wir das auf Mai')).toBe(true)
    expect(soundsLike('question', 'Wer hält die Rede')).toBe(true)
})

describe('somebody has meant another sentence', () => {
    const PASSAGES = [
        { name: 'Petra', start: 100, end: 108, text: 'Jonas, kannst du bitte drei Angebote einholen?' },
        { name: 'Jonas', start: 109, end: 112, text: 'Ja. Ich hole die Angebote bis Mittwoch ein.' },
        { name: 'Anna', start: 115, end: 122, text: 'Für den Umzug sind 5.000 Euro reserviert. Das sollte für alles reichen.' },
        { name: 'Miriam', start: 123, end: 125, text: 'Gut.' },
    ]
    const PEOPLE = ['Petra', 'Jonas', 'Anna', 'Miriam']

    it('gets to see what was said last, the newest first, without "Gut."', () => {
        expect(listRecent('point', PASSAGES, PEOPLE, 3).map(({ by, text }) => [by, text])).toEqual([
            ['Anna', 'Das sollte für alles reichen.'],
            ['Anna', 'Für den Umzug sind 5.000 Euro reserviert.'],
            ['Jonas', 'Ich hole die Angebote bis Mittwoch ein.'],
        ])
        expect(listRecent('point', [], PEOPLE)).toEqual([])
    })

    it('for a task with whoever has promised it or was asked, otherwise nobody', () => {
        expect(listRecent('task', PASSAGES, PEOPLE, 4).map(({ person, at }) => [person, at])).toEqual([['', 115], ['', 115], ['Jonas', 109], ['Jonas', 100]])
        expect(listRecent('decision', PASSAGES, PEOPLE, 4).every(({ person }) => person === '')).toBe(true)
    })
})

it('of several sentences, the one that decides something and not the longest one', () => {
    const text = 'Ich rufe bis Mittwoch bei der Stadt an und frage nach der Genehmigung. Gut, dann beschließen wir: Das Sommerfest ist im Februar.'
    expect(latestFor('decision', [{ name: 'Anna', start: 0, end: 9, text }]).text).toBe('Gut, dann beschließen wir: Das Sommerfest ist im Februar.')
})

describe('a decision nobody has put into words', () => {
    const talk = (...lines) => lines.map(([name, text], i) => ({ name, text, start: i * 8, end: i * 8 + 6 }))
    const decided = (...lines) => latestFor('decision', talk(...lines)).text
    const FREE = ['Renate', 'Nein. Wer neu ist, soll einfach hereinkommen. Der Eintritt ist frei, da sind wir uns einig, oder?']

    it('is what was said before two others agree', () => {
        expect(decided(FREE, ['Marek', 'Ja, auf jeden Fall.'], ['Yasmin', 'Einverstanden.'])).toBe('Der Eintritt ist frei')
        // Also a little later
        expect(decided(FREE, ['Marek', 'Ja, auf jeden Fall.'], ['Yasmin', 'Einverstanden.'], ['Renate', 'Gut. Der Herd ist bestellt, aber wer bezahlt eigentlich die Geräte?'])).toBe('Der Eintritt ist frei')
        expect(decided(['Ann', 'We open at ten on Saturdays.'], ['Ben', 'Yes, fine with me.'], ['Cleo', 'Sounds good.'])).toBe('We open at ten on Saturdays.')
    })

    it.each([
        ['one yes answers anything', [['Renate', 'Der Herd ist bestellt und kommt nächste Woche.'], ['Marek', 'Gut.']]],
        ['the same person twice', [['Renate', 'Der Herd ist bestellt und kommt nächste Woche.'], ['Marek', 'Ja.'], ['Marek', 'Passt.']]],
        ['a question', [['Renate', 'Wollen wir im Herbst noch einen Stand machen?'], ['Marek', 'Ja.'], ['Yasmin', 'Gerne.']]],
        ['a promise is a task', [['Renate', 'Ich rufe morgen den Elektriker an.'], ['Marek', 'Gut.'], ['Yasmin', 'Passt.']]],
        ['somebody goes on speaking', [FREE, ['Marek', 'Ja, aber die Kinder brauchen eine Karte.'], ['Yasmin', 'Klar, das stimmt schon.']]],
    ])('not if there is only %s', (reason, lines) => expect(decided(...lines)).toBe(''))

    it.each(['Ja, auf jeden Fall.', 'Der Bezirk sagt, der Verein. Der Verein sagt, der Bezirk. Ich habe da bis heute keine klare Antwort.', 'Im Kalender stehen der 20. und der 27. Februar, beides Samstage.', 'Mindestens bis Ostern, haben sie gesagt.'])('the form stays empty instead of “%s”', text => expect(decided(['Marek', text])).toBe(''))

    it.each(['Na gut, dann Dienstag bis halb acht und Freitag bis zwei.', 'Sixteenth of May it is, eleven till three.', 'Turnsaal und Nachmittag sind gestrichen.', 'Die Vereine bleiben beim alten Preis.', "We're not closing on Saturdays."])('“%s” settles something, although no word says so', text => expect(decided(['Marek', text])).toBe(text))
})
