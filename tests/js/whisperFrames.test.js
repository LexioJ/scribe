import { describe, expect, it, vi } from 'vitest'
import { lookOnlyAtWindow } from '../../src/utils/whisperFrames.js'

/** As the library calls it: 100 frames a second, although the model has 50 */
const call = async (model, seconds) => { await model.generate({ inputs: 'sound', num_frames: Math.floor(seconds * 16000 / 160) }); return model.asked.at(-1) }
const createModel = () => {
    const asked = []
    return { asked, generate: vi.fn(async function (options) { asked.push({ ...options, isModel: this === asked.model }); return 'answer' }) }
}

describe('Whisper only looks for the words where there is sound', () => {
    it.each([[12, 600], [6.7, 335], [0.4, 20], [30, 1500]])('a window of %d s has %d frames, and what lies behind it is only filled up', async (seconds, frames) => {
        const model = createModel()
        lookOnlyAtWindow(model, () => seconds)
        expect(await call(model, seconds)).toMatchObject({ inputs: 'sound', num_frames: frames })
    })
    it('more than 30 s are cut into pieces by the library: the whole of each one counts', async () => {
        const model = createModel()
        lookOnlyAtWindow(model, () => 48)
        expect((await call(model, 30)).num_frames).toBe(1500)
    })
    it('a library that has the right number already keeps it', async () => {
        const model = createModel()
        lookOnlyAtWindow(model, () => 12)
        await model.generate({ num_frames: 600 })
        await model.generate({ inputs: 'sound' })
        expect(model.asked.map(({ num_frames: frames }) => frames)).toEqual([600, undefined])
    })
    it('the model gets everything else as before, and so does whoever asks it', async () => {
        const model = createModel()
        model.asked.model = model
        lookOnlyAtWindow(model, () => 12)
        expect(await model.generate({ language: 'de', num_frames: 1200 })).toBe('answer')
        expect(model.asked[0]).toEqual({ language: 'de', num_frames: 600, isModel: true })
    })
})
