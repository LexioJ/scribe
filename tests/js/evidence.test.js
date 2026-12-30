import { describe, expect, it } from 'vitest'
import { createEvidence } from '../../src/utils/evidence.js'

const two = (number) => String(number).padStart(2, '0')
const clock = (seconds) => `00:${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`
/** [[start in seconds, name, text]] → the text of a transcript as readTranscript() returns it */
const transcript = (...said) => said.map(([at, name, text]) => `${name} (${clock(at)} - ${clock(at + 5)})\n${text}`).join('\n')

const OPENING = transcript(
    [20, 'Petra Wallner', 'Wir haben heute vier Themen, die Eröffnung, die Terminbuchung, die Schulungen und das Budget'],
    [51, 'Petra Wallner', 'Miriam, wie weit ist der Umbau'],
    [59, 'Miriam Kaya', 'Der Umbau ist fast fertig. Die Maler sind am Freitag durch, nur die Lüftung macht noch Probleme.'],
    [68, 'Petra Wallner', 'können wir den ersten März halten'],
    [72, 'Miriam Kaya', 'Nein, den ersten März schaffen wir nicht realistisch ist der fünfzehnte März.'],
    [86, 'Petra Wallner', 'gut, dann beschließen wir, dass neue Bürgerservice eröffnet am fünfzehnten März'],
    [101, 'Sofia Novak', 'Ja, ich schreibe die Presseausendung des spätestens Mittwoch'],
    [257, 'Petra Wallner', 'also zwei Schulungen am zehnten und am achtzehnten Februar. Das ist beschlossen'],
    [276, 'Miriam Kaya', 'Können wir den Leuten auch Getränke anbieten'],
    [279, 'Karim Haddad', 'Ob das Geld dafür reicht, weiß ich noch nicht. Lassen wir das Bitte offen'],
    [297, 'Karim Haddad', 'gleich zu Budget. Wir haben für heuer noch achtzehntausend Euro.'],
    [395, 'Lukas Gruber', 'eines noch vor der Abnahme muss die Rüstung repariert sein'],
    [403, 'Miriam Kaya', 'ich rufe die Firma für die Rüstung heute noch an'],
)
const MOVING = transcript(
    [3, 'Thomas Reiter', 'Dann machen wir es später, wir beschließen also der Umzug ist am zweiten Februar.'],
    [11, 'Anna Berger', 'Einverstanden.'],
    [40, 'Thomas Reiter', 'Jonas, kannst du bitte drei Angebote von Umzugsfirmen einholen'],
    [47, 'Jonas Wolf', 'Ja ich hole die drei Angebote bis Mittwoch ein.'],
    [74, 'Miriam Kaya', 'Wer informiert eigentlich die Klientinnen und Klienten?'],
    [80, 'Thomas Reiter', 'das ist noch offen, das klären wir nächste Woche'],
    [108, 'Anna Berger', 'Noch kurz zum Geld für den Umzug sind fünftausend Euro reserviert'],
    [117, 'Thomas Reiter', 'Miriam schickst du bitte die neue Adresse an die Druckerei'],
    [123, 'Miriam Kaya', 'Ja, das mache ich bis Freitag'],
    [149, 'Anna Berger', 'und was passiert mit dem alten Kopierer?'],
    [154, 'Thomas Reiter', 'den geben wir zurück, das ist hiermit beschlossen'],
)
const timesOf = (found) => found.map(({ at }) => at)

