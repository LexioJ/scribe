import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

const axios = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))

import { useImprovement } from '../../src/composables/useImprovement.js'

let scope
const answer = (status) => ({ data: status && { id: 3, status } })
function follow(onReady = vi.fn(async () => {})) {
    const fileId = ref(7)
    scope = effectScope()
    return { fileId, onReady, ...scope.run(() => useImprovement(fileId, onReady)) }
}
beforeEach(() => { vi.useFakeTimers(); axios.get.mockReset(); axios.delete.mockReset().mockResolvedValue({}) })
afterEach(() => { scope.stop(); vi.useRealTimers() })

describe('improvement', () => {
    it('waits for the text and uses it once', async () => {
        axios.get.mockResolvedValueOnce(answer('waiting')).mockResolvedValueOnce(answer('running')).mockResolvedValue(answer('ready'))
        const { state, onReady } = follow()
        await vi.advanceTimersByTimeAsync(0)
        expect(state.value).toBe('working')
        await vi.advanceTimersByTimeAsync(60_000)
        expect(onReady).toHaveBeenCalledExactlyOnceWith(3)
        expect(state.value).toBe(null)
    })
    it('tries again if the file is still locked', async () => {
        axios.get.mockResolvedValue(answer('ready'))
        const { state, onReady } = follow(vi.fn().mockRejectedValueOnce(new Error('423')).mockResolvedValue())
        await vi.advanceTimersByTimeAsync(0)
        expect(state.value).toBe('working')
        await vi.advanceTimersByTimeAsync(10_000)
        expect(onReady).toHaveBeenCalledTimes(2)
        expect(state.value).toBe(null)
    })
    it('shows a failure until dismissed', async () => {
        axios.get.mockResolvedValue(answer('failed'))
        const { state, dismiss } = follow()
        await vi.advanceTimersByTimeAsync(30_000)
        expect(state.value).toBe('failed')
        expect(axios.get).toHaveBeenCalledTimes(1)
        await dismiss()
        expect(state.value).toBe(null)
        expect(axios.delete).toHaveBeenCalledWith('/apps/scribe/api/recordings/3')
    })
    it('stops when another transcript is opened', async () => {
        axios.get.mockResolvedValueOnce(answer('waiting')).mockResolvedValue(answer(null))
        const { fileId, state } = follow()
        await vi.advanceTimersByTimeAsync(0)
        fileId.value = 8
        await nextTick()
        await vi.advanceTimersByTimeAsync(30_000)
        expect(state.value).toBe(null)
        expect(axios.get).toHaveBeenCalledTimes(2)
    })
})
