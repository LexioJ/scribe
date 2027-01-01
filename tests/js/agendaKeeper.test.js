import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, values = {}) => text.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match) }))
const http = vi.hoisted(() => ({ get: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, params = {}) => path.replace(/\{(\w+)\}/g, (match, key) => params[key]) }))

import { createAgendaKeeper, createAgendaRules } from '../../src/talk/agendaKeeper.js'
import { createFakeTiptap } from './fakeTiptap.js'

/** As CallAgenda::show() tells it, at a second of the transcript */
function bot() {
    const items = []
    const self = {
        items,
        add(title) { items.push({ id: items.length + 1 + (self.shift ?? 0), title, start: null, end: null, isOver: false }) },
        begin(title, at) { for (const item of items) if (item.end === null) item.start = null; items.find(item => item.title === title).start = at },
        done(title, at) { items.find(item => item.title === title).end = at },
        at: (now) => items.map(({ id, title, planned, start, end, isOver }, i) => ({ id, number: i + 1, title, planned, startedAgo: start === null ? null : now - start, doneAgo: end === null || isOver ? null : now - end, isDone: end !== null, isOver })),
    }
    return self
}
let agenda
let rules
const brief = (list = rules.list()) => list.map(({ number, title, at, mark, isWithdrawn }) => `${number ?? '-'} ${title} ${at ?? '-'} ${mark ?? '-'}${isWithdrawn ? ' withdrawn' : ''}`)
const hear = (now) => { rules.hear(agenda.at(now), now); return brief() }

beforeEach(() => {
    agenda = bot()
    for (const title of ['Budget', 'Hiring', 'Party']) agenda.add(title)
    rules = createAgendaRules()
})

describe('the rules of the agenda', () => {
    it('one item after the other', () => {
        expect(hear(1)).toEqual(['1 Budget - -', '2 Hiring - -', '3 Party - -'])
        agenda.begin('Budget', 5)
        expect(hear(12)).toEqual(['1 Budget 5 now', '2 Hiring - -', '3 Party - -'])
        agenda.done('Budget', 600)
        agenda.begin('Hiring', 600)
        expect(hear(605)).toEqual(['1 Budget 5 -', '2 Hiring 600 now', '3 Party - -'])
        rules.end()
        expect(brief()).toEqual(['1 Budget 5 -', '2 Hiring 600 -', '3 Party - notReached'])
    })

    it('remembers when an item began that was left without finishing it, and keeps the first time', () => {
        agenda.begin('Budget', 5)
        hear(12)
        agenda.begin('Party', 300)
        expect(hear(310)).toEqual(['1 Budget 5 -', '2 Hiring - -', '3 Party 300 now'])
        agenda.begin('Budget', 700)
        expect(hear(705)).toEqual(['1 Budget 5 now', '2 Hiring - -', '3 Party 300 -'])
    })

    it('an item that began before the transcript has the time 0, one that was finished before has none', () => {
        agenda.begin('Budget', -900)
        agenda.done('Budget', -300)
        agenda.begin('Hiring', -300)
        expect(hear(4)).toEqual(['1 Budget - before', '2 Hiring 0 now', '3 Party - -'])
        expect(hear(400)[0]).toBe('1 Budget - before')
    })

    it('leaves out what was finished in another call', () => {
        Object.assign(agenda.items[0], { isOver: true, end: 0 })
        expect(hear(4)).toEqual(['2 Hiring - -', '3 Party - -'])
    })

    it('finished without having begun', () => {
        agenda.done('Hiring', 50)
        expect(hear(55)[1]).toBe('2 Hiring - done')
    })

    it('what is taken off has to be missing for a while', () => {
        agenda.begin('Budget', 5)
        hear(12)
        agenda.items.splice(0, 2)
        expect(hear(22)).toEqual(['1 Budget 5 now', '2 Hiring - -', '3 Party - -'])
        expect(hear(32)[0]).toBe('1 Budget 5 now')
        expect(hear(42)).toEqual(['1 Party - -', '- Budget 5 removed'])
    })

    it('… and a line that stands there already has to go, which writeAgenda() is told', () => {
        rules.hear(agenda.at(1), 1)
        for (const entry of rules.list()) entry.written = {}
        agenda.items.splice(1, 1)
        hear(11)
        hear(21)
        expect(hear(31)).toEqual(['1 Budget - -', '2 Party - -', '- Hiring - removed withdrawn'])
    })

    it('comes back if the bot has it again', () => {
        const before = agenda.items.splice(1, 1)
        hear(1); hear(11)
        agenda.items.splice(1, 0, ...before)
        expect(hear(21)).toEqual(['1 Budget - -', '2 Hiring - -', '3 Party - -'])
    })

    it('the end of the call: the bot forgets the present item and tidies up', () => {
        agenda.begin('Budget', 5); agenda.done('Budget', 100); agenda.begin('Hiring', 100)
        hear(110)
        agenda.items.shift()
        agenda.items[0].start = null
        hear(120)
        rules.end()
        expect(brief()).toEqual(['1 Budget 5 -', '2 Hiring 100 -', '3 Party - notReached'])
    })

    it('after "agenda reset" nothing is present, and the times stay', () => {
        agenda.begin('Budget', 5)
        hear(12)
        agenda.items[0].start = null
        expect(hear(22)[0]).toBe('1 Budget 5 now')
        expect(hear(42)[0]).toBe('1 Budget 5 -')
    })

    it('everything done, and the last one is not present any more', () => {
        for (const [i, title] of ['Budget', 'Hiring', 'Party'].entries()) { agenda.begin(title, i * 100); hear(i * 100 + 5); agenda.done(title, i * 100 + 99) }
        expect(hear(400)).toEqual(['1 Budget 0 -', '2 Hiring 100 -', '3 Party 200 -'])
    })

    it('goes on after a reload', () => {
        agenda.begin('Budget', 5)
        hear(12)
        rules = createAgendaRules(rules.list().map(({ id, at, isPresent }) => ({ id, at, isPresent, title: null })))
        agenda.begin('Party', 300)
        expect(hear(310)).toEqual(['1 Budget 5 -', '2 Hiring - -', '3 Party 300 now'])
    })
})

