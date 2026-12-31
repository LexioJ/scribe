import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
import { readFileSync } from 'node:fs'
import { useHotKey } from '@nextcloud/vue/composables/useHotKey'
import { createTalkKeys } from '../../src/talk/talkKeys.js'
import { openOwnDialog } from '../../src/utils/ownDialogs.js'
import { createDesk, tryAnyOrder } from './talkKeysOrders.js'

const LETTERS = { decision: 'd', task: 't', question: 'o', point: 'n' }
let tab, talk, keys, write, can, now, heard
/** A key at a time, wherever the focus is. @returns {boolean} whether the browser does with it what it does by itself */
function press(key, { after = 1000, type = 'keydown', ...more } = {}) {
    now += after
    const event = new KeyboardEvent(type, { key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === ' ' ? 'Space' : key, bubbles: true, cancelable: true, ...more })
    Object.defineProperty(event, 'timeStamp', { value: now })
    return (document.activeElement ?? document.body).dispatchEvent(event)
}
const typeOn = (words, after = 150) => [...words].forEach(key => press(key, { after }))
const focus = (selector) => { const element = document.querySelector(selector); element.focus(); return element }
/** The form closes, and the focus goes to a button, as after "Save" */
function close(next = '#kind') {
    tab.querySelector('form').remove()
    if (next) focus(next)
}

beforeEach(() => {
    now = new Event('now').timeStamp + 1000 // the focus has the time of the browser
    can = true
    document.body.innerHTML = `
        <div id="chat" contenteditable="true" tabindex="0"></div><button id="call"></button>
        <section id="tab" tabindex="0"><button id="kind">Task</button><form><textarea></textarea><button id="save">Save</button></form><input type="radio" id="view"></section>`
    tab = document.querySelector('#tab')
    // Nothing is held any more from the test before
    for (const key of [' ', 'm']) document.body.dispatchEvent(new KeyboardEvent('keyup', { key, code: key === ' ' ? 'Space' : 'KeyM', bubbles: true }))
    write = vi.fn()
    keys = createTalkKeys(tab)
    keys.listen({ letters: LETTERS, canWrite: () => can, write })
    // As useHotKey() of @nextcloud/vue does it, which Talk uses: at the window, and in the capture phase. Only the order decides.
    heard = []
    talk = (event) => { if (event.key.length === 1 && !event.target.matches('input, textarea, [contenteditable=true]')) heard.push(event.type === 'keyup' ? `${event.key} up` : event.key) }
    window.addEventListener('keydown', talk, true)
    window.addEventListener('keyup', talk, true)
})
afterEach(() => {
    keys.stop()
    window.removeEventListener('keydown', talk, true)
    window.removeEventListener('keyup', talk, true)
    document.body.innerHTML = ''
})

describe('the four letters', () => {
    it('write something down, from anywhere on the page outside a field', () => {
        tab.querySelector('form').remove()
        for (const place of ['#tab', '#kind', '#call', '#view']) { focus(place); press('t') }
        document.activeElement.blur()
        press('d')
        expect(write.mock.calls.flat()).toEqual(['task', 'task', 'task', 'task', 'decision'])
        expect(heard).toEqual([])
    })
    it('are letters in the chat, in a field and with a dialog open', () => {
        for (const place of ['#chat', 'textarea', '#save']) { focus(place); expect(press('t')).toBe(place !== '#save') }
        tab.querySelector('form').remove()
        document.body.insertAdjacentHTML('beforeend', '<div role="dialog"></div>')
        focus('#kind')
        press('t', { after: 9000 })
        expect(write).not.toHaveBeenCalled()
    })
    it('do nothing while they cannot, and with Ctrl or Shift', () => {
        focus('#tab')
        press('t', { ctrlKey: true })
        press('T', { shiftKey: true })
        can = false
        press('t')
        expect([write.mock.calls, heard]).toEqual([[], ['t', 'T', 't']])
    })
    it('count once if they are held down or bounce: the next ones would stand in the form', () => {
        focus('#tab')
        press('t')
        focus('textarea')
        expect(press('t', { after: 400, repeat: true })).toBe(false)
        expect(press('t', { after: 30, repeat: true })).toBe(false)
        press('t', { type: 'keyup', after: 10 })
        expect(press('t', { after: 20 })).toBe(false)
        expect(press('t', { after: 200 })).toBe(true)
        expect(write).toHaveBeenCalledOnce()
    })
    it('other keys belong to Talk as before', () => {
        focus('#tab')
        for (const key of ['m', 'v', 'r', 'f', 'c', ' ', 'x', '?']) press(key)
        press(' ', { type: 'keyup' })
        expect(heard).toEqual(['m', 'v', 'r', 'f', 'c', ' ', 'x', '?', '  up'])
    })
})