describe('evidence', () => {
    it('is the sentence with the same matter, whatever the AI has made of the words', () => {
        expect(createEvidence(OPENING).find('Der neue Bürgerservice wird am 15. März eröffnet.', 'decision')).toEqual([
            { name: 'Petra Wallner', at: 86, text: 'gut, dann beschließen wir, dass neue Bürgerservice eröffnet am fünfzehnten März' },
        ])
    })

    it('shows who was asked for something and what they have answered: only both together prove a task', () => {
        expect(createEvidence(MOVING).find('Miriam Kaya: Neue Adresse an die Druckerei schicken (bis Freitag)', 'task')).toEqual([
            { name: 'Thomas Reiter', at: 117, text: 'Miriam schickst du bitte die neue Adresse an die Druckerei' },
            { name: 'Miriam Kaya', at: 123, text: 'Ja, das mache ich bis Freitag' },
        ])
    })

    it('… also if the AI only writes the first name, or the answer is no more than "mach ich"', () => {
        const text = transcript(
            [121, 'Anna Huber', 'die alten Lizenzen werden gekündigt Ben kümmerst du dich bis Ende Jänner'],
            [127, 'Ben Kaya', 'mach ich'],
            [128, 'David Lang', 'was ich spannend finde ist dass die Rückmeldungen freundlich waren'],
        )
        expect(timesOf(createEvidence(text).find('Ben: Alte Lizenzen kündigen (bis Ende Jänner)', 'task'))).toEqual([121, 127])
    })

    it('… but not whatever this person says next about something else', () => {
        const text = transcript(
            [121, 'Anna Huber', 'ja das machen wir die alten Lizenzen werden gekündigt'],
            [128, 'David Lang', 'was ich spannend finde ist dass niemand etwas dagegen hat'],
            [254, 'Clara Novak', 'für die Schulung habe ich zwei Anbieter der eine online der andere kommt ins Haus'],
            [260, 'Anna Huber', 'mir ist beim Mittagessen aufgefallen dass alle durchwegs freundlich waren aber gut das nur am Rande'],
            [433, 'Ben Kaya', 'die Klimaanlage für den Serverraum kommt erst im März'],
            [606, 'David Lang', 'die neue Webseite ist fast fertig es fehlen nur noch die Texte'],
            [783, 'David Lang', 'bei der Telefonanlage läuft der Vertrag im Sommer aus'],
            [967, 'Clara Novak', 'viele wünschen sich drei Tage Homeoffice statt zwei'],
        )
        expect(createEvidence(text).find('Anna Huber: Räume für die Schulung suchen', 'task')).toEqual([])
    })

    it('is the sentence of the person who does it, not of somebody who only talks about it', () => {
        expect(timesOf(createEvidence(OPENING).find('Miriam Kaya: Firma für die Lüftung anrufen (heute)', 'task'))).toContain(403)
        expect(timesOf(createEvidence(OPENING).find('Sofia Novak: Presseaussendung schreiben (bis Mittwoch)', 'task'))).toEqual([101])
    })

    it('is the decision and not only the proposal, also with something else in between', () => {
        const text = transcript(
            [1146, 'David Lang', 'für die Messe in Graz brauchen wir einen Stand der kleine kostet viertausend der große neuntausend Euro'],
            [1153, 'David Lang', 'ein Kollege aus Linz hat mir erzählt dass der Aufwand am Anfang immer unterschätzt wird'],
            [1170, 'Clara Novak', 'da muss ich kurz ausholen dass es im Altbau wieder ganz anders ausschaut'],
            [1184, 'Anna Huber', 'wir nehmen den kleinen Stand'],
            [1186, 'Ben Kaya', 'dann reserviere ich den Stand gleich morgen'],
        )
        expect(timesOf(createEvidence(text).find('Für die Messe in Graz wird der kleine Stand genommen.', 'decision'))).toEqual([1146, 1184])
    })

    it('… also if the decision itself does not say what it is about', () => {
        expect(timesOf(createEvidence(MOVING).find('Der alte Kopierer wird zurückgegeben.', 'decision'))).toEqual([149, 154])
    })

    it('shows what became of a proposal, above all if the AI has made a decision of it', () => {
        const text = transcript(
            [1316, 'Clara Novak', 'der Drucker im zweiten Stock ist dauernd kaputt vielleicht sollten wir einen neuen kaufen'],
            [1337, 'Ben Kaya', 'das war letztes Jahr schon einmal Thema damals dass wir im Vergleich eigentlich ganz gut dastehen'],
            [1356, 'Anna Huber', 'nein kein neuer Drucker heuer wir lassen ihn reparieren David rufst du die Technik an'],
            [1362, 'David Lang', 'ja ruf ich an'],
        )
        expect(timesOf(createEvidence(text).find('Der Drucker im zweiten Stock wird durch einen neuen ersetzt.', 'decision'))).toEqual([1316, 1356])
    })

    it('… but only what is about the same matter', () => {
        const heating = transcript(
            [270, 'Ferdinand Pich', 'Die Heizkörper bleiben, Ventile tauschen und hydraulischer Abgleich.'],
            [287, 'Ferdinand Pich', 'Nein, warte, ich hab mich verschaut.'],
            [429, 'Sabine Had', 'Die Schaukel kommt nächstes Jahr.'],
            [439, 'Gerlinde Moos', 'Ich weiß nicht, ob die Förderung vom Land das mitzahlt.'],
        )
        expect(timesOf(createEvidence(heating).find('Bei den Heizkörpern werden nur die Ventile getauscht.', 'decision'))).toEqual([270])
        expect(timesOf(createEvidence(heating).find('Die Schaukel wird erst nächstes Jahr gekauft.', 'decision'))).toEqual([429])
    })

    it('… and not the answer to a question about something else', () => {
        const text = transcript(
            [379, 'Renate Pich', 'Hundertvierzig für Erwachsene, Kinder siebzig, drittes Kind frei. Mehrheit reicht.'],
            [385, 'Aylin Korkmaz', 'Und die Ratenzahlung?'],
            [387, 'Renate Pich', 'Die überlegen wir uns noch, das hab ich jetzt nicht entschieden.'],
            [420, 'Herbert Wimm', 'Ich bin dagegen, aber bitte.'],
        )
        const line = 'Erwachsene zahlen 140 Euro, Kinder 70, das dritte Kind ist frei.'
        expect(timesOf(createEvidence(text).find(line, 'decision'))).toEqual([379])
        expect(timesOf(createEvidence(text.replace('Die überlegen wir uns noch, das hab ich jetzt nicht entschieden.', 'Die nehmen wir auch.')).find(line, 'decision'))).toEqual([379])
    })

    it('… and nothing that only happens in the same month', () => {
        const text = transcript(
            [269, 'Petra Wallner', 'zwei Schulungen am zehnten und am achtzehnten Februar'],
            [274, 'Miriam Kaya', 'Können wir den Leuten auch etwas zu trinken anbieten'],
            [288, 'Karim Haddad', 'Das kostet doch einiges.'],
            [297, 'Karim Haddad', 'Wir haben für heuer achtzehntausend Euro.'],
            [306, 'Lukas Gruber', 'Tische und Sessel sind teuer.'],
            [345, 'Petra Wallner', 'Die Schilder verschieben wir, darüber reden wir im Februar.'],
        )
        expect(timesOf(createEvidence(text).find('Die Schulungen finden am 10. und 18. Februar statt.', 'decision'))).toEqual([269])
    })

    it('does not go by the word "decided": it stands behind every decision', () => {
        const text = transcript(
            [297, 'Petra Wallner', 'Das ist beschlossen und so vereinbart.'],
            [326, 'Petra Wallner', 'Die Sessel bleiben hier.'],
            [340, 'Anna Berger', 'Der Kaffee ist schon wieder aus.'],
        )
        expect(timesOf(createEvidence(text).find('Es wurde beschlossen und vereinbart, die Sessel zu behalten.', 'decision'))).toEqual([326])
    })

    it('is not the sentence that only announces a topic', () => {
        const text = transcript(
            [185, 'Anna Huber', 'kommen wir zum Thema Schulung'],
            [254, 'Clara Novak', 'für die Schulung habe ich zwei Anbieter der eine online der andere kommt ins Haus'],
            [295, 'Anna Huber', 'das entscheiden wir heute noch nicht hol bitte von beiden ein schriftliches Angebot ein'],
            [540, 'Anna Huber', 'Nächster Punkt, die Webseite.'],
        )
        expect(createEvidence(text).find('Anna Huber: Räume für die Schulung suchen', 'task')).toEqual([])
        expect(createEvidence(text).find('Anna Huber: Webseite anpassen', 'task')).toEqual([])
        expect(createEvidence(OPENING).find('Die Terminbuchung wird abgeschafft.', 'decision')).toEqual([])
    })

    it('is what was said last if a decision has changed: then everybody sees that the line is outdated', () => {
        const text = transcript(
            [77, 'Miriam Kaya', 'Gut, dann ist das beschlossen. Der Tag der offenen Tür findet am siebzehnten April statt.'],
            [424, 'Anna Berger', 'Ich habe gerade im Kalender gesehen, dass am siebzehnten April der Stadtlauf ist.'],
            [454, 'Miriam Kaya', 'Gut, dann ändern wir den Beschluss: Der Tag der offenen Tür findet am vierundzwanzigsten April statt.'],
        )
        expect(timesOf(createEvidence(text).find('Der Tag der offenen Tür findet im April statt.', 'decision'))).toContain(454)
        // … also if nobody calls it a decision any more
        const casual = transcript(
            [77, 'Miriam Kaya', 'Gut, dann beschließen wir, die Feier im Garten findet am siebzehnten April statt.'],
            [200, 'Anna Berger', 'Ich kümmere mich um das Plakat.'],
            [300, 'Jonas Wolf', 'Der Drucker ist schon wieder kaputt.'],
            [454, 'Miriam Kaya', 'Die Feier im Garten ist übrigens doch erst am vierundzwanzigsten April.'],
            [500, 'Jonas Wolf', 'Bei mir passt das auch.'],
        )
        expect(timesOf(createEvidence(casual).find('Die Feier im Garten findet am 17. April statt.', 'decision'))).toEqual([77, 454])
    })

    it('is one passage if both sentences belong to the same speech, and in the order in which it was said', () => {
        const text = transcript(
            [257, 'Petra Wallner', 'also zwei Schulungen am zehnten und am achtzehnten Februar. Das ist beschlossen'],
            // Two people have spoken at the same time, so the later one stands first
            [318, 'Lukas Gruber', 'dafür brauche ich aber Zeit bis Ende Jänner'],
            [314, 'Petra Wallner', 'Danke Jonas Lukas klärst du mit der Technik, ob die Anmeldung mit dem Handy funktioniert'],
            [400, 'Anna Berger', 'Die Baufirma beginnt im März. Das wird laut. Dann sperren wir den Lesesaal.'],
            [420, 'David Lang', 'Der Kaffee ist schon wieder aus.'],
            [440, 'Karim Haddad', 'Ich kaufe morgen welchen.'],
            [460, 'Petra Wallner', 'Danke, dann einen schönen Tag noch.'],
        )
        expect(createEvidence(text).find('Die Schulungen finden am 10. und 18. Februar statt.', 'decision')).toEqual([
            { name: 'Petra Wallner', at: 257, text: 'also zwei Schulungen am zehnten und am achtzehnten Februar. Das ist beschlossen' },
        ])
        expect(timesOf(createEvidence(text).find('Lukas Gruber: Anmeldung mit dem Handy klären (bis Ende Jänner)', 'task'))).toEqual([314, 318])
        expect(createEvidence(text).find('Der Lesesaal wird gesperrt, solange die Baufirma arbeitet.', 'decision')).toEqual([
            { name: 'Anna Berger', at: 400, text: 'Die Baufirma beginnt im März. … Dann sperren wir den Lesesaal.' },
        ])
    })

    it('is the question, and not the agenda, which names every topic', () => {
        expect(timesOf(createEvidence(OPENING).find('Reicht das Budget für Getränke bei den Schulungen?', 'question'))).toContain(276)
        expect(timesOf(createEvidence(MOVING).find('Wer informiert die Klientinnen und Klienten über den Umzug?', 'question'))).toContain(74)
        const text = transcript(
            [50, 'Miriam Kaya', 'Können wir bei den Schulungen Getränke anbieten?'],
            [200, 'Anna Berger', 'Der Umbau ist fast fertig.'],
            [300, 'Karim Haddad', 'Getränke waren bei den Schulungen im Vorjahr auch da.'],
        )
        expect(timesOf(createEvidence(text).find('Werden bei den Schulungen Getränke angeboten?', 'question'))).toEqual([50])
    })

    it('is nothing if nobody has said it', () => {
        const { find } = createEvidence(OPENING)
        expect(find('Der Drucker im zweiten Stock wird repariert.', 'decision')).toEqual([])
        expect(find('Jonas Wolf: Kündigungsfrist der Telefonanlage prüfen', 'task')).toEqual([])
        expect(find('', 'task')).toEqual([])
        expect(find('–')).toEqual([])
    })

    it('is nothing if only the day or the name is the same', () => {
        const { find } = createEvidence(`${MOVING}\n${transcript([200, 'Thomas Reiter', 'Anna und Jonas, Berger und Wolf, bitte kurz zu mir'])}`)
        expect(find('Betriebsausflug am 2. Februar', 'decision')).toEqual([])
        expect(find('Lukas Gruber: Anmeldung prüfen (bis Mittwoch)', 'task')).toEqual([])
        expect(find('Anna Berger und Jonas Wolf leiten die Arbeitsgruppe.', 'decision')).toEqual([])
    })

    it('knows numbers, however they were said', () => {
        const text = transcript(
            [85, 'Jonas Wolf', 'Und wie lange machen wir auf?'],
            [98, 'Miriam Kaya', 'Ja, das machen wir so. Geöffnet ist von zehn bis siebzehn Uhr. Dann zu den Aufgaben.'],
            [186, 'Jonas Wolf', 'Das Angebot liegt bei achtundvierzigtausend Euro.'],
        )
        expect(createEvidence(text).find('Die Veranstaltung dauert von 10 bis 17 Uhr.', 'decision')).toEqual([{ name: 'Miriam Kaya', at: 98, text: 'Geöffnet ist von zehn bis siebzehn Uhr.' }])
        expect(timesOf(createEvidence(text).find('Das Angebot beträgt 48.000 Euro.'))).toEqual([186])
    })

    // From conversations that somebody has invented who did not know how this works
    describe('in everyday speech', () => {
        const PLANNING = transcript(
            [66, 'Renate Obermoser', 'Dann zum nächsten. Die Förderung ist zweckgebunden für die Jugend.'],
            [97, 'Renate Obermoser', 'Sommerfest. Aylin.'],
            [99, 'Aylin Korkmaz', 'Also ich hab gedacht, der letzte Samstag im Juni, das ist der siebenundzwanzigste.'],
            [104, 'Herbert Wimmer', 'Da ist das Feuerwehrfest in Unterdorf.'],
            [109, 'Marco Stiegler', 'Dann eine Woche früher.'],
            [112, 'Aylin Korkmaz', 'Zwanzigster Juni?'],
            [114, 'Renate Obermoser', 'Passt. Wo? Vereinsheim oder Sportplatz?'],
            [151, 'Julia Mandl', 'Und Musik?'],
            [152, 'Marco Stiegler', 'Mein Cousin legt auf.'],
            [160, 'Renate Obermoser', 'Über die Musik reden wir beim nächsten Mal, da will ich erst wissen, was die wirklich kosten.'],
            [244, 'Florian Dorf', 'Kurz zu den Räumen. Die Filterstation, wo tun wir die hin? Physiksaal oder Werkraum?'],
            [251, 'Miriam Tschinkl', 'Physiksaal hat nur ein Waschbecken.'],
            [264, 'Renate Obermoser', 'Die ist in der Woche auf Fortbildung.'],
            [267, 'Sabine Kranz', 'Ah so. Na dann, Werkraum für die Filter.'],
            [318, 'Herbert Wimmer', 'wer macht eigentlich die Inventarliste also was steht wo mit welcher Adresse'],
            [337, 'Katrin Vogl', 'ich mach das ich geh morgen in den Keller und schreib alles neu auf dann hab ich sie bis Ende der Woche'],
            [345, 'Nadja Lehn', 'super Inventar nicht die Benutzerliste gell sonst ist die Inventarliste vom letzten Mal wieder falsch'],
            [385, 'Aylin Korkmaz', 'Und die Ratenzahlung?'],
            [387, 'Renate Obermoser', 'Die überlegen wir uns noch.'],
        )
        const find = (...args) => timesOf(createEvidence(PLANNING).find(...args))

        it('a date is one in every form, and the matter was named just before', () => {
            expect(find('Das Sommerfest ist am 20. Juni.', 'decision')).toEqual([97, 112])
        })

        it('words belong together whatever their ending is, and parts of long words as well', () => {
            expect(find('Welche Musik spielt beim Sommerfest und was kostet sie?', 'question')).toContain(160)
            expect(find('Die Filterstation kommt in den Werkraum.', 'decision')).toContain(267)
        })

        it('one word is enough if hardly anything else is said in the line', () => {
            expect(find('Wird Ratenzahlung angeboten?', 'question')).toEqual([385])
        })

        it('what somebody promises needs the matter from before', () => {
            const places = find('Katrin Vogl: Die Inventarliste neu erstellen (bis Ende der Woche)', 'task')
            expect(places).toContain(337)
            expect(places).toHaveLength(2)
        })

        describe('a number that was changed later', () => {
            const text = transcript(
                [203, 'Sabine Kranz', 'Ich hätt gesagt fünfunddreißig Euro pro Kind.'],
                [207, 'Gerlinde Pach', 'Dann nehmen wir fünfunddreißig.'],
                [216, 'Sabine Kranz', 'Kogler Reisen will fünfhundertsechzig Euro für beide Fahrten.'],
                [316, 'Nadja Lehn', 'und Start vom neuen Ticketsystem ist der erste April'],
                [382, 'Sabine Kranz', 'Noch was zum Beitrag. Wenn das Theater nicht kommt, reichen fünfundzwanzig locker.'],
                [399, 'Miriam Tschinkl', 'Bin ich sofort dafür.'],
                [402, 'Gerlinde Pach', 'Na gut. Fünfundzwanzig Euro statt fünfunddreißig.'],
                [425, 'Oliver Retten', 'dann lieber nach Ostern dreizehnter April'],
                [431, 'Nadja Lehn', 'okay dreizehnter April statt erster'],
            )
            const find = (...args) => timesOf(createEvidence(text).find(...args))

            it('is in what is shown, otherwise people would correct what is right', () => {
                expect(find('Der Elternbeitrag beträgt 25 Euro pro Kind.', 'decision')).toContain(402)
                expect(find('Das neue Ticketsystem startet am 13. April.', 'decision')).toEqual([316, 431])
            })

            it('… also if somebody says nothing else than the number', () => {
                const training = transcript(
                    [221, 'Monika Wies', 'Schulung. Geplant ist Dienstag, der neunzehnte Jänner, um zwei.'],
                    [226, 'Aylin Somm', 'Da fehlen mir zwei Leute.'],
                    [235, 'Nadine Korr', 'Die Referentin hat auch den sechsundzwanzigsten angeboten.'],
                    [240, 'Monika Wies', 'Dann den sechsundzwanzigsten.'],
                    [280, 'Jonas Beck', 'Zählt das als Arbeitszeit?'],
                    [900, 'Petra Lohb', 'Sechsundzwanzig Leute waren beim Fest.'],
                )
                expect(timesOf(createEvidence(training).find('Die Schulung findet am 26. Jänner statt.', 'decision'))).toEqual([221, 240])
            })

            it('… and if the AI has missed the change, people see at least where it comes from', () => {
                expect(find('Der Elternbeitrag beträgt 35 Euro pro Kind.', 'decision')).toContain(207)
            })
        })

        it('somebody is asked by name, and answers a moment later', () => {
            const text = transcript(
                [13, 'Stefan Mühl', 'also müssten wir das an einem Wochenende machen weil die Buchhaltung am Monatsende auf beide zugreift und ich persönlich wäre dafür'],
                [231, 'Nadja Lehn', 'und die Buchhaltung muss Bescheid wissen Stefan kannst du denen schreiben'],
                [237, 'Stefan Mühl', 'kann ich wann'],
                [240, 'Nadja Lehn', 'bis Freitag damit die den Monatsabschluss nicht auf das Wochenende legen'],
                [246, 'Stefan Mühl', 'passt mach ich bis Freitag'],
                [300, 'Oliver Retten', 'wer was Altes sucht schaut im Alten'],
            )
            expect(timesOf(createEvidence(text).find('Stefan Mühl: Der Buchhaltung wegen des Umzugswochenendes schreiben (bis Freitag)', 'task'))).toEqual([231, 246])
        })

        it('… also if they first ask by when', () => {
            const text = transcript(
                [187, 'Dev Harrow', "I'll bring the timber on Saturday."],
                [227, 'Margaret Thistle', "Cakes. Who's doing the poster?"],
                [229, 'Saoirse Blenc', 'I can have a go. When do you want it?'],
                [232, 'Margaret Thistle', 'End of March would be nice, so the library can put it up.'],
                [236, 'Saoirse Blenc', 'End of March, fine.'],
                [238, 'Owen Pritch', 'What about insurance for the open day?'],
            )
            expect(timesOf(createEvidence(text).find('Saoirse Blenc: Make the poster for the open day (end of March)', 'task'))).toEqual([227, 236])
        })

        it('knows how days are said in English', () => {
            const text = transcript(
                [110, 'Margaret Ell', 'Second thing, the reading night. When could we do it?'],
                [120, 'Colin Feather', 'The third of February is too early.'],
                [138, 'Margaret Ell', 'Twenty seventh of February it is.'],
                [143, 'Priya Nand', 'Maybe six till eight, people with little ones leave early anyway.'],
                [176, 'Ruth Okon', 'We could serve mulled wine.'],
                [200, 'Tom Ash', 'I can do the first and third Saturday.'],
                [220, 'Colin Feather', 'I had six units on the form.'],
            )
            expect(timesOf(createEvidence(text).find('The reading night is on 27 February.', 'decision'))).toEqual([110, 138])
        })

        it('knows small numbers in English as well', () => {
            const text = transcript(
                [157, 'Margaret Thistle', 'Four raised beds along the south fence.'],
                [162, 'Owen Pritch', 'Who is building them?'],
                [256, 'Dev Harrow', "there's room for six if we lose the old cold frame."],
                [276, 'Margaret Thistle', 'Oh, go on. Six beds, and the cold frame goes.'],
            )
            expect(timesOf(createEvidence(text).find('Six raised beds are built along the south fence.', 'decision'))).toEqual([157, 276])
        })

        it('nobody says in one breath what the AI puts into a line', () => {
            const text = transcript(
                [158, 'Vroni Hart', 'Jetzt die Plakate.'],
                [160, 'Ferdinand Ruh', 'Ich habe einen Entwurf für das Plakat. Roter Vorhang, goldene Schrift, very classy.'],
                [173, 'Paul Mitter', 'Kathi hat recht. Mach die Schrift weiß.'],
                [191, 'Vroni Hart', 'Wie viele Plakate brauchen wir?'],
                [198, 'Vroni Hart', 'Dann reichen sechzig.'],
                [206, 'Paul Mitter', 'Das Online Angebot wäre um dreißig, aber mit zehn Tagen Lieferzeit.'],
                [213, 'Vroni Hart', 'Die Druckerei im Ort. Die inserieren ja auch im Programmheft.'],
                [218, 'Paul Mitter', 'Gut, ich bestelle dort, sobald der Entwurf da ist.'],
                [230, 'Kathi Wurz', 'Das Plakat kommt auch auf die Webseite.'],
                [260, 'Elif Sand', 'Probe am Dienstag?'],
            )
            expect(timesOf(createEvidence(text).find('Die Plakate werden bei der örtlichen Druckerei bestellt.', 'decision'))).toEqual([213, 218])
        })

        it('what others have decided is not what became of it, and "Pump only, then." is', () => {
            const german = transcript(
                [130, 'Roswitha Kern', 'Das alte Formular kommt am Stichtag weg.'],
                [164, 'Sabine Ober', 'Nur zur Information: Beim Land haben sie voriges Monat beschlossen, dass alles bis Jahresende barrierefrei sein muss.'],
                [190, 'Gerald Pfand', 'Die Tabelle auf Seite zwei ist noch falsch.'],
            )
            expect(timesOf(createEvidence(german).find('Das alte Formular wird am Stichtag ersetzt.', 'decision'))).toEqual([130])
            const english = transcript(
                [39, 'Colin Feather', "He quoted six hundred and forty pounds. That's for the pump. There's another quote for a whole new boiler."],
                [51, 'Ruth Okon', "We haven't got four thousand."],
                [54, 'Margaret Ell', 'No. Pump only, then. Tell him to go ahead.'],
                [90, 'Priya Nand', 'Second thing, the reading night.'],
            )
            expect(timesOf(createEvidence(english).find('Only the boiler pump will be replaced.', 'decision'))).toContain(54)
        })

        it('a group settles something with a simple "dann"', () => {
            const text = transcript(
                [17, 'Gerlinde Pach', 'Im November haben wir zwei Sachen auf der Tafel gehabt, Wasser und Medien, für die Projektwoche.'],
                [31, 'Florian Dorf', 'Also ich wär ja für Medien, die Kinder hängen sowieso dauernd am Handy.'],
                [56, 'Gerlinde Pach', 'Florian, kannst du damit leben?'],
                [58, 'Florian Dorf', 'Passt. Dann halt Wasser.'],
                [61, 'Gerlinde Pach', 'Termin ist die Woche ab dem zwölften Mai, das hat die Konferenz so beschlossen.'],
            )
            expect(timesOf(createEvidence(text).find('Die Projektwoche dreht sich um Wasser.', 'decision'))).toEqual([17, 58])
        })
    })

    it('is only a part of what was said if there are no full stops, as Chrome writes it', () => {
        const speech = 'da muss ich kurz ausholen dass es im Altbau wieder ganz anders ausschaut na ja schauen wir einmal ein Kollege aus Linz hat mir erzählt dass wir im Vergleich eigentlich ganz gut dastehen egal zurück zum Thema '
        const text = transcript([10, 'Clara Novak', `${speech}die Broschüre drucken wir erst im Herbst weil das Farbkonzept noch fehlt ${speech}`])
        const [{ text: quote }] = createEvidence(text).find('Die Broschüre wird erst im Herbst gedruckt.', 'decision')
        expect(quote).toContain('die Broschüre drucken wir erst im Herbst')
        expect(quote).toMatch(/^… .* …$/)
        expect(quote.split(' ').length).toBeLessThanOrEqual(27)
    })

    it('knows about when something was said in a long speech', () => {
        const filler = 'Das war im Vorjahr auch schon so, und niemand hat sich daran gestört. '
        const speech = `Paula Zwettler (00:10:00 - 00:20:00)\n${filler.repeat(30)}Die Förderung für Radwege läuft im Herbst aus. ${filler.repeat(10)}`
        const [{ name, at }] = createEvidence(speech).find('Die Förderung der Radwege endet im Herbst.', 'decision')
        expect(name).toBe('Paula Zwettler')
        expect(at).toBeGreaterThan(17 * 60)
        expect(at).toBeLessThan(18.5 * 60)
    })

    it('works for dictations, which have no names and no times', () => {
        expect(createEvidence('Bitte die Heizung im Keller prüfen lassen. Der Bericht kommt in den Akt.').find('Heizung im Keller prüfen')).toEqual([
            { name: '', at: null, text: 'Bitte die Heizung im Keller prüfen lassen.' },
        ])
        expect(createEvidence('').find('Heizung im Keller prüfen')).toEqual([])
        // Nobody knows how far apart two sentences are, so only what stands close together belongs together
        const far = `Die Heizung ist alt. ${'Es geht weiter. '.repeat(20)}Im Keller steht Wasser.`
        expect(createEvidence(far).find('Heizung im Keller', 'decision').map(({ text }) => text).join()).not.toMatch(/Heizung.*Keller/)
    })

    it('works in English', () => {
        const text = transcript(
            [135, 'Miriam Kaya', 'What if we move the last two branches to May?'],
            [140, 'Miriam Kaya', 'Good, then we postpone the last two branches to May.'],
            [150, 'Anna Berger', 'I will tell the branches by Wednesday.'],
            [170, 'Jonas Wolf', 'The coffee machine is dripping again.'],
            [180, 'Miriam Kaya', 'Can somebody have a look at it?'],
        )
        expect(timesOf(createEvidence(text).find('The switch of the last two branches is postponed to May.', 'decision'))).toEqual([140])
        expect(timesOf(createEvidence(text).find('Anna Berger: Inform the branches (by Wednesday)', 'task'))).toEqual([150])
    })
})

