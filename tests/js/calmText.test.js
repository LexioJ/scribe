import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useCalmText } from '../../src/composables/useCalmText.js'

let scope, text, calm
beforeEach(() => {
    vi.useFakeTimers()
    scope = effectScope()
    text = ref('')
    calm = scope.run(() => useCalmText(text))
})
afterEach(() => { scope.stop(); vi.useRealTimers() })
const say = (words, ms = 120) => { text.value = words; const now = calm.value; vi.advanceTimersByTime(ms); return now }

it('marks and capitals that come and go are not shown, new words are', () => {
    expect(say('das ist')).toBe('das ist')
    expect(say('Das ist, schade')).toBe('das ist schade')
    expect(say('das ist schade aber')).toBe('das ist schade aber')
    expect(say('Das ist schade, aber die')).toBe('das ist schade aber die')
})
it('they are once they have stood for a moment, also if nobody says anything more', () => {
    say('das ist schade')
    expect(say('Das ist schade.', 900)).toBe('das ist schade')
    vi.advanceTimersByTime(1200)
    expect(calm.value).toBe('Das ist schade.')
})
it('another word is there at once, and so is a new text', () => {
    say('Das kostet 12')
    expect(say('Das kostet 12.840 Euro.')).toBe('Das kostet 12.840 Euro.')
    expect(say('')).toBe('')
    expect(say('Ganz etwas anderes, ja.')).toBe('Ganz etwas anderes, ja.')
})
it('ends with the page', () => {
    say('ja')
    text.value = 'Ja.'
    scope.stop()
    vi.advanceTimersByTime(5000)
    expect(calm.value).toBe('ja')
})