describe('whoever types on after a form has closed never reaches Talk', () => {
    const TEXT = 'morgen vorne im chor recht frisch'
    it.each([['quickly', 90], ['as most people', 250], ['slowly', 900]])('%s: Enter saves, and the words go on', (name, after) => {
        can = false
        focus('textarea')
        press('Enter')
        close()
        typeOn(TEXT, after)
        expect(heard).toEqual([])
    })
    it.each([['Escape', '#kind'], ['Enter', '#tab'], ['a letter, because the call has ended', null]])('closed with %s', (key, next) => {
        can = false
        focus('textarea')
        press(key[0] === 'a' ? 'a' : key)
        close(next)
        typeOn(TEXT)
        press(' ', { type: 'keyup', after: 10 })
        expect(heard).toEqual([])
    })
    it('closed with Enter on “Save”', () => {
        focus('#save')
        press('Enter')
        close()
        typeOn('m v')
        expect([heard, write.mock.calls]).toEqual([[], []])
    })
    it('closed by itself a while later: the form had waited for the end of the sentence', () => {
        focus('textarea')
        press('Enter')
        now += 8000
        tab.querySelector('form').remove()
        const event = new FocusEvent('focusin', { bubbles: true })
        Object.defineProperty(event, 'timeStamp', { value: now })
        document.querySelector('#kind').dispatchEvent(event)
        press('m', { after: 200 })
        expect(heard).toEqual([])
    })
    it('presses no button and opens no form: not with a space, and not with a “t” in the middle of a word', () => {
        focus('textarea')
        press('Enter')
        close()
        const free = [...'torte und tee'].map(key => press(key, { after: 150 }))
        expect([free.every(is => !is), write.mock.calls]).toEqual([true, []])
    })
    it('but the next entry can follow soon, with its letter or with the space bar on the button', () => {
        focus('textarea')
        press('Enter')
        close()
        press('t', { after: 350 })
        expect(write).toHaveBeenCalledOnce()
        press('t', { type: 'keyup', after: 50 })
        focus('#kind')
        expect(press(' ', { after: 2000 })).toBe(true)
        expect(heard).toEqual([])
    })
    it('Talk has its keys again after a pause', () => {
        focus('textarea')
        press('Enter')
        close()
        typeOn('mv')
        press('m', { after: 1600 })
        expect(heard).toEqual(['m'])
    })
    it('and at once in the chat, or for whoever has pressed something there before', () => {
        focus('textarea')
        press('a')
        focus('#chat')
        press('b', { after: 100 })
        focus('#call')
        press('m', { after: 100 })
        expect(heard).toEqual(['m'])
    })
})

it('in a form no button passes a letter on, and the space bar on a button of Scribe only presses it', () => {
    focus('#save')
    expect(press('m', { after: 5000 })).toBe(false)
    expect(press(' ', { after: 5000 })).toBe(true)
    press(' ', { type: 'keyup', after: 50 })
    focus('#kind')
    expect(press(' ', { after: 5000 })).toBe(true)
    press(' ', { type: 'keyup', after: 50 })
    expect(heard).toEqual([])
    focus('#call')
    press(' ', { after: 5000 })
    expect(heard).toEqual([' '])
})

it('leaves characters alone that are being composed', () => {
    focus('#tab')
    press('t', { isComposing: true })
    expect(write).not.toHaveBeenCalled()
})

it('Esc leads out of the text, so that the letters work again', async () => {
    tab.insertAdjacentHTML('beforeend', '<div id="text" contenteditable="true" tabindex="0"></div>')
    focus('#text')
    press('Escape')
    await new Promise(resolve => setTimeout(resolve))
    expect(document.activeElement).toBe(tab)
    press('d')
    expect(write).toHaveBeenCalledWith('decision')
})

it('without letters, because keys are switched off, whoever types on is still kept from Talk', () => {
    keys.listen(null)
    focus('textarea')
    press('Enter')
    close()
    typeOn('tm')
    expect([write.mock.calls, heard]).toEqual([[], []])
})

it('a mistake of ours keeps nothing from Talk', () => {
    keys.listen({ letters: LETTERS, canWrite: () => { throw new Error('ours') }, write })
    focus('#tab')
    press('m')
    expect(heard).toEqual(['m'])
})

describe('a dialog of ours', () => {
    const talk = () => {
        const real = []
        const add = event => { if (event.key === ' ') real.push(event.type) }
        for (const type of ['keydown', 'keyup']) window.addEventListener(type, add, true)
        return { real, end: () => { for (const type of ['keydown', 'keyup']) window.removeEventListener(type, add, true) } }
    }
    const send = type => document.activeElement.dispatchEvent(new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true }))
    it('only counts if a window is on the page: otherwise one that could not open would keep the microphone on', () => {
        const close = openOwnDialog()
        const { real, end } = talk()
        focus('#tab')
        send('keydown')
        send('keyup')
        expect(real).toEqual(['keydown', 'keyup']) // both, and none of them twice
        end()
        close()
    })
})

