import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/axios', () => ({ default: {} }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { heldText, holdNotes, inOrder } from '../../src/utils/fewNotes.js'
import { appendSection } from '../../src/utils/transcriptDocument.js'

const note = (id, minute, text = 'Die Waschmaschine läuft wieder', more = {}) => ({ id, kind: 'point', text, person: '', at: minute * 60, ...more })
const shown = (list) => list.filter(({ isHeld }) => !isHeld).map(({ id }) => id).join(' ')
/** Three notes at the beginning, so that the rule counts */
const START = [note('x', 0), note('y', 1), note('z', 2)]

describe('which notes are held back', () => {
    it('holds back nothing in a short talk', () => {
        expect(shown(holdNotes([], START))).toBe('x y z')
    })

    it('shows one in five minutes, and first the one that says more', () => {
        const now = [...START, note('a', 10), note('b', 11, 'Der Schaden sind 2.800 Euro seit 3. Februar'), note('c', 12, 'Der Schlauch kostet 9 Euro'), note('d', 16, 'Der Lift geht wieder')]
        expect(shown(holdNotes(START, now))).toBe('x y z b d')
    })

    it('never holds back a decision, a task or a question', () => {
        const others = ['decision', 'task', 'question'].flatMap(kind => [10, 10, 11, 12].map((minute, i) => note(`${kind}${i}`, minute, `Punkt ${i}`, { kind })))
        expect(holdNotes(START, [...START, ...others]).some(({ isHeld }) => isHeld)).toBe(false)
    })

    it('holds back what a decision or a task nearby says already', () => {
        const decision = note('d', 10, 'Der Zaun wird selbst gebaut und 2 Meter hoch', { kind: 'decision' })
        const now = [decision, note('a', 10, 'Zaun selbst gebaut'), note('b', 10, 'Im März ist der Boden zu nass')]
        expect(shown(holdNotes([], now))).toBe('d b')
        expect(shown(holdNotes([], [note('b', 10), note('a', 10, 'Zaun selbst gebaut')], [[decision]]))).toBe('b')
    })

    it('decides once: whatever stands there stays, and what waits goes on waiting', () => {
        const first = holdNotes(START, [...START, note('a', 10), note('b', 11)])
        expect(shown(first)).toBe('x y z a')
        // The AI has other words for both now, and something weightier
        const next = holdNotes(first, [...START, note('a', 10), note('b', 11, 'Es sind 300 Euro bis 3. März'), note('c', 12, 'Es sind 400 Euro bis 4. März')])
        expect(shown(next)).toBe('x y z a')
        expect(holdNotes(next, next)).toEqual(next)
    })

    it('puts nothing in the place of what somebody has accepted or dismissed', () => {
        const gone = [...START, note('a', 10)].map(one => [one])
        expect(shown(holdNotes([], [note('b', 11, 'Es sind 300 Euro')], gone))).toBe('')
        expect(shown(holdNotes([], [note('b', 16)], gone))).toBe('b')
    })

    it('leaves in front what stood there as a decision or a task, if the AI calls it a note now', () => {
        const fence = note('d', 10, 'Das Geld für den Zaun kommt aus dem laufenden Budget', { kind: 'decision' })
        const before = holdNotes(START, [...START, note('a', 11, 'Es sind 300 Euro bis 3. März'), fence])
        const again = [...START, note('a', 11, 'Es sind 300 Euro bis 3. März'), note('n', 10, 'Geld für den Zaun aus dem laufenden Budget'), note('o', 12)]
        expect(shown(holdNotes(before, again))).toBe('x y z a n')
        // The decision still stands there, so its repetition may wait
        expect(shown(holdNotes(before, [...again, fence]))).toBe('x y z a d')
        // What waited itself goes on waiting
        const waited = [...START, note('a', 11), note('w', 12, 'Die Garage ist seit Jahren voll', { isHeld: true })]
        expect(shown(holdNotes(waited, [...START, note('a', 11), note('v', 12, 'Die Garage ist seit Jahren voll')]))).toBe('x y z a')
    })

    it('puts them behind the others', () => {
        expect(inOrder([note('a', 1, 'x', { isHeld: true }), note('b', 9), note('c', 3)]).map(({ id }) => id)).toEqual(['c', 'b', 'a'])
        expect([heldText(12), heldText(1)]).toEqual(['12 more notes from the AI', 'One more note from the AI'])
    })
})

