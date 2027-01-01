import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const axios = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))

import { startAudioUpload } from '../../src/composables/useAudioUpload.js'

let recorder
beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('MediaRecorder', class {
        state = 'inactive'
        constructor() { recorder = this }
        start() { this.state = 'recording' }
        stop() {
            this.state = 'inactive'
            // The rest arrives after stop()
            setTimeout(() => { this.say('rest'); this.onstop() }, 5)
        }
        say(data) { this.ondataavailable({ data: { size: data.length, data } }) }
    })
    axios.post.mockReset().mockImplementation(async (url) => ({ data: url.endsWith('/recordings') ? { id: 3 } : {} }))
    axios.put.mockReset().mockResolvedValue({})
    axios.delete.mockReset().mockResolvedValue({})
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const details = { fileId: 7, turns: [], live: [], hasHeadings: true, isEdited: false, language: 'de' }
const sent = () => axios.put.mock.calls.map(([url, { data }]) => [Number(url.split('/').pop()), data])

describe('audio upload', () => {
    it('sends every piece in order, then finishes', async () => {
        const upload = startAudioUpload({})
        recorder.say('one')
        recorder.say('two')
        const done = upload.finish(details)
        await vi.runAllTimersAsync()
        expect(await done).toBe(true)
        expect(sent()).toEqual([[0, 'one'], [1, 'two'], [2, 'rest']])
        expect(axios.post).toHaveBeenLastCalledWith('/apps/scribe/api/recordings/3/finish', { ...details, chunks: 3, duration: expect.any(Number) })
    })

    it('nothing leaves the page before it is known that it may', async () => {
        let answer
        const upload = startAudioUpload({}, () => {}, () => new Promise(resolve => { answer = resolve }))
        recorder.say('one')
        recorder.say('two')
        await vi.advanceTimersByTimeAsync(20_000)
        expect(axios.post).not.toHaveBeenCalled()
        answer(true)
        const done = upload.finish(details)
        await vi.runAllTimersAsync()
        expect([await done, sent()]).toEqual([true, [[0, 'one'], [1, 'two'], [2, 'rest']]])
    })
    it('and never if it may not', async () => {
        const upload = startAudioUpload({}, () => {}, async () => false)
        recorder.say('one')
        await vi.advanceTimersByTimeAsync(10)
        recorder.say('two')
        const done = upload.finish(details)
        await vi.runAllTimersAsync()
        expect([await done, axios.post.mock.calls, axios.put.mock.calls, axios.delete.mock.calls]).toEqual([false, [], [], []])
    })
    it('as long as nobody knows, it asks again with the next piece', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const mayLeave = vi.fn(async () => true).mockRejectedValueOnce(new Error('away'))
        const upload = startAudioUpload({}, () => {}, mayLeave)
        recorder.say('one')
        await vi.advanceTimersByTimeAsync(10)
        expect(axios.post).not.toHaveBeenCalled()
        recorder.say('two')
        await vi.advanceTimersByTimeAsync(10)
        expect([mayLeave.mock.calls.length, sent()]).toEqual([2, [[0, 'one'], [1, 'two']]])
        upload.cancel()
    })

    it('the recorder fails when it is stopped: the recording ends all the same', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const upload = startAudioUpload({})
        recorder.stop = () => { throw new Error('broken') }
        expect(() => upload.stop()).not.toThrow()
        const done = upload.finish(details)
        await vi.runAllTimersAsync()
        expect(await done).toBe(false)
    })

    it('says how long the sound is, without pauses: the server drops text behind its end', async () => {
        const upload = startAudioUpload({})
        recorder.pause = () => { recorder.state = 'paused' }
        recorder.resume = () => { recorder.state = 'recording' }
        await vi.advanceTimersByTimeAsync(20_000)
        upload.pause()
        upload.pause()
        await vi.advanceTimersByTimeAsync(60_000)
        upload.resume()
        await vi.advanceTimersByTimeAsync(5_000)
        const done = upload.finish(details)
        await vi.runAllTimersAsync()
        await done
        expect(axios.post.mock.calls.at(-1)[1].duration).toBeCloseTo(25)

        // Finished in the middle of a pause
        const other = startAudioUpload({})
        recorder.pause = () => { recorder.state = 'paused' }
        await vi.advanceTimersByTimeAsync(3_000)
        other.pause()
        await vi.advanceTimersByTimeAsync(9_000)
        other.finish(details)
        await vi.runAllTimersAsync()
        expect(axios.post.mock.calls.at(-1)[1].duration).toBeCloseTo(3)
    })

    it('knows whether the browser has ended the recorder by itself, because then the rest is missing', async () => {
        const upload = startAudioUpload({})
        upload.stop()
        await vi.runAllTimersAsync()
        expect(upload.hasEndedEarly()).toBe(false)
        const broken = startAudioUpload({})
        recorder.stop()
        await vi.runAllTimersAsync()
        broken.stop()
        expect(broken.hasEndedEarly()).toBe(true)
    })

    it('repeats a piece after a short network failure', async () => {
        axios.put.mockRejectedValueOnce(new Error('offline'))
        const upload = startAudioUpload({})
        recorder.say('one')
        await vi.advanceTimersByTimeAsync(10)
        const done = upload.finish(details)
        await vi.runAllTimersAsync()
        expect(await done).toBe(true)
        expect(sent()).toEqual([[0, 'one'], [0, 'one'], [1, 'rest']])
    })

    it('gives up without disturbing and deletes the sound', async () => {
        axios.put.mockRejectedValue(new Error('offline'))
        const upload = startAudioUpload({})
        recorder.say('one')
        const done = upload.finish(details)
        await vi.runAllTimersAsync()
        expect(await done).toBe(false)
        expect(axios.delete).toHaveBeenCalledWith('/apps/scribe/api/recordings/3')
    })

    describe('nothing else is left of the recording', () => {
        it('a slow line: it goes on as long as pieces arrive', async () => {
            axios.put.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 20_000, {})))
            const upload = startAudioUpload({})
            for (let i = 0; i < 10; i++) recorder.say(`${i}`)
            const done = upload.finish(details, { isAllThereIs: true })
            await vi.runAllTimersAsync()
            expect(await done).toBe(true)
            expect([sent().length, axios.delete.mock.calls.length]).toEqual([11, 0])
        })
        it('the server is away for a minute', async () => {
            const began = Date.now()
            axios.put.mockImplementation(async () => { if (Date.now() - began < 60_000) throw new Error('offline'); return {} })
            const upload = startAudioUpload({})
            recorder.say('one')
            const done = upload.finish(details, { isAllThereIs: true })
            await vi.runAllTimersAsync()
            expect([await done, axios.delete.mock.calls.length]).toEqual([true, 0])
        })
        it('… or for good: that has an end as well', async () => {
            axios.put.mockRejectedValue(new Error('offline'))
            const upload = startAudioUpload({})
            recorder.say('one')
            const began = Date.now()
            const done = upload.finish(details, { isAllThereIs: true })
            let after = null
            done.then(() => { after = Date.now() - began })
            await vi.advanceTimersByTimeAsync(200_000)
            expect([await done, after > 100_000, after < 180_000]).toEqual([false, true, true])
        })
    })

    it('deletes the sound when cancelled', async () => {
        const upload = startAudioUpload({})
        recorder.say('one')
        await vi.advanceTimersByTimeAsync(10)
        const cancelled = upload.cancel()
        await vi.runAllTimersAsync()
        await cancelled
        expect(axios.delete).toHaveBeenCalledTimes(1)
        expect(sent()).toHaveLength(1)
    })

    it('waits while Nextcloud is being updated: every piece arrives, also if the recording ends meanwhile', async () => {
        const isAway = () => Date.now() - began < 13_000
        const began = Date.now()
        const refuse = () => Promise.reject(Object.assign(new Error('update'), { response: { status: 503 } }))
        const [post, put] = [axios.post.getMockImplementation(), async () => ({})]
        axios.post.mockImplementation((...args) => isAway() ? refuse() : post(...args))
        axios.put.mockImplementation((...args) => isAway() ? refuse() : put(...args))
        const upload = startAudioUpload({})
        recorder.say('one')
        await vi.advanceTimersByTimeAsync(3000)
        const done = upload.finish(details)
        await vi.advanceTimersByTimeAsync(15_000)
        expect(await done).toBe(true)
        expect(sent()).toEqual([[0, 'one'], [1, 'rest']])
        expect(axios.delete).not.toHaveBeenCalled()
    })
})