describe('evidence in difficult cases', () => {
    it('a small number does not push out the answer: "three offers" are not "three chairs"', () => {
        const { find } = createEvidence(transcript(
            [10, 'Petra Wallner', 'Wir haben heute drei Themen, die Lüftung, den Umzug und die Feier.'],
            [100, 'Petra Wallner', 'Miriam, holst du bitte Angebote für die Lüftung ein?'],
            [104, 'Miriam Kaya', 'Ja, das mache ich bis Freitag.'],
            [130, 'Jonas Wolf', 'Im Keller stehen noch drei Sessel.'],
            [200, 'Anna Berger', 'Wir brauchen neue Tische für den Saal.'],
        ))
        expect(timesOf(find('Miriam Kaya: Drei Angebote für die Lüftung einholen (bis Freitag)', 'task'))).toEqual([100, 104])
        expect(timesOf(find('Drei Tische für den Saal werden gekauft.', 'decision'))).toEqual([200])
    })

    it('every price is there, also if each of them was said on its own', () => {
        const { find } = createEvidence(transcript(
            [418, 'Korbinian Reis', 'Für die Anzeigen nehmen wir hundert für die Viertelseite.'],
            [424, 'Veronika Staud', 'Und die halbe Seite hundertachtzig Euro.'],
            [433, 'Korbinian Reis', 'Die ganze Seite dann dreihundertzwanzig Euro.'],
            [500, 'Elif Dorf', 'Wer trägt eigentlich im Oberdorf aus?'],
            [520, 'Tobias Krahm', 'Das Foto von der Sägemühle ist schön.'],
        ))
        expect(timesOf(find('Die Anzeigen kosten 100 Euro für die Viertelseite, 180 Euro für eine halbe und 320 Euro für eine ganze Seite.', 'decision'))).toEqual([418, 424, 433])
    })

    it('with the number in a place of its own, a question in between is one place too many', () => {
        const text = transcript(
            [157, 'Margaret Hill', 'Four raised beds along the south fence.'],
            [162, 'Owen Price', "Who's building them?"],
            [176, 'Dev Patel', "I'll build them."],
            [185, 'Owen Price', 'Saturday the sixth of March, then.'],
            [191, 'Margaret Hill', 'Open day. Sunday the sixteenth of May?'],
            [196, 'Owen Price', 'Is that the same day as the village fair?'],
            [209, 'Margaret Hill', 'Three pounds on the gate.'],
            [225, 'Dev Patel', 'Donations bucket. We earned more that way last time.'],
            [240, 'Owen Price', 'The kettle is broken again.'],
            [276, 'Margaret Hill', 'Six beds, and the cold frame goes.'],
        )
        const { find } = createEvidence(text)
        expect(timesOf(find('Six raised beds are built along the south fence and the old cold frame is removed.', 'decision'))).toEqual([157, 276])
        expect(timesOf(find('Dev Patel: Build six raised beds along the south fence', 'task'))).toEqual([157, 176, 276])
    })

    it('knows numbers and months also where speech recognition or the AI writes them in another way', () => {
        const text = transcript(
            [10, 'Anna Berger', 'Fünf und dreißig Personen gerechnet hatten wir mit zwanzig.'],
            [40, 'Karim Haddad', 'Für den Umzug sind fünftausend Euro da.'],
            [80, 'Ben Kaya', 'Ja, die Lizenzen kündige ich bis einunddreißigsten Jänner.'],
            [120, 'Lukas Gruber', 'Tische und Sessel kosten zusammen zweiundzwanzig Euro.'],
            [160, 'Petra Wallner', 'Der Kaffee ist schon wieder aus.'],
        )
        const { find } = createEvidence(text)
        expect(timesOf(find('Statt 20 haben sich 35 angemeldet.', 'decision'))).toEqual([10])
        expect(timesOf(find('Für den Umzug stehen 5 000 Euro bereit.', 'decision'))).toEqual([40])
        expect(timesOf(find('Ben Kaya: Kündigung (bis 31. Januar)', 'task'))).toEqual([80])
    })

    it('knows abbreviations, although they are short: EDV, USV, PV', () => {
        const text = transcript([10, 'Anna Berger', 'Oliver, bestellst du die USV?'], [40, 'Karim Haddad', 'Das war es dann.'], [80, 'Ben Kaya', 'Der Kaffee ist aus.'])
        expect(timesOf(createEvidence(text).find('Die USV wird bestellt.', 'decision'))).toEqual([10])
        expect(timesOf(createEvidence(text).find('Neue USV', 'decision'))).toEqual([10])
    })

    it('what others have decided is no answer, even if it is said right after it', () => {
        const text = transcript(
            [331, 'Jana Moser', 'Der Herbstkurs startet am vierzehnten Oktober.'],
            [340, 'Miriam Kaya', 'Die Kammer hat ja beschlossen, dass die Fortbildungsstunden auf sechzig steigen.'],
            [360, 'Jana Moser', 'Das sind viele.'],
        )
        expect(timesOf(createEvidence(text).find('Der Herbstkurs startet am 14. Oktober.', 'decision'))).toEqual([331])
    })

    it('says nothing twice where both parts come from one long sentence', () => {
        const long = 'wir haben die Schulungen für alle die da nicht dabei waren noch einmal angeboten und das neue Programm für die Terminbuchung ist also am zehnten Februar bereit sagt die Firma und dann zeigen wir es allen im großen Saal bei der Feier'
        const text = transcript([10, 'Clara Novak', `${long} ${long.replaceAll('Schulungen', 'Ausflüge').replaceAll('Terminbuchung', 'Küche').replaceAll('zehnten', 'zwölften')}`], [200, 'Anna Huber', 'Gut, das war es für heute.'])
        const { find, listAround } = createEvidence(text)
        for (const line of ['Das neue Programm für die Terminbuchung ist am 10. Februar bereit.', 'Die Schulungen wurden noch einmal angeboten, bis 12. Februar.', 'Das Programm zeigt die Firma am 10. Februar im großen Saal.']) {
            const found = find(line, 'decision')
            const quote = found.map(({ text: words }) => words).join(' ')
            expect(quote).not.toMatch(/… …/)
            // No four words in a row stand there twice, unless they were said twice
            const words = quote.replace(/… | …/g, ' | ').split(' ')
            const groups = words.map((_, i) => words.slice(i, i + 4).join(' ')).filter(group => group.split(' ').length === 4 && !group.includes('|'))
            for (const group of new Set(groups)) expect(groups.filter(other => other === group).length).toBeLessThanOrEqual(text.split(group).length - 1)
            const shown = listAround(found).filter(Boolean).flatMap(({ parts }) => parts.map(({ text: part }) => part)).join('')
            expect(shown.length).toBeLessThanOrEqual(text.length)
        }
    })

    it('does not join what lies hours apart, even if the times in the transcript go backwards', () => {
        const { find } = createEvidence(transcript(
            [3000, 'Petra Wallner', 'Der Umzug wird besprochen.'],
            [200, 'Anna Berger', 'Der Kopierer kommt am ersten April weg.'],
            [210, 'Jonas Wolf', 'Das Wetter war schön.'],
            [220, 'Jonas Wolf', 'Der Kaffee ist aus.'],
        ))
        expect(timesOf(find('Der Umzug ist am 1. April.', 'decision'))).not.toContain(200)
    })

    it('knows where it cannot be trusted: then nobody is asked to check every line', () => {
        expect(createEvidence(OPENING).isReliable).toBe(true)
        expect(createEvidence('Alle anwesend. Die Heizung wird repariert.').isReliable).toBe(true)
        expect(createEvidence(transcript([10, 'Li Wei', '我们决定下周一开始新的项目，李明负责联系客户。'])).isReliable).toBe(false)
        expect(createEvidence(transcript([10, 'Kim Minji', '우리는 다음 주에 새 사무실로 이사하기로 결정했습니다'])).isReliable).toBe(false)
        expect(createEvidence(transcript([10, 'Asha Rao', 'हमने अगले सप्ताह नया कार्यालय खोलने का फैसला किया है'])).isReliable).toBe(false)
        expect(createEvidence('').isReliable).toBe(true)
    })
})

