import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars?.[key] ?? all) }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { readNotes } from '../../src/utils/notesDocument.js'
import { appendSection } from '../../src/utils/transcriptDocument.js'
import { buildChatMessage } from '../../src/utils/chatSummary.js'
import { isPosted } from '../../src/utils/notes.js'

const person = (name, id = null) => ({ key: id ?? name, name, user: id && { id, displayName: name } })
let editor, live, people, answer
const suggest = async (...lines) => {
    live.refresh()
    await vi.advanceTimersByTimeAsync(0)
    answer(`### 1 Decisions\n-\n### 2 Tasks\n${lines.join('\n')}`)
    await vi.advanceTimersByTimeAsync(0)
}
const read = () => readNotes(editor).map(({ person, userId = null, text }) => [person, userId, text])

beforeEach(() => {
    vi.useFakeTimers()
    sessionStorage.clear()
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Sitzung</h1><p><em>Scribe - 15.12.2026, 10:02:00</em></p><hr>')
    appendSection(editor, { speaker: 'A', text: 'Wer schickt die Liste der Helfer? Und wer reserviert den Saal?', startTime: 10, endTime: 20 }, 'Renate Huber')
    appendSection(editor, { speaker: 'B', text: 'Ich schicke die Liste der Helfer. Den Saal reserviere ich auch.', startTime: 21, endTime: 30 }, 'Pablo Moser')
    people = [person('Renate Huber'), person('Pablo Moser', 'pablo')]
    live = useLiveNotes({ inDocument: (change, ...args) => change(editor, ...args), listNames: () => people.map(({ name }) => name), listPeople: () => people, runTask: () => new Promise((resolve) => { answer = resolve }) })
    live.hasAi.value = true
    live.open(7)
    live.setAi(true)
    live.tick()
})
afterEach(() => { live.dispose(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('the AI names somebody, and Scribe knows who that is', () => {
    it('the only one with this name', async () => {
        await suggest('Pablo Moser: Liste der Helfer schicken [00:00:21]')
        const [suggestion] = live.suggestions.value
        // Nobody else gets to know it before somebody has accepted it
        expect([suggestion.userId, live.accountFor(suggestion)]).toEqual([undefined, { userId: 'pablo', choices: [] }])
        await live.accept(suggestion)
        expect([read(), live.suggestions.value]).toEqual([[['Pablo Moser', 'pablo', 'Liste der Helfer schicken']], []])
    })
    it('somebody without an account stays a name', async () => {
        people = [person('Renate Huber'), person('Pablo Moser')]
        await suggest('Pablo Moser: Liste der Helfer schicken [00:00:21]')
        await live.accept(live.suggestions.value[0])
        expect(read()).toEqual([['Pablo Moser', null, 'Liste der Helfer schicken']])
    })
    it('two with the same name: people are asked, and their answer counts', async () => {
        people = [...people, person('Pablo Moser', 'pablo2')]
        live.tick()
        await suggest('Pablo Moser: Liste der Helfer schicken [00:00:21]', 'Pablo Moser: Saal reservieren [00:00:21]')
        const [first, second] = live.suggestions.value
        expect(live.accountFor(first).choices.map(({ userId }) => userId)).toEqual(['pablo', 'pablo2'])
        await live.chooseAccount(first, 'pablo2')
        expect(live.accountFor(first)).toEqual({ userId: 'pablo2', choices: [] })
        await live.accept(first)
        // Without an answer it is a name, and the question goes on standing there
        await live.accept(second)
        expect(read()).toEqual([['Pablo Moser', 'pablo2', 'Liste der Helfer schicken'], ['Pablo Moser', null, 'Saal reservieren']])
        const saal = live.notes.value[1]
        expect(live.accountFor(saal).choices).toHaveLength(2)
        await live.chooseAccount(saal, 'pablo')
        expect([read()[1], live.accountFor(live.notes.value[1]).choices]).toEqual([['Pablo Moser', 'pablo', 'Saal reservieren'], []])
    })
    it('"Only the name" is an answer as well', async () => {
        people = [...people, person('Pablo Moser', 'pablo2')]
        await live.add({ kind: 'task', text: 'Saal reservieren', person: 'Pablo Moser', at: 21 })
        await live.chooseAccount(live.notes.value[0], null)
        expect([live.accountFor(live.notes.value[0]), read()]).toEqual([{ userId: null, choices: [] }, [['Pablo Moser', null, 'Saal reservieren']]])
    })
})

describe('an entry that is changed', () => {
    beforeEach(() => live.add({ kind: 'task', text: 'Saal reservieren', person: 'Pablo Moser', at: 21 }))

    it('keeps the account with other words', async () => {
        const [note] = live.notes.value
        await live.change(note, { ...note, text: 'Saal buchen' })
        expect(read()).toEqual([['Pablo Moser', 'pablo', 'Saal buchen']])
    })
    it('another name never keeps the account of the one before', async () => {
        const [note] = live.notes.value
        await live.change(note, { ...note, person: 'Renate Huber' })
        expect(read()).toEqual([['Renate Huber', null, 'Saal reservieren']])
        await live.change(live.notes.value[0], { ...live.notes.value[0], person: 'Pablo Moser' })
        expect(read()).toEqual([['Pablo Moser', 'pablo', 'Saal reservieren']])
    })
    it('comes back with it', async () => {
        const [note] = live.notes.value
        await live.remove(note)
        await live.bringBack(note)
        expect(read()).toEqual([['Pablo Moser', 'pablo', 'Saal reservieren']])
    })
    it('the same words are the same entry, with and without an account', async () => {
        const { userId, ...plain } = live.notes.value[0]
        expect(userId).toBe('pablo')
        await live.remove(plain)
        expect(read()).toEqual([])
    })
})

describe('in the chat', () => {
    const task = { kind: 'task', text: 'Saal reservieren', person: 'Pablo Moser', at: 21, userId: 'pablo2' }
    it('it is for the account that stands there', () => {
        const userIdOf = vi.fn((name, known) => known)
        expect(buildChatMessage([task], { hasBot: true, userIdOf })).toBe('- [ ] @"pablo2" Saal reservieren')
        expect(userIdOf).toHaveBeenCalledWith('Pablo Moser', 'pablo2')
    })
    it('another account with the same name is another message', () => {
        const { userId, ...plain } = task
        expect([isPosted({ then: task }, task), isPosted({ then: task }, { ...task, userId: 'pablo' }), isPosted({ then: plain }, task), isPosted({ then: task }, plain)]).toEqual([true, false, true, true])
    })
})
