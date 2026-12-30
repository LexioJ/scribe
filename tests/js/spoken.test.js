import { describe, it, expect } from 'vitest'
import { asQuestion, isAnnouncement, isDecision, isPlan, isPromise, isRequest, isTold, isGoodbye, withoutGoodbye } from '../../src/utils/spoken.js'

// As speech recognition writes it, often without a question mark
describe('a question', () => {
    it.each([
        ['wann treffen wir uns das nächste Mal', 'Wann treffen wir uns das nächste Mal?'],
        ['Miriam, wie weit ist der Umbau', 'Wie weit ist der Umbau?'],
        ['reicht das Geld', 'Reicht das Geld?'],
        // Misheard: after "wir" the verb never ends like this
        ['Wir informiert eigentlich die Klientinnen und Klienten.', 'Wer informiert eigentlich die Klientinnen und Klienten?'],
        ['und wir macht die Fotos', 'Wer macht die Fotos?'],
        ['Aber brauchen wir dafür eine Genehmigung.', 'Brauchen wir dafür eine Genehmigung?'],
        ['Ja, gibt es dafür schon ein Angebot?', 'Gibt es dafür schon ein Angebot?'],
        ['Nehmen wir das größere Zelt?', 'Nehmen wir das größere Zelt?'],
        ['Wir müssen noch klären, ob der Lift reicht', 'Wir müssen noch klären, ob der Lift reicht'],
        ['will the music school take part again', 'Will the music school take part again?'],
        ['And who gives the key to the builder?', 'Who gives the key to the builder?'],
        ['We do not know yet whether the money is enough', 'We do not know yet whether the money is enough'],
        ['I don’t know if the money is enough', 'I don’t know if the money is enough'],
        ['We still have to clarify who pays for it', 'We still have to clarify who pays for it'],
        ['Wir wissen noch nicht wer die Rede hält', 'Wir wissen noch nicht wer die Rede hält'],
        ['was wir noch nicht geklärt haben, wer gibt der Baufirma den Schlüssel', 'was wir noch nicht geklärt haben, wer gibt der Baufirma den Schlüssel'],
        ['what is still open is whether the music school will take part again', 'what is still open is whether the music school will take part again'],
    ])('is recognized: %s', (said, question) => {
        expect(asQuestion(said)).toBe(question)
        expect(asQuestion(question)).toBe(question)
    })

    it.each([
        // They answer at once
        'Miriam, bestellst du die Tische?', 'Kannst du das bitte übernehmen?', 'Können Sie das bis morgen schicken?', 'Could you send it by Friday?', 'Sind alle einverstanden?', 'Sind alle dafür?', 'Is everyone happy with that?', 'Hört ihr mich alle?',
        // No questions at all
        'Wir jetzt nicht mehr.', 'Wir sind selbst dafür zuständig.', 'wir zuletzt noch einmal',
        'Dann ist das beschlossen', 'also haben wir noch zwei Termine', 'So sind wir verblieben', 'Lassen wir das bitte offen', 'Wie gesagt, das passt so', 'das wissen wir noch nicht, das klären wir beim nächsten Mal',
        'was ich spannend finde ist dass die Leute das wollen', 'what we need is a larger tent', 'Wir wissen jetzt, wie das geht', 'We have, you know, what people call a budget', 'Nein, den ersten März schaffen wir nicht', 'Wer?', 'Sicher?', '',
    ])('is none: %s', (said) => {
        expect(asQuestion(said)).toBe('')
    })

    it('is short: without punctuation, a whole speech looks like one sentence', () => {
        expect(asQuestion('wie lange machen wir auf letztes Jahr hatten wir von neun bis sechzehn Uhr offen und in der ersten Stunde war fast niemand da')).toBe('')
    })
})

