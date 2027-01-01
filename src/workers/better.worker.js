/**
 * The better recognition (BETTER_MODEL), with a library of its own beside the one of Whisper Base, so that Whisper cannot change.
 * It says what it hears in one window, nothing else: the page puts the windows together, see utils/recognizerSwitch.js.
 *
 * Nothing comes from outside, and nothing is loaded here: the files have to be in the cache of the browser before.
 */
import { BETTER_MODEL } from '../utils/browserModels.js'

const folder = globalThis.location.href.replace(/[^/]*$/, '')
const originalFetch = globalThis.fetch.bind(globalThis)
globalThis.fetch = async (request, options) => {
    const { href, origin } = new URL(request?.url ?? request, folder)
    // The library also asks whether there is something newer than in the cache, and for files that do not exist
    if (/^https:\/\/huggingface\.co\//.test(href)) return await globalThis.caches.match(href) ?? new Response('', { status: 404 })
    if (origin !== globalThis.location.origin && !/^(blob|data):/.test(href)) throw new Error(`Refused: ${href}`)
    return originalFetch(request, options)
}

/**
 * Only for reading. The library keeps some files under another name than the one it finds, and deletes the old one. Then they
 * counted as not loaded, and the next recording took Whisper.
 */
const readOnly = {
    match: (key) => globalThis.caches.match(key),
    put: async () => {},
    delete: async () => false,
}

let recognize = null

async function load({ language: spoken }) {
    const { env, pipeline } = await import('transformers-4')
    env.allowLocalModels = false
    env.allowRemoteModels = true // the names in the cache, see fetch() above
    env.useBrowserCache = false
    env.useCustomCache = true
    env.customCache = readOnly
    env.useWasmCache = false
    const { wasm } = env.backends.onnx
    const ownFile = (name) => `${folder}${name}?v=${env.version}`
    // vite.config.js puts them next to this worker. Without this, the library loads them from cdn.jsdelivr.net.
    wasm.wasmPaths = { mjs: ownFile('ort-wasm-simd-threaded.jspi.mjs'), wasm: ownFile('ort-wasm-simd-threaded.jspi.wasm') }
    wasm.numThreads = 1
    wasm.proxy = false
    const { id, revision } = BETTER_MODEL
    const asr = await pipeline('automatic-speech-recognition', id, { revision, device: 'webgpu', dtype: 'q4f16' })
    recognize = (audio, language = spoken) => asr(audio, { language, return_timestamps: 'word' })
    // The graphics card can go away at any time: a new driver, sleep, too little memory. Then it may never answer again.
    Promise.resolve(env.backends.onnx.webgpu?.device)
        .then(device => device?.lost)
        .then(info => info && globalThis.postMessage({ type: 'lost', message: `${info.reason}: ${info.message}` }))
        .catch(() => {})
}

/** @param {{audio: Float32Array, language?: string}} data language: another one than that of the recording, for the trial sound */
async function hear({ audio, language }) {
    const { text, chunks = [] } = await recognize(audio, language)
    const words = chunks.map(({ text: word, timestamp }) => ({ text: ` ${word.trim()}`, timestamp }))
    return { chunks: words.length || !text?.trim() ? words : [{ text: ` ${text.trim()}`, timestamp: [null, null] }] }
}

const jobs = { load, hear }
globalThis.addEventListener('message', async ({ data: { id, job, ...data } }) => {
    try {
        globalThis.postMessage({ type: 'answer', id, answer: await jobs[job](data) ?? null })
    } catch (err) {
        globalThis.postMessage({ type: 'answer', id, error: String(err?.message ?? err) })
    }
})