describe('what was said before and after', () => {
    /** "Name: text" with the quoted part in brackets, null where something is left out */
    const read = (speeches) => speeches.map(speech => speech && `${speech.name.split(' ')[0]} ${speech.at}: ${speech.parts.map(({ text, isQuote }) => isQuote ? `[${text}]` : text).join('')}`)

    it('is there without looking for it in the transcript', () => {
        const { find, listAround } = createEvidence(OPENING)
        expect(read(listAround(find('Ob den Leuten Getränke angeboten werden.', 'question')))).toEqual([
            'Sofia 101: Ja, ich schreibe die Presseausendung des spätestens Mittwoch',
            'Petra 257: also zwei Schulungen am zehnten und am achtzehnten Februar. Das ist beschlossen',
            'Miriam 276: [Können wir den Leuten auch Getränke anbieten]',
            'Karim 279: Ob das Geld dafür reicht, weiß ich noch nicht. Lassen wir das Bitte offen',
            'Karim 297: gleich zu Budget. Wir haben für heuer noch achtzehntausend Euro.',
        ])
    })

    it('goes on until it is settled, for up to a minute: often there is some talk in between', () => {
        const talk = transcript(
            [783, 'David Lang', 'Der Vertrag der Telefonanlage läuft aus, wir könnten zu einem anderen Anbieter wechseln.'],
            [790, 'Clara Novak', 'Die alte rauscht immer.'],
            [795, 'Ben Kaya', 'Bei mir nicht.'],
            [815, 'Anna Huber', 'Das lassen wir offen, bis David die Frist geprüft hat.'],
            [822, 'David Lang', 'Mach ich.'],
            [828, 'Anna Huber', 'Nächster Punkt.'],
            [834, 'Ben Kaya', 'Dann nehmen wir den kleinen Stand.'],
        )
        const { find, listAround } = createEvidence(talk)
        const around = listAround(find('Die Telefonanlage wird auf einen anderen Anbieter umgestellt.', 'decision').slice(0, 1))
        // With the answer, and without what is settled after that
        expect(around.map(speech => speech?.at)).toEqual([783, 790, 795, 815, 822])
    })

    it('is short: all three test persons called it a wall of text', () => {
        const talk = 'da muss ich kurz ausholen dass es im Altbau wieder ganz anders ausschaut na ja schauen wir einmal ein Kollege aus Linz hat mir erzählt dass es bei ihnen auch so ist'
        const { find, listAround } = createEvidence(transcript(
            [700, 'Clara Novak', `${talk} Ende vorher`],
            [783, 'David Lang', 'Der Vertrag der Telefonanlage läuft aus, wir könnten zu einem anderen Anbieter wechseln.'],
            [790, 'Ben Kaya', `Anfang nachher ${talk}`],
            [810, 'Anna Huber', `${talk} gut das lassen wir offen bis David die Frist geprüft hat ${talk}`],
        ))
        const [before, , after, answer] = listAround(find('Die Telefonanlage wird auf einen anderen Anbieter umgestellt.', 'decision').slice(0, 1)).map(({ parts }) => parts.map(({ text }) => text).join(''))
        expect(before).toMatch(/^… .* Ende vorher$/)
        expect(after).toMatch(/^Anfang nachher .* …$/)
        for (const text of [before, after]) expect(text.length).toBeLessThan(130)
        // … but the sentence that settles it is there as a whole
        expect(answer).toContain('das lassen wir offen bis David die Frist geprüft hat')
        expect(answer.length).toBeLessThan(200)
    })

    it('marks the sentence it is about, also a part of a long one, and several of them', () => {
        const words = 'da muss ich kurz ausholen dass es im Altbau wieder ganz anders ausschaut na ja schauen wir einmal ein Kollege aus Linz hat mir erzählt dass es bei ihnen auch so ist '
        const { find, listAround } = createEvidence(transcript(
            [10, 'Clara Novak', `${words}die Broschüre drucken wir erst im Herbst ${words}`],
            [90, 'Anna Huber', 'Das wird laut. Dann sperren wir den Lesesaal. Die Baufirma beginnt im März. Es bleibt dabei.'],
        ))
        const [speech] = listAround(find('Die Broschüre wird erst im Herbst gedruckt.', 'decision'))
        expect(speech.parts.map(({ text }) => text).join('')).toMatch(/^… .*bei ihnen auch so ist die Broschüre drucken wir erst im Herbst da/)
        expect(speech.parts.filter(({ isQuote }) => isQuote)).toHaveLength(1)
        expect(speech.parts.find(({ isQuote }) => isQuote).text).toContain('die Broschüre drucken wir')
        expect(speech.parts.find(({ isQuote }) => isQuote).text).not.toContain('…')
    })

    it('leaves out what lies far between two places', () => {
        const small = Array.from({ length: 12 }, (_, i) => [220 + i * 3, 'Ben Kaya', `Das ist Nummer ${i}.`])
        const { find, listAround } = createEvidence(transcript([203, 'Sabine Kranz', 'Als Beitrag hätt ich gesagt fünfunddreißig Euro pro Kind.'], ...small, [402, 'Gerlinde Pach', 'Na gut. Fünfundzwanzig Euro statt fünfunddreißig.']))
        const speeches = listAround(find('Der Elternbeitrag beträgt 25 Euro pro Kind.', 'decision'))
        expect(read(speeches)).toEqual(['Sabine 203: [Als Beitrag hätt ich gesagt fünfunddreißig Euro pro Kind.]', 'Ben 220: Das ist Nummer 0.', 'Ben 223: Das ist Nummer 1.', null, 'Ben 250: Das ist Nummer 10.', 'Ben 253: Das ist Nummer 11.', 'Gerlinde 402: Na gut. [Fünfundzwanzig Euro statt fünfunddreißig.]'])
    })

    it('a paragraph ends a sentence, even without a full stop', () => {
        expect(createEvidence('Heizung im Keller prüfen\nBericht über das Dach schreiben').find('Heizung prüfen')).toEqual([{ name: '', at: null, text: 'Heizung im Keller prüfen' }])
    })

    it('is a part of a dictation, which has no speakers', () => {
        const { find, listAround } = createEvidence(`${'Es geht weiter. '.repeat(20)}Bitte die Heizung im Keller prüfen lassen. ${'Es geht weiter. '.repeat(20)}`)
        const [speech, ...others] = listAround(find('Heizung im Keller prüfen'))
        expect(others).toEqual([])
        expect(speech.parts.map(({ text }) => text).join('').length).toBeLessThan(700)
        expect(speech.parts.find(({ isQuote }) => isQuote).text).toBe('Bitte die Heizung im Keller prüfen lassen.')
    })

    it('is nothing where nothing was found', () => {
        expect(createEvidence(OPENING).listAround([])).toEqual([])
    })
})

