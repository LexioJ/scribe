import { vi } from 'vitest'
import { escapeHTML } from '../../src/utils/validation.js'

/**
 * The small part of TipTap/ProseMirror that Scribe uses: a tree of nodes with
 * marked text, and transactions with ProseMirror's position rules.
 */
const TAGS = { paragraph: 'p', horizontalRule: 'hr', bulletList: 'ul', orderedList: 'ol', listItem: 'li', taskList: 'ul', taskItem: 'li' }
const MARKS = { strong: 'strong', em: 'em' }

class Node {
    constructor(name, children = [], { text = null, marks = [], attrs = {} } = {}) {
        this.type = { name }
        this.children = children
        this.text = text
        this.marks = marks
        this.attrs = attrs
        this.isText = text !== null
        this.isTextblock = ['paragraph', 'heading'].includes(name)
        this.isLeaf = ['horizontalRule', 'mention'].includes(name)
        this.content = { size: children.reduce((sum, child) => sum + child.nodeSize, 0) }
    }

    get tag() { return this.type.name === 'heading' ? `h${this.attrs.level}` : TAGS[this.type.name] }
    get nodeSize() { return this.isText ? this.text.length : this.isLeaf ? 1 : this.content.size + 2 }
    get textContent() { return this.isText ? this.text : this.children.map(child => child.textContent).join('') }
    /** What the user reads. ProseMirror leaves mentions out of textContent */
    get plainText() { return this.type.name === 'mention' ? `@${this.attrs.label}` : this.isText ? this.text : this.children.map(child => child.plainText).join('') }
    get blocks() { return this.children }
    get firstChild() { return this.children[0] }
    get lastChild() { return this.children.at(-1) }
    get childCount() { return this.children.length }
    child(i) { return this.children[i] }
    eq(other) { return this === other || JSON.stringify(this) === JSON.stringify(other) }
    with(children) { return new Node(this.type.name, children, this) }

    forEach(visit) {
        let offset = 0
        this.children.forEach((child, i) => {
            visit(child, offset, i)
            offset += child.nodeSize
        })
    }

    descendants(visit, base = 0) {
        this.forEach((child, offset) => {
            visit(child, base + offset)
            child.descendants(visit, base + offset + 1)
        })
    }

    nodeAt(pos) {
        let found = null
        this.descendants((node, at) => { if (at === pos) found ??= node })
        return found
    }

    resolve(pos) { return pos }
    nodeAt(pos) {
        let found = null
        this.descendants((node, start) => { if (start === pos || (node.isText && pos > start && pos < start + node.nodeSize)) found ??= node })
        return found
    }

    /** The same node with only what lies between two positions, as in ProseMirror */
    cut(from, to = this.content.size) { return this.with(this.parts(from, to)) }

    /** Its parts between two positions; only text can be cut */
    parts(from, to) {
        const parts = []
        this.forEach((child, start) => {
            const end = start + child.nodeSize
            if (start >= from && end <= to) parts.push(child)
            else if (child.isText && end > from && start < to) {
                parts.push(text(child.text.slice(Math.max(0, from - start), Math.max(0, to - start)), child.marks))
            } else if (end > from && start < to) throw new Error(`Position inside a ${child.type.name}`)
        })
        return parts.filter(part => !part.isText || part.text)
    }

    replace(from, to, nodes) {
        let offset = 0
        for (const [i, child] of this.children.entries()) {
            const [start, end] = [offset + 1, offset + child.nodeSize - 1]
            if (!child.isText && !child.isLeaf && from >= start && to <= end) {
                return this.with(this.children.with(i, child.replace(from - start, to - start, nodes)))
            }
            offset += child.nodeSize
        }
        return this.with(joinTexts([...this.parts(0, from), ...nodes, ...this.parts(to, this.content.size)]))
    }

    /** The marks of the text at a position */
    marksAt(pos) {
        let marks = []
        this.descendants((node, start) => { if (node.isText && pos >= start && pos < start + node.nodeSize) marks = node.marks })
        return marks
    }
}

function text(value, marks = []) {
    if (!value) throw new Error('Empty text nodes are not allowed') // as in ProseMirror
    return new Node('text', [], { text: value, marks })
}

/** Neighbours with the same marks are one text, as in ProseMirror */
function joinTexts(nodes) {
    return nodes.reduce((joined, node) => {
        const last = joined.at(-1)
        const isSame = last?.isText && node.isText && last.marks.join() === node.marks.join()
        return isSame ? [...joined.slice(0, -1), text(last.text + node.text, node.marks)] : [...joined, node]
    }, [])
}

