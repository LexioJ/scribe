import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), error: vi.fn(), debug: vi.fn() }))
import { isOlderState } from '../../src/utils/olderState.js'
import { storeDocument } from '../../src/utils/storeDocument.js'

const T = 1_798_754_640
const page = { text: 'Runde\n\nAufgaben\n\nLukas: Zelt eins zwei drei besorgen', before: 'Runde\n\nAufgaben\n\nLukas: Zelt besorgen', savedAt: T }

describe('the file has only an older state of what stands here', () => {
    it.each([
        ['some words are missing', '# Runde\n\n#### Aufgaben\n\n- [ ] Lukas: Zelt eins besorgen', T, true],
        ['the last one was just being typed', '# Runde\n\n#### Aufgaben\n\n- [ ] Lukas: Zelt eins zw besorgen', T + 1, true],
        ['it has a word nobody has written here', '# Runde\n\n#### Aufgaben\n\n- [ ] Lukas: Zelt eins besorgen und Tee', T, false],
        ['a word stands there more often', '# Runde\n\n#### Aufgaben\n\n- [ ] Lukas: Zelt Zelt besorgen', T, false],
        ['it was written later: somebody has brought back an old version', '# Runde\n\n#### Aufgaben\n\n- [ ] Lukas: Zelt besorgen', T + 60, false],
        ['… or before, and Text does not know it', '# Runde', T - 3, false],
        ['it is empty', '\n', T, false],
        ['nobody may look', null, T, false],
        ['the server says no time, as before an update', '# Runde', undefined, false],
    ])('%s', (_, content, mtime, expected) => expect(isOlderState({ content, mtime }, page)).toBe(expected))

    it('nor if Text does not tell when it has stored it', () => expect(isOlderState({ content: '# Runde', mtime: T }, { ...page, savedAt: undefined })).toBe(false))
    it('what was removed here since it was stored last may stand in the file', () => expect(isOlderState({ content: '# Runde\n\nTee', mtime: T }, { text: 'Runde', before: 'Runde Tee', savedAt: T })).toBe(true))
})

describe('storing', () => {
    let file // { content, mtime }
    let refuses // Text does not take it, because the file is another one than it knows
    let others // how many have the document open
    let calls
    let editor
    const awareness = { getStates: () => ({ size: others }) }
    const tiptap = { state: { doc: {} }, extensionManager: { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness } } }] } }
    const files = { look: async () => { calls.push('look'); return { path: 'x.md', etag: 'a', ...file } } }
    const store = (more) => storeDocument({ editor, files, getFile: () => ({ fileId: 7 }), getBefore: () => page.before, ...more })
    const write = () => { file = { content: '# Runde\n\n#### Aufgaben\n\n- [ ] Lukas: Zelt eins zwei drei besorgen', mtime: T } }
    const start = (promise) => { let result; promise.then((value) => { result = value }); return async (ms) => { await vi.advanceTimersByTimeAsync(ms); return result } }
    const run = promise => start(promise)(40_000)

    beforeEach(() => {
        vi.useFakeTimers()
        vi.spyOn(Math, 'random').mockReturnValue(0.5)
        calls = []
        others = 1
        refuses = true
        file = { content: '# Runde\n\n#### Aufgaben\n\n- [ ] Lukas: Zelt ei besorgen', mtime: T }
        editor = {
            collisions: { value: 0 },
            inDocument: work => work(tiptap),
            getWords: () => page.text,
            savedAt: () => T,
            save: async ({ isGentle } = {}) => { calls.push(isGentle ? 'gentle' : 'save'); if (refuses) editor.collisions.value++; else write() },
            forceSave: async () => { calls.push('force'); write(); refuses = false },
        }
    })
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

    it('two saves have crossed: the page puts the file right', async () => {
        expect(await run(store())).toMatchObject({ isThere: true, found: { path: 'x.md' } })
        expect(calls).toEqual(['save', 'look', 'look', 'save', 'look', 'force', 'look'])
    })

    it('… unless the page of somebody else has done it meanwhile', async () => {
        const result = start(store())
        await result(100)
        write()
        expect(await result(40_000)).toMatchObject({ isThere: true })
        expect(calls).toEqual(['save', 'look', 'look'])
    })

    it('somebody else has written the file: nothing is replaced, and that is said', async () => {
        file.content += '\n\nVon wem anderen'
        expect(await run(store())).toEqual({ isThere: false, isCollision: true })
        expect(calls).not.toContain('force')
    })

    it('… also if that has happened only while the page waited', async () => {
        const result = start(store({ pauses: [0] }))
        await result(100)
        file = { content: '# Etwas anderes', mtime: T + 1 }
        expect(await result(40_000)).toEqual({ isThere: false, isCollision: true })
        expect(calls).not.toContain('force')
    })

    it('no connection is no collision', async () => {
        editor.save = async () => { throw new Error('offline') }
        expect(await run(store())).toEqual({ isThere: false, isCollision: false })
    })

    it('alone, everything is stored at once', async () => {
        refuses = false
        expect(await run(store({ isCalm: true }))).toMatchObject({ isThere: true })
        expect(calls).toEqual(['save', 'look'])
    })

    it('with others it goes by the rules of Text, and looks before it tries again', async () => {
        others = 2
        let isTooEarly = true
        editor.save = async ({ isGentle } = {}) => { calls.push(isGentle ? 'gentle' : 'save'); if (!isTooEarly) write() }
        const result = start(store({ isCalm: true }))
        await result(5000)
        expect(calls).toEqual(['gentle', 'look'])
        isTooEarly = false
        expect(await result(40_000)).toMatchObject({ isThere: true })
        expect(calls).toEqual(['gentle', 'look', 'look', 'gentle', 'look'])
    })

    it('… and if somebody waits for it, not', async () => {
        others = 2
        refuses = false
        await run(store())
        expect(calls).toEqual(['save', 'look'])
    })
})
