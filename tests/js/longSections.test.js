import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useTextEditor } from '../../src/composables/useTextEditor.js'
import { cutPassages } from '../../src/utils/notes.js'
import { summarize } from '../../src/utils/overview.js'

/** A talk without pauses, as Whisper delivers it: pieces of about 300 characters that end in the middle of a sentence */
const WORDS = Array.from({ length: 1500 }, (_, i) => i % 11 === 0 ? `Satz${i}` : i % 11 === 10 ? `wort${i}.` : `wort${i}`)
const PIECE = 32
const PIECES = Array.from({ length: Math.ceil(WORDS.length / PIECE) }, (_, i) => ({ text: WORDS.slice(i * PIECE, (i + 1) * PIECE).join(' '), startTime: i * 14, endTime: i * 14 + 14 }))

let app, editor, tiptap
const anna = { id: 'A', name: 'Person 1' }
async function open(documentFormat = 'dialogue') {
    tiptap = createFakeTiptap()
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        setTimeout(onLoaded)
        return { save() {}, destroy() {} }
    } } }
    await editor.initEditor({ fileId: 1, container: document.createElement('div'), title: 'Vortrag', documentFormat })
}
beforeEach(async () => {
    app = createApp({ setup() { editor = useTextEditor(); return () => null } })
    app.mount(document.createElement('div'))
    await open()
})
afterEach(() => app.unmount())
afterAll(() => new Promise(resolve => setTimeout(resolve, 60)))
const say = (person, { text, startTime, endTime }) => editor.insertFinalizedSegment({ speaker: person.id, text, startTime, endTime }, person)
const talk = (pieces = PIECES, person = anna) => pieces.forEach(piece => say(person, piece))
const all = (sections = editor.getSections()) => sections.map(({ text }) => text).join(' ')
const longest = () => Math.max(...editor.getSections().map(({ text }) => text.length))

