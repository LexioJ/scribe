import { ref, onUnmounted, computed } from 'vue'
import { audio, warn, error } from '../utils/logger.js'

// PCM capture for non-WhisperLiveKit providers.
//
// MediaRecorder's webm/opus chunks cannot be decoded independently: only the
// first chunk carries container headers, so OfflineAudioContext/decodeAudioData
// (main-thread-only APIs anyway, not available in a worker) can never decode
// chunk N>1 in isolation. There is no way to make the "decode each 250ms webm
// chunk in a worker" approach work for streaming. Instead we tap the raw PCM
// straight off the Web Audio graph via an AudioWorkletNode (ScriptProcessorNode
// fallback for older browsers), batch it into ~250ms windows at the audio
// context's native sample rate, and downsample/convert to the target format
// in plain JS before handing it to the caller. MediaRecorder keeps running
// alongside this only for WhisperLiveKit passthrough and for store-audio blob
// assembly.
const PCM_WORKLET_NAME = 'scribe-pcm-tap-processor'
const PCM_BATCH_DURATION_S = 0.25

const PCM_FORMAT_CONFIG = {
    transformers: { sampleRate: 16000, encode: (float32) => float32 },
}

// Simple linear-interpolation resampler; good enough for speech transcription
// input and cheap to run per ~250ms batch on the main thread.
function downsampleFloat32(buffer, inputSampleRate, outputSampleRate) {
    if (outputSampleRate === inputSampleRate) {
        return buffer
    }
    const ratio = inputSampleRate / outputSampleRate
    const newLength = Math.round(buffer.length / ratio)
    const result = new Float32Array(newLength)
    for (let i = 0; i < newLength; i++) {
        const srcIndex = i * ratio
        const idxLow = Math.floor(srcIndex)
        const idxHigh = Math.min(idxLow + 1, buffer.length - 1)
        const frac = srcIndex - idxLow
        result[i] = buffer[idxLow] * (1 - frac) + buffer[idxHigh] * frac
    }
    return result
}

function getPcmWorkletModuleUrl() {
    const code = `
        class ScribePcmTapProcessor extends AudioWorkletProcessor {
            process(inputs) {
                const input = inputs[0]
                if (input && input.length > 0 && input[0].length > 0) {
                    // Copy since the underlying buffer is reused by the audio thread
                    this.port.postMessage(input[0].slice())
                }
                return true
            }
        }
        registerProcessor('${PCM_WORKLET_NAME}', ScribePcmTapProcessor)
    `
    const blob = new Blob([code], { type: 'application/javascript' })
    return URL.createObjectURL(blob)
}

/**
 * Tap raw PCM off a Web Audio source node, batching samples into
 * ~PCM_BATCH_DURATION_S windows before invoking onBatch(samples, nativeSampleRate).
 * @param {AudioContext} audioCtx - Audio context the source node belongs to
 * @param {AudioNode} sourceNode - Node to tap (e.g. createMediaStreamSource result)
 * @param {Function} onBatch - Called with (Float32Array, nativeSampleRate) per batch
 * @returns {Promise<{disconnect: Function}>} Handle to flush + tear down the tap
 */
async function createPcmTap(audioCtx, sourceNode, onBatch) {
    const batchSize = Math.round(audioCtx.sampleRate * PCM_BATCH_DURATION_S)
    let buffered = []
    let bufferedLength = 0

    function flush() {
        if (bufferedLength === 0) {
            return
        }
        const combined = new Float32Array(bufferedLength)
        let offset = 0
        for (const chunk of buffered) {
            combined.set(chunk, offset)
            offset += chunk.length
        }
        buffered = []
        bufferedLength = 0
        onBatch(combined, audioCtx.sampleRate)
    }

    function handleSamples(samples) {
        buffered.push(samples)
        bufferedLength += samples.length
        if (bufferedLength >= batchSize) {
            flush()
        }
    }

    if (audioCtx.audioWorklet) {
        try {
            const moduleUrl = getPcmWorkletModuleUrl()
            try {
                await audioCtx.audioWorklet.addModule(moduleUrl)
            } finally {
                URL.revokeObjectURL(moduleUrl)
            }

            const node = new AudioWorkletNode(audioCtx, PCM_WORKLET_NAME)
            node.port.onmessage = (e) => handleSamples(e.data)
            sourceNode.connect(node)

            return {
                disconnect() {
                    flush()
                    node.port.onmessage = null
                    try { sourceNode.disconnect(node) } catch (e) { /* already disconnected */ }
                    try { node.disconnect() } catch (e) { /* already disconnected */ }
                }
            }
        } catch (err) {
            warn('AudioWorklet unavailable, falling back to ScriptProcessorNode for PCM capture', err)
        }
    }

    if (!audioCtx.createScriptProcessor) {
        throw new Error('Neither AudioWorklet nor ScriptProcessorNode is available in this browser; PCM audio capture cannot proceed.')
    }

    // ScriptProcessorNode fallback (deprecated but still broadly supported).
    // It only fires while connected to a destination, so route it through a
    // silent gain node to avoid echoing captured audio back out.
    const processor = audioCtx.createScriptProcessor(4096, 1, 1)
    const muteGain = audioCtx.createGain()
    muteGain.gain.value = 0
    processor.onaudioprocess = (e) => {
        handleSamples(e.inputBuffer.getChannelData(0).slice())
    }
    sourceNode.connect(processor)
    processor.connect(muteGain)
    muteGain.connect(audioCtx.destination)

    return {
        disconnect() {
            flush()
            processor.onaudioprocess = null
            try { sourceNode.disconnect(processor) } catch (e) { /* already disconnected */ }
            try { processor.disconnect() } catch (e) { /* already disconnected */ }
            try { muteGain.disconnect() } catch (e) { /* already disconnected */ }
        }
    }
}

