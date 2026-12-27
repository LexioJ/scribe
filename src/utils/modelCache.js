/**
 * The Whisper model in the browser cache.
 *
 * Transformers.js stores model files in this cache under their Hugging Face
 * URL. Writing the same entries lets the settings page load a model in advance;
 * the files themselves always come from the user's own Nextcloud.
 */
import { generateUrl } from '@nextcloud/router'
import { WHISPER_MODEL } from './whisperModel.js'

const CACHE_NAME = 'transformers-cache'
const FILES = [
    'config.json',
    'generation_config.json',
    'preprocessor_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
]

const cacheKey = (file) => `https://huggingface.co/${WHISPER_MODEL.id}/resolve/main/${file}`

/** The Cache API only exists on secure (HTTPS) pages */
export const canCacheModels = () => typeof caches !== 'undefined'

export async function isModelCached() {
    const cache = await caches.open(CACHE_NAME)
    const hits = await Promise.all(FILES.map(file => cache.match(cacheKey(file))))
    return hits.every(Boolean)
}

/** @param {(percent: number) => void} onProgress */
export async function downloadModel(onProgress = () => {}) {
    const cache = await caches.open(CACHE_NAME)
    const total = WHISPER_MODEL.megabytes * 1e6
    let loaded = 0
    for (const file of FILES) {
        const query = new URLSearchParams({ id: WHISPER_MODEL.id, filename: file })
        const response = await fetch(`${generateUrl('/apps/scribe/api/models/serve')}?${query}`)
        if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)

        const parts = []
        const reader = response.body.getReader()
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
            parts.push(part.value)
            loaded += part.value.length
            onProgress(Math.min(99, Math.round(loaded / total * 100)))
        }
        const body = new Blob(parts)
        await cache.put(cacheKey(file), new Response(body, {
            headers: {
                'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream',
                'Content-Length': String(body.size),
            },
        }))
    }
    onProgress(100)
}

export async function deleteModel() {
    const cache = await caches.open(CACHE_NAME)
    await Promise.all(FILES.map(file => cache.delete(cacheKey(file))))
}

/** Free the space of models that earlier versions offered (Tiny and Small) */
export async function deleteOldModels() {
    const cache = await caches.open(CACHE_NAME)
    const old = (await cache.keys()).filter(({ url }) => /\/whisper-(tiny|small)\//.test(url))
    await Promise.all(old.map(request => cache.delete(request)))
}
