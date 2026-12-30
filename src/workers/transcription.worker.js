/**
 * Transcription Worker for Nextcloud Scribe
 *
 * Uses Transformers.js v3 for browser-based transcription
 * Models are served from Nextcloud instead of HuggingFace CDN
 *
 * Version: 3.8.1 migration from @xenova/transformers to @huggingface/transformers
 */

import { lookOnlyAtWindow } from '../utils/whisperFrames.js'
import { createJoint } from '../utils/whisperJoint.js'
import { dropSounds } from '../utils/whisperWords.js'

// Polyfill Node.js modules and browser globals BEFORE importing transformers.js
// This MUST be at the top level, before any imports

// Polyfill for window in worker context (needed by @huggingface/transformers v3)
if (typeof window === 'undefined') {
  self.window = self
  self.globalThis = self
}

// Polyfill Node.js modules
if (typeof globalThis.process === 'undefined') {
  globalThis.process = { env: {} }
}
if (typeof globalThis.fs === 'undefined') {
  globalThis.fs = null
}
if (typeof globalThis.path === 'undefined') {
  globalThis.path = null
}

// Dynamic import with initialization promise
let pipeline, env, RawImage
let initializationPromise

// Base URL for the model-serving API, passed in from the main thread via the
// 'init' message (computed there with @nextcloud/router's generateUrl, which
// workers can't call directly since they have no OC context). Falls back to
// the index.php-prefixed path, since pretty-URL rewrites can drop query strings.
let modelServeBaseUrl = `${self.location.origin}/index.php/apps/scribe/api/models/serve`

async function initializeTransformers() {
  try {
    console.log('[Transcription Worker] Dynamically importing @huggingface/transformers...')
    const transformers = await import('@huggingface/transformers')
    pipeline = transformers.pipeline
    env = transformers.env
    RawImage = transformers.RawImage

    // Configure environment now that it's loaded
    // Transformers.js will use its internal fetch which we've overridden below
    // The custom fetch handler will redirect all requests to our Nextcloud API
    env.allowLocalModels = false        // Don't use browser's local file system
    env.allowRemoteModels = true         // Allow remote models (custom fetch handles redirection)
    env.useBrowserCache = true           // Cache in browser for performance

    // Without this, the library loads its program from cdn.jsdelivr.net.
    // vite.config.js puts the files next to this worker.
    // Not `new URL(name, import.meta.url)`: Vite would try to resolve that itself.
    const folder = globalThis.location.href.replace(/[^/]*$/, '')
    const ownFile = (name) => `${folder}${name}?v=${env.version}`
    env.backends.onnx.wasm.wasmPaths = {
      mjs: ownFile('ort-wasm-simd-threaded.jsep.mjs'),
      wasm: ownFile('ort-wasm-simd-threaded.jsep.wasm'),
    }

    // Note: We DON'T set remoteHost/remotePathTemplate because:
    // 1. Transformers.js URL construction has issues with model IDs containing slashes
    // 2. Our custom fetch handler below intercepts ALL HuggingFace URLs
    // 3. The custom fetch uses query parameter endpoint which works correctly

    // Debug logging to verify configuration
    console.log('[Transcription Worker] Env configured:', {
        allowLocalModels: env.allowLocalModels,
        allowRemoteModels: env.allowRemoteModels,
        useBrowserCache: env.useBrowserCache,
    })
    console.log('[Transcription Worker] Using custom fetch to redirect HuggingFace URLs to Nextcloud API')
    console.log('[Transcription Worker] Transformers.js v3 imported and configured successfully')
  } catch (error) {
    console.error('[Transcription Worker] Failed to initialize transformers:', error)
    throw error
  }
}

// Start initialization immediately
initializationPromise = initializeTransformers()

