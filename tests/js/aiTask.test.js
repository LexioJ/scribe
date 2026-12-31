import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const axios = vi.hoisted(() => ({}))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateOcsUrl: (path) => path, generateUrl: (path) => path }))
vi.mock('@nextcloud/auth', () => ({ getRequestToken: () => 'token' }))

import { runTextTask } from '../../src/composables/useAiTask.js'
import { isUnreachable } from '../../src/composables/useReachable.js'

const reply = (status, output) => ({ data: { ocs: { data: { task: { id: 5, status, output: output && { output } } } } } })
let send
/** One request, which the browser also delivers while the page is being closed */
const isDeleted = () => {
    expect(send).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith('/taskprocessing/task/5', expect.objectContaining({ method: 'DELETE', keepalive: true, headers: expect.objectContaining({ requesttoken: 'token' }) }))
}

beforeEach(() => {
    vi.useFakeTimers()
    axios.post = vi.fn(async () => ({ data: { id: 5 } }))
    send = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('fetch', send)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('runTextTask', () => {
    const away = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
    it('bears a computer that sleeps, also if the network was gone before and comes back later', async () => {
        let isAway = true
        axios.get = vi.fn(async () => { if (isAway) throw away(); return reply('STATUS_SUCCESSFUL', 'Fertig') })
        const result = runTextTask('Hallo', { signal: new AbortController().signal })
        await vi.advanceTimersByTimeAsync(4000)
        vi.setSystemTime(Date.now() + 3600_000)
        await vi.advanceTimersByTimeAsync(3000)
        isAway = false
        await vi.advanceTimersByTimeAsync(3000)
        expect(await result).toBe('Fertig')
        isDeleted()
    })
    it('deletes the task later if there is no connection right now: the text would stay on the server', async () => {
        let isAway = true
        send = vi.fn(async () => { if (isAway) throw new TypeError('Failed to fetch'); return { ok: true } })
        vi.stubGlobal('fetch', send)
        axios.get = vi.fn(async () => reply('STATUS_RUNNING'))
        const controller = new AbortController()
        const result = runTextTask('Hallo', { signal: controller.signal }).catch(({ message }) => message)
        await vi.advanceTimersByTimeAsync(4000)
        controller.abort(new Error('Not needed any more'))
        // Nobody waits for that
        expect(await result).toBe('Not needed any more')
        await vi.advanceTimersByTimeAsync(60_000)
        const tries = send.mock.calls.length
        expect(tries).toBeGreaterThan(1)
        isAway = false
        await vi.advanceTimersByTimeAsync(20_000)
        expect(send.mock.calls.length).toBe(tries + 1)
        // It is gone, so nobody asks again
        await vi.advanceTimersByTimeAsync(600_000)
        expect(send.mock.calls.length).toBe(tries + 1)
    })
    it('… but not for ever, and not if the server has refused it', async () => {
        axios.get = vi.fn(async () => reply('STATUS_SUCCESSFUL', 'Fertig'))
        send = vi.fn(async () => { throw new TypeError('Failed to fetch') })
        vi.stubGlobal('fetch', send)
        const ask = () => runTextTask('Hallo', { signal: new AbortController().signal })
        ask()
        await vi.advanceTimersByTimeAsync(2 * 3600_000)
        const tries = send.mock.calls.length
        await vi.advanceTimersByTimeAsync(3600_000)
        expect(send.mock.calls.length).toBe(tries)
        send = vi.fn(async () => ({ ok: false, status: 404 }))
        vi.stubGlobal('fetch', send)
        ask()
        await vi.advanceTimersByTimeAsync(3600_000)
        expect(send).toHaveBeenCalledOnce()
    })

    describe('says that there is no connection', () => {
        const ask = (signal = new AbortController().signal) => runTextTask('Hallo', { signal }).catch(({ message }) => message)
        it('after ten seconds without an answer, and no longer once it is back', async () => {
            let isAway = true
            axios.get = vi.fn(async () => { if (isAway) throw away(); return reply('STATUS_RUNNING') })
            const controller = new AbortController()
            ask(controller.signal)
            await vi.advanceTimersByTimeAsync(12_000)
            expect(isUnreachable.value).toBe(false)
            await vi.advanceTimersByTimeAsync(2000)
            expect(isUnreachable.value).toBe(true)
            isAway = false
            await vi.advanceTimersByTimeAsync(3000)
            expect(isUnreachable.value).toBe(false)
            controller.abort()
        })
        it('also if a request just hangs, or Nextcloud is being updated', async () => {
            const controller = new AbortController()
            axios.get = vi.fn((url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))))
            ask(controller.signal)
            await vi.advanceTimersByTimeAsync(13_100)
            expect(isUnreachable.value).toBe(true)
            controller.abort()
            expect(isUnreachable.value).toBe(false)
            axios.post = vi.fn(async () => { throw Object.assign(new Error('503'), { response: { status: 503 } }) })
            const other = new AbortController()
            ask(other.signal)
            await vi.advanceTimersByTimeAsync(10_100)
            expect(isUnreachable.value).toBe(true)
            other.abort()
        })
        it('not while the server is slow to take the task: it has been reached', async () => {
            let take
            axios.post = vi.fn(() => new Promise((resolve) => { take = resolve }))
            const controller = new AbortController()
            ask(controller.signal)
            await vi.advanceTimersByTimeAsync(30_000)
            expect(isUnreachable.value).toBe(false)
            controller.abort()
            take({ data: { id: 5 } })
            await vi.advanceTimersByTimeAsync(0)
        })
        it('not while the AI simply needs long', async () => {
            const controller = new AbortController()
            axios.get = vi.fn(async () => reply('STATUS_RUNNING'))
            ask(controller.signal)
            await vi.advanceTimersByTimeAsync(300_000)
            expect(isUnreachable.value).toBe(false)
            controller.abort()
        })
        it('as long as one of several tasks has no answer, and not after giving up', async () => {
            axios.get = vi.fn(async () => { throw away() })
            const first = new AbortController()
            ask(first.signal)
            const last = ask()
            await vi.advanceTimersByTimeAsync(20_000)
            first.abort()
            expect(isUnreachable.value).toBe(true)
            await vi.advanceTimersByTimeAsync(110_000)
            expect([await last, isUnreachable.value]).toEqual(['Network Error', false])
        })
    })
    it('… but nobody waits for ever without a network', async () => {
        axios.get = vi.fn(async () => { throw away() })
        const result = runTextTask('Hallo', { signal: new AbortController().signal }).catch(({ message }) => message)
        await vi.advanceTimersByTimeAsync(125_000)
        expect(await result).toBe('Network Error')
        isDeleted()
    })

    it('waits for the answer and deletes the task', async () => {
        axios.get = vi.fn().mockResolvedValueOnce(reply('STATUS_RUNNING')).mockResolvedValueOnce(reply('STATUS_SUCCESSFUL', ' Fertig '))
        const result = runTextTask('Hallo', { signal: new AbortController().signal })
        await vi.advanceTimersByTimeAsync(6000)
        expect(await result).toBe('Fertig')
        isDeleted()
        // The server decides which AI it is
        expect(axios.post).toHaveBeenCalledWith('/apps/scribe/api/ai-tasks', { input: 'Hallo' })
    })

    it('treats an empty answer as a failure', async () => {
        axios.get = vi.fn(async () => reply('STATUS_SUCCESSFUL', ''))
        const result = expect(runTextTask('Hallo', { signal: new AbortController().signal })).rejects.toThrow()
        await vi.advanceTimersByTimeAsync(3000)
        await result
    })

    it('deletes the task when aborted, also if it is running', async () => {
        axios.get = vi.fn(async () => reply('STATUS_RUNNING'))
        const controller = new AbortController()
        const result = expect(runTextTask('Hallo', { signal: controller.signal })).rejects.toThrow()
        await vi.advanceTimersByTimeAsync(1000)
        controller.abort()
        await result
        isDeleted()
        expect(axios.post).toHaveBeenCalledOnce()
    })

    it('also deletes the task if it was aborted before the server has told its number', async () => {
        let answer
        // As in a browser: the request can be given up, but the server has it already
        axios.post = vi.fn((url, body, { signal } = {}) => new Promise((resolve, reject) => {
            answer = resolve
            signal?.addEventListener('abort', () => reject(new Error('given up')))
        }))
        axios.get = vi.fn()
        const controller = new AbortController()
        const result = expect(runTextTask('Hallo', { signal: controller.signal })).rejects.toThrow()
        controller.abort()
        answer({ data: { id: 5 } })
        await vi.advanceTimersByTimeAsync(0)
        await result
        expect(axios.get).not.toHaveBeenCalled()
        isDeleted()
    })

    it('leaves nothing on the server when the page is closed', async () => {
        axios.get = vi.fn(async () => reply('STATUS_RUNNING'))
        const controller = new AbortController()
        const result = runTextTask('Hallo', { signal: controller.signal }).catch(() => {})
        await vi.advanceTimersByTimeAsync(1000)
        window.dispatchEvent(new Event('pagehide'))
        isDeleted()
        controller.abort()
        await result
        send.mockClear()
        window.dispatchEvent(new Event('pagehide'))
        expect(send).not.toHaveBeenCalled()
    })

    it('an update of Nextcloud does not end it: asks again, and creates one task', async () => {
        const update = Object.assign(new Error('update'), { response: { status: 503 } })
        axios.post = vi.fn().mockRejectedValueOnce(update).mockResolvedValue({ data: { id: 5 } })
        axios.get = vi.fn().mockRejectedValueOnce(update).mockRejectedValueOnce(update).mockResolvedValue(reply('STATUS_SUCCESSFUL', 'Fertig'))
        const result = runTextTask('Hallo', { signal: new AbortController().signal })
        await vi.advanceTimersByTimeAsync(15_000)
        expect(await result).toBe('Fertig')
        expect(axios.post).toHaveBeenCalledTimes(2)
        isDeleted()
    })
    it('… but not for ever, and other errors count at once', async () => {
        axios.post = vi.fn().mockRejectedValue(Object.assign(new Error('update'), { response: { status: 503 } }))
        const result = expect(runTextTask('Hallo', { signal: new AbortController().signal })).rejects.toThrow('update')
        await vi.advanceTimersByTimeAsync(130_000)
        await result
        axios.post = vi.fn().mockRejectedValue(Object.assign(new Error('refused'), { response: { status: 409 } }))
        await expect(runTextTask('Hallo', { signal: new AbortController().signal })).rejects.toThrow('refused')
        expect(axios.post).toHaveBeenCalledOnce()
    })
})
