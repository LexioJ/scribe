import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRecognizerSwitch } from '../../src/utils/recognizerSwitch.js'

const RATE = 16000
/** One word every 0.4 s, and each is different: a lost or doubled one is seen at once */
const said = (seconds) => Array.from({ length: Math.floor(seconds / 0.4) }, (_, i) => ({ text: `w${i}`, start: i * 0.4 + 0.05, end: i * 0.4 + 0.35 }))

/**
 * A stand-in: the sound holds its own time, so it knows which words are in a window. What the edge cuts is misheard, and its
 * times are off by a constant, as they are between two models.
 */
function standIn({ takes = () => 1000, loads = 0, off = 0, fails = () => false, scale = 1 } = {}) {
    let count = 0
    const own = {
        windows: [],
        isGone: false,
        load: vi.fn(() => new Promise(resolve => setTimeout(resolve, loads))),
        async hear(audio) {
            const n = count++
            const from = Math.round(audio[0] / scale * 100) / 100
            const to = from + audio.length / RATE
            own.windows.push([Math.round(from), Math.round(to)])
            if (fails(n)) throw new Error('device lost')
            await new Promise(resolve => setTimeout(resolve, takes(n)))
            return { chunks: said(400).filter(({ start, end }) => end > from + 0.1 && start < to - 0.1).map(({ text, start, end }) => ({
                text: ` ${start < from || end > to ? `${text}?` : text}`,
                timestamp: [Math.max(0, start - from + off), Math.min(to - from, end - from + off)],
            })) }
        },
        dispose: vi.fn(() => { own.isGone = true }),
    }
    return own
}

async function record(recognizers, seconds, options = {}) {
    const words = []
    const { during = () => {}, ...others } = options
    const recording = createRecognizerSwitch({ recognizers, onWords: ready => words.push(...ready.words), ...others })
    recording.load().catch(() => {})
    for (let at = 0; at < seconds * RATE; at += RATE / 2) {
        const length = Math.min(RATE / 2, seconds * RATE - at)
        recording.push(Float32Array.from({ length }, (_, i) => (at + i) / RATE))
        await vi.advanceTimersByTimeAsync(500)
        during((at + length) / RATE, recording)
    }
    const end = recording.finish()
    await vi.advanceTimersByTimeAsync(400_000)
    return { text: words.map(({ text }) => text), words, isWhole: await end, recording }
}
const all = (seconds) => said(seconds).map(({ text }) => text)

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }))
afterEach(() => vi.useRealTimers())

