import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const axios = vi.hoisted(() => ({}))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateOcsUrl: (path) => path }))
vi.mock('@nextcloud/auth', () => ({ getRequestToken: () => 'token' }))

import { runTextTask } from '../../src/composables/useAiTask.js'

const reply = (status, output) => ({ data: { ocs: { data: { task: { id: 5, status, output: output && { output } } } } } })
let send
/** One request, which the browser also delivers while the page is being closed */
const isDeleted = () => {
    expect(send).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith('/taskprocessing/task/5', expect.objectContaining({ method: 'DELETE', keepalive: true, headers: expect.objectContaining({ requesttoken: 'token' }) }))
}

beforeEach(() => {
    vi.useFakeTimers()
    axios.post = vi.fn(async () => reply('STATUS_SCHEDULED'))
    send = vi.fn(async () => ({ ok: true }))
    vi.stubGlobal('fetch', send)
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('runTextTask', () => {
    it('waits for the answer and deletes the task', async () => {
        axios.get = vi.fn().mockResolvedValueOnce(reply('STATUS_RUNNING')).mockResolvedValueOnce(reply('STATUS_SUCCESSFUL', ' Fertig '))
        const result = runTextTask('Hallo', { signal: new AbortController().signal })
        await vi.advanceTimersByTimeAsync(6000)
        expect(await result).toBe('Fertig')
        isDeleted()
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
        answer(reply('STATUS_SCHEDULED'))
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
})
