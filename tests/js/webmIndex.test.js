import { describe, expect, it, vi, afterEach } from 'vitest'
import { fetchHead, lacksIndex, makeIndex, withIndex } from '../../src/utils/webmIndex.js'

const UNKNOWN = [0x01, ...Array(7).fill(0xff)]
const size = n => [0x01, 0, 0, 0, 0, n >> 16 & 255, n >> 8 & 255, n & 255]
const make = (id, body, length = size(body.length)) => [...id, ...length, ...body]
const block = (offset, ...sound) => make([0xa3], [0x81, offset >> 8, offset & 255, 0x80, ...sound])
const HEAD = make([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d])
const INFO = make([0x15, 0x49, 0xa9, 0x66], [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40])
const TRACKS = make([0x16, 0x54, 0xae, 0x6b], [0xd7, 0x81, 0x01])
/** As the browser records: nothing knows how long it is. A cluster for every second, with two blocks. */
const cluster = (ms, isOpen = true) => make([0x1f, 0x43, 0xb6, 0x75], [...make([0xe7], [ms >> 16 & 255, ms >> 8 & 255, ms & 255]), ...block(0, ms / 1000, 1), ...block(500, ms / 1000, 2)], isOpen ? UNKNOWN : undefined)
const record = (seconds, isOpen) => new Uint8Array([...HEAD, 0x18, 0x53, 0x80, 0x67, ...UNKNOWN, ...INFO, ...TRACKS, ...Array.from({ length: seconds }, (_, i) => cluster(i * 1000, isOpen)).flat()])
const join = (bytes, { header, clusters }) => new Uint8Array([...header, ...clusters.flatMap(({ from, to }) => [...bytes.subarray(from, to)])])
const find = (bytes, id, from = 0) => { for (let i = from; i < bytes.length; i++) if (id.every((b, j) => bytes[i + j] === b)) return i; return -1 }
const read = (bytes, at, length) => bytes.subarray(at, at + length).reduce((n, b) => n * 256 + b, 0)

describe('a recording gets its length and a list of places', () => {
    it.each([['as Chrome writes it', true], ['with the size of every piece', false]])('%s', (name, isOpen) => {
        const bytes = record(22, isOpen)
        const made = makeIndex(bytes)
        expect(made.seconds).toBeCloseTo(21.52)
        const now = join(bytes, made)
        const duration = find(now, [0x44, 0x89])
        expect(new DataView(now.buffer).getFloat64(duration + 10)).toBeCloseTo(21_520)
        // Every place leads to a cluster with its time
        const segment = find(now, [0x18, 0x53, 0x80, 0x67]) + 12
        const places = []
        for (let at = find(now, [0xb3, 0x01]); at >= 0; at = find(now, [0xb3, 0x01], at + 1)) {
            const place = find(now, [0xf1, 0x01], at)
            places.push([read(now, at + 9, 6), segment + read(now, place + 9, 6)])
        }
        expect(places.map(([time]) => time)).toEqual([0, 5000, 10_000, 15_000, 20_000])
        for (const [time, at] of places) {
            expect([...now.subarray(at, at + 4)]).toEqual([0x1f, 0x43, 0xb6, 0x75])
            expect(read(now, at + 12 + 9, 3)).toBe(time)
        }
        // The sound is the same, byte for byte
        const begin = find(bytes, [0x1f, 0x43, 0xb6, 0x75])
        expect(Buffer.compare(Buffer.from(now.subarray(made.header.length)), Buffer.from(bytes.subarray(begin)))).toBe(0)
        expect([lacksIndex(bytes), lacksIndex(now)]).toEqual([true, false])
        // Done twice, nothing is there twice
        expect(find(join(now, makeIndex(now)), [0x44, 0x89], duration + 1)).toBe(-1)
    })
    it('was cut off in the middle: what is whole stays', () => {
        const bytes = record(8).subarray(0, -4)
        expect(makeIndex(bytes).seconds).toBeCloseTo(7.02)
    })
    // Every recording of Scribe ends behind the first byte of a piece: it is put together before the recorder has sent the last one
    it.each([['as Chrome writes it', true], ['with the size of every piece', false]])('… wherever that is, %s', (name, isOpen) => {
        const all = record(8, isOpen)
        const second = find(all, [0x1f, 0x43, 0xb6, 0x75], find(all, [0x1f, 0x43, 0xb6, 0x75]) + 1)
        for (let length = second; length <= all.length; length++) {
            const bytes = all.subarray(0, length)
            const made = makeIndex(bytes)
            const now = join(bytes, made)
            expect(lacksIndex(now)).toBe(false)
            // Two blocks in every second, and all that are whole are still there
            const blocks = Array.from({ length: 8 }, (_, i) => [[0, i, 1], [500, i, 2]]).flat().filter(([offset, i, n]) => find(bytes, block(offset, i, n)) >= 0)
            expect(blocks.every(([offset, i, n]) => find(now, block(offset, i, n)) >= 0)).toBe(true)
            const [offset, i] = blocks.at(-1)
            expect(made.seconds).toBeCloseTo(i + offset / 1000 + .02)
        }
    })
    it.each([['sound of another kind', new Uint8Array([0xff, 0xfb, 0x90, 0x44, 1, 2, 3])], ['nothing', new Uint8Array()], ['only a beginning', record(0)], ['text', new TextEncoder().encode('sound')], ['zeros', new Uint8Array(50)]])('%s stays as it was, and nobody loses it', async (name, bytes) => {
        const blob = new Blob([bytes])
        blob.arrayBuffer ??= async () => bytes.buffer
        expect(await withIndex(blob)).toBe(blob)
    })
    it('a damaged number that claims to be billions of bytes long: nobody waits for that', () => {
        const bytes = record(8)
        const scale = find(bytes, [0x2a, 0xd7, 0xb1])
        bytes.set([0x02, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], scale + 3)
        const began = performance.now()
        expect(() => makeIndex(bytes)).toThrow()
        expect(performance.now() - began).toBeLessThan(15_000)
    }, 30_000)
    it('files from other programs bring what a player needs', () => expect(lacksIndex(new Uint8Array([0x49, 0x44, 0x33, 4]))).toBe(false))
})

describe('the beginning of a file', () => {
    afterEach(() => vi.unstubAllGlobals())
    it('is enough, also if the server sends everything', async () => {
        const pieces = Array.from({ length: 100 }, () => new Uint8Array(10_000).fill(7))
        const read = vi.fn(async () => pieces.length ? { done: false, value: pieces.pop() } : { done: true })
        const fetch = vi.fn(async () => ({ ok: true, body: { getReader: () => ({ read }) } }))
        vi.stubGlobal('fetch', fetch)
        expect((await fetchHead('/x.webm')).length).toBe(70_000)
        expect(read).toHaveBeenCalledTimes(7)
        expect(fetch.mock.calls[0][1].headers.Range).toBe('bytes=0-65535')
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    })
    it('a file that is gone', async () => {
        vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }))
        await expect(fetchHead('/x.webm')).rejects.toMatchObject({ status: 404 })
    })
})