describe('one recording, two recognizers', () => {
    it('stays with the first one as long as it is fast enough', async () => {
        const [first, second] = [standIn(), standIn()]
        expect((await record([first, second], 60)).text).toEqual(all(60))
        expect(second.load).not.toHaveBeenCalled()
    })

    it.each([0, 1, 2, 3, 5, 7])('loses and doubles nothing if the first one becomes slow after %i windows', async (n) => {
        const onSwitch = vi.fn()
        const [first, second] = [standIn({ takes: i => i < n ? 1200 : 9000 }), standIn({ takes: () => 2900, loads: 4000, off: 0.08 })]
        expect((await record([first, second], 100, { onSwitch })).text).toEqual(all(100))
        expect(onSwitch.mock.calls).toEqual([['slow']])
        expect(first.isGone).toBe(true)
    })

    it.each([0, 1, 4])('… or gives no answer any more at window %i', async (n) => {
        const onSwitch = vi.fn()
        const [first, second] = [standIn({ takes: i => i < n ? 1200 : 1e9 }), standIn({ takes: () => 2900, loads: 4000, off: -0.08 })]
        expect((await record([first, second], 100, { onSwitch })).text).toEqual(all(100))
        expect(onSwitch.mock.calls).toEqual([['stuck']])
        // The very same window once more
        expect(second.windows[0]).toEqual(first.windows.at(-1))
    })

    it('… or loses the graphics card', async () => {
        const [first, second] = [standIn({ fails: i => i === 3 }), standIn({ takes: () => 2900, loads: 4000 })]
        expect((await record([first, second], 60)).text).toEqual(all(60))
    })

    it('… also if that happens at the very end', async () => {
        const [first, second] = [standIn({ fails: i => i === 2 }), standIn({ takes: () => 2900 })]
        const { text, isWhole } = await record([first, second], 24)
        expect(text).toEqual(all(24))
        expect(isWhole).toBe(true)
    })

    it.each([2, 9.5, 12.5, 20, 41])('… or the graphics card goes away after %s s, whatever is being heard then', async (when) => {
        const onSwitch = vi.fn()
        const [first, second] = [standIn({ takes: () => 1200 }), standIn({ takes: () => 2900, loads: 4000 })]
        const { text } = await record([first, second], 60, { onSwitch, during: (at, recording) => { if (at === when) recording.fail() } })
        expect(text).toEqual(all(60))
        expect(onSwitch.mock.calls).toEqual([['failed']])
    })

    it('… or the second one cannot be loaded either: it says so and writes what it has', async () => {
        const onEnd = vi.fn()
        const [first, second] = [standIn({ fails: i => i === 2 }), standIn()]
        second.load = async () => { throw new Error('no memory') }
        const { text, isWhole } = await record([first, second], 60, { onEnd })
        expect(isWhole).toBe(false)
        expect(onEnd).toHaveBeenCalledTimes(1)
        // The last one was cut off, and nobody has heard it again
        expect(text.map(word => word.replace('?', ''))).toEqual(all(20).slice(0, text.length))
        expect(text.length).toBeGreaterThan(45)
    })

    it('the second one is the last: a window it fails with is tried once more, and then left out', async () => {
        const failing = (...windows) => { const [first, second] = [standIn({ fails: i => i === 0 }), standIn({ fails: i => windows.includes(i) })]; return record([first, second], 60) }
        expect((await failing(1)).text).toEqual(all(60))
        const { text, isWhole } = await failing(1, 2)
        expect(isWhole).toBe(true)
        expect(text.length).toBeGreaterThan(125)
        expect(text.at(-1)).toBe(all(60).at(-1))
        // It is broken
        expect((await failing(...Array.from({ length: 20 }, (_, i) => i + 1))).isWhole).toBe(false)
    })

    it('a computer that has slept: the window is heard once more by the second one', async () => {
        const first = standIn({ takes: i => i === 2 ? 3_600_000 : 1200 })
        expect((await record([first, standIn({ takes: () => 2900 })], 60)).text).toEqual(all(60))
    })

    it('never goes back', async () => {
        const [first, second] = [standIn({ fails: i => i === 1 }), standIn()]
        await record([first, second], 100)
        expect(first.load).toHaveBeenCalledTimes(1)
        expect(first.windows).toHaveLength(2)
    })

    it('sound that comes all at once is heard, also if nothing follows', async () => {
        const words = []
        const only = standIn({ takes: () => 1000 })
        const recording = createRecognizerSwitch({ recognizers: [only], onWords: ready => words.push(...ready.words) })
        const loading = recording.load()
        await vi.advanceTimersByTimeAsync(1)
        await loading
        for (let at = 0; at < 60 * RATE; at += RATE / 4) recording.push(Float32Array.from({ length: RATE / 4 }, (_, i) => (at + i) / RATE))
        await vi.advanceTimersByTimeAsync(20_000)
        expect(only.windows).toHaveLength(7)
        expect(words.map(({ text }) => text)).toEqual(all(60).slice(0, words.length))
        expect(words.length).toBeGreaterThan(125)
    })

    it('one slow window is no reason', async () => {
        const [first, second] = [standIn({ takes: i => i === 3 ? 9000 : 1200 }), standIn()]
        expect((await record([first, second], 60)).text).toEqual(all(60))
        expect(second.load).not.toHaveBeenCalled()
    })

    it('never has both in the memory', async () => {
        const order = []
        const [first, second] = [standIn({ fails: () => true }), standIn()]
        first.dispose = () => order.push('first gone')
        const { load } = second
        second.load = () => { order.push('second loads'); return load() }
        await record([first, second], 20)
        expect(order).toEqual(['first gone', 'second loads'])
    })

    it('says how much is lost if both are too slow, and writes the rest', async () => {
        const onLost = vi.fn()
        const [first, second] = [standIn({ takes: () => 9000 }), standIn({ takes: () => 20_000 })]
        const { text } = await record([first, second], 300, { onLost })
        const lost = onLost.mock.calls.reduce((sum, [seconds]) => sum + seconds, 0)
        expect(lost).toBeGreaterThan(60)
        expect(new Set(text.map(word => word.replace('?', ''))).size).toBeGreaterThan((300 - lost) / 0.4 - 40)
        expect(text.at(-1)).toBe(all(300).at(-1))
    })

    it('tells if nothing works', async () => {
        const { isWhole } = await record([standIn({ fails: () => true }), standIn({ fails: () => true })], 30)
        expect(isWhole).toBe(false)
    })
})