describe('what comes closest', () => {
    const { find, findNearest } = createEvidence(transcript(
        [10, 'Monika Lind', 'Wir haben heute drei Themen, die Autos, den Dienstplan und die App.'],
        [60, 'Jonas Beck', 'Ich ruf den Elektriker an wegen einer Wahlbox. Der ist ein Bekannter, das mach ich gern.'],
        [120, 'Aylin Sommer', 'Die Kleine muss ich um halb sechs abgeben.'],
        [180, 'Monika Lind', 'Danke, dann bis nächste Woche.'],
    ))

    it('is shown where nothing fits well enough: mostly it is the right place, only said in other words', () => {
        // Speech recognition has made something else of "Wallbox"
        expect(find('Jonas Beck: Elektriker wegen einer Wallbox beauftragen', 'task')).toEqual([])
        expect(timesOf(findNearest('Jonas Beck: Elektriker wegen einer Wallbox beauftragen', 'task'))).toEqual([60])
    })

    it('is not what only contains the same word: rooms for a training have nothing to do with the server room', () => {
        const talk = createEvidence(transcript(
            [10, 'Ben Kaya', 'Die Klimaanlage für den Serverraum kommt erst im März.'],
            [60, 'Clara Novak', 'Für die Schulung habe ich zwei Anbieter, der eine online, der andere kommt ins Haus.'],
            [90, 'Clara Novak', 'Eine Schulung dauert zwei Tage.'],
            [120, 'Anna Huber', 'Das entscheiden wir heute noch nicht.'],
        ))
        expect(timesOf(talk.findNearest('Anna Huber: Räume für die Schulung suchen', 'task'))).not.toContain(10)
    })

    it('is nothing if there is nothing in common, or only the day', () => {
        expect(findNearest('Kuchen für das Sommerfest backen', 'task')).toEqual([])
        expect(findNearest('Kuchen backen (bis nächste Woche)', 'task')).toEqual([])
    })
})