describe('a talk without pauses', () => {
    it('gets a heading with its own time again and again, and loses no word', () => {
        talk()
        const sections = editor.getSections()
        expect(all()).toBe(WORDS.join(' '))
        expect(sections.length).toBeGreaterThan(8)
        expect(longest()).toBeLessThan(1500)
        sections.forEach(({ name, start, end, text }, i) => {
            expect([name, start]).toEqual(['Person 1', i ? sections[i - 1].end : 0])
            expect(end).toBeGreaterThan(start)
            if (i < sections.length - 1) expect(text).toMatch(/\.$/)
        })
        expect(editor.isEdited()).toBe(false)
        expect(editor.listCorrections()).toEqual([])
    })

    it('the end reads the document as often with many sections as with few: otherwise the page stands still for seconds', async () => {
        const reads = async (count) => {
            await open()
            const people = [anna, { id: 'B', name: 'Person 2' }]
            for (let i = 0; i < count; i++) say(people[i % 2], { text: `Das ist Satz ${i}.`, startTime: i * 10, endTime: i * 10 + 4 })
            expect(editor.getSections()).toHaveLength(count)
            const visits = vi.spyOn(Object.getPrototypeOf(tiptap.state.doc), 'forEach')
            expect(editor.listCorrections()).toEqual([])
            const read = visits.mock.contexts.filter(node => node === tiptap.state.doc).length
            visits.mockRestore()
            return read
        }
        expect(await reads(40)).toBe(await reads(4))
    })

    it('how long somebody has spoken stays the same', () => {
        talk()
        const { people: [person] } = summarize(editor.getSections())
        expect(person.seconds).toBe(PIECES.at(-1).endTime)
    })

    it('a name given during it counts for all of it, and for what follows', () => {
        talk(PIECES.slice(0, 20))
        const named = { ...anna, name: 'Eva' }
        editor.refreshSpeakers([named])
        talk(PIECES.slice(20), named)
        expect(new Set(editor.getSections().map(({ name }) => name))).toEqual(new Set(['Eva']))
        expect(all()).toBe(WORDS.join(' '))
        expect(editor.listCorrections()).toEqual([])
    })

    it('a single section can be given to somebody else, and whoever gets the one that is being written keeps this speech', () => {
        talk(PIECES.slice(0, 20))
        const [, second] = editor.getSections()
        const last = editor.getSections().at(-1)
        editor.namePerson(second.key, { name: 'Ben', userId: null }, second)
        editor.namePerson(last.key, { name: 'Ben', userId: null }, last)
        talk(PIECES.slice(20))
        expect(all()).toBe(WORDS.join(' '))
        const names = editor.getSections().map(({ name }) => name)
        const begins = editor.getSections().findIndex(({ start }) => start === last.start)
        expect(names).toEqual(names.map((_, i) => i === 1 || i >= begins ? 'Ben' : 'Person 1'))
        expect(names.length - begins).toBeGreaterThan(3)
        // The more accurate text gets to know the same: Ben until the end, without a gap
        const corrections = editor.listCorrections()
        expect([corrections[0].from, corrections[1].from].map(Math.floor)).toEqual([second.start, last.start])
        corrections.slice(1).forEach(({ until }, i) => expect(until).toBe(corrections[i + 2]?.from ?? null))
    })

    it('… until somebody else speaks, or after a silence, and an account stays one', () => {
        talk(PIECES.slice(0, 2))
        const [first] = editor.getSections()
        editor.namePerson(first.key, { name: 'Ben Wolf', userId: 'ben' }, first)
        talk(PIECES.slice(2, 12))
        expect(new Set(editor.getSections().map(({ name, userId }) => `${name} ${userId}`))).toEqual(new Set(['Ben Wolf ben']))
        say({ id: 'B', name: 'Person 2' }, { text: 'Eine Frage dazu.', startTime: 168, endTime: 170 })
        say(anna, { text: 'Ja, bitte sehr.', startTime: 170, endTime: 172 })
        say(anna, { text: 'Nach einer langen Pause.', startTime: 190, endTime: 192 })
        expect(editor.getSections().slice(-3).map(({ name }) => name)).toEqual(['Person 2', 'Person 1', 'Person 1'])
    })

    it('a name for all of it does not make one piece of it again', () => {
        talk()
        const before = editor.getSections().length
        const [{ key }] = editor.getSections()
        editor.namePerson(key, { name: 'Eva', userId: null })
        expect([editor.getSections().length, new Set(editor.getSections().map(({ name }) => name)).size, editor.getSections()[0].name]).toEqual([before, 1, 'Eva'])
        expect(all()).toBe(WORDS.join(' '))
    })

    it('short sections of two voices that are the same person still become one', () => {
        say(anna, { text: 'Guten Morgen zusammen.', startTime: 0, endTime: 3 })
        say({ id: 'B', name: 'Person 2' }, { text: 'Fangen wir an.', startTime: 3, endTime: 6 })
        editor.namePerson('name:Person 2', { name: 'Person 1', userId: null })
        expect(editor.getSections().map(({ start, end, text }) => [start, end, text])).toEqual([[0, 6, 'Guten Morgen zusammen. Fangen wir an.']])
    })

    it('a word corrected meanwhile moves no border', () => {
        talk(PIECES.slice(0, 20))
        const before = editor.getSections().map(({ start }) => start)
        tiptap.type('wort5 ', 'ein viel längeres Wort als vorher ')
        talk(PIECES.slice(20))
        expect(editor.getSections().map(({ start }) => start).slice(0, before.length)).toEqual(before)
        expect(all()).toBe(WORDS.join(' ').replace('wort5 ', 'ein viel längeres Wort als vorher '))
    })

    it('a full stop that comes with the next piece belongs to the section before, once', () => {
        const text = `${'Das ist ein ganz gewöhnlicher Satz. '.repeat(30)}Und das ist der letzte`
        say(anna, { text, startTime: 0, endTime: 70 })
        say(anna, { text: '. Danach kommt das Budget', startTime: 70, endTime: 74 })
        say(anna, { text: 'und mehr', startTime: 74, endTime: 76 })
        expect(editor.getSections().map(({ start, end, text }) => [start, end, text])).toEqual([[0, 70, `${text}.`], [70, 76, 'Danach kommt das Budget und mehr']])
    })

    it('without a document the same text is collected', () => {
        talk(PIECES.slice(0, 10))
        editor.collectOnly()
        talk(PIECES.slice(10))
        expect(editor.getContent().split('\n\n').filter(block => /^Person 1 \(/.test(block)).length).toBeGreaterThan(8)
        expect(editor.getContent().split('\n\n').slice(2).filter(block => block && !/^Person 1 \(/.test(block)).join(' ')).toBe(WORDS.join(' '))
    })

    it('the AI gets hardly more to read', () => {
        talk()
        const passages = editor.getSections()
        const size = list => cutPassages(list).reduce((sum, { name, text }) => sum + text.length + name.length + ' (00:00:00 - 00:00:00)\n\n'.length, 0)
        expect(size(passages) / size([{ ...passages[0], end: passages.at(-1).end, text: all(passages) }])).toBeLessThan(1.03)
    })
})

describe('a long dictation', () => {
    const paragraphs = () => tiptap.getText().split('\n\n').slice(2).filter(Boolean)

    it('has paragraphs, and no headings', async () => {
        await open('plain')
        talk()
        expect(paragraphs().join(' ')).toBe(WORDS.join(' '))
        expect(paragraphs().length).toBeGreaterThan(12)
        expect(editor.getSections()).toEqual([])
        expect(editor.isEdited()).toBe(false)
    })

    it('goes on below, and the server gets to know how many paragraphs are new', async () => {
        await open('plain')
        talk(PIECES.slice(0, 10))
        const before = paragraphs().length
        editor.beginPart()
        expect(editor.countPart()).toBe(0)
        talk(PIECES.slice(10, 30))
        expect(editor.countPart()).toBeGreaterThan(5)
        expect(paragraphs().length).toBe(before + editor.countPart())
        expect(paragraphs().slice(-editor.countPart()).join(' ')).toBe(WORDS.slice(10 * PIECE, 30 * PIECE).join(' '))
        expect(editor.isEdited()).toBe(false)
        // A correction further up does no harm, one in the new part does
        tiptap.type('wort5 ', 'anders ')
        expect(editor.isEdited()).toBe(false)
        tiptap.type(`wort${10 * PIECE + 40} `, 'anders ')
        expect(editor.isEdited()).toBe(true)
    })
})