describe('how long an item took', () => {
    beforeEach(() => { agenda.items.forEach((item, i) => { item.planned = [10, 15, 5][i] }) })
    const marks = (now) => { rules.hear(agenda.at(now), now); return rules.list().map(({ mark }) => mark) }
    const reload = () => { rules = createAgendaRules(JSON.parse(JSON.stringify(rules.list().map(({ title, number, mark, ...kept }) => kept)))) }

    it('is known if it was talked about once, from beginning to end', () => {
        agenda.begin('Budget', 5)
        expect(marks(12)).toEqual(['now', null, null])
        agenda.done('Budget', 760); agenda.begin('Hiring', 760)
        expect(marks(765)).toEqual(['took:12', 'now', null])
        reload()
        expect(marks(900)).toEqual(['took:12', 'now', null])
        rules.end()
        expect(rules.list().map(({ mark }) => mark)).toEqual(['took:12', null, 'notReached'])
    })

    it('is not known if people have gone on without finishing, or have come back', () => {
        agenda.begin('Budget', 5); marks(12)
        agenda.begin('Party', 300)
        expect(marks(305)).toEqual([null, null, 'now'])
        agenda.begin('Budget', 700)
        expect(marks(705)).toEqual(['again', null, null])
        reload()
        expect(marks(715)).toEqual(['again', null, null])
        agenda.done('Budget', 800)
        expect(marks(805)).toEqual([null, null, null])
    })

    it('… or have opened it again: the bot keeps the old start', () => {
        agenda.begin('Budget', 5); marks(12)
        agenda.done('Budget', 300); marks(305)
        agenda.items[0].end = null
        expect(marks(900)[0]).toBe('again')
        agenda.done('Budget', 1000)
        expect(marks(1005)[0]).toBeNull()
    })

    it('begins before the transcript', () => {
        agenda.begin('Budget', -200)
        expect(marks(4)[0]).toBe('early:3')
        reload()
        expect(marks(400)[0]).toBe('early:3')
        agenda.done('Budget', 400)
        expect(marks(405)[0]).toBe('took:10')
    })

    it('is not disturbed by late answers and a moment before the transcript', () => {
        agenda.begin('Budget', -10)
        expect(marks(2)[0]).toBe('now')
        rules.hear(agenda.at(108), 100) // eight seconds on their way
        expect(rules.list()[0].mark).toBe('now')
    })

    it('without planned minutes everything is as before', () => {
        for (const item of agenda.items) delete item.planned
        agenda.begin('Budget', -200)
        expect(marks(4)).toEqual(['now', null, null])
        agenda.done('Budget', 300); agenda.begin('Hiring', 300)
        expect(marks(305)).toEqual([null, 'now', null])
        agenda.begin('Party', 400); marks(405); agenda.begin('Hiring', 700)
        expect(marks(705)).toEqual([null, 'now', null])
    })
})

