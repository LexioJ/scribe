import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

const axios = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))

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
    it('passes on how long the recording is, if the server knows', async () => {
        axios.get.mockResolvedValueOnce({ data: { id: 3, status: 'waiting', seconds: 7500 } }).mockResolvedValue(answer('waiting'))
        const { seconds } = follow()
        await vi.advanceTimersByTimeAsync(0)
        expect(seconds.value).toBe(7500)
        await vi.advanceTimersByTimeAsync(10_000)
        expect(seconds.value).toBe(null)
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
    it('knows if nobody could be heard, and forgets it with the next transcript', async () => {
        axios.get.mockResolvedValueOnce({ data: { id: 3, status: 'failed', hasNoVoice: true } }).mockResolvedValue(answer('failed'))
        const { fileId, state, hasNoVoice } = follow()
        await vi.advanceTimersByTimeAsync(0)
        expect([state.value, hasNoVoice.value]).toEqual(['failed', true])
        fileId.value = 8
        await vi.advanceTimersByTimeAsync(0)
        expect([state.value, hasNoVoice.value]).toEqual(['failed', false])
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
    it('the page says something if the clean-up has made a second file meanwhile', async () => {
        axios.get.mockResolvedValueOnce(answer('ready')).mockResolvedValue(answer(null))
        // The cursor was in the text for more than an hour: "The more accurate text is ready. It comes as soon as you are done."
        const { state } = follow(() => new Promise((resolve, reject) => { setTimeout(() => reject(Object.assign(new Error('404'), { response: { status: 404 } })), 2 * 3600_000) }))
        const seen = []
        for (let i = 0; i < 2 * 360 + 5; i++) {
            await vi.advanceTimersByTimeAsync(10_000)
            if (seen.at(-1) !== state.value) seen.push(state.value)
        }
        // From "working" to nothing at all, as if the text had come
        expect(seen).not.toEqual(['working', null])
    })
    describe('while it waits for whoever is writing', () => {
        const waiting = () => {
            let isWaiting = true
            let finish
            const fileId = ref(7)
            scope = effectScope()
            const found = scope.run(() => useImprovement(fileId, () => new Promise((resolve) => { finish = resolve }), () => isWaiting))
            return { ...found, fileId, ask: () => { isWaiting = false }, finish: () => finish() }
        }
        it('notices within a minute that it is gone, and nothing has to be deleted', async () => {
            axios.get.mockResolvedValueOnce(answer('ready')).mockResolvedValueOnce(answer('ready')).mockRejectedValueOnce(new Error('503')).mockResolvedValue(answer(null))
            const { state, dismiss, finish } = waiting()
            await vi.advanceTimersByTimeAsync(130_000)
            expect(state.value).toBe('working')
            await vi.advanceTimersByTimeAsync(60_000)
            expect(state.value).toBe('gone')
            finish()
            await vi.advanceTimersByTimeAsync(600_000)
            expect([state.value, axios.get.mock.calls.length]).toEqual(['gone', 4])
            await dismiss()
            expect([state.value, axios.delete.mock.calls.length]).toEqual([null, 0])
        })
        it('does not take the text for gone that is being put in right now', async () => {
            axios.get.mockResolvedValueOnce(answer('ready')).mockResolvedValue(answer(null))
            const { state, ask, finish } = waiting()
            await vi.advanceTimersByTimeAsync(30_000)
            ask()
            await vi.advanceTimersByTimeAsync(120_000)
            expect(state.value).toBe('working')
            finish()
            await vi.advanceTimersByTimeAsync(0)
            expect(state.value).toBe(null)
        })
    })
    it('asks again if the very first question gets no answer', async () => {
        axios.get.mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce(answer('ready')).mockResolvedValue(answer(null))
        const { state, onReady } = follow()
        await vi.advanceTimersByTimeAsync(11_000)
        expect(onReady).toHaveBeenCalledExactlyOnceWith(3)
        expect(state.value).toBe(null)
    })
})