describe('what was said about the numbers in a summary', () => {
    const text = transcript(
        [5, 'Rosa Lind', 'Guten Abend, wir haben heute drei Gäste, die sich mit Radwegen auskennen.'],
        [60, 'Emil Haber', 'Vor drei Jahren hat unser Gemeinderat den Radweg beschlossen, mit einer Stimme Mehrheit.'],
        [120, 'Emil Haber', 'So ein Radweg hat bei uns auf achthundert Meter ungefähr vierhunderttausend Euro gekostet. Da waren sechzig Prozent Förderung dabei.'],
        [180, 'Paula Zwett', 'Wir haben vierzehn Gemeinden begleitet.'],
        [240, 'Viktor Sam', 'Ob wir zwei oder drei Parkplätze opfern, darüber reden wir seit zehn Jahren. Der Radweg kommt dann nie.'],
        [300, 'Rosa Lind', 'Danke, das war ein schöner Abend.'],
    )
    const { findNumbers } = createEvidence(text)

    it('is found, although nothing else in it can be proven: these are what people check first', () => {
        const summary = 'Emil Haber erzählte vom Radweg in seiner Gemeinde, den der Gemeinderat vor drei Jahren beschlossen hatte. Die 800 Meter kosteten 400.000 Euro. Paula Zwett stellte eine Studie in 14 Gemeinden vor.'
        expect(timesOf(findNumbers(summary))).toEqual([60, 120, 180])
        expect(findNumbers(summary)[1].text).toContain('achthundert Meter ungefähr vierhunderttausend Euro')
    })

    it('is also the only place where a number was said, whatever the AI has written around it', () => {
        expect(timesOf(findNumbers('Die Forschung lief an 14 Orten.'))).toEqual([180])
    })

    it('is nothing where there is no number, where nobody has said it, or where it only counts something', () => {
        expect(findNumbers('Es ging um Radwege.')).toEqual([])
        expect(findNumbers('Der Radweg kostete 90.000 Euro.')).toEqual([])
        expect(findNumbers('Es gab zwei Vorträge.')).toEqual([])
        expect(findNumbers('')).toEqual([])
    })
})