describe('a promise', () => {
    it.each([
        'Gut, dann sage ich der Leasingfirma Bescheid', 'gut, dann sage ich, der Lehrsinnfirma Bescheid', 'ich sag allen Bescheid', 'Ich gehe morgen beim Amt vorbei',
        'Ja, ich schreibe die Presseaussendung bis spätestens Mittwoch', 'und ich reserviere bis morgen den großen Saal', 'Ja, mache ich', 'das übernehme ich', 'Dann schreibe ich dem Hersteller heute noch',
        'das kann ich machen', 'ich werde das prüfen', 'mach ich', 'ich ruf heute noch bei der Firma an', 'Ich schau mir das an', 'das nehm ich mit', 'ich kümmer mich drum', 'Ich selber schreibe die Einladung', 'die Einladung schick ich morgen aus',
        'I send the invitations by Friday', 'and i order the moving boxes', 'I will tell the two branch managers', 'I’ll send it today', 'I can call the rental company by Wednesday', 'let me check that',
    ])('is one: %s', (said) => {
        expect(isPromise(said)).toBe(true)
    })

    it.each([
        'ich glaube das passt', 'da habe ich nichts gefunden', 'da sage ich nichts dazu', 'ich gehe davon aus', 'ich hätte noch etwas', 'Guten Morgen, ich höre dich gut', 'Ich schlage zwei Termine vor', 'genau, ich slage zwei Termine vor', 'ich bin auch schon da', 'das weiß ich nicht', 'ich brauche noch Zeit',
        'Die Schilder verschieben wir', 'I have not heard back', 'I agree with that', 'I think it is fine', 'I wrote to them last week', '',
    ])('is none: %s', (said) => {
        expect(isPromise(said)).toBe(false)
    })
})

describe('a request', () => {
    it.each(['Miriam, bestellst du die Tische?', 'Lukas klärst du mit der Technik ob das geht', 'Könnten Sie das bis morgen schicken', 'Jonas, can you ask the council'])('is one: %s', (said) => {
        expect(isRequest(said)).toBe(true)
    })

    it.each(['Hast du die Schlüssel dabei?', 'Bist du am Montag da', 'Musst du noch weg?', 'Wer hält die Rede?', 'das hast nicht du gesagt', 'You can do that later', 'Die Kosten übernimmt die Abteilung'])('is none: %s', (said) => {
        expect(isRequest(said)).toBe(false)
    })
})

describe('a decision', () => {
    it.each([
        // One thing is decided, and another one is not
        'dann verschieben wir den umzug auf märz nur der kopierer ist noch nicht entschieden', 'Das ist beschlossen, auch wenn die Leitung es noch nicht genehmigt hat',
        'Gut, dann beschließen wir das so', 'dann ist das beschlossen', 'Sind alle einverstanden?', 'Dann verschieben wir die Umstellung auf Mai', 'dann nehmen wir das erste Programm', 'Ja, das machen wir so', 'Wir nehmen das Programm mit den Erinnerungen',
        'den geben wir zurück. Das ist hier mit beschrossen', 'Good, then it is decided', 'Good, then we postpone the last two branches to May', 'let’s do that',
    ])('is one: %s', (said) => {
        expect(isDecision(said)).toBe(true)
    })

    it.each([
        // Only the next topic
        'Dann kommen wir zur Terminbuchung', 'dann fangen wir an', 'Dann müssen wir noch etwas klären', 'Dann haben wir noch zwei Termine', 'Then we have two more topics',
        'Die Maler sind am Freitag durch', 'ich nehme das mit', '',
        'das hab ich jetzt nicht entschieden', 'Das ist noch nicht beschlossen', 'We have not decided that yet', 'Nothing was decided',
    ])('is none: %s', (said) => {
        expect(isDecision(said)).toBe(false)
    })
})

// Less certain than a decision: only to choose between two sentences about the same matter
describe('what a group is going to do', () => {
    it.each([
        'nein das ist mir zu riskant wir verschieben den Umzug auf April', 'wir lassen ihn reparieren', 'Den geben wir zurück', 'wir probieren drei Tage ab März', 'gut und wir gehen dann am ersten Februar online',
        'we keep the old chairs', 'we will move it to May',
    ])('is recognized: %s', (said) => {
        expect(isPlan(said)).toBe(true)
    })

    it.each([
        'für die Messe brauchen wir einen Stand', 'vielleicht sollten wir einen neuen kaufen', 'wir könnten auch vorher umziehen', 'wir liegen beim Budget über Plan', 'we have two more topics', '',
    ])('is something else: %s', (said) => {
        expect(isPlan(said)).toBe(false)
    })
})

