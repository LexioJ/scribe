import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useTextEditor } from '../../src/composables/useTextEditor.js'
import { toSegment } from '../../src/utils/heardText.js'

// What came with 1.5.0 side by side: names that people say, two people with the very same name, the better recognition
const BEN = { id: 'A', name: 'Ben Wolf', assignedUser: { id: 'ben', displayName: 'Ben Wolf' } }
const EVA = { id: 'B', name: 'Eva Lindner', assignedUser: { id: 'eva', displayName: 'Eva Lindner' } }
const EVA2 = { id: 'C', name: 'Eva Lindner', assignedUser: { id: 'eva2', displayName: 'Eva Lindner' } }
const ANNA = { id: 'D', name: 'Anna Berger', assignedUser: { id: 'anna', displayName: 'Anna Berger' } }
let app, editor, tiptap
beforeEach(async () => {
    app = createApp({ setup() { editor = useTextEditor(); return () => null } })
    app.mount(document.createElement('div'))
    tiptap = createFakeTiptap()
    tiptap.extensionManager = { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness: { getStates: () => ({ size: 1 }) } } } }] }
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        setTimeout(onLoaded)
        return { save() {}, destroy() {} }
    } } }
    await editor.initEditor({ fileId: 1, container: document.createElement('div'), title: 'Besprechung', documentFormat: 'dialogue' })
})
afterEach(() => app.unmount())
const say = (person, text, startTime, endTime = startTime + 3, more = {}) => editor.insertFinalizedSegment({ speaker: person.id, text, startTime, endTime, ...more }, person)
const people = () => editor.getSections().map(({ name, userId }) => userId ?? name)
const mentions = () => {
    const found = []
    tiptap.state.doc.forEach((node) => { if (!/\(\d\d:/.test(node.textContent)) node.descendants((child) => { if (child.type.name === 'mention') found.push(`${child.attrs.label}=${child.attrs.id}`) }) })
    return found
}

describe('two people with the very same name, and names that are said', () => {
    beforeEach(() => {
        say(BEN, 'Eva, kannst du das Lager zählen? Anna, hast du die Liste?', 0)
        say(EVA2, 'Ja. Danke, Ben.', 6)
        say(EVA, 'Und ich mache die Zahlen. Anna, hilfst du mir?', 12)
        editor.showAvatars([BEN, EVA, EVA2, ANNA])
    })

    it('each has the own picture above, and nobody is meant by a name that two have', () => {
        expect(people()).toEqual(['ben', 'eva2', 'eva'])
        expect(mentions()).toEqual(['Anna=anna', 'Ben=ben', 'Anna=anna'])
    })

    it('none of that is an edit or a name given by hand', () => {
        expect(editor.isEdited()).toBe(false)
        expect(editor.listCorrections()).toEqual([])
    })

    it('if one of them was somebody else, the mentions stay, and the name of the other one is certain from then on', () => {
        editor.namePerson('user:eva2', { name: 'Clara Huber', userId: 'clara' }, null, true)
        expect(people()).toEqual(['ben', 'clara', 'eva'])
        expect(mentions()).toEqual(['Anna=anna', 'Ben=ben', 'Anna=anna'])
        expect(editor.getSections()[0].text).toBe('Eva, kannst du das Lager zählen? Anna, hast du die Liste?')
    })
})

describe('the better recognition, and names that are said', () => {
    /** As recognizerSwitch.js hands it over: words with their times, a window ends anywhere */
    const heard = (person, line, start) => {
        const words = line.split(' ').map((text, i) => ({ text, start: start + i * 0.4, end: start + i * 0.4 + 0.3 }))
        const { text, words: times, ...segment } = toSegment({ words, start, end: words.at(-1).end })
        say(person, text, segment.start, segment.end, { words: times })
    }

    it('a window that ends right behind a name does no harm', () => {
        heard(BEN, 'Guten Morgen. Anna,', 0)
        heard(BEN, 'kannst du die Tische bestellen? Danke,', 0.9)
        heard(BEN, 'Eva. Wir sind fertig.', 3.4)
        editor.showAvatars([BEN, EVA, ANNA])
        expect(mentions()).toEqual(['Anna=anna', 'Eva=eva'])
        expect(editor.getSections().map(({ text }) => text)).toEqual(['Guten Morgen. Anna, kannst du die Tische bestellen? Danke, Eva. Wir sind fertig.'])
        expect(editor.isEdited()).toBe(false)
    })

    it('nor one that ends in the middle of the sentence about somebody', () => {
        heard(BEN, 'Der Termin ist im April,', 0)
        heard(BEN, 'Mai, spätestens im Juni.', 1.9)
        editor.showAvatars([BEN, { id: 'E', name: 'Mai Berger', assignedUser: { id: 'mai', displayName: 'Mai Berger' } }])
        expect(mentions()).toEqual([])
    })
})