describe('keeping the document up to date', () => {
    let editor
    let now
    let answer
    let isActive
    let stored
    let keeper
    const HEADER = '<h1>Runde</h1><p><em>Scribe - 25.12.2026, 10:02:00</em></p><hr>'
    const create = () => createAgendaKeeper({ token: 'abc', fileId: 7, inDocument: change => change(editor), elapsed: () => now, isActive: () => isActive })
    const pass = async (seconds, isUntouched = () => false) => { for (let i = 0; i < seconds; i++) { keeper.tick(isUntouched); await new Promise(resolve => setTimeout(resolve)); now++ } }
    const text = () => editor.getText().split('\n\n').slice(3).join('|')
    beforeEach(() => {
        editor = createFakeTiptap()
        editor.commands.setContent(HEADER)
        now = 0
        isActive = true
        answer = () => ({ isActive: true, items: agenda.at(now) })
        http.get = vi.fn(async () => ({ data: answer() }))
        stored = new Map()
        vi.stubGlobal('localStorage', { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k) })
        keeper = create()
    })

    it('begins at once and asks every two seconds', async () => {
        agenda.begin('Budget', 0)
        await pass(1)
        expect(text()).toContain('1. Budget (00:00:00) – now')
        await pass(30)
        expect(http.get).toHaveBeenCalledTimes(16)
        expect(http.get.mock.calls[0][0]).toBe('/apps/scribe/api/talk/abc/agenda')
        expect(editor.transactions).toHaveLength(1)
    })

    it.each([
        ['without the bot', () => ({ isActive: false, items: [] })], ['with an older server', () => { throw new Error('404') }],
        ['with an empty agenda', () => ({ isActive: true, items: [] })], ['with a strange answer', () => ({ isActive: true })],
    ])('%s, nothing in the document is touched', async (name, is) => {
        answer = is
        const { doc } = editor.state
        await pass(200)
        keeper.finish(() => false)
        expect(editor.state.doc).toBe(doc)
        expect(editor.transactions).toHaveLength(0)
        expect(stored.size).toBe(0)
    })

    it('one question at a time: a slow answer lets nothing pile up, also after a click, and a server that fails is asked less often', async () => {
        let answerNow
        http.get = vi.fn(() => new Promise((resolve, reject) => { answerNow = { resolve, reject } }))
        await pass(20)
        keeper.goOn()
        await pass(10)
        expect(http.get).toHaveBeenCalledTimes(1)
        expect(http.get.mock.calls[0][1]).toEqual({ timeout: 5000 })
        answerNow.reject(new Error('503'))
        http.get = vi.fn(async () => { throw new Error('503') })
        now += 30 // the click is over
        await pass(60)
        expect(http.get.mock.calls.length).toBeLessThanOrEqual(7)
    })

    it('asks once a minute without the bot, and finds it if somebody switches it on', async () => {
        answer = () => ({ isActive: false, items: [] })
        await pass(60)
        expect(http.get).toHaveBeenCalledTimes(1)
        answer = () => ({ isActive: true, items: agenda.at(now) })
        await pass(1)
        expect(text()).toContain('1. Budget')
    })

    describe('the topics', () => {
        let topics
        const take = topic => { topics.push(`${topic.title} ${Math.round(topic.at)}`); return true }
        const begin = () => { topics = []; keeper = createAgendaKeeper({ token: 'abc', fileId: 7, inDocument: change => change(editor), elapsed: () => now, isActive: () => isActive, beginTopic: take }) }
        beforeEach(begin)

        it('one for each start, in their order, with the title as people have corrected it', async () => {
            agenda.begin('Budget', 0)
            await pass(9)
            editor.type('Hiring', 'New people')
            agenda.done('Budget', 10); agenda.begin('Hiring', 10)
            await pass(8)
            agenda.begin('Budget', 60); agenda.items[0].end = null
            now = 62
            await pass(8)
            expect(topics).toEqual(['Budget 0', 'New people 10', 'Budget 60'])
        })

        it('a wrong click right after the beginning, and back: the right one begins once more', async () => {
            agenda.begin('Budget', 0)
            await pass(5)
            agenda.begin('Hiring', 5)
            await pass(5)
            agenda.begin('Budget', 11)
            now = 11
            await pass(8)
            expect(topics).toEqual(['Budget 0', 'Hiring 5', 'Budget 11'])
        })

        it('after a reload only what is new, and no title stays in the browser', async () => {
            agenda.begin('Budget', 0)
            await pass(9)
            const before = topics
            begin()
            agenda.begin('Party', 11)
            now = 12
            await pass(8)
            expect([before, topics]).toEqual([['Budget 0'], ['Party 11']])
            expect([...stored.values()].join()).not.toMatch(/Budget|Party/)
        })

        it('is told again as long as it could not be written', async () => {
            let isReady = false
            keeper = createAgendaKeeper({ token: 'abc', fileId: 7, inDocument: change => change(editor), elapsed: () => now, isActive: () => isActive, beginTopic: topic => isReady && take(topic) })
            agenda.begin('Budget', 0)
            await pass(5)
            isReady = true
            await pass(3)
            expect(topics).toEqual(['Budget 0'])
        })

        it('the click in Scribe is its beginning, and is forgotten if the bot does not go on', async () => {
            agenda.begin('Budget', 0)
            await pass(20)
            keeper.goOn()
            agenda.done('Budget', 22); agenda.begin('Hiring', 22)
            now = 22
            await pass(2)
            expect(topics).toEqual(['Budget 0', 'Hiring 20'])
            now = 50
            keeper.goOn()()
            agenda.begin('Party', 53)
            now = 53
            await pass(5)
            expect(topics.at(-1)).toBe('Party 53')
        })

        it('the bot forgets everything at the end: no topic comes and none goes', async () => {
            agenda.begin('Budget', 0)
            await pass(5)
            agenda.items.length = 0
            await pass(3)
            keeper.finish(() => false)
            expect(topics).toEqual(['Budget 0'])
        })
    })

    it('an outage changes nothing', async () => {
        await pass(1)
        const before = text()
        answer = () => { throw new Error('503') }
        await pass(40)
        answer = () => ({ isActive: false, items: [] }) // the bot fails
        await pass(40)
        expect(text()).toBe(before)
    })

    it('waits while Text takes no changes', async () => {
        editor.isEditable = false
        await pass(5)
        expect(text()).toBe('')
        editor.isEditable = true
        await pass(1)
        expect(text()).toContain('1. Budget')
    })

    it('does not believe the bot any more once the call is over', async () => {
        agenda.begin('Budget', 0)
        await pass(1)
        isActive = false
        agenda.items.length = 0
        await pass(40)
        keeper.finish(() => false)
        expect(text()).toContain('1. Budget (00:00:00)2. Hiring – not reached3. Party – not reached')
    })

    it('an answer that comes after the end changes nothing', async () => {
        await pass(1)
        let late
        http.get = () => new Promise(resolve => { late = () => resolve({ data: { isActive: true, items: agenda.at(now) } }) })
        await pass(10)
        keeper.finish(() => false)
        const before = text()
        agenda.begin('Party', now)
        late()
        await new Promise(resolve => setTimeout(resolve))
        await pass(3)
        expect(text()).toBe(before)
    })

    it('knows whether anything but the agenda stands there', async () => {
        const untouched = editor.getHTML()
        const isUntouched = () => editor.getHTML() === untouched
        expect(keeper.isAlone()).toBe(false)
        await pass(3, isUntouched)
        expect(keeper.isAlone()).toBe(true)
        agenda.begin('Hiring', 5)
        await pass(20, isUntouched)
        expect(text()).toContain('now')
        expect(keeper.isAlone()).toBe(true)
        editor.type('Hiring', 'People')
        expect(keeper.isAlone()).toBe(false)
        agenda.begin('Party', 25)
        await pass(20, isUntouched)
        expect(keeper.isAlone()).toBe(false)
    })

    it('goes on after a reload with what it has written, also in another language, and does not bring back what was deleted', async () => {
        agenda.begin('Budget', 0)
        await pass(1)
        const before = [...stored]
        keeper = create()
        agenda.begin('Hiring', now)
        await pass(1)
        expect(text()).toBe('Agenda|1. Budget (00:00:00)2. Hiring (00:00:01) – now3. Party|Transcript|')
        expect(before).toHaveLength(1)
    })

    describe('what stays in the browser', () => {
        const kept = () => [...stored.values()].join()
        /** The page is loaded anew, or somebody goes on after the end */
        const comeBack = () => { shownBefore = text(); keeper = create() }
        let shownBefore
        beforeEach(async () => {
            agenda.items[1].title = 'Kündigung Huber'
            agenda.begin('Budget', 0)
            await pass(1)
        })

        it('are no titles, neither during the call nor after it, nor after a crash', async () => {
            editor.type('Party', 'Abschied von Frau Moser')
            agenda.begin('Party', now)
            await pass(12)
            expect(stored.size).toBe(1)
            expect(kept()).not.toMatch(/Budget|Huber|Moser|Party/)
            keeper.finish(() => false)
            expect(text()).toContain('Kündigung Huber – not reached')
            expect(kept()).not.toMatch(/Budget|Huber|Moser|Party/)
        })

        it('is enough to go on: corrected titles stay, deleted lines do not come back, and nothing stands there twice', async () => {
            editor.type('Kündigung Huber', 'Personal')
            const { tr, doc } = editor.state
            doc.forEach((list, at) => list.type.name === 'bulletList' && list.forEach((item, offset) => { if (item.plainText.includes('Party')) tr.delete(at + 1 + offset, at + 1 + offset + item.nodeSize) }))
            editor.view.dispatch(tr)
            agenda.add('Lunch')
            await pass(10)
            comeBack()
            await pass(12)
            expect(text()).toBe(shownBefore)
            agenda.begin('Kündigung Huber', now)
            agenda.add('Coffee')
            await pass(12)
            expect(text()).toMatch(/^Agenda\|1\. Budget \(00:00:00\)2\. Personal \([\d:]+\) – now4\. Lunch5\. Coffee\|Transcript\|$/)
        })

        it('goes on after the end as well', async () => {
            keeper.finish(() => false)
            comeBack()
            agenda.begin('Party', now)
            await pass(12)
            expect(text()).toMatch(/^Agenda\|1\. Budget \(00:00:00\)2\. Kündigung Huber3\. Party \([\d:]+\) – now\|Transcript\|$/)
        })

        it('ends in order if the bot does not answer any more after a reload', async () => {
            http.get = async () => { throw new Error('503') }
            comeBack()
            await pass(3)
            keeper.finish(() => false)
            expect(text()).toBe('Agenda|1. Budget (00:00:00)2. Kündigung Huber – not reached3. Party – not reached|Transcript|')
        })

        it('a remark behind the time stays there once, with a single time, and "now" goes', async () => {
            editor.type(' – now', ' – now, Ben kommt später')
            comeBack()
            await pass(12)
            expect(text()).toBe(shownBefore)
            agenda.begin('Party', now)
            await pass(12)
            keeper.finish(() => false)
            expect(text()).toMatch(/^Agenda\|1\. Budget \(00:00:00\), Ben kommt später2\. Kündigung Huber – not reached3\. Party \([\d:]+\)\|Transcript\|$/)
        })

        it('… also if the page has another language now', async () => {
            editor.type(' – now', ' – jetzt, Ben kommt später')
            comeBack()
            agenda.begin('Party', now)
            await pass(12)
            expect(text()).toMatch(/^Agenda\|1\. Budget \(00:00:00\), Ben kommt später2/)
        })

        it('a time or "now" that somebody has taken away does not come back', async () => {
            editor.type(' (00:00:00) – now', '')
            comeBack()
            await pass(12)
            expect(text()).toBe('Agenda|1. Budget2. Kündigung Huber3. Party|Transcript|')
        })

        it('words written into an item stay if the bot has taken it off meanwhile', async () => {
            editor.type('Party', 'Party: Anna bringt Kuchen')
            comeBack()
            agenda.items.pop()
            await pass(35)
            expect(text()).toContain('Party: Anna bringt Kuchen – removed')
            expect(text()).not.toContain('3. Party')
        })

        it('a remark on something that was taken off stays as it is', async () => {
            agenda.items.shift()
            await pass(25)
            editor.type(' – removed', ' – removed, next time')
            comeBack()
            await pass(25)
            keeper.finish(() => false)
            expect(text()).toContain('Budget (00:00:00) – removed, next time')
            expect(text().match(/Budget/g)).toHaveLength(1)
        })

        it('takes over what the bot has changed meanwhile, but not over a correction', async () => {
            editor.type('Party', 'Fest')
            comeBack()
            agenda.items.shift()
            await pass(25)
            expect(text()).toBe('Agenda|1. Kündigung Huber2. FestBudget (00:00:00) – removed|Transcript|')
        })
    })

    it('a range of times in a title never reaches the document, whatever an older server lets through', async () => {
        agenda.items[0].title = 'Budget (00:10:00 \u00a0- 00:20:00), Anna'
        agenda.items[1].title = '(00:10:00(00:10:00 - 00:20:00) - 00:20:00)'
        await pass(1)
        expect(text().replace(/\s+/g, ' ')).not.toMatch(/\d\d:\d\d:\d\d - /)
        expect(text()).toContain('1. Budget , Anna')
        expect(text()).toContain('2. …')
    })

    it('the planned minutes, from the beginning to the end', async () => {
        agenda.items.forEach((item, i) => { item.planned = [10, 15, 5][i] })
        agenda.begin('Budget', 0)
        await pass(1)
        expect(text()).toContain('Agenda|1. Budget (10 min) (00:00:00) – now2. Hiring (15 min)3. Party (5 min)')
        now = 700
        agenda.done('Budget', 700); agenda.begin('Hiring', 700); agenda.items[1].planned = 20
        await pass(12)
        keeper = create()
        await pass(12)
        keeper.finish(() => false)
        expect(text()).toContain('Agenda|1. Budget (10 min) (00:00:00) – took 11 min2. Hiring (20 min) (00:11:40)3. Party (5 min) – not reached')
    })

    it('another browser goes on after an item was talked about twice: nobody knows how long it took', async () => {
        agenda.items.forEach((item) => { item.planned = 10 })
        agenda.begin('Budget', 0)
        await pass(1)
        agenda.begin('Hiring', 100); now = 100
        await pass(11)
        agenda.begin('Budget', 400); now = 400
        await pass(11)
        agenda.done('Budget', 640); agenda.begin('Hiring', 640); now = 650
        stored.clear()
        keeper = create()
        await pass(12)
        expect(text()).toContain('1. Budget (10 min) (00:00:00)2. Hiring')
        expect(text()).not.toContain('took')
    })

    it('another transcript begins anew', async () => {
        await pass(1)
        editor.commands.setContent(HEADER)
        keeper = createAgendaKeeper({ token: 'abc', fileId: 8, inDocument: change => change(editor), elapsed: () => now, isActive: () => true })
        await pass(1)
        expect(text()).toContain('1. Budget')
    })
})
