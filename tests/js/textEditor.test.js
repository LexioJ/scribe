import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useSpeakers } from '../../src/composables/useSpeakers.js'
import { useTextEditor } from '../../src/composables/useTextEditor.js'

let app
let editor
let tiptap
const anna = { id: 'A', name: 'Anna' }
const ben = { id: 'B', name: 'Ben' }

beforeEach(async () => {
    tiptap = createFakeTiptap()
    window.OCA = {
        Text: {
            createEditor: async ({ el, onLoaded }) => {
                el.innerHTML = '<div class="ProseMirror"></div>'
                el.firstChild.editor = tiptap
                setTimeout(onLoaded)
                return { save() {}, destroy() {} }
            },
        },
    }
    app = createApp({ setup() { editor = useTextEditor(); return () => null } })
    app.mount(document.createElement('div'))
    await editor.initEditor({ fileId: 1, container: document.createElement('div'), title: 'Budgetrunde' })
})
afterEach(() => app.unmount())

describe('the editor gives up the focus a moment after it has opened, so that single keys work', () => {
    it.each([['and only then', false], ['not after it was closed: whoever types somewhere else by then goes on', true]])('%s', async (_, isClosed) => {
        const giveUp = vi.spyOn(document.body, 'focus')
        await editor.initEditor({ fileId: 2, container: document.createElement('div'), title: 'Budgetrunde' })
        if (isClosed) editor.destroyEditor()
        giveUp.mockClear()
        await new Promise(resolve => setTimeout(resolve, 80))
        expect(giveUp).toHaveBeenCalledTimes(isClosed ? 0 : 1)
        giveUp.mockRestore()
    })
})

const say = (person, text, startTime, endTime) => editor.insertFinalizedSegment({ speaker: person.id, text, startTime, endTime }, person)
/** Text of the sections without title, date and headings */
const spoken = () => tiptap.getText().split('\n\n').slice(3).filter(line => line && !/\(\d\d:\d\d/.test(line))

describe('a dictation, and the server hears more than one voice', () => {
    // The same as in TranscriptWriter: nobody sees a name there, so no voice may end a paragraph
    beforeEach(() => editor.beginPart())
    it('stays in one paragraph, whatever voice a piece has', () => {
        say(anna, 'Bitte bestell', 0, 2)
        say(ben, 'die Tische', 2, 4)
        say(anna, 'bis Freitag', 4, 5)
        say(ben, '. Danke.', 5, 6)
        expect(tiptap.getText().split('\n\n').filter(Boolean).at(-1)).toBe('Bitte bestell die Tische bis Freitag. Danke.')
        expect(editor.isEdited()).toBe(false)
    })
    it('a silence still begins a new one', () => {
        say(anna, 'Der erste Gedanke ist fertig.', 0, 3)
        say(ben, 'Jetzt der zweite.', 12, 14)
        expect(tiptap.getText().split('\n\n').filter(Boolean).slice(-2)).toEqual(['Der erste Gedanke ist fertig.', 'Jetzt der zweite.'])
    })
})

describe('punctuation that arrives with the next sentence', () => {
    it('belongs to the sentence before', () => {
        say(anna, 'Ich mache das bis Freitag', 0, 4)
        say(anna, '. Danach kommt das Budget', 4, 8)
        say(anna, ', und zwar alles', 8, 10)
        expect(spoken()).toEqual(['Ich mache das bis Freitag. Danach kommt das Budget, und zwar alles'])
    })

    it('belongs to the last section of that person even if somebody else spoke in between', () => {
        say(anna, 'Wer macht das', 0, 4)
        say(ben, 'Ich mache das', 4, 6)
        say(anna, '? Danke dir', 6, 8)
        say(ben, '. Gern', 8, 9)
        expect(spoken()).toEqual(['Wer macht das?', 'Ich mache das.', 'Danke dir', 'Gern'])
    })

    it('does not become a section of its own', () => {
        say(anna, 'Wer macht das', 0, 4)
        say(ben, 'Ich mache das', 4, 6)
        say(anna, '?', 6, 7)
        say(ben, 'bis Freitag', 7, 8)
        expect(spoken()).toEqual(['Wer macht das?', 'Ich mache das bis Freitag'])
    })

    it('is not needed twice, and not after a text that somebody corrected', () => {
        say(anna, 'Wer macht das?', 0, 4)
        say(ben, 'Ich mache das', 4, 6)
        say(anna, '. Danke dir', 6, 8)
        tiptap.type('Ich mache das', 'Das übernehme ich gern!')
        say(ben, '. Gern', 8, 9)
        expect(spoken()).toEqual(['Wer macht das?', 'Das übernehme ich gern!', 'Danke dir', 'Gern'])
    })
})

it('shows a new name above everything the person has said so far', () => {
    const people = useSpeakers()
    const { id } = people.add()
    say(people.find(id), 'Guten Morgen zusammen.', 0, 2)
    say(ben, 'Hallo.', 3, 4)
    say(people.find(id), 'Fangen wir an.', 5, 6)
    people.rename(id, 'Anna Berger')
    editor.refreshSpeakers(people.speakers.value)
    expect(tiptap.getText()).toContain('Anna Berger (00:00:00 - 00:00:02)')
    expect(tiptap.getText()).toContain('Anna Berger (00:00:05 - 00:00:06)')
})

it('a new title takes the place of the old one, but never that of a heading in the text: a tidied dictation has no title', () => {
    editor.setTitle('Budget 2027')
    expect(tiptap.getText()).toContain('Budget 2027')
    // ⌘Z in the text does not take it back: the field and the file would keep it, and the old one is out of sight
    expect(tiptap.transactions.at(-1).meta.addToHistory).toBe(false)
    tiptap.commands.setContent('<h2>Offene Punkte</h2><p>Die Fliesen sind verlegt.</p>')
    editor.setTitle('Brief an Frau Huber')
    expect(tiptap.getText().split('\n\n').slice(0, 2)).toEqual(['Offene Punkte', 'Die Fliesen sind verlegt.'])
})

describe('an entry that somebody else has written before the first section reached them', () => {
    it('stands below that section, but nobody has said it, and in the text for the minutes it stands above', () => {
        say(anna, 'Guten Morgen.', 0, 4)
        const html = tiptap.getHTML().replace(/<p><\/p>$/, '')
        tiptap.commands.setContent(`${html}<h2>Überblick</h2><p><strong>Beschlüsse</strong></p><ul><li><p>Der Ahorn bleibt <em>(00:00:02)</em></p></li></ul>`)
        say(anna, 'Wir beginnen.', 4, 8)
        say(ben, 'Gern.', 20, 22)
        expect(editor.getSections().map(({ text }) => text)).toEqual(['Guten Morgen. Wir beginnen.', 'Gern.'])
        expect(editor.isEdited()).toBe(false)
        expect(editor.getContent().split('\n\n').slice(2)).toEqual(['Überblick', 'Beschlüsse', 'Der Ahorn bleibt (00:00:02)', 'Anna (00:00:00 - 00:00:08)', 'Guten Morgen. Wir beginnen.', 'Ben (00:00:20 - 00:00:22)', 'Gern.', ''])
    })
})

describe('the Text app', () => {
    it('may still be loading', async () => {
        const text = window.OCA.Text
        window.OCA.Text = undefined
        setTimeout(() => { window.OCA.Text = text }, 300)
        await editor.initEditor({ fileId: 2, container: document.createElement('div') })
        expect(editor.isEditorReady.value).toBe(true)
    })

    it('may be missing altogether', async () => {
        vi.useFakeTimers()
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        window.OCA.Text = undefined
        const opened = editor.initEditor({ fileId: 2, container: document.createElement('div') }).catch(err => err.message)
        await vi.advanceTimersByTimeAsync(11_000)
        vi.useRealTimers()
        expect(await opened).toContain('Text app not available')
        log.mockRestore()
    })
})

it('goes on writing even if something else in the document fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(editor.inDocument((tiptap, word) => `${word} ${tiptap.state.doc.childCount > 0}`, 'ok')).toBe('ok true')
    expect(editor.inDocument(() => { throw new Error('broken') })).toBeUndefined()
    say(anna, 'Guten Morgen zusammen.', 0, 2)
    say(anna, 'Fangen wir an.', 2, 4)
    expect(spoken()).toEqual(['Guten Morgen zusammen. Fangen wir an.'])
    console.error.mockRestore()
})

