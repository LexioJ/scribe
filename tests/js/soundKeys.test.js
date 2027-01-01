import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'
import { useSoundKeys } from '../../src/composables/useSoundKeys.js'
import { readSoundKey, soundKeyNames } from '../../src/utils/soundKeys.js'

const press = (key, more = {}) => new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true, ...more })

describe('what stands on the button is what works, on every keyboard', () => {
    // [keyboard, full stop, comma]: what the browser says for Ctrl and the key with this character
    it.each([
        ['German, Austrian, Swiss', ['.', 'Period'], [',', 'Comma']],
        ['US, British', ['.', 'Period'], [',', 'Comma']],
        ['French: the full stop needs Shift, the comma is where M is elsewhere', ['.', 'Comma', true], [',', 'KeyM']],
        ['Russian: both on one key, the comma with Shift', ['.', 'Slash'], [',', 'Slash', true]],
        ['Dvorak', ['.', 'KeyE'], [',', 'KeyW']],
        ['Arabic: neither is there, so the two places count', ['ز', 'Period'], ['و', 'Comma']],
        ['Russian: the two places as well', ['ю', 'Period'], ['б', 'Comma']],
    ])('%s', (name, stop, comma) => {
        const read = ([key, code, shiftKey = false]) => readSoundKey(press(key, { code, shiftKey }))
        expect([read(stop), read(comma)]).toEqual(['play', 'back'])
    })
    it.each([
        ['German: Shift and the full stop is a colon', press(':', { code: 'Period', shiftKey: true })],
        ['French: a semicolon stands where the full stop is elsewhere', press(';', { code: 'Comma' })],
        ['French: ":" at the place of the full stop', press(':', { code: 'Period' })],
        ['without Ctrl', press('.', { ctrlKey: false })],
        ['⌘ and the comma opens the settings of the browser', press(',', { ctrlKey: false, metaKey: true })],
        ['AltGr is Ctrl and Alt on Windows', press('.', { altKey: true })],
        ['a character is being composed', press('.', { isComposing: true })],
        ['… and the browser does not say which', press('.', { keyCode: 229 })],
        ['another letter', press('b')],
        ['Arabic: with Shift it is another key', press('ز', { code: 'Period', shiftKey: true })],
    ])('not %s', (name, event) => expect(readSoundKey(event)).toBe(null))
    it('the names: Strg in German, ctrl on the Mac', () => {
        const as = (platform, lang) => { Object.defineProperty(navigator, 'platform', { configurable: true, value: platform }); document.documentElement.lang = lang; return soundKeyNames().play.join(' ') }
        expect([as('Win32', 'de-DE'), as('Win32', 'en'), as('MacIntel', 'de')]).toEqual(['Strg .', 'Ctrl .', 'ctrl .'])
        delete navigator.platform
        // Chrome says "macOS" there, and nothing else counts then
        Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: { platform: 'macOS' } })
        document.documentElement.lang = 'de'
        expect(soundKeyNames().play[0]).toBe('ctrl')
        delete navigator.userAgentData
        document.documentElement.lang = ''
    })
})

describe('while somebody writes', () => {
    let app, isActive, play, back, editor, field, seen
    beforeEach(() => {
        isActive = ref(true)
        ;[play, back] = [vi.fn(), vi.fn()]
        app = createApp({ setup() { useSoundKeys({ isActive, play, back }); return () => null } })
        app.mount(document.createElement('div'))
        document.body.innerHTML = '<div id="header"><input></div><main><div contenteditable="true"></div><textarea>one two</textarea></main>'
        editor = document.querySelector('[contenteditable]')
        field = document.querySelector('textarea')
        seen = vi.fn()
        editor.addEventListener('keydown', seen, true)
    })
    afterEach(() => { app.unmount(); document.body.innerHTML = '' })

    it('the editor never gets them, and the selection stays', () => {
        const event = press('.')
        editor.dispatchEvent(event)
        expect([play.mock.calls.length, event.defaultPrevented, seen.mock.calls.length]).toEqual([1, true, 0])
        field.focus()
        field.setSelectionRange(1, 3)
        field.dispatchEvent(press(','))
        expect([back.mock.calls.length, field.value, field.selectionStart, field.selectionEnd, document.activeElement === field]).toEqual([1, 'one two', 1, 3, true])
        editor.dispatchEvent(press('b'))
        expect(seen).toHaveBeenCalledOnce()
    })
    it('held down, it stops once and goes back several times', () => {
        for (const repeat of [false, true, true]) {
            const event = press('.', { repeat })
            editor.dispatchEvent(event)
            expect(event.defaultPrevented).toBe(true)
            editor.dispatchEvent(press(',', { repeat }))
        }
        expect([play.mock.calls.length, back.mock.calls.length]).toEqual([1, 3])
    })
    it('not during a recording, without a sound, or if somebody has switched keys off', () => {
        isActive.value = false
        const event = press('.')
        editor.dispatchEvent(event)
        expect([play.mock.calls.length, event.defaultPrevented, seen.mock.calls.length]).toEqual([0, false, 1])
    })
    it('not in the bar of Nextcloud', () => {
        document.querySelector('#header input').dispatchEvent(press('.'))
        expect(play).not.toHaveBeenCalled()
    })
})
