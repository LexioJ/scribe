import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createFakeTiptap } from './fakeTiptap.js'
import { followOthers } from '../../src/utils/othersWriting.js'
import { appendSection, assignPerson, countMentions, mentionPeople } from '../../src/utils/transcriptDocument.js'

const PEOPLE = [{ name: 'Anna Berger', userId: 'anna' }, { name: 'Ben Wolf', userId: 'ben' }]
let editor
let cursors // of others, as y-prosemirror keeps them
let handlers

beforeEach(() => {
    vi.useFakeTimers()
    editor = createFakeTiptap()
    cursors = []
    handlers = []
    editor.state.plugins = [{ key: 'y-sync$' }, { key: 'yjs-cursor$', getState: () => ({ find: () => cursors }) }]
    editor.on = (event, handler) => handlers.push(handler)
    const { dispatch } = editor.view
    editor.view.dispatch = (tr) => {
        const before = editor.state.doc
        dispatch(tr)
        handlers.forEach(handler => handler({ editor, transaction: { docChanged: tr.docChanged, before, doc: tr.doc, getMeta: key => tr.meta[key] } }))
    }
    followOthers(editor)
    followOthers(editor)
    appendSection(editor, { startTime: 0, endTime: 5, text: 'Anna, kannst du das? Eins.' }, 'Ben Wolf')
    appendSection(editor, { startTime: 6, endTime: 9, text: 'Danke, Anna. Zwei.' }, 'Clara Huber')
})
afterEach(() => vi.useRealTimers())

const placeOf = (word) => { let at; editor.state.doc.descendants((node, pos) => { if (node.isText && node.text.includes(word)) at = pos + node.text.indexOf(word) }); return at }
const typeAsOther = (word, text) => editor.view.dispatch(editor.state.tr.insertText(text, placeOf(word)).setMeta('y-sync$', { isChangeOrigin: true }))
const marked = () => { const all = []; editor.state.doc.forEach((node) => { node.descendants(({ type }) => { if (type.name === 'mention') all.push(node.textContent.match(/Eins|Zwei/)?.[0]) }) }); return all }

it('is followed only once', () => expect(handlers).toHaveLength(1))

it('mentions people where nobody else is writing', () => {
    mentionPeople(editor, PEOPLE)
    expect(marked()).toEqual(['Eins', 'Zwei'])
})

it('leaves out the paragraph with the cursor of somebody else', () => {
    cursors = [{ from: placeOf('Eins'), to: placeOf('Eins') }]
    mentionPeople(editor, PEOPLE)
    expect(marked()).toEqual(['Zwei'])
})

it('leaves out what others have just changed, also if we have changed it since', () => {
    typeAsOther('Zwei', 'Neu ')
    editor.view.dispatch(editor.state.tr.insertText('!', placeOf('Zwei')))
    vi.advanceTimersByTime(5000)
    mentionPeople(editor, PEOPLE)
    expect(marked()).toEqual(['Eins'])
})

it('nor what we have just taken back: that comes from the shared document as well', () => {
    editor.view.dispatch(editor.state.tr.insertText('Neu ', placeOf('Zwei')).setMeta('y-sync$', { isChangeOrigin: true, isUndoRedoOperation: true }))
    mentionPeople(editor, PEOPLE)
    expect(marked()).toEqual(['Eins', 'Zwei'])
})

it('… but not for ever, and not our own text', () => {
    typeAsOther('Zwei', 'Neu ')
    vi.advanceTimersByTime(11_000)
    editor.view.dispatch(editor.state.tr.insertText('Neu ', placeOf('Eins')))
    mentionPeople(editor, PEOPLE)
    expect(marked()).toEqual(['Eins', 'Zwei'])
})

it('holds as well when a voice gets its name later', () => {
    cursors = [{ from: placeOf('Zwei'), to: placeOf('Zwei') }]
    assignPerson(editor, 'name:Ben Wolf', { name: 'Anna Berger', userId: 'anna' }, null, () => {}, [], true)
    expect(countMentions(editor.state.doc)).toBe(0) // she does not speak to herself, and the other place is in use
})

it('nobody has typed what comes when the document opens', () => {
    const { state } = editor
    const empty = { content: { size: 2 }, forEach() {} }
    handlers.forEach(handler => handler({ editor, transaction: { docChanged: true, before: empty, doc: state.doc, getMeta: () => ({ isChangeOrigin: true }) } }))
    mentionPeople(editor, PEOPLE)
    expect(marked()).toEqual(['Eins', 'Zwei'])
})
