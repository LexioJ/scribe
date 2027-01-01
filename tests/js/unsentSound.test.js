// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const net = vi.hoisted(() => ({ cut: () => null, recordings: new Map(), files: new Map(), count: 0, isOff: false }))
const lost = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' })
/** The server, with a network that can be cut before a request arrives, or before its answer comes back */
const ask = async (work) => {
    const cut = net.cut()
    await new Promise(resolve => setTimeout(resolve))
    if (cut === 'before') throw lost()
    const answer = work()
    if (cut === 'behind') throw lost()
    if (answer.status >= 400) throw Object.assign(new Error(answer.status), { response: answer })
    return answer
}
const idOf = url => Number(url.match(/recordings\/(\d+)/)?.[1])
vi.mock('@nextcloud/router', () => ({ generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))
vi.mock('@nextcloud/axios', () => ({ default: {
    get: (url, { params }) => ask(() => ({ data: [...net.recordings.values()].find(({ fileId }) => fileId === params.fileId) ?? null })),
    post: (url, body) => ask(() => {
        if (net.isOff) return { status: 409 }
        if (!url.endsWith('/finish')) {
            const same = [...net.recordings.values()].find(({ key, chunks, fileId }) => key === body.key && !chunks.size && fileId === null)
            if (same) return { data: { id: same.id } }
            net.recordings.set(++net.count, { id: net.count, key: body.key, chunks: new Map(), fileId: null })
            return { data: { id: net.count } }
        }
        const own = net.recordings.get(idOf(url))
        if (!own || own.fileId !== null || own.chunks.size !== body.chunks) return { status: own && own.fileId === null ? 409 : 404 }
        Object.assign(own, { fileId: body.fileId, details: body })
        return { data: {} }
    }),
    put: (url, sound) => ask(() => { if (!net.recordings.has(idOf(url))) return { status: 404 }; net.recordings.get(idOf(url)).chunks.set(Number(url.split('/').pop()), sound); return { data: {} } }),
    delete: url => ask(() => { net.recordings.delete(idOf(url)); return { data: {} } }),
} }))
vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), debug: vi.fn(), error: vi.fn() }))
vi.mock('../../src/utils/webmIndex.js', () => ({ withIndex: async (blob) => { if (blob.size < 3) throw new Error('No WebM'); return blob } }))
import { bringRecording, bringSound, FOR_TEXT, FOR_USER } from '../../src/utils/unsentSound.js'

const kept = (count, part = FOR_TEXT, without = []) => ({
    sounds: Array.from({ length: count }, (_, number) => ({ part, number })).filter(({ number }) => !without.includes(number)),
    readSound: async ({ number }) => new Blob([`<${number}>`]),
})
const read = blob => new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob) })
const heard = async ({ chunks }) => (await Promise.all([...chunks].sort(([a], [b]) => a - b).map(([, sound]) => read(sound)))).join('')
const details = { fileId: 7, turns: [], live: [], language: 'de' }
const started = () => [...net.recordings.values()].filter(({ fileId }) => fileId !== null)
beforeEach(() => Object.assign(net, { cut: () => null, recordings: new Map(), files: new Map(), count: 0, isOff: false }))

describe('for the more accurate text', () => {
    it('sends all of it from the beginning, and only once', async () => {
        expect(await bringSound(details, kept(3))).toBe(true)
        expect(await bringSound(details, kept(3))).toBe(true)
        expect(started()).toHaveLength(1)
        expect(await heard(started()[0])).toBe('<0><1><2>')
        expect(started()[0].details).toEqual({ ...details, chunks: 3 })
    })
    it('behind a gap nobody can read it, and without a beginning there is nothing', async () => {
        await bringSound(details, kept(5, FOR_TEXT, [3]))
        expect(await heard(started()[0])).toBe('<0><1><2>')
        net.recordings.clear()
        expect(await bringSound(details, kept(5, FOR_TEXT, [0]))).toBe(false)
        expect(await bringSound(details, kept(5, FOR_USER))).toBe(false)
        expect(net.recordings.size).toBe(0)
    })
    it('switched off meanwhile: the text is there, nobody waits any longer', async () => {
        net.isOff = true
        expect(await bringSound(details, kept(3))).toBe(false)
    })
    it('whatever gets lost on the way, in the end the server works on one recording with every piece', async () => {
        for (let seed = 1; seed <= 150; seed++) {
            vi.useFakeTimers()
            Object.assign(net, { recordings: new Map(), count: 0 })
            let dice = seed
            const roll = () => { dice = (dice * 1103515245 + 12345) % 2147483648; return dice / 2147483648 }
            for (let i = 0; i < 3; i++) roll()
            net.cut = () => [null, null, null, null, 'before', 'behind'][Math.floor(roll() * 6)]
            let [isDone, begun] = [false, null]
            // Somebody closes the page now and then, and the next one goes on
            for (let tries = 0; !isDone && tries < 30; tries++) {
                const sending = bringSound(details, kept(12), begun, (now) => { begun = now }).catch(() => false)
                await vi.runAllTimersAsync()
                isDone = await sending
                if (!isDone && roll() < 0.1) net.recordings.delete(begun?.id)
            }
            vi.useRealTimers()
            expect(isDone, `seed ${seed}`).toBe(true)
            expect(started(), `seed ${seed}`).toHaveLength(1)
            expect(await heard(started()[0]), `seed ${seed}`).toBe(Array.from({ length: 12 }, (_, i) => `<${i}>`).join(''))
        }
    }, 60_000)
})

describe('the recording for the user', () => {
    const files = { createAudio: vi.fn(async (title, blob) => ({ title, fileId: 9, content: await read(blob) })) }
    it('is one file, also if its end is missing', async () => {
        expect(await bringRecording('Diktat', kept(3, FOR_USER), files)).toEqual({ title: 'Diktat', fileId: 9, content: '<0><1><2>' })
        expect(files.createAudio.mock.calls[0].slice(2)).toEqual([expect.any(Function), { isUnique: true }])
    })
    it('nothing was kept: no empty file', async () => {
        files.createAudio.mockClear()
        expect(await bringRecording('Diktat', kept(3, FOR_TEXT), files)).toBeNull()
        expect(files.createAudio).not.toHaveBeenCalled()
    })
})

it('a server whose answers all get lost: its places are not used up', async () => {
    // The first request only asks, the second one begins
    let asked = 0
    net.cut = () => ++asked % 2 ? null : 'behind'
    const own = { ...kept(2), key: '0f8fad5b-d9cb-469f-a165-70867728950e' }
    const before = net.recordings.size
    for (let i = 0; i < 5; i++) await bringSound({ fileId: 99 }, own).catch(() => {})
    net.cut = () => null
    expect(await bringSound({ fileId: 99 }, own)).toBe(true)
    expect(net.recordings.size - before).toBe(1)
})
