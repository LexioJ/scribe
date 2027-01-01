import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))

import cases from '../topics.json'
import { createFakeTiptap } from './fakeTiptap.js'
import { useTextEditor } from '../../src/composables/useTextEditor.js'
import { listBlocks, parseHeading } from '../../src/utils/transcriptDocument.js'

let app, editor, tiptap
beforeEach(async () => {
    tiptap = createFakeTiptap()
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        setTimeout(onLoaded)
        return { save() {}, destroy() {} }
    } } }
    app = createApp({ setup() { editor = useTextEditor(); return () => null } })
    app.mount(document.createElement('div'))
    await editor.initEditor({ fileId: 1, container: document.createElement('div'), title: 'Sitzung' })
})
afterEach(() => app.unmount())
afterAll(() => new Promise(resolve => setTimeout(resolve, 60)))

const say = (name, startTime, endTime, text) => editor.insertFinalizedSegment({ speaker: name, text, startTime, endTime }, { id: name, name })
/** Somebody writes a heading at a place in the document, at its end by default */
function write(line, pos = tiptap.state.doc.content.size) {
    const [, marks, title] = line.match(/^(#+) (.+)$/)
    const { schema, tr } = tiptap.state
    tiptap.view.dispatch(tr.insert(pos, [schema.nodes.heading.create({ level: marks.length }, schema.text(title))]))
}
const blocks = () => listBlocks(tiptap.state.doc)
/** What stands there from the first section on */
function read() {
    const all = blocks().map(({ node, text }) => {
        const heading = parseHeading(text)
        return heading ? `${heading.name} ${heading.start}-${heading.end}` : node.type.name === 'heading' ? `${'#'.repeat(node.attrs.level)} ${text}` : text
    }).filter(Boolean)
    return all.slice(all.findIndex(line => / \d+-\d+$/.test(line)))
}

describe('headings people write into the transcript while they record', () => {
    // The same cases as in tests/php/transcriptWriter.php
    it.each(cases)('$name', ({ said, document }) => {
        said.forEach(piece => typeof piece === 'string' ? write(piece) : say(...piece))
        expect(read()).toEqual(document)
        expect(editor.isEdited()).toBe(false)
        expect(editor.listCorrections()).toEqual([])
    })

    it('what goes on after that stands in the new section, and nothing is there twice', () => {
        say('Anna', 0, 4, 'Damit ist das Budget beschlossen')
        write('#### Sommerfest')
        // The full stop still belongs to the sentence above
        say('Anna', 5, 9, '. Kommen wir jetzt zum Sommerfest')
        say('Anna', 10, 12, 'im Juli.')
        expect(read()).toEqual(['Anna 0-4', 'Damit ist das Budget beschlossen.', '#### Sommerfest', 'Anna 5-12', 'Kommen wir jetzt zum Sommerfest im Juli.'])
        expect(editor.isEdited()).toBe(false)
    })

    it('one further up divides nothing at the end', () => {
        say('Anna', 0, 4, 'Damit ist das Budget beschlossen.')
        say('Ben', 5, 9, 'Kommen wir jetzt zum Sommerfest.')
        write('#### Sommerfest', blocks().filter(({ text }) => parseHeading(text)).at(-1).pos)
        say('Ben', 10, 12, 'Es ist im Juli.')
        expect(read()).toEqual(['Anna 0-4', 'Damit ist das Budget beschlossen.', '#### Sommerfest', 'Ben 5-12', 'Kommen wir jetzt zum Sommerfest. Es ist im Juli.'])
    })
})