const selectionAt = (head) => ({ head, from: head, to: head, empty: true, constructor: { near: (pos) => selectionAt(pos) } })

function transaction(state) {
    const tr = {
        doc: state.doc,
        selection: state.selection,
        meta: {},
        docChanged: false,
        replaceWith(from, to, content) {
            const nodes = [content].flat()
            tr.doc = tr.doc.replace(from, to, nodes)
            const added = nodes.reduce((sum, node) => sum + node.nodeSize, 0)
            if (tr.selection.head >= to) tr.selection = selectionAt(tr.selection.head + added - (to - from))
            tr.docChanged = true
            return tr
        },
        insert: (pos, content) => tr.replaceWith(pos, pos, content),
        delete: (from, to) => tr.replaceWith(from, to, []),
        insertText: (value, from, to = from) => tr.replaceWith(from, to, value ? text(value, tr.doc.marksAt(from)) : []),
        setSelection(selection) { tr.selection = selection; return tr },
        setMeta(key, value) { tr.meta[key] = value; return tr },
    }
    return tr
}

/** HTML as Nextcloud Text would read it */
function parse(element, marks = []) {
    if (element.nodeType === 3) return element.data ? [text(element.data, marks)] : []
    const inside = (more = marks) => [...element.childNodes].flatMap(child => parse(child, more))
    const tag = element.localName
    const mark = { strong: 'strong', b: 'strong', em: 'em', i: 'em' }[tag]
    if (mark) return inside([...marks, mark])
    if (/^h\d$/.test(tag)) return [new Node('heading', inside(), { attrs: { level: Number(tag[1]) } })]
    const name = Object.keys(TAGS).find(key => TAGS[key] === tag)
    return name ? [new Node(name, inside())] : inside()
}

function toHTML(node) {
    if (node.isText) return node.marks.reduce((html, mark) => `<${mark}>${html}</${mark}>`, escapeHTML(node.text))
    if (node.type.name === 'mention') return escapeHTML(node.plainText)
    return node.isLeaf ? `<${node.tag}>` : `<${node.tag}>${node.children.map(toHTML).join('')}</${node.tag}>`
}

export function createFakeTiptap() {
    const create = (name) => (attrs, content = []) => new Node(name, [content].flat(), { attrs: attrs ?? {} })
    const state = {
        doc: new Node('doc', [new Node('paragraph')]),
        selection: selectionAt(1),
        schema: {
            text,
            nodes: Object.fromEntries([...Object.keys(TAGS), 'heading', 'mention'].map(name => [name, { create: create(name) }])),
            marks: Object.fromEntries(Object.keys(MARKS).map(name => [name, { create: () => name }])),
        },
        get tr() { return transaction(state) },
    }
    const editor = {
        state,
        transactions: [],
        view: {
            dispatch(tr) {
                state.doc = tr.doc
                state.selection = tr.selection
                editor.transactions.push(tr)
            },
            /** As ProseMirror does it: without this there is no cursor, whatever has the focus */
            focus: vi.fn(),
            /** There is no page behind it */
            nodeDOM: () => null,
        },
        isEditable: true,
        commands: {
            setTextSelection(pos) { state.selection = selectionAt(pos) },
            scrollIntoView: vi.fn(),
            setContent(html) {
                const root = document.createElement('div')
                root.innerHTML = html
                // Text keeps an empty line at the end
                state.doc = new Node('doc', [...[...root.children].flatMap(child => parse(child)), new Node('paragraph')])
            },
        },
        getHTML: () => state.doc.children.map(toHTML).join(''),
        getText({ textSerializers = {} } = {}) {
            const read = (node, parent) => textSerializers[node.type.name]?.({ node, parent })
                ?? (node.children.length ? node.children.map(child => read(child, node)).join('') : node.plainText)
            return state.doc.children.map(child => read(child, state.doc)).join('\n\n')
        },
        select(from, to = from) { state.selection = { ...selectionAt(from), to, empty: from === to } },
        /** What a user does by hand */
        type(search, replacement) {
            let from = -1
            state.doc.descendants((node, pos) => {
                const index = node.isTextblock && from < 0 ? node.textContent.indexOf(search) : -1
                if (index >= 0) from = pos + 1 + index
            })
            if (from >= 0) editor.view.dispatch(state.tr.insertText(replacement, from, from + search.length))
        },
    }
    return editor
}