describe('the server has begun, but its answer about that got lost', () => {
    const lost = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
    const gone = () => Object.assign(new Error('404'), { response: { status: 404 } })
    beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
    async function finish(...answers) {
        axios.post.mockImplementation(async (url) => {
            if (url.endsWith('/recordings')) return { data: { id: 3 } }
            const answer = answers.length > 1 ? answers.shift() : answers[0]
            if (answer) throw answer()
            return {}
        })
        const done = startAudioUpload({}).finish(details)
        await vi.runAllTimersAsync()
        return done
    }

    it('asked again it does not know this recording any more: then it works on it, and nothing is deleted', async () => {
        expect(await finish(lost, gone)).toBe(true)
        expect(axios.delete).not.toHaveBeenCalled()
    })
    it('no answer at all: the sound stays there, because the server may work on it', async () => {
        expect(await finish(lost)).toBe(false)
        expect(axios.delete).not.toHaveBeenCalled()
    })
    it('nor does its beginning take another place: every try has the same key, and every recording its own', async () => {
        const keys = []
        axios.post.mockImplementation(async (url, body) => { if (url.endsWith('/recordings')) keys.push(body.key); throw lost() })
        for (let i = 0; i < 2; i++) {
            const done = startAudioUpload({}).finish(details)
            await vi.runAllTimersAsync()
            await done
        }
        expect(keys.length).toBeGreaterThan(3)
        expect(new Set(keys).size).toBe(2)
        keys.forEach(key => expect(key).toMatch(/^[a-z0-9-]{16,64}$/))
    })
    it.each([524, 500])('an error that does not say whether it was done (%i)', async (status) => {
        expect(await finish(() => Object.assign(new Error(status), { response: { status } }))).toBe(false)
        expect(axios.delete).not.toHaveBeenCalled()
    })
    it('it takes longer than anybody waits: the sound it is joining right now is not deleted', async () => {
        axios.post.mockImplementation(url => url.endsWith('/recordings') ? Promise.resolve({ data: { id: 3 } }) : new Promise(() => {}))
        const upload = startAudioUpload({})
        const done = upload.finish(details)
        await vi.advanceTimersByTimeAsync(40_000)
        expect([await done, upload.isUnclear()]).toEqual([false, true])
        expect(axios.delete).not.toHaveBeenCalled()
    })
    it('it never knew it: that is a refusal, as before', async () => {
        expect(await finish(gone)).toBe(false)
        expect(axios.delete).toHaveBeenCalledOnce()
    })
})
