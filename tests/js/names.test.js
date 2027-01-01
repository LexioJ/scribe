import { describe, it, expect } from 'vitest'
import { createFakeTiptap } from './fakeTiptap.js'
import { sanitizeUserId, validateSpeakerName, validateTranscriptText } from '../../src/utils/validation.js'
import { appendSection, assignPerson, currentSection, linkAccounts, listCuts, listSections, personKey, splitSection } from '../../src/utils/transcriptDocument.js'

function transcript(...sections) {
    const editor = createFakeTiptap()
    sections.forEach(([name, startTime, endTime, text]) => appendSection(editor, { startTime, endTime, text }, name))
    return editor
}
const lines = (editor) => editor.getText().split('\n\n').filter(Boolean)
const name = (editor, from, to, userId = null) => assignPerson(editor, personKey({ name: from }), { name: to, userId })

describe('people in a finished transcript', () => {
    const talk = () => transcript(
        ['Person 1', 0, 10, 'Guten Morgen.'],
        ['Person 2', 11, 20, 'Hallo, ich habe die Zahlen dabei.'],
        ['Person 10', 21, 30, 'Und das Budget?'],
        ['Person 1', 60, 70, 'Fangen wir mit dem Budget an.'],
    )

    it('lists who said what', () => {
        const sections = listSections(talk())
        expect(sections.map(({ name, start, end, text }) => [name, start, end, text])[1]).toEqual(['Person 2', 11, 20, 'Hallo, ich habe die Zahlen dabei.'])
        expect(sections).toHaveLength(4)
        expect(listSections(createFakeTiptap())).toEqual([])
    })

    it('changes only the wanted name', () => {
        const editor = talk()
        name(editor, 'Person 1', 'Anna')
        expect(listSections(editor).map(section => section.name)).toEqual(['Anna', 'Person 2', 'Person 10', 'Anna'])
    })

    it('joins voices that are the same person', () => {
        const editor = talk()
        name(editor, 'Person 2', 'Anna & Co')
        name(editor, 'Person 10', 'Anna & Co')
        expect(lines(editor)).toEqual([
            'Person 1 (00:00:00 - 00:00:10)', 'Guten Morgen.',
            'Anna & Co (00:00:11 - 00:00:30)', 'Hallo, ich habe die Zahlen dabei.', 'Und das Budget?',
            'Person 1 (00:01:00 - 00:01:10)', 'Fangen wir mit dem Budget an.',
        ])
    })

    it('keeps sections with a real pause in between', () => {
        const editor = transcript(['Ben', 0, 10, 'Eins.'], ['Person 2', 20, 30, 'Zwei.'])
        name(editor, 'Person 2', 'Ben')
        expect(listSections(editor)).toHaveLength(2)
    })

    it('mentions accounts, joins and renames them', () => {
        const editor = talk()
        name(editor, 'Person 2', 'Anna Huber', 'anna')
        name(editor, 'Person 10', 'Anna Huber', 'anna')
        expect(listSections(editor)[1]).toMatchObject({ name: 'Anna Huber', userId: 'anna', key: 'user:anna', start: 11, end: 30 })
        expect(lines(editor)[2]).toBe('@Anna Huber (00:00:11 - 00:00:30)')
        assignPerson(editor, 'user:anna', { name: 'Ben', userId: null })
        expect(lines(editor)[2]).toBe('Ben (00:00:11 - 00:00:30)')
    })

    it('changes a single section if only that one is wrong: voices are sometimes taken for somebody else', () => {
        const editor = talk()
        const only = listSections(editor)[3]
        assignPerson(editor, only.key, { name: 'Person 2', userId: null }, only)
        expect(listSections(editor).map(section => section.name)).toEqual(['Person 1', 'Person 2', 'Person 10', 'Person 2'])
        // Everything else stays where it is
        expect(lines(editor)).toEqual([
            'Person 1 (00:00:00 - 00:00:10)', 'Guten Morgen.',
            'Person 2 (00:00:11 - 00:00:20)', 'Hallo, ich habe die Zahlen dabei.',
            'Person 10 (00:00:21 - 00:00:30)', 'Und das Budget?',
            'Person 2 (00:01:00 - 00:01:10)', 'Fangen wir mit dem Budget an.',
        ])
    })

    it('… also if somebody has written something in front of it meanwhile, but not if it is gone', () => {
        const editor = talk()
        const only = listSections(editor)[3]
        name(editor, 'Person 2', 'Frau Doktor Annemarie Hofstätter-Lang')
        assignPerson(editor, only.key, { name: 'Ben', userId: null }, only)
        expect(listSections(editor).map(section => section.name)).toEqual(['Person 1', 'Frau Doktor Annemarie Hofstätter-Lang', 'Person 10', 'Ben'])
        const before = editor.getText()
        assignPerson(editor, only.key, { name: 'Carla', userId: null }, only) // it is Ben's now
        expect(editor.getText()).toBe(before)
    })

    it('knows the section with the cursor', () => {
        const editor = talk()
        editor.select(0)
        expect(currentSection(editor)).toBe(-1) // above everything, as at the beginning
        const [first, second] = listSections(editor)
        editor.select(second.pos + 2)
        expect(currentSection(editor)).toBe(1)
        editor.select(second.pos - 2) // in the text of the first one
        expect(currentSection(editor)).toBe(0)
        editor.select(first.pos + 1)
        expect(currentSection(editor)).toBe(0)
    })

    describe('two people stand in one section', () => {
        const mixed = () => transcript(
            ['Gerda', 100, 130, 'Das sollte reichen. Miriam, schickst du bitte die Adresse?'],
            ['Anna', 160, 170, 'Gut.'],
        )
        /** Puts the cursor in front of these words */
        const cursorAt = (editor, words, more = 0) => {
            let found = -1
            editor.state.doc.descendants((node, pos) => { if (node.isTextblock && found < 0 && node.textContent.includes(words)) found = pos + 1 + node.textContent.indexOf(words) })
            editor.select(found + more)
        }

        const cutsOf = (editor, index = 0) => listCuts(editor, listSections(editor)[index])
        const rests = (editor, index) => cutsOf(editor, index).map(({ rest }) => rest)
        const atCursor = (editor, index) => cutsOf(editor, index).filter(({ isAtCursor }) => isAtCursor).map(({ rest }) => rest)
        const split = (editor, rest, name, index = 0) => splitSection(editor, { name, userId: null }, { ...listSections(editor)[index], rest })

        it('from a sentence on it was somebody else', () => {
            const editor = mixed()
            expect(rests(editor)).toEqual(['Miriam, schickst du bitte die Adresse?'])
            split(editor, 'Miriam, schickst du bitte die Adresse?', 'Jonas Wolf')
            expect(lines(editor)).toEqual([
                'Gerda (00:01:40 - 00:01:50)', 'Das sollte reichen.',
                'Jonas Wolf (00:01:50 - 00:02:10)', 'Miriam, schickst du bitte die Adresse?', // the time is only a guess, by the length of the text
                'Anna (00:02:40 - 00:02:50)', 'Gut.',
            ])
        })

        it('every sentence but the first one can be the place, and a date does not end one', () => {
            const editor = transcript(['Gerda', 100, 130, 'Um den Drucker kümmere ich mich. Den geben wir am 20. Jänner zurück! Anna, sagst du es? Ja'], ['Anna', 160, 170, 'Gut.'])
            expect(rests(editor)).toEqual(['Den geben wir am 20. Jänner zurück! Anna, sagst du es? Ja', 'Anna, sagst du es? Ja', 'Ja'])
            expect(rests(editor, 1)).toEqual([])
        })

        it('a short form right at the place changes nothing: what is offered is found again', () => {
            const text = 'Wir fragen Dr. Huber wegen der Tische. Wir brauchen z. B. Stühle! Dr. Huber hat welche.'
            const count = rests(transcript(['Gerda', 100, 130, text])).length
            expect(count).toBeGreaterThan(2)
            for (let i = 0; i < count; i++) {
                const editor = transcript(['Gerda', 100, 130, text])
                const rest = rests(editor)[i]
                split(editor, rest, 'Anna')
                const [, first, heading, second] = lines(editor)
                expect(heading).toMatch(/^Anna \(/)
                expect([second, `${first} ${second}`]).toEqual([rest, text])
            }
        })

        it('or any word, if the cursor stands exactly in front of it: not everything has full stops', () => {
            const editor = mixed()
            cursorAt(editor, 'schickst')
            expect(cutsOf(editor)).toEqual([
                { rest: 'Miriam, schickst du bitte die Adresse?', isAtCursor: false, from: expect.any(Number) },
                // The same time as in the heading below, so that "Listen" plays what gets the name
                { rest: 'schickst du bitte die Adresse?', isAtCursor: true, from: 114 },
            ])
            split(editor, 'schickst du bitte die Adresse?', 'Jonas Wolf')
            expect(lines(editor).slice(1, 4)).toEqual(['Das sollte reichen. Miriam,', 'Jonas Wolf (00:01:54 - 00:02:10)', 'schickst du bitte die Adresse?'])
        })

        it('nobody has to hit the first letter: in the middle of a word the whole sentence counts', () => {
            const editor = mixed()
            cursorAt(editor, 'schickst', 3)
            expect(cutsOf(editor)).toMatchObject([{ rest: 'Miriam, schickst du bitte die Adresse?', isAtCursor: true }])
            // … but at the beginning of the section only the word is left
            cursorAt(editor, 'Das sollte', 6)
            expect(atCursor(editor)).toEqual(['sollte reichen. Miriam, schickst du bitte die Adresse?'])
            cursorAt(editor, 'Das sollte', 1)
            expect(atCursor(editor)).toEqual([])
            // It is not about another section
            expect(atCursor(editor, 1)).toEqual([])
        })

        it('stays a section of its own, also in front of one of the same person: that may be the next one with a wrong name', () => {
            const editor = transcript(['Gerda', 100, 130, 'Das sollte reichen. Miriam, schickst du bitte die Adresse?'], ['Anna', 131, 140, 'Ja.'])
            split(editor, 'Miriam, schickst du bitte die Adresse?', 'Anna')
            expect(listSections(editor).map(({ name, text }) => [name, text])).toEqual([['Gerda', 'Das sollte reichen.'], ['Anna', 'Miriam, schickst du bitte die Adresse?'], ['Anna', 'Ja.']])
            // The same goes for a whole section
            assignPerson(editor, 'name:Gerda', { name: 'Anna', userId: null }, listSections(editor)[0])
            expect(listSections(editor)).toHaveLength(3)
            // But whoever says who a voice is sees one text of this person
            assignPerson(editor, 'name:Anna', { name: 'Miriam', userId: null })
            expect(listSections(editor)).toHaveLength(1)
        })

        it('… also between two paragraphs, as after pressing Enter', () => {
            const editor = transcript(['Person 1', 0, 10, 'Eins ist gut.'], ['Person 2', 11, 20, 'Zwei ist besser.'])
            name(editor, 'Person 2', 'Person 1')
            expect(rests(editor)).toEqual(['Zwei ist besser.'])
            split(editor, 'Zwei ist besser.', 'Ben')
            expect(lines(editor).filter(line => !line.includes('('))).toEqual(['Eins ist gut.', 'Zwei ist besser.'])
            expect(listSections(editor).map(({ name }) => name)).toEqual(['Person 1', 'Ben'])
        })

        it('does nothing if the text was changed meanwhile', () => {
            const editor = mixed()
            const before = editor.getText()
            split(editor, 'Miriam, schickst du bitte die Post?', 'Ben')
            splitSection(editor, { name: 'Ben', userId: null }, { start: 7, end: 9, rest: 'Miriam, schickst du bitte die Adresse?' })
            expect(editor.getText()).toBe(before)
            expect(listCuts(editor, { start: 7, end: 9 })).toEqual([])
        })
    })

    describe('while the recording goes on, a section grows', () => {
        it('and it is still the same one', () => {
            const editor = transcript(['Gerda', 100, 110, 'Noch kurz zum Geld.'], ['Gerda', 130, 140, 'Danke.'])
            assignPerson(editor, 'name:Gerda', { name: 'Anna', userId: null }, { start: 100, end: 104 })
            expect(lines(editor).filter(line => line.includes('('))).toEqual(['Anna (00:01:40 - 00:01:50)', 'Gerda (00:02:10 - 00:02:20)'])
        })

        it('also when only its end belongs to somebody else', () => {
            const editor = transcript(['Gerda', 100, 130, 'Das ist offen. Noch kurz zum Geld: Das reicht. Miriam, schickst du die Adresse?'])
            // When the user opened the list, only the first two sentences stood there
            splitSection(editor, { name: 'Anna', userId: null }, { start: 100, end: 110, rest: 'Noch kurz zum Geld: Das reicht.' })
            expect(lines(editor).map(line => line.replace(/ \(.*/, ''))).toEqual(['Gerda', 'Das ist offen.', 'Anna', 'Noch kurz zum Geld: Das reicht. Miriam, schickst du die Adresse?'])
            expect(lines(editor)[2]).toMatch(/- 00:02:10\)$/)
        })
    })

    it('does not write names that would break a mention', () => {
        const editor = talk()
        name(editor, 'Person 2', 'Anna [IT]', 'anna')
        expect(listSections(editor)[1]).toMatchObject({ name: 'Anna [IT]', userId: null })
    })

    it('links accounts chosen while recording, but no one else', () => {
        const editor = transcript(['@Anna', 0, 10, 'Eins.'], ['Anna', 20, 30, 'Zwei.'], ['@Ben', 40, 50, 'Drei.'])
        linkAccounts(editor, [{ name: 'Anna', userId: 'a.huber@example.org' }])
        expect(listSections(editor).map(({ userId }) => userId)).toEqual(['a.huber@example.org', null, null])
    })

    describe('two accounts with the very same name', () => {
        const EVAS = [{ name: 'Eva', userId: 'eva' }, { name: 'Eva', userId: 'eva2' }]
        const talkOfTwo = () => transcript(['@Eva', 0, 10, 'Eins.'], ['Eva', 11, 20, 'Zwei.'], ['@Eva', 21, 30, 'Drei.'], ['@Ben', 31, 40, 'Vier.'])
        const ids = (editor) => listSections(editor).map(({ userId }) => userId)
        it('get their own one, whoever has said it', () => {
            const editor = talkOfTwo()
            linkAccounts(editor, [...EVAS, { name: 'Ben', userId: 'ben' }], ({ start }) => start === 21 ? 'eva2' : 'eva')
            expect(ids(editor)).toEqual(['eva', null, 'eva2', 'ben'])
            // From now on they are two people, also for a name given everywhere
            assignPerson(editor, 'user:eva2', { name: 'Clara', userId: null })
            expect(listSections(editor).map(({ name }) => name)).toEqual(['Eva', 'Eva', 'Clara', 'Ben'])
        })
        it('get none if nobody knows whose it is, or if it is somebody else', () => {
            const editor = talkOfTwo()
            linkAccounts(editor, EVAS, ({ start }) => start === 21 ? 'ben' : null)
            linkAccounts(editor, EVAS)
            expect(ids(editor)).toEqual([null, null, null, null])
        })
        it('nobody is asked about anybody else', () => {
            const editor = talkOfTwo()
            linkAccounts(editor, [EVAS[0], EVAS[0], { name: 'Ben', userId: 'ben' }], () => { throw new Error('asked') })
            expect(ids(editor)).toEqual(['eva', null, 'eva', 'ben'])
        })
    })

    it('does nothing for unknown people', () => {
        const editor = talk()
        const count = editor.transactions.length
        name(editor, 'Person 7', 'Anna')
        expect(editor.transactions.length).toBe(count)
    })

    it('keeps special characters in names, text and account IDs', () => {
        expect(validateSpeakerName(" O'Brien & Co ").sanitized).toBe("O'Brien & Co")
        expect(validateTranscriptText('Umsatz < 5 & "gut"').sanitized).toBe('Umsatz < 5 & "gut"')
        expect(sanitizeUserId('anna.huber@example.org')).toBe('anna.huber@example.org')
        expect(sanitizeUserId('../<x>')).toBe('')
    })
})
