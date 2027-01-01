import { describe, it, expect, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { listSections } from '../../src/utils/transcriptDocument.js'
import { beginTopic, listTopics, measureTopics, removeTopic, renameTopic } from '../../src/utils/topics.js'

const HEADER = '<h1>Runde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
const time = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
const said = (name, from, to, ...text) => `<p><strong>${name}</strong> <em>(${time(from)} - ${time(to)})</em></p>${(text.length ? text : ['Ja.']).map(line => `<p>${line}</p>`).join('')}`
const [one, two, three] = [said('Anna', 0, 60), said('Ben', 60, 120), said('Anna', 120, 200)]
const OVERVIEW = '<h2>Überblick</h2><h4>Beschlüsse</h4><ul><li><p>Der Ahorn bleibt <em>(00:00:09)</em></p></li></ul><h2>Mitschrift</h2>'
const open = (html) => { const editor = createFakeTiptap(); editor.commands.setContent(HEADER + html); return editor }
const read = (html) => listTopics(open(html)).map(({ title, start, isAbout }) => `${title} ${isAbout ? '~' : ''}${start}`)

describe('the topics of a transcript', () => {
    it.each([['', 'without an overview'], [OVERVIEW, 'below “Mitschrift”'], [OVERVIEW.replace('<h2>Mitschrift</h2>', '').replace(/<(\/?)h4>/g, '<$1p>').replace('<p>Beschlüsse</p>', '<p><strong>Beschlüsse</strong></p>'), 'in a document of 1.3.0']])('are H3 and H4, both the same%s', (above) => {
        expect(read(`${above}<h4>Budget</h4>${one}<h3>Fest</h3>${two}<h4>Kosten</h4>${three}`)).toEqual(['Budget 0', 'Fest 60', 'Kosten 120'])
        expect(read(above + one + two)).toEqual([])
    })
    it('never what stands in the overview, also if that has landed between the sections', () => {
        expect(read(`${one}${OVERVIEW}${two}`)).toEqual([])
        expect(read(`${one}${OVERVIEW}<h4>Beschlüsse</h4>${two}`)).toEqual(['Beschlüsse 60'])
        expect(read(`${OVERVIEW}<h4>Notizen</h4><ul><li><p>Milch</p></li></ul>${one}`)).toEqual([])
    })
    it('H5 and H6 mean nothing, and behind an H2 of their own nothing counts any more', () => {
        expect(read(`${one}<h5>Laut</h5>${two}<h6>Leise</h6>${three}`)).toEqual([])
        expect(read(`<h4>Fest</h4><h5>Laut</h5>${one}`)).toEqual(['Fest 0'])
        expect(read(`<h4>Fest</h4>${one}<h2>Anhang</h2><h4>Liste</h4>${two}`)).toEqual(['Fest 0'])
    })
    it('an H4 directly below an H3 begins in the same moment, so both titles are one', () => {
        expect(read(`<h3>Fest</h3><h4>Zelt</h4>${one}<h4>Essen</h4>${two}`)).toEqual(['Fest – Zelt 0', 'Essen 60'])
        expect(read(`<h3>Fest</h3><p></p><h4>Zelt</h4>${one}`)).toEqual(['Fest – Zelt 0'])
        expect(read(`<h3>Fest</h3>${one}<h4>Zelt</h4>${two}`)).toEqual(['Fest 0', 'Zelt 60'])
        expect(read(`<h4>Zelt</h4><h3>Fest</h3>${one}`)).toEqual(['Fest 0'])
        // Nothing was said about the tent, but still about the party
        expect(read(`<h3>Fest</h3><h4>Zelt</h4><h4>Essen</h4>${one}`)).toEqual(['Fest – Essen 0'])
    })
    it('without anything said below it there is no time, and no line', () => {
        expect(read(`<h4>Leer</h4><h4>Budget</h4>${one}<h4>Schluss</h4>`)).toEqual(['Budget 0'])
        expect(read(`<h4></h4>${one}<h4>Budget</h4>${two}`)).toEqual(['Budget 60'])
    })
    it('in the middle of what somebody says, the time is only about right', () => {
        const text = 'x'.repeat(100)
        expect(read(`${said('Anna', 100, 200, text, '<b>y</b>').replace(`<p>${text}</p>`, `<p>${text}</p><h4>Mitte</h4>`).replace('<b>y</b>', text)}${three}`)).toEqual(['Mitte ~150'])
    })
    it('a remark below “Mitschrift” does not come in between', () => {
        expect(read(`${OVERVIEW}<h4>Budget</h4><p>Raum 3</p>${one}`)).toEqual(['Budget 0'])
    })
    it('times never go backwards', () => {
        expect(read(`<h4>A</h4>${two}<h4>B</h4>${one}`)).toEqual(['A 60', 'B 60'])
    })
    it('take until the next one, and the same title belongs together, whatever its number is', () => {
        const topics = measureTopics(listTopics(open(`${one}<h4>2. Sommer fest</h4>${two}<h4>3. Budget</h4>${three}<h4>4. Sommerfest</h4>${said('Ben', 200, 260)}`)), 300)
        expect(topics.map(({ number, name, start, end }) => [number, name, start, end])).toEqual([['2', 'Sommer fest', 60, 120], ['3', 'Budget', 120, 200], ['4', 'Sommerfest', 200, 300]])
        expect(topics[0].same.map(({ start }) => start)).toEqual([60, 200])
        expect(topics[1].same).toHaveLength(1)
        expect(measureTopics([{ title: '2027', start: 0 }], 9)[0]).toMatchObject({ number: null, name: '2027' })
    })
    it('a document without anybody in it has none', () => { expect(read('<h2>Garten</h2><h3>Rosen</h3><p>Schneiden.</p>')).toEqual([]) })
})

describe('changing them', () => {
    const html = (editor) => editor.getHTML().replace(HEADER, '').replace(/<p><\/p>$/, '')
    it('another title keeps the level, and of two in one line it is the lower one', () => {
        const editor = open(`<h3>Fest</h3><h4>Zelt</h4>${one}`)
        renameTopic(editor, listTopics(editor)[0], ' Großes  Zelt (00:10:00 - 00:12:00) ')
        expect(html(editor)).toBe(`<h3>Fest</h3><h4>Großes Zelt</h4>${one}`)
        renameTopic(editor, listTopics(editor)[0], '  ')
        expect(html(editor)).toContain('<h4>Großes Zelt</h4>')
    })
    it('removing takes the heading and nothing else', () => {
        const editor = open(`<h4>Budget</h4>${one}<h4>Fest</h4>${two}`)
        const [budget, fest] = listTopics(editor)
        removeTopic(editor, fest)
        expect(html(editor)).toBe(`<h4>Budget</h4>${one}${two}`)
        removeTopic(editor, fest) // not there any more
        removeTopic(editor, { ...budget, own: 'Something else' })
        expect(html(editor)).toBe(`<h4>Budget</h4>${one}${two}`)
    })
    it('a topic begins with a section, in one insertion', () => {
        const editor = open(OVERVIEW + one + two)
        const [first, second] = listSections(editor)
        beginTopic(editor, second, 'Fest')
        beginTopic(editor, first, 'Budget')
        expect(html(editor)).toBe(`${OVERVIEW}<h4>Budget</h4>${one}<h4>Fest</h4>${two}`)
        expect(listTopics(editor).map(({ section }) => section)).toEqual(listSections(editor).map(({ pos }) => pos))
        beginTopic(editor, { ...second, start: 7 }, 'Nowhere')
        expect(editor.transactions).toHaveLength(2)
    })
})
