import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { usePostNotes } from '../../src/composables/usePostNotes.js'
import { addNote, changeNote, removeNote } from '../../src/utils/notesDocument.js'

const decision = (text, at) => ({ kind: 'decision', text, person: '', at })
const START = decision('Start im März', 10)
const PRINTER = decision('Angebot für den Drucker', 100)
const SERVER = decision('Angebot für den Server', 120)

const READ_MS = 1000
const SEND_MS = 200
let editor // the document, others may change it at any time
let isOpen
let live
let session
let conversation
let scope
let posting
const pass = (ms) => vi.advanceTimersByTimeAsync(ms)
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms))
const messages = () => conversation.sendMessage.mock.calls.map(([text]) => text)

/** After the end of a transcript: the document is closed, and only opened again to read it */
beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sessionStorage.clear()
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Budgetrunde</h1>')
    ;[START, PRINTER, SERVER].forEach(note => addNote(editor, note))
    isOpen = true
    live = useLiveNotes({ inDocument: (change, ...args) => isOpen ? change(editor, ...args) : undefined })
    live.open(7)
    live.close()
    isOpen = false
    session = {
        state: ref('done'),
        notes: live,
        reread: vi.fn(async () => {
            await pause(READ_MS)
            isOpen = true
            live.look()
            isOpen = false
        }),
    }
    conversation = { listPeople: () => [], sendMessage: vi.fn(() => pause(SEND_MS)) }
    scope = effectScope()
    posting = scope.run(() => usePostNotes({ session, conversation }))
})
afterEach(() => {
    scope.stop()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

it('sends what was chosen as what it is by then', async () => {
    posting.post([START])
    changeNote(editor, START, { ...START, kind: 'point' })
    await pass(READ_MS + SEND_MS)
    expect(messages()).toEqual(['**Note:** Start im März'])
    expect(live.unsent.value).toEqual([PRINTER, SERVER])
})

it('sends every note that was chosen as a message of its own, one after the other', async () => {
    const done = vi.fn()
    posting.post([SERVER])
    await pass(READ_MS / 2)
    posting.post([START])
    posting.idle().then(done)
    await pass(READ_MS / 2 + SEND_MS)
    expect(messages()).toEqual(['**Decision:** Angebot für den Server', '**Decision:** Start im März'])
    expect(done).not.toHaveBeenCalled()
    await pass(SEND_MS)
    expect(done).toHaveBeenCalled()
    expect(live.unsent.value).toEqual([PRINTER])
    expect(session.reread).toHaveBeenCalledOnce()
    posting.post([PRINTER])
    await pass(5000)
    expect(session.reread).toHaveBeenCalledTimes(2) // others may have gone on
    expect(live.unsent.value).toEqual([])
})

it('sends the words that stand in the document by now', async () => {
    changeNote(editor, START, { ...START, text: 'Start im April' })
    posting.post([START])
    await pass(READ_MS / 2)
    posting.post([SERVER])
    await pass(5000)
    expect(messages()).toEqual(['**Decision:** Start im April', '**Decision:** Angebot für den Server'])
})

it('takes no similar note for one that somebody has deleted', async () => {
    removeNote(editor, PRINTER)
    posting.post([PRINTER])
    await pass(5000)
    expect(messages()).toEqual([])
    expect(live.unsent.value).toEqual([START, SERVER])
    expect(posting.hasPostFailed.value).toBe(false)
})

it('sends nothing twice, however often somebody presses', async () => {
    posting.post([START])
    posting.post([START])
    posting.post()
    posting.post([SERVER])
    posting.post()
    await pass(5000)
    expect(messages()).toEqual(['**Decision:** Start im März', '**Decisions**\n- Angebot für den Drucker\n- Angebot für den Server'])
})

it('tells what is on its way until it has arrived', async () => {
    const underWay = () => live.notes.value.map(note => posting.isUnderWay(note))
    expect(underWay()).toEqual([false, false, false])
    posting.post([START])
    expect(underWay()).toEqual([true, false, false])
    await pass(READ_MS + SEND_MS / 2)
    expect(live.chatState(live.notes.value[0])).toBe('sent') // so that nobody else sends it
    expect(underWay()).toEqual([true, false, false])
    await pass(SEND_MS)
    expect(underWay()).toEqual([false, false, false])
    posting.post()
    expect(underWay()).toEqual([false, true, true])
    await pass(READ_MS + SEND_MS / 2)
    expect(underWay()).toEqual([false, true, true])
    await pass(SEND_MS)
    expect(underWay()).toEqual([false, false, false])
})

it('stops after a failure, otherwise the next message would hide it', async () => {
    conversation.sendMessage.mockRejectedValueOnce(new Error('500'))
    posting.post([START])
    posting.post([SERVER])
    await pass(5000)
    expect(messages()).toHaveLength(1)
    expect(posting.hasPostFailed.value).toBe(true)
    expect(posting.isPosting.value).toBe(false)
    expect(live.unsent.value).toEqual([START, PRINTER, SERVER])
    posting.post([SERVER])
    expect(posting.hasPostFailed.value).toBe(false)
    await pass(5000)
    expect(live.unsent.value).toEqual([START, PRINTER])
})

it('begins nothing new once the user has gone', async () => {
    posting.post([START])
    posting.post([SERVER])
    await pass(READ_MS + SEND_MS / 2)
    scope.stop()
    await pass(5000)
    expect(messages()).toEqual(['**Decision:** Start im März'])
    expect(live.unsent.value).toEqual([PRINTER, SERVER])
})
