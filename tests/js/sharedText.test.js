import { describe, expect, it } from 'vitest'
import { changeShared } from '../../src/utils/sharedText.js'

/** The small part of Yjs that is needed, which is not a part of this repository */
class Text {
    constructor(value = '') { this.parts = value ? [{ insert: value }] : [] }
    get value() { return this.parts.map(({ insert }) => insert).join('') }
    toDelta() { return this.parts }
    applyDelta(parts) { this.parts = [...parts] }
    cut(from, to) { let at = 0; return this.parts.flatMap(({ insert, ...rest }) => { const own = insert.slice(Math.max(0, from - at), Math.max(0, to - at)); at += insert.length; return own ? [{ insert: own, ...rest }] : [] }) }
    delete(at, length) { this.parts = [...this.cut(0, at), ...this.cut(at + length, this.value.length)] }
    insert(at, word) { this.parts = [...this.cut(0, at), { insert: word }, ...this.cut(at, this.value.length)] }
}
class Element {
    constructor(nodeName, children = [], attrs = {}) { Object.assign(this, { nodeName, children, attrs }) }
    getAttribute(key) { return this.attrs[key] }
    setAttribute(key, value) { this.attrs[key] = value }
    get(i) { return this.children[i] }
    toArray() { return [...this.children] }
    delete(at, length) { this.children.splice(at, length) }
    insert(at, more) { this.children.splice(at, 0, ...more) }
}
const text = (value) => new Text(value)
const mention = (label) => new Element('mention', [], { label })
const element = (nodeName, ...children) => new Element(nodeName, children)
/** As the editor knows it */
const person = (label) => ({ type: { name: 'mention' }, attrs: { id: label.toLowerCase(), label, unknown: null } })
const node = (name, nodeSize, children = null) => ({ type: { name }, nodeSize, isTextblock: !children, forEach(visit) { let at = 0; for (const child of children ?? []) { visit(child, at); at += child.nodeSize } } })

const ORIGIN = {}
function open(paragraph) {
    const origins = []
    const type = element('doc', element('heading'), element('blockquote', paragraph))
    const doc = node('doc', 99, [node('heading', 5), node('blockquote', 42, [node('paragraph', 40)])])
    const state = { doc, plugins: [{ key: 'y-sync$', spec: { key: ORIGIN }, getState: () => ({ type, doc: { transact: (change, origin) => { origins.push(origin); change() } } }) }] }
    return { editor: { state }, origins }
}
const read = ({ children }) => children.map(part => part.nodeName ? `@${part.getAttribute('label')}` : part.value)
const change = (paragraph, said, ...changes) => { const { editor, origins } = open(paragraph); return [changeShared(editor, [{ pos: 6, text: said, changes: changes.map(([from, to, own]) => ({ from, to, [own.type ? 'mention' : 'word']: own })) }]), origins] }

it('takes one mention away, and both texts beside it stay themselves', () => {
    const [before, behind] = [text('Gut, '), text(', bitte.')]
    const paragraph = element('paragraph', before, mention('Anna'), behind)
    expect(change(paragraph, 'Gut, Anna, bitte.', [5, 9, 'Hanna'])).toEqual([true, [ORIGIN]])
    expect(read(paragraph)).toEqual(['Gut, Hanna', ', bitte.'])
    expect(paragraph.children).toEqual([before, behind])
})

it.each([
    ['at the beginning', [mention('Anna'), text(', bitte.')], [[0, 4, 'Hanna']], ['Hanna, bitte.']],
    ['with words before it', [text('Gut, Frau '), mention('Berger'), text('.')], [[5, 16, 'Frau Huber']], ['Gut, Frau Huber', '.']],
    ['several, and words beside them', [mention('Anna'), text(', Ben und '), mention('Anna'), text('!')], [[0, 4, 'Eva'], [6, 9, 'Bernd'], [14, 18, 'Eva']], ['Eva, Bernd und Eva', '!']],
])('%s', (_, parts, changes, expected) => {
    const paragraph = element('paragraph', ...parts)
    expect(change(paragraph, parts.map(part => part.value ?? part.getAttribute('label')).join(''), ...changes)[0]).toBe(true)
    expect(read(paragraph)).toEqual(expected)
})

it('changes nothing if the text is another one, there is none, or the editor has no shared document', () => {
    const paragraph = element('paragraph', text('Gut, '), mention('Anna'))
    expect(change(paragraph, 'Gut, Eva', [5, 8, 'Hanna'])).toEqual([false, []])
    const alone = element('paragraph', mention('Anna'))
    expect(change(alone, 'Anna', [0, 4, 'Hanna'])[0]).toBe(false)
    expect([read(paragraph), read(alone)]).toEqual([['Gut, ', '@Anna'], ['@Anna']])
    expect(changeShared({ state: { doc: null } }, [{ pos: 0, text: '', changes: [] }])).toBe(false)
})

describe('somebody with an account in the place of a word', () => {
    it.each([
        ['in the middle, the longer part stays itself', 'Gut, Anna, kannst du das machen?', [5, 9], ['Gut, ', '@Anna', ', kannst du das machen?'], 2],
        ['near the end', 'Das macht wohl am besten Anna, ja?', [25, 29], ['Das macht wohl am besten ', '@Anna', ', ja?'], 0],
        ['at the beginning', 'Anna, bitte.', [0, 4], ['@Anna', ', bitte.'], 1],
        ['at the end', 'Danke, Anna', [7, 11], ['Danke, ', '@Anna'], 0],
        ['nothing goes for it', 'Bitte.', [0, 0], ['@Anna', 'Bitte.'], 1],
    ])('%s', (_, said, [from, to], expected, stays) => {
        const own = text(said)
        const paragraph = element('paragraph', own)
        expect(change(paragraph, said, [from, to, person('Anna')])).toEqual([true, [ORIGIN]])
        expect(read(paragraph)).toEqual(expected)
        expect(paragraph.children[stays]).toBe(own)
        expect(paragraph.children.find(({ nodeName }) => nodeName).attrs).toEqual({ id: 'anna', label: 'Anna' })
    })

    it('several in one line, and bold words stay bold', () => {
        const own = text()
        own.applyDelta([{ insert: 'Anna, ' }, { insert: 'bis Freitag', attributes: { strong: {} } }, { insert: ', und Ben auch, wenn es geht.' }])
        const paragraph = element('paragraph', own)
        expect(change(paragraph, own.value, [0, 4, person('Anna')], [23, 26, person('Ben')])[0]).toBe(true)
        expect(read(paragraph)).toEqual(['@Anna', ', bis Freitag, und ', '@Ben', ' auch, wenn es geht.'])
        expect(paragraph.children[1].toDelta()).toContainEqual({ insert: 'bis Freitag', attributes: { strong: {} } })
    })

    it('not in the place of another mention', () => {
        const paragraph = element('paragraph', mention('Anna'), text(', bitte.'))
        expect(change(paragraph, 'Anna, bitte.', [0, 4, person('Eva')])[0]).toBe(false)
        expect(read(paragraph)).toEqual(['@Anna', ', bitte.'])
    })
})