describe('for calls, where somebody knows when people speak', () => {
    const QUIET = 1e-6
    const caller = (options) => standIn({ ...options, scale: QUIET })
    async function call(recognizers, seconds, during, isLoud = () => true) {
        const words = []
        const recording = createRecognizerSwitch({ recognizers, onWords: ready => words.push(...ready.words) })
        recording.load()
        for (let at = 0; at < seconds * RATE; at += RATE / 4) {
            // The first sample tells the stand-in its time, the others how loud it is
            recording.push(Float32Array.from({ length: RATE / 4 }, (_, i) => i === 0 ? at / RATE * QUIET : isLoud(at / RATE) ? 0.1 : 0))
            await vi.advanceTimersByTimeAsync(250)
            during(at / RATE + 0.25, recording)
        }
        const end = recording.finish()
        await vi.advanceTimersByTimeAsync(100_000)
        await end
        return words.map(({ text }) => text)
    }

    it('a pause ends a window at once, and the next one starts afresh', async () => {
        const first = caller()
        expect(await call([first, caller()], 20, (at, recording) => { if (at === 6) recording.endStretch() })).toEqual(all(20))
        expect(first.windows).toEqual([[0, 6], [6, 18], [13, 20]])
    })

    it('… also while the one before is still being heard, and while the recognizers change', async () => {
        const first = caller({ fails: i => i === 1 })
        expect(await call([first, caller({ takes: () => 2900, loads: 4000 })], 60, (at, recording) => { if ([4, 6, 14, 30, 32].includes(at)) recording.endStretch() })).toEqual(all(60))
    })

    it('silence is not heard, and what follows keeps its time', async () => {
        const first = caller()
        const text = await call([first, caller()], 60, (at, recording) => { if (at > 10.5 && at < 40) recording.skipSilence(1) }, at => at < 10 || at >= 40)
        expect(first.windows[0][0]).toBe(0)
        // One window hears the end of the speech, and the next one begins a second before it goes on
        expect(first.windows.findIndex(([from]) => from >= 38)).toBeLessThanOrEqual(2)
        expect(first.windows.filter(([from, to]) => from > 12 && to < 39)).toEqual([])
        const said = text.map(word => parseInt(word.slice(1)))
        expect(said).toEqual([...new Set(said)].sort((a, b) => a - b))
        expect(said).toEqual(expect.arrayContaining(all(60).map(word => parseInt(word.slice(1))).filter(i => i * 0.4 < 9.5 || i * 0.4 > 40)))
        expect(said.filter(i => i * 0.4 > 13 && i * 0.4 < 37)).toEqual([])
    })

    it('… but loud sound is kept, somebody must have been missed', async () => {
        const first = caller()
        expect(await call([first, caller()], 20, (at, recording) => recording.skipSilence(1))).toEqual(all(20))
    })
})

it('any order of trouble, pauses and slowness: every word once', async () => {
    let seed = 7
    const random = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 }
    for (let run = 0; run < 60; run++) {
        const breaksAt = Math.floor(random() * 9)
        const how = Math.floor(random() * 3)
        const lost = 5 + Math.floor(random() * 50) / 2
        const ends = Array.from({ length: 4 }, () => Math.floor(random() * 30) * 2)
        const first = standIn({ takes: i => i >= breaksAt && how === 0 ? 7000 + random() * 5000 : 800 + random() * 3000, fails: i => how === 1 && i === breaksAt, off: random() * 0.1 })
        const second = standIn({ takes: () => 1500 + random() * 3500, loads: random() * 9000, off: random() * 0.1 })
        const { text } = await record([first, second], 60 + random() * 3, { during: (at, recording) => { if (how === 2 && at === lost) recording.fail(); if (ends.includes(at)) recording.endStretch() } })
        const numbers = text.map(word => parseInt(word.slice(1)))
        expect(numbers, `run ${run}`).toEqual([...new Set(numbers)].sort((a, b) => a - b))
        expect(numbers.slice(0, 149), `run ${run}`).toEqual(Array.from({ length: 149 }, (_, i) => i))
    }
}, 60_000)
