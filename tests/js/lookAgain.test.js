// @vitest-environment jsdom
import { effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOOK_RARELY_MS, useLookAgain } from '../../src/composables/useLookAgain.js'

describe('looking again for what is not stored', () => {
    let scope, look
    const MINUTE = 60_000
    const pass = ms => vi.advanceTimersByTimeAsync(ms)
    const comeBack = () => document.dispatchEvent(new Event('visibilitychange'))
    beforeEach(() => { vi.useFakeTimers(); look = vi.fn(async () => {}); scope = effectScope() })
    afterEach(() => { scope.stop(); vi.useRealTimers() })
    async function start(options) {
        const isWaiting = ref(false)
        scope.run(() => useLookAgain(() => isWaiting.value, look, options))
        isWaiting.value = true
        await nextTick()
        return isWaiting
    }

    it('what may wait for weeks is tried more and more rarely, and at last once an hour', async () => {
        await start({ seldomMs: LOOK_RARELY_MS })
        await pass(24 * 60 * MINUTE)
        expect(look.mock.calls.length).toBeLessThan(35)
        look.mockClear()
        await pass(3 * 60 * MINUTE)
        expect(look).toHaveBeenCalledTimes(3)
    })
    it('whoever changes between two tabs all the time does not begin from the start', async () => {
        await start({ seldomMs: LOOK_RARELY_MS })
        await pass(24 * 60 * MINUTE)
        look.mockClear()
        for (let i = 0; i < 60; i++) { comeBack(); await pass(MINUTE) }
        expect(look.mock.calls.length).toBeLessThan(13)
        expect(look.mock.calls.length).toBeGreaterThan(8)
    })
    it('whoever comes back after a while does not wait for an hour', async () => {
        await start({ seldomMs: LOOK_RARELY_MS })
        await pass(24 * 60 * MINUTE)
        // The next look is due in an hour at most
        await pass(10 * MINUTE)
        look.mockClear()
        comeBack()
        await pass(16_000)
        expect(look).toHaveBeenCalledTimes(1)
    })
    it('everything else as before: every five minutes, and at once for whoever comes back', async () => {
        const isWaiting = await start()
        await pass(60 * MINUTE)
        look.mockClear()
        await pass(10 * MINUTE)
        expect(look).toHaveBeenCalledTimes(2)
        comeBack()
        await pass(16_000)
        expect(look).toHaveBeenCalledTimes(3)
        isWaiting.value = false
        await nextTick()
        await pass(60 * MINUTE)
        expect(look).toHaveBeenCalledTimes(3)
    })
})
