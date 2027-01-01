/**
 * The models for speech recognition in the browser cache.
 *
 * Transformers.js stores model files in this cache under their Hugging Face
 * URL. Writing the same entries lets the settings page load a model in advance;
 * the files themselves always come from the user's own Nextcloud.
 */
import axios from '@nextcloud/axios'
import { generateUrl } from '@nextcloud/router'
import { WHISPER_MODEL } from './browserModels.js'

const CACHE_NAME = 'transformers-cache'

const cacheKey = ({ id, revision }, file) => `https://huggingface.co/${id}/resolve/${revision}/${file}`

/** The Cache API only exists on secure (HTTPS) pages */
export const canCacheModels = () => typeof caches !== 'undefined'

export async function isModelCached(model = WHISPER_MODEL) {
    const cache = await caches.open(CACHE_NAME)
    const hits = await Promise.all(model.files.map(file => cache.match(cacheKey(model, file))))
    return hits.every(Boolean)
}

const STATUS_TIMEOUT_MS = 10_000
/**
 * Whether Whisper, or another model, can be used here: this browser has it already, or gets it from the server. On a new server it is missing until
 * an administrator loads it. Asked before every recording that may need it, because that can happen at any time.
 *
 * @returns {Promise<'ready'|'missing'|'offline'|'unknown'>} unknown: try it
 */
export async function findModel(model = WHISPER_MODEL) {
    if (canCacheModels() && await isModelCached(model).catch(() => false)) return 'ready'
    return findModelOnServer(model)
}

export async function findModelOnServer(model) {
    try {
        const { data } = await axios.get(generateUrl('/apps/scribe/api/models/status'), { params: { id: model.id }, timeout: STATUS_TIMEOUT_MS })
        return { available: 'ready', loading: 'missing', partial: 'missing', not_downloaded: 'missing' }[data?.data?.status] ?? 'unknown'
    } catch (err) {
        return err.code === 'ERR_NETWORK' ? 'offline' : 'unknown'
    }
}

/** What is there already stays, so whoever tries again goes on. @param {(percent: number) => void} onProgress */
export async function downloadModel(onProgress = () => {}, model = WHISPER_MODEL) {
    const cache = await caches.open(CACHE_NAME)
    const total = model.megabytes * 1e6
    let loaded = 0
    for (const file of model.files) {
        const known = await cache.match(cacheKey(model, file))
        if (known) {
            loaded += Number(known.headers.get('Content-Length')) || 0
            continue
        }
        const query = new URLSearchParams({ id: model.id, filename: file })
        const response = await fetch(`${generateUrl('/apps/scribe/api/models/serve')}?${query}`)
        // During an update, Nextcloud answers with a web page. It must not be kept in place of the model.
        if (!response.ok || /text\/html/.test(response.headers.get('Content-Type') ?? '')) throw new Error(`${file}: HTTP ${response.status}`)

        const parts = []
        const reader = response.body.getReader()
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
            parts.push(part.value)
            loaded += part.value.length
            onProgress(Math.min(99, Math.round(loaded / total * 100)))
        }
        const body = new Blob(parts)
        await cache.put(cacheKey(model, file), new Response(body, {
            headers: {
                'Content-Type': response.headers.get('Content-Type') ?? 'application/octet-stream',
                'Content-Length': String(body.size),
            },
        }))
    }
    onProgress(100)
}

export async function deleteModel(model = WHISPER_MODEL) {
    const cache = await caches.open(CACHE_NAME)
    await Promise.all(model.files.map(file => cache.delete(cacheKey(model, file))))
}

/** Free the space of models that earlier versions offered (Tiny and Small) */
export async function deleteOldModels() {
    const cache = await caches.open(CACHE_NAME)
    const old = (await cache.keys()).filter(({ url }) => /\/whisper-(tiny|small)\//.test(url))
    await Promise.all(old.map(request => cache.delete(request)))
}