// Custom fetch to intercept HuggingFace CDN requests and redirect to local Nextcloud API
const setupLocalModelFetch = () => {
  const originalFetch = globalThis.fetch

  globalThis.fetch = async (url, options) => {
    // Only intercept HuggingFace URLs
    if (typeof url === 'string' && url.includes('huggingface.co')) {
      try {
        const urlObj = new URL(url)

        // Validate domain - must end with huggingface.co (prevents evilhuggingface.co)
        if (!urlObj.hostname.endsWith('huggingface.co')) {
          throw new Error('Invalid HuggingFace domain')
        }

        // Parse HuggingFace URL structure:
        // https://huggingface.co/Xenova/whisper-base/resolve/main/model.onnx
        // Parts: ['', 'Xenova', 'whisper-base', 'resolve', 'main', 'model.onnx']
        const parts = urlObj.pathname.split('/').filter(p => p.length > 0)

        // Validate URL structure: /{org}/{model}/resolve/{revision}/{file}
        // Must have at least: org, model, resolve, revision, file
        if (parts.length < 5 || parts[2] !== 'resolve') {
          throw new Error('Invalid HuggingFace URL structure')
        }

        // Extract and validate model ID (e.g., 'Xenova/whisper-base')
        const org = parts[0]
        const modelName = parts[1]
        const modelId = `${org}/${modelName}`

        // Whitelist validation - allow both Xenova and onnx-community models
        const allowedNamespaces = ['Xenova', 'xenova', 'onnx-community']
        if (!allowedNamespaces.includes(org)) {
          throw new Error(`Model namespace '${org}' is not allowed. Only Xenova and onnx-community models are supported.`)
        }

        // Extract and validate filename (everything after 'resolve/revision/')
        const filename = parts.slice(4).join('/')

        // Prevent path traversal attacks in filename
        if (filename.includes('..') || filename.includes('\0') || filename.includes('\\')) {
          throw new Error('Invalid filename: path traversal detected')
        }

        // Prevent absolute paths in filename
        if (filename.startsWith('/')) {
          throw new Error('Invalid filename: absolute paths not allowed')
        }

        // Validate filename extension - only allow specific model file types
        const allowedExtensions = ['.onnx', '.json', '.txt', '.bin', '.md']
        const hasValidExtension = allowedExtensions.some(ext => filename.endsWith(ext))
        if (!hasValidExtension) {
          throw new Error(`Invalid file type: ${filename}. Only ${allowedExtensions.join(', ')} files are allowed.`)
        }

        // Validate filename doesn't contain suspicious patterns
        if (/[<>:"|?*\x00-\x1f]/.test(filename)) {
          throw new Error('Invalid filename: contains forbidden characters')
        }

        // Build local Nextcloud API URL using query parameters
        // Path-based routing doesn't work with model IDs containing slashes
        const localUrl = `${modelServeBaseUrl}?id=${encodeURIComponent(modelId)}&filename=${encodeURIComponent(filename)}`

        console.log(`[Transcription Worker] Redirecting to local model:`, localUrl)
        console.log(`[Transcription Worker] Validated: org=${org}, model=${modelName}, file=${filename}`)

        // Fetch from local Nextcloud API (no CDN fallback)
        const response = await originalFetch(localUrl, options)
        // During an update, Nextcloud answers with a web page. The library would keep it in place of the model.
        if (/text\/html/.test(response.headers.get('Content-Type') ?? '')) throw new Error('Nextcloud answers with a web page')
        return response
      } catch (error) {
        console.error('[Transcription Worker] URL validation error:', error)
        throw new Error(`Failed to validate HuggingFace URL: ${error.message}`)
      }
    }

    // Non-HuggingFace URLs pass through
    return originalFetch(url, options)
  }
}

// Setup custom fetch immediately
setupLocalModelFetch()

// Worker state
let whisperPipeline = null
let recognizedSeconds = 0 // of the sound the pipeline is working on
let joint = createJoint()
let currentModel = 'Xenova/whisper-base'
// Forced decoding language (e.g. 'de'), set via the init message from the
// user's configured language; null keeps Whisper's auto-detect. Forcing the
// language clearly beats auto-detect in recognition quality.
let currentLanguage = null
let isInitializing = false
let isInitialized = false

// Serialization for 'transcribe' messages: the main thread posts a new audio
// window roughly every WINDOW_SIZE seconds (see useClientSideTranscription.js),
// but WASM inference of the previous window can take longer than that. The ONNX session behind
// whisperPipeline is not reentrant, so running two transcribe() calls
// concurrently corrupts it ("memory access out of bounds"). Only one window
// is ever in flight; if another arrives while busy, it replaces whatever was
// queued (there's no point transcribing a stale window once a newer one is
// available) rather than queuing unboundedly.
let isTranscribing = false
let pendingWindow = null
// Set while the main thread waits for all queued windows to be done
let flushRequested = false
// Set if the sound behind the last window will never come
let releaseRequested = false

const SUPPORTED_MODELS = {
  'Xenova/whisper-base': {
    size: 74,
    diarization: 'onnx-community/pyannote-segmentation-3.0',
    diarizationSize: 1.5
  }
}

// Processing parameters
// STRIDE only applies to transformers.js-internal chunking of oversized
// inputs (>30s emergency flushes); normal windows arrive pre-sized from the
// main thread (see WINDOW_SIZE/OVERLAP_S in useClientSideTranscription.js).
const STRIDE = 5 // seconds overlap
const SAMPLE_RATE = 16000 // Hz
const RETRY_SILENCE_S = 0.5

/**
 * Send progress update to main thread
 */
function reportProgress(progress, status) {
  self.postMessage({
    type: 'progress',
    data: { progress, status }
  })
}

/**
 * Send transcription segment to main thread
 */
function sendSegment(text, start, end, speaker, words) {
  self.postMessage({
    type: 'segment',
    data: {
      text: text.trim(),
      start: parseFloat(start.toFixed(2)),
      end: parseFloat(end.toFixed(2)),
      speaker,
      words
    }
  })
}

/**
 * If nothing real is left, there is no segment, rather than an empty or
 * garbage-only one. The speaker is assigned later. The words only help with
 * their times, and if nothing was filtered out of the text.
 */
function toSegment(ready) {
  const text = (ready?.words ?? []).map(word => word.text).join(' ')
  const filteredText = collapseRepeatedPhrases(dropSounds(text))
  if (!filteredText) return null
  const areUseful = text === filteredText && ready.words.every(word => word.start !== null)
  return { text: filteredText, start: ready.start, end: ready.end, speaker: null, words: areUseful ? ready.words : null }
}

function sendWords(ready) {
  const segment = toSegment(ready)
  if (segment) sendSegment(segment.text, segment.start, segment.end, segment.speaker, segment.words)
  return segment
}

/** No window will hear these words once more */
function sendHeld() {
  sendWords(joint.release())
  self.postMessage({ type: 'held', data: null })
}

/**
 * Send error to main thread
 */
function sendError(error) {
  self.postMessage({
    type: 'error',
    data: { error: error.message || String(error) }
  })
}

/**
 * Initialize Whisper pipeline for speech-to-text
 */
async function initWhisper(modelName, progressCallback) {
  // Wait for transformers to be initialized
  await initializationPromise

  reportProgress(0, `Loading Whisper model: ${modelName}...`)

  console.log(`[Transcription Worker] Initializing Whisper model: ${modelName}`)
  console.log(`[Transcription Worker] Loading from Nextcloud API (no CDN fallback)`)

  // Initialize automatic-speech-recognition pipeline
  //
  // device is forced to 'wasm', NOT 'webgpu': q8-quantized (Xenova v2-era)
  // Whisper models on the WebGPU backend are a known-broken combination in
  // transformers.js v3 — quantized ops aren't properly supported on WebGPU
  // and silently produce garbage logits (deterministic multilingual gibberish
  // tokens with timestamps past the audio length), verified live by feeding a
  // clean reference recording directly to the worker. The pipeline loads
  // "successfully" under WebGPU, so there's no load error to trigger a
  // fallback — this has to be a load-time device choice, not a catch-block
  // recovery. Re-enabling WebGPU requires serving fp16/fp32 model variants
  // (WebGPU needs those, not q8).
  whisperPipeline = await pipeline('automatic-speech-recognition', modelName, {
    progress_callback: (progress) => {
      if (progress.status === 'downloading') {
        const percent = progress.progress || 0
        reportProgress(
          Math.round(percent * 0.7), // 70% for Whisper model
          `Loading Whisper model: ${Math.round(percent)}%`
        )
      } else if (progress.status === 'loading') {
        reportProgress(70, 'Loading Whisper model into memory...')
      }
    },
    dtype: 'q8', // Quantized for efficiency; only safe/correct on the wasm device (see above)
    device: 'wasm'
  })
  lookOnlyAtWindow(whisperPipeline.model, () => recognizedSeconds)

  reportProgress(75, 'Whisper model loaded')
  console.log(`[Transcription Worker] Whisper model loaded successfully`)
  return whisperPipeline
}

/**
 * Initialize the pipeline
 */
async function initialize(modelName = 'Xenova/whisper-base') {
  if (isInitializing) {
    throw new Error('Initialization already in progress')
  }

  if (isInitialized && currentModel === modelName) {
    reportProgress(100, 'Already initialized')
    return { success: true }
  }

  isInitializing = true
  currentModel = modelName

  try {
    const modelConfig = SUPPORTED_MODELS[modelName]
    if (!modelConfig) {
      throw new Error(`Unsupported model: ${modelName}`)
    }

    reportProgress(0, 'Initializing transcription worker...')

    // Initialize Whisper
    await initWhisper(modelName)

    isInitialized = true
    isInitializing = false

    reportProgress(100, 'Transcription worker ready')

    return {
      success: true,
      model: modelName,
      diarization: modelConfig.diarization
    }
  } catch (error) {
    isInitializing = false
    isInitialized = false
    throw error
  }
}

/**
 * Collapse Whisper's classic repetition loop: on windows that are mostly
 * silence/near-silence, the model can get stuck regenerating the same phrase
 * over and over (e.g. the same sentence 16x in one window). Splits text into
 * sentence-ish units and drops any unit that's identical (case/whitespace
 * normalized) to the immediately preceding one — since every consecutive
 * repeat gets dropped as it's encountered, this collapses a repeated run of
 * any length down to a single occurrence, not just a fixed cap.
 * @param {string} text - Aggregated window text (already special-token-filtered)
 * @returns {string} Text with consecutive repeated sentences collapsed
 */
function collapseRepeatedPhrases(text) {
  const units = text.split(/(?<=[.!?"])\s+/).map(u => u.trim()).filter(Boolean)
  const result = []
  let prevNormalized = null

  for (const unit of units) {
    const normalized = unit.toLowerCase().replace(/\s+/g, ' ').trim()
    if (normalized === prevNormalized) {
      continue // Drop the repeat
    }
    prevNormalized = normalized
    result.push(unit)
  }

  return result.join(' ')
}

const countWords = (text) => (text ?? '').split(/\s+/).filter(Boolean).length

/**
 * True if there is clearly more speech in the window than recognized words.
 * Normal speech has 2-3 words per second; the limit is far below that.
 */
function isSuspiciouslyShort(text, audio) {
  const loudSeconds = countLoudSeconds(audio)
  return loudSeconds >= 3 && countWords(text) < loudSeconds * 0.7
}

function countLoudSeconds(audio) {
  const frame = SAMPLE_RATE / 10
  let loudFrames = 0
  for (let i = 0; i + frame <= audio.length; i += frame) {
    let energy = 0
    for (let k = i; k < i + frame; k++) energy += audio[k] ** 2
    if (Math.sqrt(energy / frame) > 0.01) loudFrames++
  }
  return loudFrames / 10
}

/**
 * Transcribe audio buffer
 *
 * Note: This returns text with timestamps but no speaker labels.
 * People are assigned in useSession.
 */
async function transcribe(audioData, startTime = 0, stitchFrom = 0, goesOn = false) {
  // Wait for transformers to be initialized
  await initializationPromise

  if (!isInitialized || !whisperPipeline) {
    throw new Error('Worker not initialized. Call init first.')
  }

  try {
    reportProgress(0, 'Starting transcription...')

    // Validate audio data
    if (!(audioData instanceof Float32Array)) {
      throw new Error('Audio data must be Float32Array')
    }

    const audioDuration = audioData.length / SAMPLE_RATE
    const windowEndTime = startTime + audioDuration

    reportProgress(
      0,
      `Transcribing window (${startTime.toFixed(1)}s - ${windowEndTime.toFixed(1)}s)`
    )

    // The main thread sends bounded windows (~WINDOW_SIZE seconds), so this is
    // a single inference call; chunk_length_s/stride_s only kick in for the
    // rare oversized flush (buffer-overflow emergency path can send up to 120s).
    const recognize = (audio) => {
      recognizedSeconds = audio.length / SAMPLE_RATE
      return whisperPipeline(audio, {
      chunk_length_s: 30,
      stride_s: STRIDE,
      language: currentLanguage || null, // null = Whisper auto-detect
      task: 'transcribe',
      return_timestamps: 'word', // Word timestamps drive overlap stitching below
      dtype: 'q8',
        // Mitigates (does not eliminate) Whisper's classic repetition loop on
        // windows that are mostly silence/near-silence: caps how many times
        // any 3-token sequence may repeat during generation. Verified against
        // the installed @huggingface/transformers source (models.js reads
        // generation_config.no_repeat_ngram_size unconditionally, and
        // pipelines.js's _call_whisper spreads all extra kwargs straight into
        // generation_config), so this option is genuinely plumbed through to
        // Whisper's generate() call, not silently ignored.
        //
        // condition_on_prev_tokens (the other generation-side option suggested
        // for this) does NOT exist anywhere in this transformers.js version's
        // Whisper generation code (grepped models/whisper/generation_whisper.js
        // and models.js) — there is nothing to set, so we rely on the
        // post-processing collapseRepeatedPhrases() below for the rest of the
        // mitigation instead of a second generation-side knob.
        no_repeat_ngram_size: 3
      })
    }
    let result = await recognize(audioData)
    let paddingS = 0

    // Whisper Base sometimes gives up after a word or two when a window starts
    // in the middle of a word. The same audio works with a little silence first.
    if (isSuspiciouslyShort(result.text, audioData)) {
      const padded = new Float32Array(RETRY_SILENCE_S * SAMPLE_RATE + audioData.length)
      padded.set(audioData, RETRY_SILENCE_S * SAMPLE_RATE)
      const retried = await recognize(padded)
      if (countWords(retried.text) > countWords(result.text)) {
        result = retried
        paddingS = RETRY_SILENCE_S
      }
    }

    // Aggregate the whole window into ONE segment, not one per Whisper chunk.
    // return_timestamps: 'word' above returns one chunk per word; emitting a
    // 'segment' message per chunk meant the app's two-stage buffer (which
    // treats successive segment messages for the same speaker as
    // self-correction replacements) saw each word overwrite the previous
    // one, so only the last word of each window ever survived to the doc.
    //
    // The window's head repeats OVERLAP_S seconds that were already transcribed
    // (kept as acoustic context); the joint knows what is written already.
    let ready = null
    if (result.chunks?.length || !result.text) {
      const loudSeconds = (from, to) => countLoudSeconds(audioData.subarray(Math.round((from - startTime) * SAMPLE_RATE), Math.round((to - startTime) * SAMPLE_RATE)))
      ready = joint.add(result.chunks ?? [], { start: startTime, end: windowEndTime, stitchFrom, padding: paddingS, goesOn, loudSeconds })
    } else if (stitchFrom <= startTime) {
      // No word timestamps available: only safe to use the flat text when
      // there's no overlap to stitch out
      sendWords(joint.release())
      ready = { words: [{ text: result.text, start: null, end: null }], start: startTime, end: windowEndTime }
    }
    const segment = sendWords(ready)
    const segments = segment ? [segment] : []
    // If this worker breaks, only the page can still write it
    self.postMessage({ type: 'held', data: toSegment(joint.waiting()) })

    reportProgress(100, 'Transcription complete')

    return {
      success: true,
      segments,
      duration: audioDuration
    }
  } catch (error) {
    sendError(error)
    throw error
  }
}

/**
 * Detect whether an inference error indicates the ONNX session/WASM memory
 * is corrupted and needs the pipeline recreated before it's safe to use again.
 * @param {Error} error - The error thrown by transcribe()
 * @returns {boolean} True if the pipeline should be disposed and reinitialized
 */
function isMemoryCorruptionError(error) {
  const message = error?.message || String(error)
  return /memory/i.test(message) || /out of bounds/i.test(message)
}

/**
 * Dispose and recreate the Whisper pipeline for the currently configured model.
 * Used to self-heal after a memory-corruption error, since continuing to use
 * the same ONNX session after such an error tends to fail again immediately.
 */
async function reinitializePipeline() {
  reportProgress(0, 'Recovering transcription pipeline after a memory error...')
  try {
    if (whisperPipeline) {
      try {
        whisperPipeline.dispose()
      } catch (disposeError) {
        console.warn('[Transcription Worker] Failed to dispose corrupted pipeline', disposeError)
      }
      whisperPipeline = null
    }
    isInitialized = false
    await initWhisper(currentModel)
    isInitialized = true
    reportProgress(100, 'Transcription pipeline recovered')
  } catch (reinitError) {
    isInitialized = false
    sendError(new Error(`Failed to recover transcription pipeline: ${reinitError.message}`))
  }
}

/**
 * Serialized entry point for 'transcribe' messages. Ensures only one
 * transcribe() call is ever in flight against the (non-reentrant) ONNX
 * session, self-heals the pipeline on memory-corruption errors, and drains
 * a single pending window queued while busy (see isTranscribing/pendingWindow).
 * @param {Float32Array} audio - Audio window to transcribe
 * @param {number} startTime - Start time offset in seconds
 */
async function runTranscription(audio, startTime, stitchFrom = 0, goesOn = false) {
  isTranscribing = true
  // Iterative drain (not recursive): process the given window, then keep
  // processing whatever single window is queued in pendingWindow until it's
  // empty, all under one isTranscribing=true scope. pendingWindow is a
  // single-slot queue (a newer window always replaces an older queued one,
  // see the 'transcribe' message handler), so this loop is bounded by however
  // many replacements land while we're busy — it can't grow unbounded.
  let currentAudio = audio
  let currentStartTime = startTime
  let currentStitchFrom = stitchFrom
  let currentGoesOn = goesOn

  try {
    while (true) {
      try {
        await transcribe(currentAudio, currentStartTime, currentStitchFrom, currentGoesOn)
        self.postMessage({ type: 'transcription_complete' })
      } catch (error) {
        // transcribe() already reported this error to the main thread via sendError.
        if (isMemoryCorruptionError(error)) {
          await reinitializePipeline()
        }
      }

      if (!pendingWindow) {
        break
      }
      const next = pendingWindow
      pendingWindow = null
      currentAudio = next.audio
      currentStartTime = next.startTime
      currentStitchFrom = next.stitchFrom || 0
      currentGoesOn = next.goesOn
    }
  } finally {
    isTranscribing = false
    if (releaseRequested || flushRequested) {
      releaseRequested = false
      sendHeld()
    }
    if (flushRequested) {
      flushRequested = false
      self.postMessage({ type: 'flushed' })
    }
  }
}

/**
 * Cleanup and free memory
 */
function cleanup() {
  if (whisperPipeline) {
    whisperPipeline.dispose()
    whisperPipeline = null
  }

  isInitialized = false
  currentModel = 'Xenova/whisper-base'
  isTranscribing = false
  pendingWindow = null
  joint = createJoint()

  // Force garbage collection if available
  if (global.gc) {
    global.gc()
  }

  reportProgress(100, 'Worker cleaned up')
}

/**
 * Handle messages from main thread
 */
self.addEventListener('message', async (event) => {
  const { type, data } = event.data

  try {
    switch (type) {
      case 'init':
        const { model, options, modelServeUrl, language } = data
        if (modelServeUrl) {
          modelServeBaseUrl = modelServeUrl
        }
        currentLanguage = language || null
        const result = await initialize(model)
        self.postMessage({ type: 'initialized', data: result })
        break

      case 'transcribe':
        const { audio, startTime, stitchFrom, goesOn } = data
        if (isTranscribing) {
          if (pendingWindow) {
            reportProgress(0, 'Dropped a queued transcription window: inference is still busy with an earlier window')
          }
          pendingWindow = { audio, startTime, stitchFrom, goesOn }
          break
        }
        await runTranscription(audio, startTime, stitchFrom, goesOn)
        break

      case 'flush':
        if (isTranscribing) {
          flushRequested = true
        } else {
          sendHeld()
          self.postMessage({ type: 'flushed' })
        }
        break

      case 'release':
        if (isTranscribing) {
          releaseRequested = true
        } else {
          sendHeld()
        }
        break

      case 'cleanup':
        cleanup()
        self.postMessage({ type: 'cleanup_complete' })
        break

      default:
        sendError(new Error(`Unknown message type: ${type}`))
    }
  } catch (error) {
    sendError(error)
  }
})

// Signal worker is ready after transformers is initialized
initializationPromise.then(() => {
  self.postMessage({ type: 'ready' })
}).catch((error) => {
  sendError(error)
})
