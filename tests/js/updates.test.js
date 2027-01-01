import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The real object for requests, only the network is a stand-in
import axios from '@nextcloud/axios'
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
const tellError = vi.hoisted(() => vi.fn())
vi.mock('../../src/utils/tell.js', () => ({ tellError }))

import '../../src/utils/lateParts.js'
import { isUpdating, loadWithOwnMessage } from '../../src/utils/updates.js'
import { isWithoutAnswer } from '../../src/composables/useConnection.js'
import { downloadModel } from '../../src/utils/modelCache.js'

const PAGE = '<!DOCTYPE html>\n<html class="ng-csp"><head><title>Nextcloud</title></head></html>'
const answer = (status, data) => { axios.defaults.adapter = async (config) => ({ status, data, headers: {}, config }) }

describe('while Nextcloud is being updated', () => {
    it.each(['get', 'post', 'put', 'delete'])('a web page is no answer of ours: %s', async (method) => {
        answer(200, PAGE)
        const err = await axios[method]('/x').catch(err => err)
        expect(isUpdating(err)).toBe(true)
        expect(err.response.status).toBe(503)
    })
    it('also if somebody decides on their own which status is right, as the notes of a call do', async () => {
        answer(200, PAGE)
        await expect(axios.put('/x', {}, { validateStatus: code => code === 200 || code === 409 })).rejects.toThrow('web page')
    })
    it.each([['our own answer', { id: 3 }], ['nothing, as for a stored file', ''], ['a list of files', '<?xml version="1.0"?><d:multistatus/>'], ['a text about it', 'What is <html>?']])('everything else counts: %s', async (name, data) => {
        answer(200, data)
        expect((await axios.get('/x')).data).toEqual(data)
    })
    it('other errors stay what they are', async () => {
        expect([isUpdating(new Error('offline')), isUpdating({ response: { status: 500 } }), isUpdating({ response: { status: 503 } })]).toEqual([false, false, true])
    })
    it.each([502, 504])('%i comes from something in front of the server: that is as good as no connection, and the server has refused nothing', async (status) => {
        axios.defaults.adapter = async (config) => { throw Object.assign(new Error(`Request failed with status code ${status}`), { config, request: {}, response: { status, data: '<h1>Bad Gateway</h1>', headers: {}, config } }) }
        const err = await axios.put('/x', 'sound').catch(err => err)
        expect([isWithoutAnswer(err), err.response, isUpdating(err)]).toEqual([true, undefined, false])
    })
    it('whatever the server itself refuses stays as it is', async () => {
        axios.defaults.adapter = async (config) => { throw Object.assign(new Error('507'), { config, request: {}, response: { status: 507, data: '', headers: {}, config } }) }
        const err = await axios.put('/x', 'sound').catch(err => err)
        expect([isWithoutAnswer(err), err.response.status]).toEqual([false, 507])
    })
    it('a web page is not kept in place of the model', async () => {
        const put = vi.fn()
        vi.stubGlobal('caches', { open: async () => ({ put }) })
        vi.stubGlobal('fetch', async () => new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }))
        await expect(downloadModel()).rejects.toThrow()
        expect(put).not.toHaveBeenCalled()
        vi.unstubAllGlobals()
    })
})

describe('a part that has another name since the update', () => {
    beforeEach(() => { vi.useFakeTimers(); tellError.mockClear() })
    afterEach(() => { vi.advanceTimersByTime(2000); vi.useRealTimers() })
    const fail = (file) => window.dispatchEvent(Object.assign(new Event('vite:preloadError'), { payload: new Error(`Failed to fetch dynamically imported module: https://cloud.example.org/apps/${file}`) }))

    it('says so once, although it consists of several files', () => {
        fail('scribe/js/FilePicker-a.js')
        fail('scribe/js/other-b.js')
        expect(tellError).toHaveBeenCalledOnce()
        expect(tellError.mock.calls[0][0]).toMatch(/reload the page/)
        vi.advanceTimersByTime(2000)
        fail('scribe/js/FilePicker-a.js')
        expect(tellError).toHaveBeenCalledTimes(2)
    })
    it('says nothing about other apps, and nothing twice if the place tells it itself', async () => {
        fail('deck/js/x.js')
        await expect(loadWithOwnMessage(async () => { fail('scribe/js/TalkApp-a.js'); throw new Error('gone') })).rejects.toThrow('gone')
        expect(tellError).not.toHaveBeenCalled()
        fail('scribe/js/mountTalk-a.js')
        expect(tellError).toHaveBeenCalledOnce()
    })
})
