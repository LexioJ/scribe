import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, effectScope, h, nextTick, provide, reactive, shallowRef } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn(), showSuccess: vi.fn(), showUndo: vi.fn() }))
vi.mock('@nextcloud/vue', async () => { const { h } = await import('vue'); return { NcLoadingIcon: () => h('i', { class: 'loading' }) } })
const axios = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))

import { showError, showInfo } from '@nextcloud/dialogs'
import AgendaLine from '../../src/components/AgendaLine.vue'
import { isSameItem, useAgendaDone } from '../../src/composables/useAgendaDone.js'

/** The Agenda Bot as far as it matters here: completeItem(), setCurrentAgendaItem(), reopenAgendaItem() */
function createBot(titles) {
    let now = 0
    const items = titles.map((title, i) => ({ id: i + 11, title, isDone: false, start: null, done: null }))
    const current = () => items.filter(({ isDone, start }) => !isDone && start !== null)[0] ?? null
    const begin = (item) => { items.forEach((other) => { if (!other.isDone) other.start = null }); if (item) item.start = now }
    const bot = {
        items, isOn: true, chat: [], refuses: false, isMute: false, fails: null,
        tick: (s) => { now += s },
        now: () => now,
        async send(message) {
            if (bot.fails?.test(message)) throw new Error('403')
            bot.chat.push(message)
            if (bot.isMute) return
            // Switched on in two languages it hears everything twice
            for (let i = 0; i < 2; i++) bot.hear(message)
        },
        hear(message) {
            const [, word, number] = message.match(/^(done|next|reopen): (\d+)$/)
            const item = items[number - 1]
            if (!item) return
            if (word === 'reopen') { item.isDone = false; item.done = null } else if (item.isDone) return
            else if (word === 'next') begin(item)
            else {
                const isCurrent = item === current()
                item.isDone = true
                item.done = now
                if (isCurrent) begin(items.find(({ isDone }) => !isDone))
            }
        },
        answer: () => ({ isActive: bot.isOn, items: items.map(({ id, title, isDone, start, done }, i) => ({ id, number: i + 1, title, planned: null, startedAgo: start === null ? null : now - start, doneAgo: done === null ? null : now - done, isDone, isOver: false })) }),
        /** … and the line, as Scribe writes it into the document a few seconds later */
        line: () => items.map((item, i) => ({ number: i + 1, title: item.title, at: item.start, mark: item === current() ? 'now' : item.isDone && item.start === null ? 'done' : null })),
        begin: (i) => begin(items[i]),
    }
    return bot
}