async function getUserMedia(constraints) {
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        return navigator.mediaDevices.getUserMedia(constraints)
    }

    if (navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia) {
        const api = navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia
        return new Promise((resolve, reject) => {
            api.call(navigator, constraints, resolve, reject)
        })
    }

    throw new Error('Your browser does not support audio capture. Please use a modern browser or enable HTTPS.')
}

async function getDisplayMedia(constraints) {
    if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
        return navigator.mediaDevices.getDisplayMedia(constraints)
    }

    throw new Error('Your browser does not support display media capture. Please use a modern browser.')
}

/** @param {{onMicSound?: (rms: number, peak: number) => void}} options told for every picture of the screen how loud the microphone is */
export function useAudioCapture({ onMicSound = null } = {}) {
    const isRecording = ref(false)
    const isPaused = ref(false)
    const audioLevel = ref(0)
    const micLevel = ref(0)
    const screenLevel = ref(0)
    const currentAudioMode = ref('microphone')
    const elapsedSeconds = ref(0)
    const audioChunks = ref([])

    const targetFormat = ref(null)

    let mediaStream = null
    let mediaRecorder = null
    let analyser = null
    let audioContext = null
    let animationId = null
    let timerInterval = null
    let pausedTime = 0
    let audioChunksSent = 0
    let isPureRecording = false

    // Track paused time for accurate wall-clock timing if needed in future
    let totalPausedTime = 0
    let pauseStartTime = null

    let microphoneStream = null
    let screenStream = null
    let micAnalyserNode = null
    let screenAnalyserNode = null
    let pcmTap = null
    let source = null
    let micSound = null // { node, samples }: exact enough to notice sound that is cut off
    let recording = null // { onSound, sendsPieces, firstPiece }
    let preparedDisplayStream = null

    /** @param {MediaStream|null} readyStream the sound to use in mode 'stream', e.g. of a call; it is ended with the capture */
    async function startCapture(audioMode, onDataCallback, operationMode = 'transcribe', format = 'whisperlivekit', readyStream = null) {
        try {
            // Validate audioMode
            if (!['microphone', 'tab', 'both', 'stream'].includes(audioMode)) {
                throw new Error(`Invalid audioMode: ${audioMode}. Must be 'microphone', 'tab', 'both' or 'stream'`)
            }

            // Validate format
            const validFormats = ['transformers', 'whisperlivekit']
            if (!validFormats.includes(format)) {
                throw new Error(`Invalid format: ${format}. Must be one of: ${validFormats.join(', ')}`)
            }

            targetFormat.value = format
            currentAudioMode.value = audioMode
            micLevel.value = 0
            screenLevel.value = 0
            audioLevel.value = 0
            isPureRecording = operationMode === 'store-audio' || operationMode === 'both'

            if (audioMode === 'both') {
                await captureBoth()
            } else if (audioMode === 'tab') {
                mediaStream = await captureTab()
                audioContext = new AudioContext()
            } else {
                mediaStream = audioMode === 'stream' ? readyStream : await captureMicrophone()
                audioContext = new AudioContext()
            }

            isRecording.value = true

            elapsedSeconds.value = 0
            pausedTime = 0
            totalPausedTime = 0
            pauseStartTime = null
            startTimer()

            if (audioContext.state === 'suspended') {
                await audioContext.resume()
            }

            source = audioContext.createMediaStreamSource(mediaStream)
            analyser = audioContext.createAnalyser()
            analyser.fftSize = 256
            analyser.smoothingTimeConstant = 0.8
            source.connect(analyser)
            if (audioMode === 'microphone') listenToMic(audioContext, source)

            // Nobody looks at the level of a call
            if (audioMode !== 'stream') updateLevel()

            const own = recording = { onSound: onDataCallback, sendsPieces: format === 'whisperlivekit', firstPiece: null }
            if (onDataCallback && !own.sendsPieces) await tapSamples(format)

            mediaRecorder = new MediaRecorder(mediaStream, {
                mimeType: 'audio/webm;codecs=opus'
            })

            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) {
                    audioChunksSent++
                    own.firstPiece ??= e.data
                    if (isPureRecording) {
                        audioChunks.value.push(e.data)
                    }

                    // WhisperLiveKit passthrough only; PCM providers are fed by pcmTap.
                    // The last piece comes when everything else is cleaned up already.
                    if (own.sendsPieces) own.onSound?.(e.data)
                }
            }

            mediaRecorder.start(100)

        } catch (err) {
            cleanup()
            throw err
        }
    }

    /**
     * PCM providers (transformers) get their audio from a dedicated PCM tap on the
     * Web Audio graph, not from MediaRecorder's webm chunks (see the comment above
     * createPcmTap for why). Only WhisperLiveKit still consumes MediaRecorder chunks.
     */
    async function tapSamples(format) {
        const { onSound } = recording
        const pcmConfig = PCM_FORMAT_CONFIG[format]
        pcmTap = await createPcmTap(audioContext, source, (samples, nativeSampleRate) => {
            // The tap runs independently of MediaRecorder.pause()
            if (isPaused.value) return
            const downsampled = downsampleFloat32(samples, nativeSampleRate, pcmConfig.sampleRate)
            onSound(pcmConfig.encode(downsampled))
        })
    }

    /** Another engine takes over in the middle of a recording and needs the sound in its own form */
    async function changeFormat(format) {
        if (!isRecording.value || !recording?.onSound) return
        targetFormat.value = format
        recording.sendsPieces = format === 'whisperlivekit'
        pcmTap?.disconnect()
        pcmTap = null
        // WebM cannot be read without its beginning
        if (!recording.sendsPieces) await tapSamples(format)
        else if (recording.firstPiece) recording.onSound(recording.firstPiece)
    }

    /** The sound being captured, null when nothing is recorded */
    const getStream = () => isRecording.value ? mediaStream : null

    async function captureMicrophone() {
        return getUserMedia({
            audio: true
        })
    }

    /**
     * Ask for the shared tab. Browsers only allow this right after a click, so
     * call it before anything slow (loading a model) and startCapture() later.
     */
    async function prepareDisplay() {
        preparedDisplayStream = await getDisplayMedia({
            video: { displaySurface: 'browser', width: 1, height: 1, frameRate: 1 },
            audio: { echoCancellation: false, noiseSuppression: false }
        })
    }

    /** Give back a tab share that was prepared but never used. */
    function discardPrepared() {
        preparedDisplayStream?.getTracks().forEach(t => t.stop())
        preparedDisplayStream = null
    }

    async function takeDisplayStream() {
        if (!preparedDisplayStream) await prepareDisplay()
        const stream = preparedDisplayStream
        preparedDisplayStream = null
        return stream
    }

    async function captureTab() {
        const stream = await takeDisplayStream()
        // Stop video track, keep audio
        stream.getVideoTracks().forEach(t => t.stop())
        if (stream.getAudioTracks().length === 0) {
            throw new Error('No audio. Check "Share tab audio".')
        }
        return new MediaStream(stream.getAudioTracks())
    }

    async function captureBoth() {
        // Capture microphone first
        microphoneStream = await getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true }
        })

        // Then capture screen audio
        const displayStream = await takeDisplayStream()

        // Stop video track
        displayStream.getVideoTracks().forEach(t => t.stop())

        if (displayStream.getAudioTracks().length === 0) {
            // Clean up mic stream if screen audio fails
            microphoneStream.getTracks().forEach(t => t.stop())
            microphoneStream = null
            throw new Error('No screen audio. Check "Share tab audio".')
        }

        screenStream = new MediaStream(displayStream.getAudioTracks())

        // Create a simple audio context for mixing
        const mixContext = new AudioContext({ sampleRate: 48000 })

        // Create sources from both streams
        const micSource = mixContext.createMediaStreamSource(microphoneStream)
        const screenSource = mixContext.createMediaStreamSource(screenStream)

        // Create analysers for individual level monitoring
        micAnalyserNode = mixContext.createAnalyser()
        micAnalyserNode.fftSize = 256
        micAnalyserNode.smoothingTimeConstant = 0.8

        screenAnalyserNode = mixContext.createAnalyser()
        screenAnalyserNode.fftSize = 256
        screenAnalyserNode.smoothingTimeConstant = 0.8

        // Create destination for mixed output
        const mixDestination = mixContext.createMediaStreamDestination()

        // Connect sources to their analysers, then to destination
        micSource.connect(micAnalyserNode)
        micAnalyserNode.connect(mixDestination)

        listenToMic(mixContext, micSource)

        screenSource.connect(screenAnalyserNode)
        screenAnalyserNode.connect(mixDestination)

        // Set the combined stream and save the mixer context
        mediaStream = mixDestination.stream
        audioContext = mixContext

        audio('Combined capture started', 'Mic + Screen')
    }

    function listenToMic(context, microphone) {
        if (!onMicSound) return
        const node = context.createAnalyser()
        // Longer than one picture of the screen, so that nothing is missed in between
        node.fftSize = 1024
        microphone.connect(node)
        micSound = { node, samples: new Float32Array(1024) }
    }

    function measureMic() {
        if (!micSound || !isRecording.value) return
        try {
            micSound.node.getFloatTimeDomainData(micSound.samples)
            let sum = 0
            let peak = 0
            for (const sample of micSound.samples) {
                sum += sample * sample
                peak = Math.max(peak, Math.abs(sample))
            }
            onMicSound(Math.sqrt(sum / micSound.samples.length), peak)
        } catch (err) {
            // It only shows something, and must never stop the recording
            warn('Could not measure the microphone', err)
            micSound = null
        }
    }

    // Helper function to calculate audio level from an analyser node
    function calculateLevelFromAnalyser(analyserNode, currentLevel) {
        if (!analyserNode) {
            return 0
        }

        const bufferLength = analyserNode.frequencyBinCount
        const dataArray = new Uint8Array(bufferLength)
        analyserNode.getByteTimeDomainData(dataArray)

        let sum = 0
        for (let i = 0; i < bufferLength; i++) {
            const deviation = Math.abs(dataArray[i] - 128)
            sum += deviation
        }
        const average = sum / bufferLength
        // Clamp normalized value to ensure it stays in 0-1 range
        const normalized = Math.min(Math.max((average / 128) * 3, 0), 1)

        return currentLevel * 0.6 + normalized * 0.4
    }

    function updateMicLevel() {
        if (!micAnalyserNode || !isRecording.value) {
            micLevel.value = 0
            return
        }

        micLevel.value = calculateLevelFromAnalyser(micAnalyserNode, micLevel.value)
    }

    function updateScreenLevel() {
        if (!screenAnalyserNode || !isRecording.value) {
            screenLevel.value = 0
            return
        }

        screenLevel.value = calculateLevelFromAnalyser(screenAnalyserNode, screenLevel.value)
    }

    function updateLevel() {
        measureMic()
        if (currentAudioMode.value === 'both') {
            updateMicLevel()
            updateScreenLevel()
        } else if (currentAudioMode.value === 'microphone') {
            // For mic mode, use main analyser
            if (!analyser || !isRecording.value) {
                if (animationId) {
                    cancelAnimationFrame(animationId)
                    animationId = null
                }
                micLevel.value = 0
                screenLevel.value = 0
                return
            }

            micLevel.value = calculateLevelFromAnalyser(analyser, micLevel.value)
            screenLevel.value = 0
        } else if (currentAudioMode.value === 'tab') {
            // For tab mode, use main analyser
            if (!analyser || !isRecording.value) {
                if (animationId) {
                    cancelAnimationFrame(animationId)
                    animationId = null
                }
                micLevel.value = 0
                screenLevel.value = 0
                return
            }

            screenLevel.value = calculateLevelFromAnalyser(analyser, screenLevel.value)
            micLevel.value = 0
        }

        // Update legacy audioLevel for backward compatibility
        if (currentAudioMode.value === 'both') {
            audioLevel.value = Math.max(micLevel.value, screenLevel.value)
        } else if (currentAudioMode.value === 'microphone') {
            audioLevel.value = micLevel.value
        } else {
            audioLevel.value = screenLevel.value
        }

        // Continue animation loop
        if (isRecording.value) {
            animationId = requestAnimationFrame(updateLevel)
        }
    }

    function startTimer() {
        if (timerInterval) clearInterval(timerInterval)
        timerInterval = setInterval(() => {
            elapsedSeconds.value++
        }, 1000)
    }

    function stopTimer() {
        if (timerInterval) {
            clearInterval(timerInterval)
            timerInterval = null
        }
    }

    function formatTime(seconds) {
        const hours = Math.floor(seconds / 3600)
        const minutes = Math.floor((seconds % 3600) / 60)
        const secs = seconds % 60

        // Always show hours when time exceeds 59:59 (3600 seconds)
        if (seconds >= 3600) {
            return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
        }
        return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    }

    const formattedTime = computed(() => formatTime(elapsedSeconds.value))

    // Add computed property with validation
    const safeElapsedSeconds = computed(() => {
        const seconds = elapsedSeconds.value
        if (!Number.isFinite(seconds) || seconds < 0) {
            error('Invalid elapsed seconds detected', seconds)
            return 0
        }
        return Math.min(seconds, 86400) // Cap at 24 hours
    })

    function pauseCapture() {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
            pauseStartTime = Date.now()  // Track when pause started
            mediaRecorder.pause()
            isPaused.value = true
            stopTimer()
            if (animationId) {
                cancelAnimationFrame(animationId)
                animationId = null
            }
            audioLevel.value = 0
            micLevel.value = 0
            screenLevel.value = 0
        }
    }

    function resumeCapture() {
        if (mediaRecorder && mediaRecorder.state === 'paused') {
            // Account for paused duration
            if (pauseStartTime !== null) {
                totalPausedTime += Date.now() - pauseStartTime
                pauseStartTime = null
            }

            mediaRecorder.resume()
            isPaused.value = false
            startTimer()
            updateLevel()
        }
    }

    function stopCapture() {
        let audioBlob = null

        if (isPureRecording && audioChunks.value.length > 0) {
            audioBlob = new Blob(audioChunks.value, { type: 'audio/webm;codecs=opus' })
            audio('Created audio blob', `${(audioBlob.size / 1024 / 1024).toFixed(2)} MB`)
        }

        stopTimer()
        cleanup()
        isRecording.value = false
        isPaused.value = false
        audioLevel.value = 0
        micLevel.value = 0
        screenLevel.value = 0
        elapsedSeconds.value = 0
        pausedTime = 0
        totalPausedTime = 0
        pauseStartTime = null
        audioChunks.value = []
        isPureRecording = false

        return audioBlob
    }

    function cleanup() {
        if (animationId) cancelAnimationFrame(animationId)
        stopTimer()
        mediaRecorder?.stop()
        mediaStream?.getTracks().forEach(t => t.stop())

        microphoneStream?.getTracks().forEach(t => t.stop())
        screenStream?.getTracks().forEach(t => t.stop())
        discardPrepared()

        micSound?.node.disconnect()
        micSound = null

        // Disconnect analyser nodes to prevent memory leaks
        if (micAnalyserNode) {
            try {
                micAnalyserNode.disconnect()
            } catch (e) {
                warn('Failed to disconnect micAnalyserNode', e)
            }
            micAnalyserNode = null
        }

        if (screenAnalyserNode) {
            try {
                screenAnalyserNode.disconnect()
            } catch (e) {
                warn('Failed to disconnect screenAnalyserNode', e)
            }
            screenAnalyserNode = null
        }

        if (pcmTap) {
            try {
                pcmTap.disconnect()
            } catch (e) {
                warn('Failed to disconnect PCM tap', e)
            }
            pcmTap = null
        }

        audioContext?.close()
        mediaRecorder = null
        mediaStream = null
        audioContext = null
        source = null
        recording = null
        analyser = null
        microphoneStream = null
        screenStream = null
        audioChunks.value = []
        isPureRecording = false

        targetFormat.value = null

        audioLevel.value = 0
        micLevel.value = 0
        screenLevel.value = 0
    }

    onUnmounted(cleanup)

    return {
        isRecording,
        isPaused,
        audioLevel,
        micLevel,
        screenLevel,
        currentAudioMode,
        elapsedSeconds: safeElapsedSeconds,  // Export validated version
        formattedTime,
        prepareDisplay,
        discardPrepared,
        startCapture,
        changeFormat,
        pauseCapture,
        resumeCapture,
        stopCapture,
        getStream,
    }
}