describe('findOtherValue: a day that was named, but for something else', () => {
    const CALL = transcript(
        [5, 'Denise Holloway', 'Let\'s do April 17th, nine to one.'],
        [14, 'Sofia Rossi', 'Okay. Then I\'ll send the letter to the grocery stores by March 12th.'],
        [20, 'Denise Holloway', 'Perfect. Carl, can you get the truck again?'],
        [25, 'Carl Jennings', 'Yes, I\'ll reserve the truck by March 26th. It\'s a hundred and forty dollars for the day.'],
        [32, 'Denise Holloway', 'That\'s fine. We have nine hundred for the whole thing.'],
        [38, 'Carl Jennings', 'Do we know who runs the registration table?'],
        [43, 'Denise Holloway', 'Not yet. Let\'s leave that open for now.'],
        [48, 'Sofia Rossi', 'When do we talk again?'],
        [53, 'Denise Holloway', 'Tuesday, March 30th, at half past six in the evening, same link.'],
    )
    const find = (body, line, kind) => createEvidence(body).findOtherValue(line, kind)
    it('says what was named for this', () => {
        expect(find(CALL, 'Carl Jennings: Reserve the truck (by March 30)', 'task')).toMatchObject({ type: 'value', written: 'March 30', index: 37, said: 'March 26th' })
        expect(find(CALL, 'Sofia Rossi: Send the letter to the grocery stores by 26 March', 'task')).toMatchObject({ written: '26 March', said: 'March 12th' })
    })
    it.each([
        ['Carl Jennings: Reserve the truck (by March 26)', 'task'],
        ['Sofia Rossi: Send the letter to the grocery stores (by the 12th of March)', 'task'],
        ['The next meeting is on Tuesday, March 30, at 6:30 p.m.', 'point'],
        ['The truck costs $140.', 'point'],
        ['Carl Jennings: Reserve the truck (by March 31)', 'task'], // nobody has said it: findNewNumbers() says so
    ])('is silent about what is right: %s', (line, kind) => expect(find(CALL, line, kind)).toBeNull())

    const MOVE = [
        [5, 'Eva Kern', 'Den Umzug der Bücherei machen wir am zwölften März.'],
        [40, 'Jan Roth', 'Wer kümmert sich um die Getränke beim Sommerfest?'],
        [50, 'Eva Kern', 'Das Sommerfest ist am neunzehnten März, das wird knapp.'],
    ]
    it('in German', () => {
        expect(find(transcript(...MOVE), 'Der Umzug der Bücherei ist am 19. März.', 'decision')).toMatchObject({ written: '19. März', said: 'zwölften März' })
        expect(find(transcript(...MOVE), 'Der Umzug der Bücherei ist am 12. März.', 'decision')).toBeNull()
        expect(find(transcript(...MOVE), 'Der Umzug der Bücherei ist bis 12. März vorbei.', 'decision')).toBeNull() // not at twelve
    })
    it.each([
        ['changed at once', [5, 'Eva Kern', 'Den Umzug der Bücherei machen wir am zwölften März.'], [12, 'Jan Roth', 'Da ist die Halle belegt, lieber am neunzehnten März.']],
        ['changed after a question about it', [5, 'Eva Kern', 'Den Umzug der Bücherei machen wir am zwölften März.'], [12, 'Jan Roth', 'Geht das auch später?'], [18, 'Eva Kern', 'Dann eben neunzehnter März.']],
        ['changed much later', ...MOVE.slice(0, 2), [180, 'Eva Kern', 'Der Umzug der Bücherei ist doch erst am neunzehnten März.']],
        ['two days for it', [5, 'Eva Kern', 'Den Umzug der Bücherei machen wir am zwölften März oder am vierzehnten März.'], ...MOVE.slice(1)],
    ])('is silent: %s', (name, ...said) => expect(find(transcript(...said), 'Der Umzug der Bücherei ist am 19. März.', 'decision')).toBeNull())
    it('is silent if somebody promises an earlier day', () => {
        const body = transcript([5, 'Hugh Penn', 'For the county grant you have to apply by the thirtieth of June.'], [12, 'Rose Fenn', 'Who pays the vicar\'s heating bill?'], [18, 'Rose Fenn', 'All right, I\'ll have it on the vicar\'s desk by the twenty-fifth of June.'])
        expect(find(body, 'Rose Fenn: Apply for the county grant by June 25.', 'task')).toBeNull()
    })
    it('is silent if a line has two days', () => expect(find(CALL, 'The truck is reserved from March 12 to March 30.', 'decision')).toBeNull())
})
