/**
 * The models that recognize speech in the browser. Ids, revisions and files must match ModelService::MODELS, and the files are
 * exactly those Transformers.js asks for.
 */

/** Tiny makes too many mistakes and Small is too slow to keep up with speech. */
export const WHISPER_MODEL = {
    id: 'Xenova/whisper-base',
    // In the address under which the browser keeps it. The server has one fixed version.
    revision: 'main',
    megabytes: 80,
    files: [
        'config.json',
        'generation_config.json',
        'preprocessor_config.json',
        'tokenizer.json',
        'tokenizer_config.json',
        'onnx/encoder_model_quantized.onnx',
        'onnx/decoder_model_merged_quantized.onnx',
    ],
}

/**
 * Cohere Transcribe 2.0 Nano: far fewer mistakes, but only for computers with a strong graphics card, and only if somebody has
 * chosen it (utils/betterChoice.js). People never see its name in the first place, only behind "More about this".
 */
export const BETTER_MODEL = {
    id: 'onnx-community/cohere-transcribe-2.0-nano-ONNX',
    revision: '772ddbc4c50b683b944afd58dc48e1bbc9040797',
    megabytes: 376,
    files: [
        'config.json',
        'generation_config.json',
        'preprocessor_config.json',
        'processor_config.json',
        'chat_template.jinja',
        'tokenizer.json',
        'tokenizer_config.json',
        'special_tokens_map.json',
        'alignment_tokenizer/tokenizer.json',
        'alignment_tokenizer/tokenizer_config.json',
        'onnx/encoder_model_q4f16.onnx',
        'onnx/encoder_model_q4f16.onnx_data',
        'onnx/decoder_model_merged_q4f16.onnx',
        'onnx/decoder_model_merged_q4f16.onnx_data',
    ],
    /** It knows twelve of ours, but not Hindi and Russian. These are the ones we have measured. */
    languages: ['de', 'en'],
}
