import { describe, expect, it } from 'vitest'
import { createFakeTiptap } from './fakeTiptap.js'
import { appendSection, assignPerson, continueSection, countMentions, countWord, forgetMention, linkAccounts, listAccounts, listCuts, listSections, mentionPeople, mentionSerializer, replaceWord, selectedWord, splitSection } from '../../src/utils/transcriptDocument.js'
import { findRange } from '../../src/utils/showPassage.js'
import { isStored } from '../../src/utils/transcriptText.js'

const ANNA = { name: 'Anna Berger', userId: 'anna' }
const BEN = { name: 'Ben Wolf', userId: 'ben' }
const CLARA = { name: 'Clara Huber', userId: null }

/** Who else has the document open, as TipTap's extension knows it */
const openFor = (editor, count) => { editor.extensionManager = { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness: { getStates: () => ({ size: count }) } } } }] }; return editor }
function transcript(...sections) {
    const editor = openFor(createFakeTiptap(), 1)
    sections.forEach(([name, startTime, endTime, text]) => appendSection(editor, { startTime, endTime, text }, name))
    linkAccounts(editor, [ANNA, BEN])
    return editor
}
/** The mentions in what was said, not those in the headings */
function listMade(editor) {
    const made = []
    editor.state.doc.forEach((node) => {
        if (!/\(\d\d:/.test(node.textContent)) node.descendants((child) => { if (child.type.name === 'mention') made.push(`${child.attrs.label}=${child.attrs.id}`) })
    })
    return made
}
const read = (editor) => editor.getText({ textSerializers: { mention: mentionSerializer(editor.state.doc) } })
const said = (editor) => listSections(editor).map(({ text }) => text)
const talk = () => transcript(
    ['@Ben Wolf', 0, 10, 'Anna, kannst du die Tische bestellen? Danke, Anna. Clara, hast du Zeit?'],
    ['@Anna Berger', 11, 20, 'Ja, mache ich. Ben, wie viele brauchen wir?'],
    ['@Ben Wolf', 60, 70, 'Zwölf. Was meinst du, Anna?'],
)
const mentioned = (editor = talk(), people = [ANNA, BEN, CLARA], from = 0) => { mentionPeople(editor, people, from); return editor }
const placeOfText = (editor, word) => { let at; editor.state.doc.descendants((node, pos) => { if (at === undefined && node.isText && node.text.includes(word)) at = pos + node.text.indexOf(word) }); return at }
const select = (editor, word) => {
    let found = -1
    editor.state.doc.descendants((node, pos) => { if (found < 0 && node.type.name === 'mention' && node.attrs.label === word) found = pos })
    return found
}

describe('people who are spoken to', () => {
    it('become mentions, once in a section, with the name as it was said', () => {
        const editor = mentioned()
        expect(listMade(editor)).toEqual(['Anna=anna', 'Ben=ben', 'Anna=anna'])
        expect(said(editor)).toEqual(said(talk()))
    })

    it('are not mentioned if two people have this name, or the very same one', () => {
        expect(listMade(mentioned(talk(), [ANNA, BEN, { name: 'Anna Kern', userId: null }]))).toEqual(['Ben=ben'])
        expect(listMade(mentioned(talk(), [ANNA, BEN, { name: 'Anna Berger', userId: 'anna2' }]))).toEqual(['Ben=ben'])
    })

    it('leaves alone what was there before a call went on', () => {
        expect(listMade(mentioned(talk(), undefined, 60))).toEqual(['Anna=anna'])
    })

    it('leaves alone what somebody has mentioned', () => {
        const editor = transcript(['@Ben Wolf', 0, 10, 'X, kannst du das? Danke, Anna.'])
        const { tr, schema } = editor.state
        let at
        editor.state.doc.descendants((node, pos) => { if (node.isTextblock && node.textContent.startsWith('X,')) at = pos + 1 })
        editor.view.dispatch(tr.replaceWith(at, at + 1, schema.nodes.mention.create({ id: 'anna', label: 'Anna Berger' })))
        expect(mentionPeople(editor, [ANNA, BEN])).toBe(0)
        expect(listMade(editor)).toEqual(['Anna Berger=anna'])
    })

    it('are a step of their own for whoever takes it back', () => {
        const editor = talk()
        const steps = []
        const { dispatch } = editor.view
        editor.view.dispatch = (tr) => { steps.push('change'); expect(tr.meta).toEqual({}); dispatch(tr) }
        const undoManager = { captureTimeout: 500, stopCapturing: () => steps.push('step') }
        editor.view.dispatch = ((own) => (tr) => { expect(undoManager.captureTimeout).toBe(Infinity); own(tr) })(editor.view.dispatch)
        editor.state.plugins = [{ key: 'y-undo$', getState: () => ({ undoManager }) }]
        mentioned(editor)
        expect(undoManager.captureTimeout).toBe(500)
        expect([steps[0], steps.at(-1), steps.filter(step => step === 'step').length]).toEqual(['step', 'step', 2])
    })

    it('several in a paragraph, also at its beginning and end', () => {
        const editor = transcript(['Clara Huber', 0, 10, 'Anna, hast du das? Und du, Ben?'], ['Clara Huber', 11, 20, 'Danke, Ben. Was meinst du, Anna?'])
        const before = said(editor)
        mentioned(editor)
        expect(listMade(editor)).toEqual(['Anna=anna', 'Ben=ben', 'Ben=ben', 'Anna=anna'])
        expect(said(editor)).toEqual(before)
    })

    it('changes nothing if nobody is spoken to', () => {
        const editor = transcript(['@Ben Wolf', 0, 10, 'Anna bestellt die Tische.'])
        const count = editor.transactions.length
        expect(mentionPeople(editor, [ANNA, BEN])).toBe(0)
        expect(editor.transactions).toHaveLength(count)
    })
})

describe('a mention in what was said is only the name', () => {
    it('in the text to read, copy and give to the AI; a heading keeps its "@"', () => {
        expect(read(mentioned())).toBe(talk().getText())
        expect(read(mentioned())).toContain('@Ben Wolf (00:00:00 - 00:00:10)\n\nAnna, kannst du')
    })

    it('in the file', () => {
        const text = read(talk())
        const file = text.replace('Anna, kannst', '@[Anna](mention://user/anna), kannst')
        expect(isStored(file, text)).toBe(true)
    })

    it('where a section goes on', () => {
        const editor = mentioned(transcript(['@Ben Wolf', 0, 10, 'Was meinst du, Anna?']))
        const written = { startTime: 0, endTime: 10, text: 'Was meinst du, Anna?' }
        expect(continueSection(editor, written, { ...written, endTime: 14 }, 'Geht das?', true)).toBe(true)
        expect(said(editor)).toEqual(['Was meinst du, Anna? Geht das?'])
    })

    it('for "Correct a word": whoever is called something else is not Anna', () => {
        const editor = mentioned()
        expect(countWord(editor, 'Anna', 'Hanna')).toBe(3)
        replaceWord(editor, 'Anna', 'Hanna')
        expect(said(editor)[0]).toBe('Hanna, kannst du die Tische bestellen? Danke, Hanna. Clara, hast du Zeit?')
        expect(listMade(editor)).toEqual(['Ben=ben'])
        const other = mentioned()
        replaceWord(other, 'Tische', 'Stühle')
        expect(said(other)[0]).toContain('Anna, kannst du die Stühle bestellen?')
        expect(listMade(other)).toHaveLength(3)
    })

    it('… also as a part of it, with the word before it, and twice', () => {
        const editor = mentioned(transcript(['Clara Huber', 0, 10, 'Frau Berger, bitte. Anna Berger, hast du das?']))
        expect(listMade(editor)).toEqual(['Berger=anna'])
        replaceWord(editor, 'Frau Berger', 'Frau Bergner')
        expect(said(editor)).toEqual(['Frau Bergner, bitte. Anna Berger, hast du das?'])
        const whole = mentioned(transcript(['Clara Huber', 0, 10, 'Anna Berger, hast du das? Berger!']))
        expect(listMade(whole)).toEqual(['Anna Berger=anna'])
        replaceWord(whole, 'Berger', 'Berger Huber')
        expect(said(whole)).toEqual(['Anna Berger Huber, hast du das? Berger Huber!'])
        expect(listMade(whole)).toEqual([])
    })

    it('for the word at the cursor', () => {
        const editor = mentioned()
        const at = select(editor, 'Anna')
        editor.select(at, at + 1)
        expect(selectedWord(editor)).toBe('Anna')
        editor.select(at + 5)
        expect(selectedWord(editor)).toBe('kannst')
        editor.select(at, at + 9)
        expect(selectedWord(editor)).toBe('Anna, kannst')
    })

    it('where a section is cut in two', () => {
        const editor = mentioned()
        const [section] = listSections(editor)
        expect(listCuts(editor, section).map(({ rest }) => rest)).toEqual(['Danke, Anna. Clara, hast du Zeit?', 'Clara, hast du Zeit?'])
        splitSection(editor, CLARA, { ...section, rest: 'Danke, Anna. Clara, hast du Zeit?' })
        expect(said(editor).slice(0, 2)).toEqual(['Anna, kannst du die Tische bestellen?', 'Danke, Anna. Clara, hast du Zeit?'])
        expect(listMade(editor)).toHaveLength(3)
    })

    it('for the place on the page: letters in place of a picture are not said', () => {
        const paragraph = document.createElement('p')
        paragraph.innerHTML = 'Danke, <span class="mention"><span class="user-bubble__avatar"><span>AB</span></span><span class="user-bubble__name">Anna</span></span>. Weiter.'
        expect(findRange('Danke, Anna. Weiter.', [paragraph])).not.toBeNull()
    })
})

describe('a voice that gets its name later', () => {
    const unnamed = () => transcript(['Person 1', 0, 10, 'Anna, kannst du das? Ben, und du?'], ['Person 2', 11, 20, 'Ja, gern.'])
    const name = (editor, key, person) => assignPerson(editor, key, person, null, () => {}, [], true)

    it('is mentioned where it was spoken to, in the same step, but nobody else again', () => {
        const editor = unnamed()
        const stops = []
        editor.state.plugins = [{ key: 'y-undo$', getState: () => ({ undoManager: { stopCapturing: () => stops.push(editor.transactions.length) } }) }]
        const count = editor.transactions.length
        name(editor, 'name:Person 2', ANNA)
        expect(listMade(editor)).toEqual(['Anna=anna'])
        expect(stops).toEqual([count, editor.transactions.length])
        editor.type('Person 1', 'Person 3')
        name(editor, 'name:Person 3', BEN)
        expect(listMade(editor)).toEqual(['Anna=anna'])
    })

    it('not as long as the text goes on growing', () => {
        const editor = unnamed()
        assignPerson(editor, 'name:Person 2', ANNA)
        expect(listMade(editor)).toEqual([])
    })

    it('was the wrong person: then they are not mentioned any more', () => {
        const editor = unnamed()
        name(editor, 'name:Person 2', ANNA)
        name(editor, 'user:anna', { name: 'Anna Kern', userId: 'kern' })
        expect(listMade(editor)).toEqual(['Anna=kern'])
        name(editor, 'user:kern', CLARA)
        expect(listMade(editor)).toEqual([])
        expect(countMentions(editor.state.doc)).toBe(0)
        expect(said(editor)[0]).toBe('Anna, kannst du das? Ben, und du?')
    })
    it('leaves alone a mention of somebody else that people have made', () => {
        const editor = unnamed()
        const at = placeOfText(editor, 'Anna')
        editor.view.dispatch(editor.state.tr.replaceWith(at, at + 4, editor.state.schema.nodes.mention.create({ id: 'other', label: 'Anna Huber' })))
        name(editor, 'name:Person 2', ANNA)
        expect(listMade(editor)).toEqual(['Anna Huber=other'])
    })

    describe('and there was a guess before', () => {
        const KERN = { name: 'Anna Kern', userId: 'kern' }
        const three = (text = 'Anna, kannst du das? Ben, und du?') => transcript(['@Ben Wolf', 0, 10, text], ['@Anna Berger', 11, 20, 'Ja, gern.'], ['Person 2', 21, 30, 'Danke, Anna. Ich auch.'])
        it.each([['with an account', KERN], ['without one', { name: 'Anna Kern', userId: null }]])('a second Anna, %s: nobody knows any more which one was meant', (_, person) => {
            const editor = mentioned(three(), [ANNA, BEN, { name: 'Person 2', userId: null }])
            expect(listMade(editor)).toEqual(['Anna=anna', 'Anna=anna'])
            const before = said(editor)
            name(editor, 'name:Person 2', person)
            // Only one Anna speaks to the other one
            expect(listMade(editor)).toEqual(['Anna=anna'])
            expect(said(editor)).toEqual(before)
        })
        it('whoever says it is Anna herself', () => {
            const editor = mentioned(three('Ben hier.'), [ANNA, BEN])
            name(editor, 'name:Person 2', ANNA)
            expect(listMade(editor)).toEqual([])
            expect(said(editor).at(-1)).toContain('Danke, Anna. Ich auch.')
        })
        it('a second Anna, and the first one has said nothing', () => {
            const editor = mentioned(transcript(['@Ben Wolf', 0, 10, 'Anna, kannst du das?'], ['Person 2', 11, 20, 'Ja, gern.']), [ANNA, BEN])
            expect(listMade(editor)).toEqual(['Anna=anna'])
            name(editor, 'name:Person 2', KERN)
            expect(listMade(editor)).toEqual([])
        })
        it('others stay, also those who have said nothing, and whom people have mentioned', () => {
            const editor = mentioned(transcript(['@Anna Berger', 0, 10, 'Ben, hast du Zeit? X kommt.'], ['Person 2', 11, 20, 'Ja, gern.']), [ANNA, BEN])
            const at = placeOfText(editor, 'X kommt')
            editor.view.dispatch(editor.state.tr.replaceWith(at, at + 1, editor.state.schema.nodes.mention.create({ id: 'anna', label: 'Anna Berger' })))
            name(editor, 'name:Person 2', KERN)
            expect(listMade(editor)).toEqual(['Ben=ben', 'Anna Berger=anna'])
        })
    })
})

describe('everybody with an account in the text', () => {
    it('stands above a section or in the middle of what was said', () => {
        const editor = mentioned()
        const found = listAccounts(editor.state.doc)
        expect(found.map(({ name, userId, isHeading, isSaid }) => [name, userId, isHeading, isSaid])).toEqual([
            ['Ben Wolf', 'ben', true, false], ['Anna', 'anna', false, true],
            ['Anna Berger', 'anna', true, false], ['Ben', 'ben', false, true],
            ['Ben Wolf', 'ben', true, false], ['Anna', 'anna', false, true],
        ])
        expect(found.every(({ pos, name }) => editor.state.doc.nodeAt(pos).attrs.label === name)).toBe(true)
    })
    it.each([[1, 'alone'], [2, 'while others have it open']])('one that was not meant becomes a word again, and only that one (%s: %s)', (count) => {
        const editor = openFor(mentioned(), count)
        const [first, before] = [select(editor, 'Anna'), read(editor)]
        forgetMention(editor, first)
        expect([listMade(editor), read(editor)]).toEqual([['Ben=ben', 'Anna=anna'], before])
        forgetMention(editor, 1)
        expect(listMade(editor)).toHaveLength(2)
    })
})

describe('a mention in the overview is none in what was said', () => {
    const NOTES = '<h2>Overview</h2><h4>Tasks</h4><ul><li><p>X: Tische bestellen <em>(00:00:03)</em></p></li></ul><h2>Transcript</h2>'
    const open = () => {
        const editor = openFor(createFakeTiptap(), 1)
        editor.commands.setContent(`<h1>T</h1><p><em>Scribe - 30.12.2026, 18:30:04</em></p><hr>${NOTES}<p><strong>Person 1</strong> <em>(00:00:00 - 00:00:10)</em></p><p>Anna, kannst du das?</p><p><strong>Person 2</strong> <em>(00:00:11 - 00:00:20)</em></p><p>Ja, gern.</p>`)
        const at = placeOfText(editor, 'X: Tische')
        editor.view.dispatch(editor.state.tr.replaceWith(at, at + 1, editor.state.schema.nodes.mention.create({ id: 'anna', label: 'Anna Berger' })))
        return editor
    }
    it('is not counted, so it is no edit', () => expect(countMentions(open().state.doc)).toBe(0))
    it('does not keep a name given later from being mentioned', () => {
        const editor = open()
        assignPerson(editor, 'name:Person 2', ANNA, null, () => {}, [], true)
        expect(listMade(editor)).toEqual(['Anna=anna'])
    })
})
