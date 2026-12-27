import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useLevelHint } from '../../src/composables/useLevelHint.js'

describe('useLevelHint', () => {
    let scope, level, active, hint
    beforeEach(() => {
        vi.useFakeTimers()
        level = ref(0)
        active = ref(true)
        scope = effectScope()
        hint = scope.run(() => useLevelHint(level, active))
    })
    afterEach(() => {
        scope.stop()
        vi.useRealTimers()
    })
    const speak = async () => { level.value = 0.2; await nextTick(); level.value = 0; await nextTick() }

    it('warns after 10 quiet seconds and stops as soon as someone is heard', async () => {
        vi.advanceTimersByTime(9999)
        expect(hint.isTooQuiet.value).toBe(false)
        vi.advanceTimersByTime(1)
        expect(hint.isTooQuiet.value).toBe(true)
        await speak()
        expect(hint.isTooQuiet.value).toBe(false)
    })

    it('does not warn during normal pauses in speech', async () => {
        for (let i = 0; i < 4; i++) {
            vi.advanceTimersByTime(8000)
            await speak()
        }
        expect(hint.isTooQuiet.value).toBe(false)
    })

    it('knows that the microphone works once somebody was heard: silence is then a pause, unless it lasts very long', async () => {
        await speak()
        vi.advanceTimersByTime(59_000) // others think, read or look for a paper
        expect(hint.isTooQuiet.value).toBe(false)
        vi.advanceTimersByTime(1000)
        expect(hint.isTooQuiet.value).toBe(true)
        // … and in the next recording it may be another one
        active.value = false
        await nextTick()
        active.value = true
        await nextTick()
        vi.advanceTimersByTime(10_000)
        expect(hint.isTooQuiet.value).toBe(true)
    })

    it('does not warn while paused', async () => {
        active.value = false
        await nextTick()
        vi.advanceTimersByTime(60000)
        expect(hint.isTooQuiet.value).toBe(false)
    })
})