it('a key event without a key, as browsers send it when they fill in a field, is nothing for us', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failed = vi.fn(event => event.preventDefault())
    window.addEventListener('error', failed)
    for (const type of ['keydown', 'keyup']) document.body.dispatchEvent(new Event(type, { bubbles: true }))
    expect(warn).not.toHaveBeenCalled()
    window.removeEventListener('error', failed)
    warn.mockRestore()
})

describe('the microphone is as the person expects it', () => {
    Element.prototype.checkVisibility ??= () => true
    const desk = createDesk({ createTalkKeys, useHotKey, openOwnDialog })
    beforeEach(() => { keys.stop(); desk.reset() })
    afterEach(() => desk.stop())

    // The space bar goes down at the tab, so Talk switches the microphone on. Whatever comes then, letting go switches it off.
    it.each([
        ['nothing else', () => {}],
        ['one of the four letters: no form opens while somebody is talking', () => { desk.press('t'); expect(document.querySelector('form')).toBeNull() }],
        ['a form of ours opens by a click, with the cursor in it', () => desk.open()],
        ['the focus goes to a button of ours', () => { desk.focus('#kind'); desk.repeat(' ') }],
        ['the focus goes nowhere', () => desk.blurField()],
        ['a form of ours opens and closes', () => { desk.open(); desk.wait(500); desk.close() }],
        ['a dialog opens and closes', () => { desk.dialog('talk'); desk.dialog(null) }],
        ['a dialog of ours opens and closes', () => { desk.dialog('ours'); desk.dialog(null) }],
        ['Shift, and M is pressed twice', () => { desk.press('Shift'); desk.press('m'); desk.press('m') }],
    ])('held, and meanwhile: %s', (what, meanwhile) => {
        desk.focus('#tab')
        desk.down(' ')
        expect(desk.mic).toBe(true)
        desk.wait(800)
        meanwhile()
        desk.wait(800)
        expect(desk.mic).toBe(true)
        desk.up(' ')
        expect(desk.mic).toBe(false)
        // … and the next time as well
        desk.wait(3000)
        desk.close('#tab')
        desk.focus('#tab')
        desk.down(' ')
        expect(desk.mic).toBe(true)
        desk.up(' ')
        expect(desk.mic).toBe(false)
    })
    it('let go behind a dialog of ours: Talk hears it as soon as it listens again', () => {
        desk.focus('#tab')
        desk.down(' ')
        desk.dialog('ours')
        desk.up(' ')
        desk.dialog(null)
        expect(desk.mic).toBe(false)
    })
    // Only Talk knows whether the microphone is on, and somebody may hold the key to be silent
    it.each([
        ['the window loses the focus', () => { desk.away(true); desk.up(' '); desk.away(false) }, ['down']],
        ['… and has it again before the key is let go', () => { desk.away(true); desk.away(false); desk.repeat(' '); desk.up(' ') }, ['down', 'up']],
        ['⌘ is pressed, and a Mac does not tell any more what is let go', () => { desk.down('Meta'); desk.up(' '); desk.up('Meta') }, ['down']],
        ['it is let go in the chat', () => { desk.focus('#chat'); desk.up(' ') }, ['down']],
        ['it is let go behind a dialog of Talk', () => { desk.dialog('talk'); desk.up(' '); desk.dialog(null) }, ['down']],
    ])('what Talk does by itself stays as it is without Scribe: %s', (what, act, expected) => {
        desk.focus('#hand')
        desk.down(' ')
        desk.wait(500)
        act()
        expect(desk.heard()).toEqual(expected)
        expect(desk.mic).toBe(desk.micWithout)
        // It does not keep our letters away for ever
        desk.focus('#tab')
        desk.wait(5000)
        desk.press('t')
        expect(document.querySelector('form')).toBeTruthy()
    })
    it.each([
        ['into a field of ours', () => desk.open()], ['on a button of ours', () => desk.focus('#kind')], ['on our button above the call', () => desk.focus('#above')],
    ])('a space bar that went down %s switches nothing when it is let go, wherever the focus is by then', (where, go) => {
        go()
        desk.wait(5000)
        desk.down(' ')
        desk.close(null)
        desk.focus('#hand')
        desk.wait(100)
        desk.up(' ')
        expect(desk.heard()).toEqual([])
    })
    it('without a running transcript whoever uses nothing of ours notices nothing, and no letter opens a form', () => {
        desk.run(false)
        for (const place of ['#tab', '#hand', '']) {
            place ? desk.focus(place) : desk.blurField()
            desk.wait(2000)
            for (const key of [' ', 'm', 't', 'd']) desk.press(key)
            expect(desk.heard()).toEqual(['down', 'up', 'm'])
        }
        expect(document.querySelector('form')).toBeNull()
    })
    it.each([['when it ends', true], ['after its end, in the form of an entry', false]])('whoever types on behind a form %s does not switch the microphone', (when, runs) => {
        desk.run(runs)
        desk.open()
        desk.press('x')
        desk.run(false)
        desk.close('#tab')
        for (const key of 'morgen im') { desk.wait(150); desk.press(key) }
        expect(desk.heard()).toEqual([])
        desk.wait(1700)
        desk.press('m')
        expect(desk.heard()).toEqual(['m'])
    })
    it('typed in our form, and at once push to talk on a button of Talk', () => {
        desk.open()
        desk.press('x')
        desk.focus('#hand')
        desk.wait(500)
        desk.down(' ')
        expect(desk.mic).toBe(true)
        desk.up(' ')
        expect(desk.mic).toBe(false)
    })
    it('a letting go that got lost in another window takes nothing from the next push to talk', () => {
        desk.focus('#kind')
        desk.down(' ')
        desk.away(true)
        desk.up(' ')
        desk.away(false)
        desk.focus('#hand')
        desk.wait(5000)
        desk.press(' ')
        expect(desk.heard()).toEqual(['down', 'up'])
    })

    const save = () => { desk.open(); desk.press('x'); desk.press('Enter'); desk.close('#tab') }
    it('right after saving, M pressed again and again gets the microphone the second time', () => {
        save()
        for (let i = 0; i < 3; i++) { desk.wait(1000); desk.press('m') }
        expect(desk.heard()).toEqual(['m', 'm'])
    })
    it('… and the space bar is there after half a second, for as long as it is held', () => {
        save()
        desk.wait(400)
        desk.down(' ')
        for (let i = 0; i < 14; i++) { desk.wait(33); desk.repeat(' ') }
        expect(desk.mic).toBe(false)
        for (let i = 0; i < 30; i++) { desk.wait(33); desk.repeat(' ') }
        expect(desk.mic).toBe(true)
        desk.up(' ')
        expect(desk.heard()).toEqual(['down', 'up'])
    })
    it.each([90, 250, 900])('but words with double letters are words, every %i ms', (pause) => {
        save()
        for (const key of 'komm mit zum sommerfest im zimmer') { desk.wait(pause - 60); desk.press(key) }
        expect(desk.heard()).toEqual([])
    })

    it('in any order: each key as without Scribe, or it was ours as a whole', () => {
        const wrong = []
        for (let seed = 1; seed <= 300; seed++) wrong.push(tryAnyOrder(desk, seed))
        expect(wrong.filter(Boolean)).toEqual([])
        // Otherwise it proves nothing
        expect(tryAnyOrder.count.heard).toBeGreaterThan(200)
        expect(tryAnyOrder.count.talksOwnFaults).toBeGreaterThan(20)
    }, 20_000)
    it('in any order without touching Scribe: no difference at all', () => {
        const wrong = []
        for (let seed = 1; seed <= 300; seed++) wrong.push(tryAnyOrder(desk, seed, { isTouched: false }))
        expect(wrong.filter(Boolean)).toEqual([])
    }, 20_000)
})