describe('in the overview', () => {
    let editor, live, answer
    const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } }
    const create = () => { const own = useLiveNotes({ inDocument: (change, ...args) => change(editor, ...args), runTask: () => new Promise((resolve) => { answer = resolve }) }); own.hasAi.value = true; own.open(7); return own }
    const say = (minute, text) => appendSection(editor, { text, startTime: minute * 60, endTime: minute * 60 + 50 }, `P${minute}`)
    const clock = minute => `[00:${String(minute).padStart(2, '0')}:00]`
    const reply = async (points, decisions = []) => { live.refresh(); answer(`### 1 Decisions\n${decisions.join('\n')}\n### 2 Tasks\n-\n### 3 Key points\n${points.join('\n')}`); await new Promise(resolve => setTimeout(resolve)) }
    const texts = () => live.suggestions.value.map(({ text }) => text)
    const FACTS = ['Der Hund heißt Rocco', 'Die Garage ist voll', 'Das Konto hat 41.300 Euro', 'Im Keller stehen Aquarien', 'Die Paten zahlen 15 Euro', 'Der Bus kommt später']
    beforeEach(async () => {
        vi.stubGlobal('localStorage', storage())
        vi.stubGlobal('sessionStorage', storage())
        editor = createFakeTiptap()
        editor.commands.setContent('<h1>Budgetrunde</h1><hr>')
        FACTS.forEach((text, i) => say(i, `${text}.`))
        live = create()
        await reply(FACTS.map((text, i) => `${text} ${clock(i)}`))
    })
    afterEach(() => { live.dispose(); vi.unstubAllGlobals() })

    it('says how many wait, and shows them when somebody wants to see them', () => {
        expect(texts()).toEqual(expect.arrayContaining(['Das Konto hat 41.300 Euro', 'Die Paten zahlen 15 Euro']))
        expect(live.suggestions.value).toHaveLength(3)
        expect(live.heldCount.value).toBe(3)
        expect(live.showHeld()).toHaveLength(3)
        expect(live.suggestions.value).toHaveLength(6)
        expect(live.heldCount.value).toBe(0)
    })

    it('knows after a reload which ones wait', () => {
        const before = texts()
        live.dispose()
        live = create()
        expect(texts()).toEqual(before)
        expect(live.heldCount.value).toBe(3)
    })

    it('leaves what stands there when the next answer comes, and what was dismissed does not come back', async () => {
        const [first, ...others] = live.suggestions.value
        await live.dismiss(first)
        await reply(FACTS.map((text, i) => `${text} ${clock(i)}`))
        expect(texts()).toEqual(others.map(({ text }) => text))
        expect(live.heldCount.value).toBe(3)
    })

    it('accepts one that was held back like any other', async () => {
        const [id] = live.showHeld()
        await live.accept(live.suggestions.value.find(other => other.id === id))
        expect(live.notes.value).toHaveLength(1)
        expect(live.suggestions.value).toHaveLength(5)
        expect(live.heldCount.value).toBe(0)
    })

    it('shows it if the AI has chosen it for the whole text', async () => {
        const wanted = FACTS.find((text, i) => i > 0 && !texts().includes(text))
        live.close()
        const { count } = await live.addFound({ answers: [`### 1 Decisions\n-\n### 2 Tasks\n-\n### 3 Key points\n${wanted} ${clock(FACTS.indexOf(wanted))}\n### 4 Open questions\n-`] })
        expect(count).toBe(1)
        expect(texts()).toContain(wanted)
        expect(live.heldCount.value).toBe(2)
    })
})
