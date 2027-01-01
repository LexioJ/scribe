import { expect, it } from 'vitest'
import { writeDocument } from '../../src/utils/documentMarkdown.js'
import { compareWithFile } from '../../src/utils/unsentText.js'
import { writeMarkdown } from '../../src/utils/transcriptText.js'

/** A document of ProseMirror, as far as it is read here */
const text = (content, ...marks) => ({ isText: true, text: content, textContent: content, type: { name: 'text' }, marks: marks.map(name => ({ type: { name } })) })
const block = (name, children = [], attrs = {}) => ({
    type: { name }, attrs, childCount: children.length, content: { size: children.length },
    isTextblock: ['paragraph', 'heading', 'codeBlock'].includes(name),
    textContent: children.map(child => child.textContent).join(''),
    forEach: visit => children.forEach((child, i) => visit(child, i, i)),
})
const mention = (id, label) => ({ type: { name: 'mention' }, attrs: { id, label }, textContent: '' })
const p = (...children) => block('paragraph', children)
const item = (content, checked) => block(checked === undefined ? 'listItem' : 'taskItem', [p(text(content))], checked === undefined ? {} : { checked })

it('is the same as what Scribe writes without the document, so both find each other', () => {
    const sections = [
        { name: 'Anna Berger', userId: 'anna', startTime: 0, endTime: 12, text: 'Wir *brauchen* 1. einen Saal.' },
        { name: 'Ben', userId: null, startTime: 12, endTime: 20, text: 'Ja.' },
    ]
    const doc = block('doc', [
        block('heading', [text('Sommerfest')], { level: 1 }),
        p(text('Scribe - 31.12.2026, 08:30:37', 'em')),
        block('horizontalRule'),
        p(mention('anna', 'Anna Berger'), text(' '), text('(00:00:00 - 00:00:12)', 'em')),
        p(text('Wir *brauchen* 1. einen Saal.')),
        p(text('Ben', 'strong'), text(' '), text('(00:00:12 - 00:00:20)', 'em')),
        p(text('Ja.')),
        p(),
    ])
    const own = writeMarkdown({ title: 'Sommerfest', moment: '31.12.2026, 08:30:37', sections })
    expect(writeDocument(doc)).toBe(own)
    expect(compareWithFile(own, writeDocument(doc))).toBe('stored')
})

it('keeps the overview, and what people have written', () => {
    const doc = block('doc', [
        block('heading', [text('Aufgaben')], { level: 4 }),
        block('taskList', [item('Ben: Saal buchen', false), item('Musik', true)]),
        block('bulletList', [item('eins'), block('listItem', [p(text('zwei')), block('bulletList', [item('innen')])])]),
        block('orderedList', [item('erst'), item('dann')]),
        block('blockquote', [p(text('Zitat')), p(text('weiter'))]),
        p(text('Sehr wichtig ', 'strong'), text('hier'), { type: { name: 'hardBreak' }, textContent: '' }, text('neue Zeile')),
    ])
    expect(writeDocument(doc)).toBe([
        '#### Aufgaben',
        '- [ ] Ben: Saal buchen\n- [x] Musik',
        '- eins\n- zwei\n\n  - innen',
        '1. erst\n2. dann',
        '> Zitat\n> \n> weiter',
        '**Sehr wichtig** hier  \nneue Zeile',
    ].join('\n\n'))
})

it('no word is missing in what it does not know', () => {
    const cell = content => block('tableCell', [p(text(content))])
    const doc = block('doc', [block('table', [block('tableRow', [cell('Saal'), cell('450')])]), block('callout', [p(text('Achtung'))]), block('codeBlock', [text('a < b')])])
    expect(writeDocument(doc)).toBe('Saal\n\n450\n\nAchtung\n\na \\< b')
})
