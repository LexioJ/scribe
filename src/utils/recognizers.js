/**
 * The two recognizers for createRecognizerSwitch(), each in a worker of its own. They say what they hear in one window.
 */
import { generateFilePath, generateUrl } from '@nextcloud/router'
import { WHISPER_MODEL } from './browserModels.js'
import { debug } from './logger.js'
import { SLOW_MS } from './recognizerSwitch.js'

const LOAD_MS = 120_000
/**
 * For loading and the first window. Somebody has pressed "record" and is waiting; it takes about 8 s on a computer that is fast
 * enough. The trial of the settings has the same limit, otherwise it would promise what no recording ever gets.
 */
export const PREPARE_MS = 20_000

const addressOf = (name) => `${generateFilePath('scribe', 'js', `scribe-${name}.worker.mjs`)}?v=${Date.now()}`

function limited(work, ms, what) {
    let timer
    const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`${what}: no answer`)), ms) })
    return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** Starts a worker. Whatever breaks it ends everything somebody is waiting for. */
function startWorker(name, onMessage) {
    const worker = new Worker(addressOf(name), { type: 'module' })
    let breakAll
    const broken = new Promise((resolve, reject) => { breakAll = reject })
    broken.catch(() => {})
    worker.onerror = (event) => breakAll(new Error(event.message || `${name}: the worker does not start`))
    worker.onmessage = ({ data }) => onMessage(data)
    return {
        send: (message) => worker.postMessage(message),
        orBroken: (work) => Promise.race([work, broken]),
        end() {
            breakAll(new Error(`${name}: ended`))
            worker.terminate()
        },
    }
}

/** The first window prepares the graphics card */
async function prepare(hear) {
    // 47 KB that only this needs
    const { TRIAL_LANGUAGE, trialSound } = await import('./trialSound.js')
    await hear(await trialSound(), TRIAL_LANGUAGE)
}

/**
 * @param {string} language
 * @param {{onLost?: () => void}} options the graphics card has gone away
 */
export function createBetterRecognizer(language, { onLost = () => {} } = {}) {
    let worker = null
    let count = 0
    const waiting = new Map()

    function ask(job, data = {}) {
        const id = ++count
        const answer = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }))
        worker.send({ id, job, ...data })
        return worker.orBroken(answer).finally(() => waiting.delete(id))
    }
    const hear = (audio, language) => ask('hear', { audio, ...(language && { language }) })

    return {
        /** Loads it, without trying whether it is fast enough */
        async start() {
            worker = startWorker('better', ({ type, id, answer, error, message }) => {
                if (type === 'lost') {
                    debug('The graphics card has gone away', message)
                    onLost()
                } else if (error !== undefined) {
                    waiting.get(id)?.reject(new Error(error))
                } else {
                    waiting.get(id)?.resolve(answer)
                }
            })
            await ask('load', { language })
        },
        /**
         * Only what is fast enough right now may begin a recording: another program can keep the graphics card busy. The first
         * window prepares the card and takes longer, so the second one counts.
         */
        async load() {
            await limited(this.start().then(() => prepare(hear)), PREPARE_MS, 'Preparing')
            const { hearsRight, TRIAL_LANGUAGE, trialSound } = await import('./trialSound.js')
            const sound = await trialSound()
            const begun = performance.now()
            const { chunks } = await limited(hear(sound, TRIAL_LANGUAGE), SLOW_MS, 'The second window')
            debug('The better recognition needs for a window', `${Math.round(performance.now() - begun)} ms`)
            if (!hearsRight(chunks)) throw new Error('It hears the wrong words')
        },
        hear,
        dispose: () => worker?.end(),
    }
}

/** Whisper Base, with the worker it always has */
export function createWhisperRecognizer(language) {
    let worker = null
    let expected = null

    const answer = (type) => worker.orBroken(new Promise((resolve, reject) => { expected = { type, resolve, reject } }))

    return {
        async load() {
            worker = startWorker('transcription', ({ type, data }) => {
                if (type === expected?.type) expected.resolve(data)
                else if (type === 'error') expected?.reject(new Error(data?.error))
            })
            await limited(answer('ready'), LOAD_MS, 'Whisper')
            const initialized = answer('initialized')
            worker.send({ type: 'init', data: { model: WHISPER_MODEL.id, modelServeUrl: `${window.location.origin}${generateUrl('/apps/scribe/api/models/serve')}`, language } })
            await limited(initialized, LOAD_MS, 'Whisper')
        },
        async hear(audio) {
            const heard = answer('heard')
            worker.send({ type: 'hear', data: { audio } })
            const { error, ...rest } = await heard
            if (error) throw new Error(error)
            return rest
        },
        dispose: () => worker?.end(),
    }
}