describe('the way into the text', () => {
    it('puts the cursor there, because the focus alone swallows what is typed', () => {
        say(anna, 'Guten Morgen zusammen.', 0, 2)
        tiptap.select(tiptap.state.doc.nodeSize - 3)
        editor.focusText({ fromBeginning: true })
        expect(tiptap.view.focus).toHaveBeenCalledOnce()
        // Behind title, date and line
        const [title, date, line] = tiptap.state.doc.children
        expect([title, date, line].map(({ type }) => type.name)).toEqual(['heading', 'paragraph', 'horizontalRule'])
        expect(tiptap.state.selection.head).toBe(title.nodeSize + date.nodeSize + line.nodeSize + 1)
    })

    it('leaves the cursor where it was for whoever has only used the toolbar', () => {
        say(anna, 'Guten Morgen zusammen.', 0, 2)
        tiptap.select(5)
        editor.focusText()
        expect(tiptap.view.focus).toHaveBeenCalledOnce()
        expect(tiptap.state.selection.head).toBe(5)
        expect(tiptap.commands.scrollIntoView).not.toHaveBeenCalled()
    })
})

describe('the document is given up in the middle, because the session has ended', () => {
    it('what people have corrected stays, and what comes later stands below it, once', () => {
        say(anna, 'Wir brauchen einen Saal.', 0, 4)
        say(ben, 'Der kostet 450 Euro.', 4, 8)
        editor.correctWord('Saal', 'Raum')
        editor.letGo()
        say(anna, 'Danke.', 20, 22)
        const text = editor.getMarkdown()
        expect(text.match(/Raum|Saal|450|Danke/g)).toEqual(['Raum', '450', 'Danke'])
        expect(text.match(/\(00:/g)).toHaveLength(3)
        expect(text.startsWith('# Budgetrunde\n\n*Scribe - ')).toBe(true)
        // For the more accurate text: somebody has changed something
        expect([editor.isEdited(), editor.isUntouched(), editor.hasFailed.value]).toEqual([true, false, true])
        expect(editor.collectedText.value).toMatch(/Raum[^*]*450[^*]*Danke/s)
    })
    it('nothing corrected is no edit', () => {
        say(anna, 'Wir brauchen einen Saal.', 0, 4)
        editor.letGo()
        expect(editor.isEdited()).toBe(false)
    })
})

it('a topic stays when the document is given up, and a new one can begin', () => {
    say(anna, 'Fangen wir an.', 0, 4)
    editor.divideAt(5)
    editor.insertTopic(5, 'Budget')
    say(ben, 'Es sind 450 Euro.', 6, 9)
    editor.letGo()
    expect(editor.getLatestTopic()).toBe('Budget')
    editor.insertTopic(20, 'Sommerfest')
    say(anna, 'Im Juli.', 21, 24)
    expect(editor.getMarkdown().match(/#### .*|450|Juli/g)).toEqual(['#### Budget', '450', '#### Sommerfest', 'Juli'])
    expect(editor.getLatestTopic()).toBe('Sommerfest')
})