describe('small things', () => {
    it('the space bar on our button above the call only presses it', () => {
        keys.stop()
        const bar = document.body.appendChild(document.createElement('div'))
        bar.innerHTML = '<button id="above"></button>'
        keys = createTalkKeys(tab, bar)
        keys.listen({ letters: LETTERS, canWrite: () => true, write })
        focus('#above')
        expect(press(' ', { after: 5000 })).toBe(true)
        press(' ', { type: 'keyup', after: 50 })
        expect(heard).toEqual([])
    })
    it('ticks a box in a form, and leaves Alt and a letter to the browser', () => {
        tab.querySelector('form').insertAdjacentHTML('beforeend', '<input type="checkbox" id="box">')
        focus('#box')
        expect(press(' ', { after: 5000 })).toBe(true)
        focus('#save')
        expect(press('f', { after: 5000, altKey: true })).toBe(true)
    })
})

it('is on the page before Talk: afterwards nothing could be kept from it', () => {
    const [listener, config] = ['lib/Listener/TalkPageListener.php', 'vite.config.js'].map(file => readFileSync(file, 'utf8'))
    expect(listener).toContain("Util::addInitScript(Application::APP_ID, 'scribe-talk-first')")
    expect(config).toContain("'talk-first': resolve('src/talk/firstKeys.js')")
})
