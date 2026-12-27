/**
 * Type definitions for useClientSideTranscription
 *
 * Provides TypeScript/JSDoc type hints for better IDE support
 */

/**
 * Connection states for transcription engine
 * @readonly
 * @enum {string}
 */
export const ConnectionState = {
    /** Not connected */
    DISCONNECTED: 'disconnected',
    /** Establishing connection/loading models */
    CONNECTING: 'connecting',
    /** Connected and ready */
    CONNECTED: 'connected',
    /** Attempting to reconnect */
    RECONNECTING: 'reconnecting',
    /** Connection failed */
    FAILED: 'failed'
}

/**
 * Transcription segment with speaker information
 * @typedef {Object} Segment
 * @property {string} type - Segment type ('segment' or 'silence')
 * @property {string} text - Transcribed text
 * @property {number} start - Start time in seconds
 * @property {number} end - End time in seconds
 * @property {string} speaker - Speaker identifier (A, B, C, D)
 */

/**
 * Silence segment
 * @typedef {Object} SilenceSegment
 * @property {string} type - Always 'silence'
 * @property {number} start - Start time in seconds
 * @property {number} end - End time in seconds
 */

/**
 * Processing lag information
 * @typedef {Object} ProcessingLag
 * @property {number} transcription - Transcription lag in seconds
 * @property {number} diarization - Diarization lag in seconds (0 for client-side)
 */

/**
 * Buffer update data for real-time preview
 * @typedef {Object} BufferData
 * @property {string} text - Current buffer text
 * @property {string} speaker - Current speaker
 * @property {boolean} isProcessing - Whether currently processing
 */

/**
 * Connection options
 * @typedef {Object} ConnectionOptions
 * @property {Function} [onSegment] - Callback for new segments
 * @property {Function} [onSegments] - Callback for all segments
 * @property {Function} [onSilence] - Callback for silence detection
 * @property {Function} [onLagUpdate] - Callback for lag updates
 * @property {Function} [onBuffer] - Callback for buffer updates (real-time)
 * @property {Function} [onConnectionLost] - Callback when connection lost
 * @property {Function} [onReconnected] - Callback when reconnected
 * @property {string} [model] - Model size ('base', 'small')
 */

/**
 * @callback SegmentCallback
 * @param {Segment} segment - New segment
 */

/**
 * @callback SegmentsCallback
 * @param {Segment[]} segments - All segments
 */

/**
 * @callback SilenceCallback
 * @param {SilenceSegment} silence - Silence segment
 */

/**
 * @callback LagUpdateCallback
 * @param {ProcessingLag} lag - Current lag
 */

/**
 * @callback BufferCallback
 * @param {BufferData} buffer - Buffer data
 */

/**
 * @callback ConnectionLostCallback
 */

/**
 * @callback ReconnectedCallback
 */

/**
 * Worker message types
 * @typedef {'ready' | 'initialized' | 'progress' | 'segment' | 'transcription_complete' | 'error' | 'cleanup_complete'} WorkerMessageType
 */

/**
 * Worker message
 * @typedef {Object} WorkerMessage
 * @property {WorkerMessageType} type - Message type
 * @property {*} [data] - Message data
 */

/**
 * Worker initialization data
 * @typedef {Object} WorkerInitData
 * @property {string} model - Model name (e.g., 'Xenova/whisper-base')
 * @property {Object} options - Initialization options
 */

/**
 * Worker transcription data
 * @typedef {Object} WorkerTranscribeData
 * @property {Float32Array} audio - Audio data (30 seconds @ 16kHz)
 * @property {number} startTime - Start time offset in seconds
 */

/**
 * Worker segment data
 * @typedef {Object} WorkerSegmentData
 * @property {string} text - Transcribed text
 * @property {number} start - Start time
 * @property {number} end - End time
 * @property {string} speaker - Speaker identifier
 */

/**
 * Worker progress data
 * @typedef {Object} WorkerProgressData
 * @property {number} progress - Progress percentage (0-100)
 * @property {string} status - Status message
 */

/**
 * Worker error data
 * @typedef {Object} WorkerErrorData
 * @property {string} error - Error message
 */

/**
 * Client-side transcription interface
 * @typedef {Object} ClientSideTranscription
 * @property {import('vue').Ref<boolean>} isConnecting - Whether currently connecting
 * @property {import('vue').Ref<boolean>} isConnected - Whether connected
 * @property {import('vue').Ref<string>} connectionState - Current connection state
 * @property {import('vue').Ref<number>} reconnectAttempt - Reconnect attempt count
 * @property {import('vue').Ref<Segment[]>} segments - Transcription segments
 * @property {import('vue').Ref<number>} transcriptionLag - Processing lag
 * @property {function(ConnectionOptions): Promise<void>} connect - Connect to transcription engine
 * @property {function(): void} disconnect - Disconnect from engine
 * @property {function(Float32Array|ArrayBuffer): void} sendAudio - Send audio data
 * @property {function(): void} clearSegments - Clear all segments
 * @property {function(): Promise<void>} manualReconnect - Manually reconnect
 * @property {Promise<ConnectionState>} configReady - Promise that resolves when config is ready
 * @property {typeof ConnectionState} ConnectionState - Connection state enum
 * @property {function(): number} getModelProgress - Get model download progress (0-100)
 * @property {function(): boolean} isModelReady - Check if model is ready
 */

/**
 * Creates a client-side transcription instance
 * @function
 * @returns {ClientSideTranscription} Transcription interface
 */
export function useClientSideTranscription() {}

/**
 * Model size options
 * @typedef {'base' | 'small'} ModelSize
 */

/**
 * Model information
 * @typedef {Object} ModelInfo
 * @property {string} name - Model name
 * @property {number} size - Model size in MB
 * @property {string} diarization - Diarization model
 * @property {number} diarizationSize - Diarization model size in MB
 */

/**
 * Supported models
 * @typedef {Object.<ModelSize, ModelInfo>} SupportedModels
 */

/**
 * Audio buffer chunk
 * @typedef {Float32Array} AudioChunk
 */

/**
 * Audio buffer state
 * @typedef {Object} AudioBufferState
 * @property {AudioChunk[]} buffer - Audio chunks
 * @property {number} startTime - Start time
 * @property {number} lastProcessed - Last processed time
 */

/**
 * Worker state
 * @typedef {Object} WorkerState
 * @property {Worker|null} worker - Worker instance
 * @property {boolean} ready - Whether worker is ready
 * @property {boolean} initializing - Whether worker is initializing
 */

/**
 * Processing window
 * @typedef {Object} ProcessingWindow
 * @property {Float32Array} audio - Combined audio data
 * @property {number} startTime - Window start time
 * @property {number} duration - Window duration in seconds
 */

/**
 * Diarization segment (internal)
 * @typedef {Object} DiarizationSegment
 * @property {number} start - Start time
 * @property {number} end - End time
 * @property {string} speaker - Speaker identifier
 */
