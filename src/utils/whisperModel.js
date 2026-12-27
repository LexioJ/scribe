/**
 * The Whisper model that runs in the browser (must match ModelService::WHISPER).
 *
 * Tiny makes too many mistakes and Small is too slow to keep up with speech.
 */
export const WHISPER_MODEL = { id: 'Xenova/whisper-base', megabytes: 80 }
