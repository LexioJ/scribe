/** The model has a place for every 20 ms of 30 s, and shorter sound is filled up with silence */
const FRAMES_PER_SECOND = 50
const MAX_SECONDS = 30

/**
 * Transformers.js 3.8.1 takes 100 frames a second for the times of the words. So it looked as far into the silence behind a
 * window as the window is long, and in some windows it found all words at the end of that silence. Then nobody knew any more
 * what the window before had already, and sentences stood there twice.
 *
 * @param {{generate: Function}} model of the pipeline
 * @param {() => number} getSeconds how long the sound is that is being recognized
 */
export function lookOnlyAtWindow(model, getSeconds) {
    const generate = model.generate
    model.generate = function (options) {
        if (typeof options?.num_frames !== 'number') return generate.call(this, options)
        const frames = Math.floor(Math.min(getSeconds(), MAX_SECONDS) * FRAMES_PER_SECOND)
        return generate.call(this, { ...options, num_frames: Math.min(options.num_frames, frames) })
    }
}
