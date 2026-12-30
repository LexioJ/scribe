// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { Tensor, WhisperForConditionalGeneration } from '@huggingface/transformers'
import { lookOnlyAtWindow } from '../../src/utils/whisperFrames.js'

// The model has 1,500 places for 30 s. Here it hears a word every 0.5 s, up to the end of a window of 12 s.
const PLACES = 1500
const WORDS = 24
const attention = new Float32Array(WORDS * PLACES).map((_, i) => 0.001 + (i * 7919 % 97) / 1e5)
for (let word = 0; word < WORDS; word++) attention.fill(0.5, word * PLACES + word * 25, word * PLACES + word * 25 + 25)

const findTimes = frames => Array.from(WhisperForConditionalGeneration.prototype._extract_token_timestamps.call(
    { config: { median_filter_width: 7, decoder_layers: 1 } },
    { cross_attentions: [[new Tensor('float32', attention.slice(), [1, 1, WORDS, PLACES])]], sequences: new Tensor('int64', new BigInt64Array(WORDS + 1), [1, WORDS + 1]) },
    [[0, 0]], frames,
).data).slice(1)

// If this fails after an update: the library may count its frames in another way now. If it halves the number itself, ours is halved
// twice, and every word in the second half of a window is lost. Then lookOnlyAtWindow() has to go.
it('the library takes our number of frames as it is, and finds every word of the window', async () => {
    const model = { generate: vi.fn() }
    const generate = model.generate
    lookOnlyAtWindow(model, () => 12)
    await model.generate({ num_frames: 1200 })
    findTimes(generate.mock.calls[0][0].num_frames).forEach((time, word) => expect(Math.abs(time - word * 0.5)).toBeLessThan(0.2))
})