describe('leading the agenda from the tab', () => {
    let bot, lines, lead, scope, forget, onClick, onDone
    let sendMessage
    const show = async () => { lines.value = bot.line(); await nextTick() }
    const settle = async (ms = 0) => { await vi.advanceTimersByTimeAsync(ms); await nextTick() }
    /** The line is there, and the second in which nothing counts is over */
    const arrive = async () => { bot.tick(3); await show(); await settle(1100) }
    beforeEach(async () => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        bot = createBot(['Budget', 'Hiring', 'Party', 'Website'])
        bot.begin(0)
        bot.tick(60)
        lines = shallowRef(bot.line())
        axios.get.mockImplementation(async () => ({ data: bot.answer() }))
        forget = vi.fn()
        onClick = vi.fn(() => forget)
        onDone = vi.fn()
        scope = effectScope()
        sendMessage = vi.fn(message => bot.send(message))
        lead = scope.run(() => useAgendaDone({ token: 'abc', getItems: () => lines.value, getSeconds: bot.now, sendMessage, onClick, onDone }))
        await settle()
    })
    afterEach(() => { scope.stop(); vi.useRealTimers() })

    it('none of its commands notifies anybody', async () => {
        lead.finish()
        await settle()
        await arrive()
        const [budget, , , website] = await lead.ask()
        lead.goTo(website)
        await settle()
        await arrive()
        lead.goTo(budget)
        await settle(3000)
        expect(sendMessage.mock.calls).toEqual(['done: 1', 'next: 4', 'reopen: 1', 'next: 1'].map(command => [command, { isSilent: true }]))
    })

    it('the tick finishes the present item by its number, and waits for the line', async () => {
        lead.finish()
        expect([lead.isBusy.value, onClick.mock.calls.length]).toEqual([true, 1])
        await settle()
        expect([bot.chat, lead.isBusy.value]).toEqual([['done: 1'], true])
        await show()
        expect([lead.isBusy.value, lead.present.value.title, onDone.mock.calls.length, forget.mock.calls.length]).toEqual([false, 'Hiring', 1, 0])
    })
    it('two clicks count once, also if the second one comes right after the line has changed', async () => {
        lead.finish()
        lead.finish()
        await settle()
        lead.finish()
        await show()
        lead.finish()
        await settle(500)
        lead.finish()
        await settle()
        expect(bot.chat).toEqual(['done: 1'])
        await settle(600)
        lead.finish()
        await settle()
        expect(bot.chat).toEqual(['done: 1', 'done: 2'])
    })
    it('somebody else was faster: nothing is sent, and the second that was noted is forgotten', async () => {
        await bot.send('done: 1')
        bot.chat.length = 0
        lead.finish()
        await settle()
        expect([bot.chat, lead.isBusy.value, forget.mock.calls.length, showInfo.mock.calls.length]).toEqual([[], false, 1, 1])
        expect(showInfo.mock.lastCall[0]).toContain('has just changed')
    })
    it('items were moved: the number is the one of now', async () => {
        bot.items.unshift({ id: 99, title: 'Welcome', isDone: false, start: null, done: null })
        lead.finish()
        await settle()
        expect(bot.chat).toEqual(['done: 2'])
    })
    it.each([
        ['the same', { number: 1, title: 'Budget', at: 5 }, true],
        ['somebody has corrected its title in the document', { number: 1, title: 'Budget 2027', at: 5 }, true],
        ['moved', { number: 3, title: 'Budget', at: 5 }, true],
        ['another one that has its number now', { number: 1, title: 'Welcome', at: 300 }, false],
        ['the second of two breaks', { number: 4, title: 'Budget', at: 900 }, false],
        ['taken up again, so the line has its first start', { number: 1, title: 'Budget', at: 900 }, true],
    ])('whether the line means the item that runs: %s', (name, line, is) => {
        expect(isSameItem(line, { number: 1, title: 'Budget', startedAgo: 55 }, 60)).toBe(is)
    })
    it('a message that could not be sent is said, and can be tried again', async () => {
        bot.fails = /done/
        lead.finish()
        await settle()
        expect([lead.isBusy.value, showError.mock.lastCall[0], forget.mock.calls.length]).toEqual([false, 'This did not work. The agenda is as it was. Please try again.', 1])
        bot.fails = null
        lead.finish()
        await settle()
        expect(bot.chat).toEqual(['done: 1'])
    })
    it('no answer, or a no of the bot: after 15 seconds it says so calmly', async () => {
        bot.isMute = true
        lead.finish()
        await settle(14_000)
        expect(showInfo).not.toHaveBeenCalled()
        await settle(1500)
        expect([lead.isBusy.value, showInfo.mock.calls.length, forget.mock.calls.length]).toEqual([false, 1, 1])
    })
    it('the bot was switched off', async () => {
        bot.isOn = false
        lead.finish()
        await settle()
        expect([bot.chat, showInfo.mock.lastCall[0]]).toEqual([[], 'The Agenda Bot does not listen in this conversation any more. Nothing was sent.'])
    })
    it('a jump leaves the present item open', async () => {
        lead.goTo((await lead.ask())[3])
        await settle()
        expect([bot.chat, bot.items[0].isDone, lead.isBusy.value]).toEqual([['next: 4'], false, true])
        await show()
        expect([lead.present.value.title, lead.isBusy.value]).toEqual(['Website', false])
    })
    it('back to a finished one: it is opened first, and the second message only goes out when that has worked', async () => {
        lead.finish()
        await settle()
        await arrive()
        bot.chat.length = 0
        bot.isMute = true
        lead.goTo((await lead.ask())[0])
        await settle(3000)
        expect(bot.chat).toEqual(['reopen: 1'])
        bot.hear('reopen: 1')
        bot.isMute = false
        await settle(1000)
        expect(bot.chat).toEqual(['reopen: 1', 'next: 1'])
        await show()
        expect([lead.present.value.title, lead.isBusy.value]).toEqual(['Budget', false])
    })
    it('only the first of the two messages has worked: it says what has happened', async () => {
        lead.finish()
        await settle()
        await arrive()
        bot.fails = /next/
        lead.goTo((await lead.ask())[0])
        await settle(1100)
        expect([lead.isBusy.value, showError.mock.lastCall[0]]).toEqual([false, '“Budget” is open again, but the agenda has not gone there. Please choose it once more.'])
    })
    it('somebody else has finished the open item meanwhile: nobody has asked to open it again', async () => {
        const [, , party] = await lead.ask()
        await bot.send('done: 3')
        bot.chat.length = 0
        lead.goTo(party)
        await settle(3000)
        expect([bot.chat, lead.isBusy.value, showInfo.mock.calls.length]).toEqual([[], false, 1])
    })
    it('while an item is being opened again the line moves and somebody chooses another one: only the latest wish counts', async () => {
        await bot.send('done: 1')
        await arrive()
        const [budget, , , website] = await lead.ask()
        bot.chat.length = 0
        bot.isMute = true
        lead.goTo(budget)
        await settle(500)
        bot.hear('done: 2')
        await show()
        bot.isMute = false
        lead.goTo(website)
        await settle()
        bot.hear('reopen: 1')
        await settle(3000)
        expect(bot.chat).toEqual(['reopen: 1', 'next: 4'])
    })
    it('… also if that happens while the number is still looked up, and a failure of the older one is not told', async () => {
        const [, , party, website] = await lead.ask()
        let answer
        axios.get.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
        lead.goTo(party)
        await bot.send('done: 1')
        await arrive()
        bot.chat.length = 0
        lead.goTo(website)
        await settle()
        answer({ data: bot.answer() })
        await settle()
        expect(bot.chat).toEqual(['next: 4'])
        await arrive()
        let fail
        axios.get.mockImplementationOnce(() => new Promise((resolve, reject) => { fail = reject }))
        lead.goTo(party)
        await bot.send('done: 4')
        await arrive()
        lead.goTo(website)
        fail(new Error('500'))
        await settle()
        expect([showError.mock.calls.length, forget.mock.calls.length]).toEqual([0, 1])
    })
    it('whoever goes to another conversation while an item is being opened sends nothing more', async () => {
        await bot.send('done: 1')
        await arrive()
        const [budget] = await lead.ask()
        bot.chat.length = 0
        bot.isMute = true
        lead.goTo(budget)
        await settle(500)
        scope.stop()
        bot.hear('reopen: 1')
        await settle(3000)
        expect(bot.chat).toEqual(['reopen: 1'])
    })
    it('somebody else has gone to the opened item already: its time does not begin once more', async () => {
        await bot.send('done: 1')
        await arrive()
        const [budget] = await lead.ask()
        bot.chat.length = 0
        bot.isMute = true
        lead.goTo(budget)
        await settle(4500)
        bot.tick(5)
        bot.hear('reopen: 1')
        bot.hear('next: 1')
        await settle(3000)
        expect(bot.chat).toEqual(['reopen: 1'])
    })
    it('everything was finished: an item that was opened again has its old start with the bot 1.7.1, and begins anew', async () => {
        for (const number of [1, 2, 3, 4]) { await bot.send(`done: ${number}`); bot.tick(60) }
        await arrive()
        const items = await lead.ask()
        bot.chat.length = 0
        lead.goTo(items[1])
        await settle(1100)
        expect([bot.chat, bot.items[1].start]).toEqual([['reopen: 2', 'next: 2'], bot.now()])
        await show()
        expect([lead.present.value.title, lead.isBusy.value]).toEqual([items[1].title, false])
    })
    it('the first one was never answered: nothing more is sent', async () => {
        lead.finish()
        await settle()
        await arrive()
        bot.chat.length = 0
        bot.isMute = true
        lead.goTo((await lead.ask())[0])
        await settle(20_000)
        expect([bot.chat, lead.isBusy.value, showInfo.mock.calls.length]).toEqual([['reopen: 1'], false, 1])
    })

    describe('on the page', () => {
        let app, root, talk
        const button = name => [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === name)
        const items = () => [...root.querySelectorAll('.agenda-list li')].map(({ textContent }) => textContent.replace(/\s+/g, ' ').trim())
        const press = (key, more = {}) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); document.activeElement.dispatchEvent(event); return event }
        const mount = async (mayLead = true) => {
            talk = vi.fn()
            root = document.body.appendChild(document.createElement('div'))
            app = createApp({ setup: () => { if (mayLead) provide('scribeAgendaLead', reactive(lead)); return () => h(AgendaLine, { items: lines.value, seconds: 60 }) } })
            app.mount(root)
            await nextTick()
        }
        const openList = async () => { button('All agenda items').focus(); button('All agenda items').click(); await settle(400) }
        afterEach(() => { app.unmount(); root.remove() })

        it('whoever may not moderate sees the line as before', async () => {
            await mount(false)
            expect([root.querySelectorAll('button').length, root.textContent.trim()]).toEqual([1, '1 of 4: Budget'])
        })
        it('the tick has a name, and another one for the last open item', async () => {
            await mount()
            expect(button('Finish this item and go on')).toBeTruthy()
            lines.value = [{ number: 1, title: 'Budget', at: 3, mark: null }, { number: 2, title: 'Hiring', at: 50, mark: 'now' }]
            await nextTick()
            expect(button('Finish this item')).toBeTruthy()
        })
        it('keeps the focus while it waits and afterwards, and a key held down does nothing more', async () => {
            await mount()
            const tick = button('Finish this item and go on')
            tick.focus()
            expect(press('Enter', { repeat: true }).defaultPrevented).toBe(true)
            tick.click()
            await settle()
            expect([tick.getAttribute('aria-disabled'), tick.querySelector('.loading') !== null, document.activeElement === tick]).toEqual(['true', true, true])
            await show()
            expect([tick.isConnected, tick.getAttribute('aria-disabled'), document.activeElement === tick]).toEqual([true, null, true])
        })
        it('between two items the bot tells none for a moment: the tick stays, with the focus, and finishes nothing', async () => {
            await mount()
            const tick = button('Finish this item and go on')
            tick.focus()
            lines.value = [{ number: 1, title: 'Budget', at: 3, mark: null }, { number: 2, title: 'Hiring', at: null, mark: null }]
            await nextTick()
            bot.chat.length = 0
            tick.click()
            await settle()
            expect([tick.isConnected, document.activeElement === tick, bot.chat]).toEqual([true, true, []])
            lines.value = [{ number: 1, title: 'Budget', at: 3, mark: null }, { number: 2, title: 'Hiring', at: 50, mark: 'now' }]
            await nextTick()
            await settle(6000)
            expect([tick.isConnected, document.activeElement === tick]).toEqual([true, true])
            lines.value = [{ number: 1, title: 'Budget', at: 3, mark: null }, { number: 2, title: 'Hiring', at: 50, mark: null }, { number: 3, title: 'Party', at: null, mark: null }]
            await nextTick()
            await settle(6000)
            expect([tick.isConnected, document.activeElement === (button('All agenda items') ?? document.body)]).toEqual([false, true])
        })
        it('after the last item the tick goes, and the focus is on the list', async () => {
            await mount()
            button('Finish this item and go on').focus()
            bot.items.forEach((item) => { item.isDone = true })
            await show()
            await nextTick()
            expect([button('Finish this item'), document.activeElement === button('All agenda items')]).toEqual([undefined, true])
        })
        it('the list says what is done and what is now, and goes there with the arrows and a click', async () => {
            lead.finish()
            await settle()
            await arrive()
            bot.chat.length = 0
            await mount()
            await openList()
            expect(items()).toEqual(['1. Budget done', '2. Hiring now', '3. Party', '4. Website'])
            expect(document.activeElement.textContent).toContain('Hiring')
            press('ArrowDown')
            press('ArrowDown')
            press('ArrowDown')
            expect(document.activeElement.textContent).toContain('Website')
            press('Home')
            expect(document.activeElement.textContent).toContain('Budget')
            press('End')
            document.activeElement.click()
            await settle()
            expect([bot.chat, root.querySelector('.agenda-list'), document.activeElement === button('All agenda items')]).toEqual([['next: 4'], null, true])
        })
        it('Esc, Tab, a click elsewhere and one on the present item only close it', async () => {
            await mount()
            for (const close of [() => press('Escape'), () => press('Tab'), () => document.activeElement.click()]) {
                await openList()
                expect(items()).toHaveLength(4)
                close()
                await settle()
                expect([root.querySelector('.agenda-list'), document.activeElement === button('All agenda items')]).toEqual([null, true])
            }
            await openList()
            document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
            await settle()
            expect([root.querySelector('.agenda-list'), bot.chat]).toEqual([null, []])
        })
        it('a double click on its button chooses nothing', async () => {
            lines.value = bot.line().map(line => ({ ...line, mark: null }))
            bot.items[0].start = null
            await mount()
            button('All agenda items').click()
            await settle()
            document.activeElement.click()
            await settle()
            expect(bot.chat).toEqual([])
            press('Enter', { repeat: true })
            expect(press('Enter', { repeat: true }).defaultPrevented).toBe(true)
        })
        it('without a present item there is no tick, and the list is the way to begin', async () => {
            bot.items[0].start = null
            lines.value = bot.line()
            await mount()
            expect(button('Finish this item and go on')).toBeUndefined()
            await openList()
            root.querySelectorAll('.agenda-list li button')[1].click()
            await settle()
            expect(bot.chat).toEqual(['next: 2'])
        })
        it('an agenda somebody has typed has neither', async () => {
            bot.isOn = false
            scope.stop()
            scope = effectScope()
            lines.value = bot.line().map(line => ({ ...line, mark: null }))
            lead = scope.run(() => useAgendaDone({ token: 'abc', getItems: () => lines.value, getSeconds: bot.now, sendMessage: bot.send }))
            await settle()
            await mount()
            expect(root.querySelectorAll('button')).toHaveLength(1)
        })
        it('if the list cannot be loaded it says so', async () => {
            await mount()
            axios.get.mockRejectedValue(new Error('500'))
            await openList()
            expect([root.querySelector('.agenda-list'), showError.mock.lastCall[0]]).toEqual([null, 'The agenda could not be loaded. Please try again.'])
        })
    })
})
