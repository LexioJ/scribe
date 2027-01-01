import { describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { groupSections } from '../../src/utils/sections.js'
import { appendSection, listSections } from '../../src/utils/transcriptDocument.js'
import { BUSY, Direction, divideAt, divideSegments, heardIn, LIMIT, stepTopic } from '../../src/utils/topicSteps.js'
import { findPlaceAgain, findTopicPlace } from '../../src/utils/topicPlace.js'
import * as others from '../../src/utils/othersWriting.js'

const HEADER = '<h1>Runde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
const OVERVIEW = '<h2>Überblick</h2><h4>Beschlüsse</h4><ul><li><p>Der Ahorn bleibt <em>(00:00:09)</em></p></li></ul><h2>Mitschrift</h2>'
const time = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
const said = (name, from, to, ...text) => `<p><strong>${name}</strong> <em>(${time(from)} - ${time(to)})</em></p>${text.map(line => `<p>${line}</p>`).join('')}`
const open = (html) => { const editor = createFakeTiptap(); editor.commands.setContent(HEADER + html); return editor }
const html = (editor) => editor.getHTML().replace(HEADER, '').replace(/<p><\/p>$/, '')
const placeOf = (editor, word) => { let at = null; editor.state.doc.descendants((node, pos) => { if (at === null && node.isText && node.text.includes(word)) at = pos + node.text.indexOf(word) }); return at }
/** The cursor is this many letters behind the beginning of a word. to: … or everything up to there is marked */
const put = (editor, word, by = 0, to = null) => { const from = placeOf(editor, word) + by; editor.state.selection = { ...editor.state.selection, from, to: to === null ? from : placeOf(editor, to) + to.length, empty: to === null }; return findTopicPlace(editor) }
const divide = (editor, place, title = 'Zelt', segments = []) => { const step = divideAt(editor, place, title, heardIn(segments)); if (typeof step !== 'string') step.write(tr => editor.view.dispatch(tr)); return step }

const ANNA = said('Anna', 0, 40, 'Das Budget passt, und dann kommen wir jetzt zum Zelt. Wer holt es?')
const BEN = said('Ben', 40, 50, 'Ich hole es.')

describe('which place somebody means', () => {
    const read = place => place && [place.section.start, place.isBegin, place.rest]
    it.each([
        ['the beginning of a word', 'kommen', 0], ['the middle of it', 'kommen', 3], ['its end', 'kommen', 6],
    ])('the cursor is at %s', (_, word, by) => {
        expect(read(put(open(ANNA + BEN), word, by))).toEqual([0, false, 'kommen wir jetzt zum Zelt. Wer holt es?'])
    })
    it('marked words: where they begin, without a space before them', () => {
        const editor = open(ANNA + BEN)
        expect(read(put(editor, 'kommen', 0, 'Zelt'))).toEqual([0, false, 'kommen wir jetzt zum Zelt. Wer holt es?'])
        expect(read(put(editor, 'dann', 4, 'Zelt'))).toEqual([0, false, 'kommen wir jetzt zum Zelt. Wer holt es?'])
    })
    it('the first word of a speech, or its name, is the beginning of the speech', () => {
        const editor = open(ANNA + BEN)
        for (const [word, by] of [['Ich hole', 1], ['Ben', 1]]) expect(read(put(editor, word, by))).toEqual([40, true, 'Ich hole es.'])
    })
    it('a whole paragraph in the middle of a speech', () => {
        expect(read(put(open(said('Anna', 0, 9, 'Eins.', 'Zwei.') + BEN), 'Zwei', 0))).toEqual([0, false, 'Zwei.'])
    })
    it('a mention is one piece, also with two names', () => {
        const editor = open(said('Anna', 0, 9, 'Gut, x bitte sehr.'))
        const at = placeOf(editor, 'x bitte')
        editor.view.dispatch(editor.state.tr.replaceWith(at, at + 1, editor.state.schema.nodes.mention.create({ id: 'ben', label: 'Ben Carter' })))
        editor.state.selection = { ...editor.state.selection, from: at + 1, to: at + 1, empty: true }
        expect(findTopicPlace(editor).rest).toBe('Ben Carter bitte sehr.')
    })
    it('where nobody writes spaces, exactly there', () => {
        expect(put(open(said('Anna', 0, 9, '今日は予算の話です')), '予算').rest).toBe('予算の話です')
    })
    it('not in the overview, a title, a topic, the line with the date, or what somebody has written above', () => {
        const editor = open(`${OVERVIEW}<h4>Fest</h4>${ANNA}<h2>Anhang</h2><p>Liste</p>`)
        for (const word of ['Ahorn', 'Runde', 'Scribe', 'Mitschrift', 'Beschlüsse', 'Fest', 'Anhang', 'Liste']) expect([word, put(editor, word, 1)]).toEqual([word, null])
        expect(put(open('<p>Nur ein Diktat.</p>'), 'Diktat')).toBeNull()
    })
    it('says with which words it begins', () => {
        expect(put(open(ANNA), 'kommen').words).toBe('kommen wir jetzt zum Zelt. Wer holt es?')
        expect(put(open(said('Anna', 0, 9, `Ja. ${'Wort '.repeat(40)}Ende.`)), 'Wort').words.length).toBeLessThan(50)
    })
    it('is found again after others have changed something, also above it', () => {
        const editor = open(BEN.replace('00:00:40', '00:00:00').replace('00:00:50', '00:00:00') + ANNA), place = put(editor, 'kommen')
        editor.view.dispatch(editor.state.tr.insertText('Also gut. ', placeOf(editor, 'Ich hole')))
        editor.view.dispatch(editor.state.tr.insertText('wohl ', placeOf(editor, 'passt')))
        expect(findPlaceAgain(editor, place)).toMatchObject({ rest: place.rest, isBegin: false })
        editor.view.dispatch(editor.state.tr.insertText('XX', placeOf(editor, 'kommen')))
        expect(findPlaceAgain(editor, place)).toBeNull()
    })
    it('is the one that was meant, if the same words stand there twice', () => {
        const editor = open(said('Anna', 0, 40, 'Ja, genau. Machen wir. Ja, genau. Das Zelt auch. Ja, genau.') + BEN)
        const at = placeOf(editor, 'Ja, genau')
        for (const by of [23, 49]) {
            editor.state.selection = { ...editor.state.selection, from: at + by, to: at + by, empty: true }
            const place = findTopicPlace(editor)
            expect(findPlaceAgain(editor, place)).toMatchObject({ at: by, rest: place.rest })
        }
        const place = findTopicPlace(editor)
        editor.view.dispatch(editor.state.tr.insertText('wohl ', placeOf(editor, 'Machen')))
        expect(findPlaceAgain(editor, place)).toMatchObject({ at: 54, rest: 'Ja, genau.' })
    })
})

describe('a topic exactly there', () => {
    it('in the middle of a sentence the speech is divided, and the same person goes on with a time of their own', () => {
        const editor = open(ANNA + BEN)
        const step = divide(editor, put(editor, 'kommen', 2))
        expect(html(editor)).toBe(`${said('Anna', 0, 16, 'Das Budget passt, und dann')}<h4>Zelt</h4>${said('Anna', 16, 40, 'kommen wir jetzt zum Zelt. Wer holt es?')}${BEN}`)
        expect(step.begins).toBe(16)
    })
    it('between two paragraphs, with everything behind it', () => {
        const editor = open(said('Anna', 0, 30, 'Eins zwei.', 'Drei vier.', 'Fünf.') + BEN)
        divide(editor, put(editor, 'Drei'))
        expect(html(editor)).toMatch(/<p>Eins zwei\.<\/p><h4>Zelt<\/h4><p><strong>Anna<\/strong>.*<p>Drei vier\.<\/p><p>Fünf\.<\/p><p><strong>Ben/)
    })
    it('mentions and what is bold stay, on both sides and where it is cut', () => {
        const editor = open(said('Anna', 0, 30, 'Gut <strong>eins zwei</strong> drei x vier.'))
        const at = placeOf(editor, 'x vier')
        editor.view.dispatch(editor.state.tr.replaceWith(at, at + 1, editor.state.schema.nodes.mention.create({ id: 'ben', label: 'Ben' })))
        divide(editor, put(editor, 'zwei'))
        expect(html(editor)).toMatch(/<p>Gut <strong>eins<\/strong><\/p><h4>Zelt<\/h4>.*<p><strong>zwei<\/strong> drei @Ben vier\.<\/p>$/)
    })
    it('a topic somebody has put into the middle before stays where it is', () => {
        const editor = open(said('Anna', 0, 30, 'Eins zwei.') + '<h4>Alt</h4><p>Drei vier fünf.</p>')
        divide(editor, put(editor, 'vier'))
        expect(html(editor)).toMatch(/Eins zwei\.<\/p><h4>Alt<\/h4><p>Drei<\/p><h4>Zelt<\/h4><p><strong>Anna.*<p>vier fünf\.<\/p>$/)
    })
    it('with the times of what was heard, if they are known, and then the voice is found as well', () => {
        const segments = [{ speaker: 'A', text: 'Das Budget passt, und dann', startTime: 0, endTime: 8 }, { speaker: 'A', text: 'kommen wir jetzt zum Zelt. Wer holt es?', startTime: 9, endTime: 40 }]
        const editor = createFakeTiptap()
        editor.commands.setContent(HEADER)
        for (const group of groupSections(segments)) appendSection(editor, group, 'Anna')
        const step = divide(editor, put(editor, 'kommen'), 'Zelt', segments)
        expect(listSections(editor).map(({ start, end }) => [start, end])).toEqual([[0, 8], [9, 40]])
        expect(groupSections(divideSegments(segments, step)).map(({ startTime, text }) => [startTime, text])).toEqual([[0, 'Das Budget passt, und dann'], [9, 'kommen wir jetzt zum Zelt. Wer holt es?']])
    })
    it('somebody is writing in that paragraph: nothing is divided. In another one it does not matter', () => {
        const editor = open(said('Anna', 0, 30, 'Eins zwei.', 'Drei vier.') + BEN), old = html(editor)
        const spy = vi.spyOn(others, 'findOthers').mockReturnValue(node => node.plainText.startsWith('Eins'))
        expect([divide(editor, put(editor, 'zwei')), html(editor)]).toEqual([BUSY, old])
        expect(typeof divide(editor, put(editor, 'vier'))).toBe('object')
        spy.mockRestore()
    })
    it('nothing else is written anew', () => {
        const editor = open(BEN + ANNA + BEN), before = editor.state.doc.children
        divide(editor, put(editor, 'kommen'))
        const after = editor.state.doc.children
        expect([0, 1, 2, 3, 4].every(i => after[i] === before[i])).toBe(true)
        expect([1, 2].every(i => after.at(-i) === before.at(-i))).toBe(true)
    })

    describe('afterwards', () => {
        const step = (editor, direction, divided) => { const found = stepTopic(editor, { own: 'Zelt' }, direction, { ...heardIn([]), divided }); if (typeof found !== 'string') found.write(tr => editor.view.dispatch(tr)); return found }
        it('without the topic the speech is one again, letter for letter', () => {
            const editor = open(ANNA + BEN)
            const { divided } = divide(editor, put(editor, 'kommen'))
            step(editor, Direction.GONE, divided)
            expect(html(editor)).toBe(ANNA + BEN)
        })
        it('… also where nobody writes spaces', () => {
            const text = said('Anna', 0, 9, '今日は予算の話です'), editor = open(text)
            const { divided } = divide(editor, put(editor, '予算'))
            step(editor, Direction.GONE, divided)
            expect(html(editor)).toBe(text)
        })
        it('not if somebody has given the end to another person', () => {
            const editor = open(ANNA + BEN)
            const { divided } = divide(editor, put(editor, 'kommen'))
            editor.view.dispatch(editor.state.tr.insertText('Eva', placeOf(editor, 'Anna'), placeOf(editor, 'Anna') + 4))
            expect(step(editor, Direction.GONE, divided)).toBe(LIMIT)
        })
        it('a sentence earlier, and back to exactly this word, never further', () => {
            const editor = open(said('Anna', 0, 40, 'Gut. Das passt, und dann kommen wir zum Zelt. Wer holt es?') + BEN)
            let { divided } = divide(editor, put(editor, 'kommen'))
            const there = html(editor)
            ;({ divided } = step(editor, Direction.EARLIER, divided))
            expect(html(editor)).toMatch(/<p>Gut\.<\/p><h4>Zelt<\/h4>.*<p>Das passt, und dann kommen wir zum Zelt\. Wer holt es\?<\/p>/)
            step(editor, Direction.LATER, divided)
            expect(html(editor)).toBe(there)
        })
    })
})
