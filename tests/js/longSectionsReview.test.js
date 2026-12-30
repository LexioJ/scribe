import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useTextEditor } from '../../src/composables/useTextEditor.js'

/** Review of f3db7d5: long sections */
let app, editor, tiptap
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

const anna = { id: 'A', name: 'Person 1' }
const ben = { id: 'B', name: 'Person 2' }
const say = (person, text, startTime, endTime) => editor.insertFinalizedSegment({ speaker: person.id, text, startTime, endTime }, person)
const SENTENCE = 'Wir reden heute über den Garten und die Wege darin.'
const many = (count) => Array.from({ length: count }, () => SENTENCE).join(' ')
const read = () => editor.getSections().map(({ name, start, end, text }) => [name, start, end, text])

it('a short word before a long silence is no long talk: the sentence after it is not cut in the middle', () => {
    // It waits for what comes next, however long the pause, see groupSections()
    say(anna, 'Ja.', 0, 1)
    say(anna, 'Dann reden wir jetzt über', 240, 243)
    say(anna, 'den Garten und den Zaun.', 243, 246)
    expect(read()).toEqual([['Person 1', 0, 246, 'Ja. Dann reden wir jetzt über den Garten und den Zaun.']])
})

it('what this voice goes on to say stays with whoever got its section by hand, also when that has become long', () => {
    say(anna, many(4), 0, 15)
    const [section] = editor.getSections()
    // It was Ben, and he goes on without a pause
    editor.namePerson(section.key, { name: 'Ben', userId: null }, section)
    for (let i = 1; i < 12; i++) say(anna, many(4), i * 15, i * 15 + 15)
    expect(new Set(editor.getSections().map(({ name }) => name))).toEqual(new Set(['Ben']))
})

it('a voice that was only a mistake leaves no heading in the middle of a sentence', () => {
    say(anna, `${many(14)} Dafür brauchen wir`, 0, 70)
    say(ben, 'das ganze', 70, 71)
    say(anna, 'Budget von diesem Jahr.', 71, 95)
    editor.namePerson('name:Person 2', { name: 'Person 1', userId: null })
    expect(read()).toEqual([['Person 1', 0, 95, `${many(14)} Dafür brauchen wir das ganze Budget von diesem Jahr.`]])
})

it('a section whose end was given away does not go on with half a sentence below a heading of its own', () => {
    say(anna, `${many(20)} Das war es von mir. Jetzt kommt`, 0, 70)
    const [section] = editor.getSections()
    const { rest } = editor.getCuts(section).findLast(({ rest }) => rest.startsWith('Das war'))
    editor.namePerson(section.key, { name: 'Ben', userId: null }, { ...section, rest })
    say(anna, 'noch das Budget. Danach machen wir eine Pause.', 70, 76)
    expect(read().slice(2)).toEqual([['Person 1', 70, 76, 'noch das Budget. Danach machen wir eine Pause.']])
})

it('a slow dictation gets its paragraphs by their length, as in TranscriptWriter', async () => {
    await open('plain')
    for (let i = 0; i < 6; i++) say(anna, SENTENCE, i * 20, i * 20 + 18)
    expect(tiptap.getText().split('\n\n').slice(2).filter(Boolean)).toEqual([many(6)])
})

/** Second look, at fa51b94 */
it('a talk that ends with "Vielen Dank." does not take the next speaker with it, after a long silence and without voices told apart', () => {
    say(anna, many(4), 0, 15)
    const [section] = editor.getSections()
    editor.namePerson(section.key, { name: 'Ben', userId: null }, section)
    for (let i = 1; i < 5; i++) say(anna, many(4), i * 15, i * 15 + 15)
    // Just now the section has become long, so these two words stand alone
    say(anna, 'Vielen Dank.', 75, 76)
    // Nobody has clicked, so it is the same voice for Scribe
    say(anna, 'Dann komme ich jetzt zum Budget.', 131, 135)
    expect(read().at(-1)).toEqual(['Person 1', 131, 135, 'Dann komme ich jetzt zum Budget.'])
    expect(editor.getSections().filter(({ name }) => name === 'Ben').at(-1).end).toBe(76)
})

it('… nor does the silence belong to a section if nobody was named', () => {
    for (let i = 0; i < 5; i++) say(anna, many(4), i * 15, i * 15 + 15)
    say(anna, 'Vielen Dank.', 75, 76)
    say(anna, 'Dann komme ich jetzt zum Budget.', 131, 135)
    expect(read().at(-1)).toEqual(['Person 1', 131, 135, 'Dann komme ich jetzt zum Budget.'])
})

it('a name given by hand still stays if it is corrected everywhere, also in slow speech', () => {
    const slow = (from, to) => { for (let i = from; i < to; i++) say(anna, SENTENCE, i * 12, i * 12 + 12) }
    slow(0, 2)
    const [section] = editor.getSections()
    editor.namePerson(section.key, { name: 'Ben', userId: null }, section)
    slow(2, 10)
    editor.namePerson('name:Ben', { name: 'Berta', userId: null })
    slow(10, 12)
    expect(new Set(editor.getSections().map(({ name }) => name))).toEqual(new Set(['Berta']))
})

it('somebody else ends it, whether recognized or chosen, and so does whoever gets the section back', () => {
    say(anna, many(4), 0, 15)
    const [section] = editor.getSections()
    editor.namePerson(section.key, { name: 'Ben', userId: null }, section)
    for (let i = 1; i < 7; i++) say(anna, many(4), i * 15, i * 15 + 15)
    // Exactly at the border, without any pause
    say(ben, many(4), 105, 120)
    say(anna, many(4), 120, 135)
    expect(editor.getSections().slice(-2).map(({ name }) => name)).toEqual(['Person 2', 'Person 1'])
    const last = editor.getSections().at(-1)
    editor.namePerson(last.key, { name: 'Eva', userId: null }, last)
    const given = editor.getSections().at(-1)
    editor.namePerson(given.key, { name: 'Person 1', userId: null }, given)
    for (let i = 9; i < 16; i++) say(anna, many(4), i * 15, i * 15 + 15)
    expect(editor.getSections().map(({ name }) => name).filter((name, i, all) => name !== all[i - 1])).toEqual(['Ben', 'Person 2', 'Person 1'])
})