describe('what only announces a topic', () => {
    it.each([
        'kommen wir zum Thema Schulung', 'Dann kommen wir zu den Aufgaben.', 'dann fangen wir mit der Eröffnung an', 'Nächster Punkt, die Webseite.', 'Punkt drei, die neue Software', 'nächstes Thema, die Schulungen',
        'Wir haben heute vier Themen, die Eröffnung, die Terminbuchung, die Schulungen und das Budget', 'Next item, the budget.', "Let's move on to the budget",
    ])('is recognized: %s', (said) => {
        expect(isAnnouncement(said)).toBe(true)
    })

    it.each([
        'Dann nehmen wir das erste Programm', 'wir kommen am zweiten Februar', 'Das ist ein wichtiger Punkt', '',
        `kommen wir zum Budget ${'das haben wir im Vorjahr überzogen '.repeat(5)}`,
    ])('says more, or something else: %s', (said) => {
        expect(isAnnouncement(said)).toBe(false)
    })
})

describe('English decisions', () => {
    it.each(['So we decide that the opening is on February 27.', 'We agree on February 27.', 'Let\'s go with the blue one.', 'Let\'s say thirty for the first year.', 'Friday it is.', 'Two euro it is, then.', 'Okay, we\'re going with the joiner.', 'We\'re taking the lower one.', 'We\'ll go with the first offer.', 'Carried, then.'])('%s', text => expect(isDecision(text)).toBe(true))
    it.each(['We have to decide that next time.', 'Do we agree on that?', 'Can we agree to meet earlier?', 'We can\'t agree on the price.', 'If we agree on Friday, I need to know.', 'We\'ll decide after I\'ve seen it.', 'Have we decided on a day?', 'We haven\'t decided on a day.', 'Are we going with the blue one?', 'We\'re going for lunch.', 'I don\'t know what time it is.', 'Then yes, let\'s take it.', 'Let\'s say thirty then.', 'Let\'s talk about it later.'])('none: %s', text => expect(isDecision(text)).toBe(false))
    it('they\'ve decided it somewhere else', () => expect(isTold('They\'ve decided to do all the visits on one day')).toBe(true))
})

describe('a goodbye', () => {
    it.each(['Danke euch, bis Samstag.', 'danke euch bis samstag', 'Tschüss, bis Freitag um zehn!', 'Dann bis Montag.', 'Schönen Abend noch, bis nächste Woche.', 'Danke Miriam, bis Samstag.', 'Vielen Dank, bis morgen.', 'Gut, dann danke an alle und bis Samstag!', 'Danke, bis zum nächsten Mal.', 'Bis dann, macht’s gut.', 'Danke, bis zum fünfzehnten Jänner.', 'Super, bis Samstag dann.', 'Auf Wiedersehen, bis Dienstag.', 'Danke schön und bis Freitag.', 'Wir sehen uns am Samstag.',
        'See you Friday.', 'Thanks everyone, see you on Friday.', 'Have a good weekend, see you Monday at ten.', 'Bye, talk to you next week.', 'Okay, see you all on March 12th then.', 'Thanks, until Friday.'])('is “%s”', text => expect(isGoodbye(text, ['@Miriam Kaya'])).toBe(true))
    it.each(['Bis Samstag schicke ich die Liste.', 'Danke, die Liste bitte bis Samstag.', 'Danke, bis Samstag brauche ich die Liste.', 'Bis Samstag die Liste schicken.', 'Na gut, dann Dienstag bis halb acht und Freitag bis zwei.', 'Ich mache das bis Samstag.', 'Die Anmeldungen laufen noch bis Freitag.', 'Dann am Samstag um zehn.', 'Danke, bis Samstag die Tische.', 'Bis wann brauchst du das?', 'Wir treffen uns am Samstag um zehn.', 'Das geht sich bis Freitag aus.',
        'Friday it is, at ten.', 'Sixteenth of May it is, eleven till three.', 'See you Friday with the list, please.', 'Thanks, send me the list until Friday.', 'Then we meet on Friday at ten.'])('is not “%s”', text => expect(isGoodbye(text, ['Miriam Kaya'])).toBe(false))
    it.each([
        ['ich schicke die Liste danke euch bis Samstag', 'ich schicke die Liste'],
        ["I'll send the list, thanks everyone, see you Friday", "I'll send the list"],
        ['ich schicke die Liste bis Samstag danke', 'ich schicke die Liste bis Samstag danke'],
        ['danke ich schicke bis Samstag die Liste', 'danke ich schicke bis Samstag die Liste'],
    ])('at the end of “%s”', (text, rest) => expect(withoutGoodbye(text)).toBe(rest))
})
