import { ref, shallowRef, computed, onBeforeUnmount } from 'vue'
import { buffer, debug, warn, error } from '../utils/logger.js'
import { dropWrittenStart, endsSentence, joinPieces } from '../utils/sections.js'
import { validateTranscriptText, sanitizeSpeakerId } from '../utils/validation.js'

export function useTranscriptBuffer() {
    // Active segment being stabilized (Stage 1)
    const activeSegment = ref({
        speaker: null,
        text: '',
        startTime: null,
        endTime: null
    })

    // Finalized segments (Stage 2) - shallowRef for efficient array updates
    const finalizedSegments = shallowRef([])

    // Stabilization timer - finalizes segment after 3s of no updates.
    // 3s is the product rule: a section is closed when the speaker is silent
    // for more than 3 seconds (or on speaker change).
    const stabilizationTimer = ref(null)
    const STABILIZATION_MS = 3000

    // Provisional (interim) recognition text - shown in the live caption after
    // the accumulated final text, but never written to the document. Providers
    // with interim results (Web Speech) feed this via updateInterim(); it also
    // keeps the stabilization timer alive while the speaker is still talking.
    const interimText = ref('')

    // Guard flag to prevent race condition in finalization
    let isFinalizing = false

    // Flag to indicate when buffer is in stabilization window (finalization pending)
    // This allows overflow detection to skip events during finalization to prevent duplication
    const isFinalizingRef = ref(false)

    // Track last finalized text to prevent duplicate segments
    let lastFinalized = null

    // When a finalization absorbed a dangling interim (abrupt silence or a
    // manual speaker switch mid-utterance), the recognizer's CURRENT utterance
    // keeps growing and every subsequent interim/final repeats the already
    // committed part from the utterance start. Track that committed prefix and
    // strip it from incoming text instead of duplicating (or dropping) it.
    let committedPrefix = ''

    /** Chrome only sets the full stop together with the next words. After a pause, those before are written without it already. */
    const hasEnded = ref(false)

    /**
     * Remove the already-committed start of the utterance from incoming
     * recognition text. Text of a different utterance passes unchanged and
     * ends the tracking.
     * @param {string} text - Incoming interim or final text
     * @returns {string} Only the new words ('' if there are none)
     */
    function stripCommittedPrefix(text) {
        if (!committedPrefix || !text.trim()) return text
        const added = dropWrittenStart(committedPrefix, text)
        if (added === null) committedPrefix = ''
        else hasEnded.value = endsSentence(text.trim().split(/\s+/).slice(0, -added.split(/\s+/).filter(Boolean).length || undefined).at(-1) ?? '')
        return added ?? text
    }

    /**
     * Flag indicating we're waiting for the final WebSocket message after stop.
     * Set by App.vue's stopSession(), reset to false in clearAll().
     * Prevents showing stale live caption text during the stop sequence.
     */
    const isWaitingForStop = ref(false)

    /** SECURITY: Validate and sanitize speaker ID and text; null if the segment is not usable */
    function checkSegment(segment) {
        if (!segment?.text) return null
        const speaker = sanitizeSpeakerId(segment.speaker)
        if (!speaker) {
            warn('Rejected segment with invalid speaker ID', { speaker: segment.speaker })
            return null
        }
        const { valid, sanitized, error: reason } = validateTranscriptText(segment.text)
        if (!valid) {
            warn('Rejected segment with invalid text', { speaker, error: reason, text: segment.text.substring(0, 100) })
            return null
        }
        return { ...segment, speaker, text: sanitized }
    }

    /** For engines that decide themselves when a text is final */
    function addFinalized(segment) {
        const checked = checkSegment(segment)
        if (checked) finalizedSegments.value = [...finalizedSegments.value, checked]
    }

    /**
     * Process incoming segment - append it to the active text and reset stabilization timer
     * SECURITY: Validates and sanitizes all segment data before storage
     * @param {Object} segment - The segment from the provider
     * @param {number} appElapsedSeconds - Current recording time in seconds from app timer
     * @param {number} startSeconds - When a new section began, if known better than "now"
     */
    function appendSegment(segment, appElapsedSeconds, startSeconds = appElapsedSeconds) {
        // CRITICAL: Validate timer value before using it
        if (!Number.isFinite(appElapsedSeconds) || appElapsedSeconds < 0) {
            error('Invalid appElapsedSeconds received', {
                value: appElapsedSeconds,
                type: typeof appElapsedSeconds
            })
            return  // Reject segment with invalid timer
        }

        // Apply 24-hour cap (consistent with useAudioCapture)
        const MAX_TIME = 86400  // 24 hours in seconds
        const validatedTime = Math.min(appElapsedSeconds, MAX_TIME)

        const checked = checkSegment(segment)
        if (!checked) return

        // Strip the part of this final that was already committed via an
        // absorbed interim (utterance continued across a finalization)
        const strippedFinal = stripCommittedPrefix(checked.text)
        // A final result ends the utterance; the next one starts from scratch. Unless it ends before what is written already:
        // with full stops Chrome only finishes whole sentences, and the next utterance begins with the rest.
        committedPrefix = committedPrefix && checked.isSentence ? dropWrittenStart(checked.text, committedPrefix) ?? '' : ''
        if (!strippedFinal) {
            buffer('Dropped final', 'Content already committed via absorbed interim')
            return
        }

        buffer('Segment update', `${checked.speaker}, ${validatedTime.toFixed(1)}s`)

        // Use app timer for segment timing
        const segmentStartTime = activeSegment.value.speaker
            ? activeSegment.value.startTime  // Keep existing start time
            : Math.min(startSeconds, validatedTime) // Or start new segment

        // CRITICAL: endTime should never go backwards (prevent out-of-order issues)
        // Before the first words, that is only the moment of a click. Whisper is later than that, and what it delivers was said before it.
        const currentEndTime = activeSegment.value.speaker ? activeSegment.value.endTime : 0
        const newEndTime = Math.max(currentEndTime, validatedTime)

        const existingText = activeSegment.value.text || ''
        activeSegment.value = {
            speaker: checked.speaker,
            text: joinPieces([existingText, strippedFinal]),
            startTime: segmentStartTime,     // ← Our timer
            endTime: newEndTime,             // ← Monotonically increasing
            // Not every recognizer writes full stops: then only these tell where a sentence may end, see topicSteps.js
            pieces: [...activeSegment.value.pieces ?? [], strippedFinal]
        }

        // A final result supersedes whatever provisional text was showing
        interimText.value = ''

        // Reset stabilization timer
        clearTimeout(stabilizationTimer.value)
        stabilizationTimer.value = setTimeout(() => {
            // No updates for STABILIZATION_MS - speaker paused, finalize section
            finalizeActiveSegment()
        }, STABILIZATION_MS)
    }

    /**
     * Update provisional (interim) recognition text for the live caption.
     * Keeps the stabilization timer alive while recognition is still producing
     * results, so an active section isn't finalized mid-sentence.
     * @param {string} text - Current interim transcript ('' when none)
     * @param {number} appElapsedSeconds - Current recording time from app timer
     */
    function updateInterim(text, appElapsedSeconds, speaker = null) {
        const raw = typeof text === 'string' ? text : ''
        // Show/process only the NEW part of a growing utterance whose start
        // was already committed (silence finalization or speaker switch)
        const sanitized = raw ? stripCommittedPrefix(raw) : ''
        interimText.value = sanitized

        if (!sanitized) {
            return
        }

        const validatedTime = Number.isFinite(appElapsedSeconds) && appElapsedSeconds >= 0
            ? Math.min(appElapsedSeconds, 86400)
            : null

        if (activeSegment.value.speaker) {
            // Extend the active section's end time while speech continues
            if (validatedTime !== null) {
                activeSegment.value = {
                    ...activeSegment.value,
                    endTime: Math.max(activeSegment.value.endTime || 0, validatedTime)
                }
            }
        } else if (speaker) {
            // Open the section on the FIRST interim, not the first final: the
            // section's start time then reflects when speech began, and abrupt
            // silence (e.g. paused playback) can finalize an interim-only
            // section instead of leaving it dangling in the caption forever.
            const sanitizedSpeakerId = sanitizeSpeakerId(speaker)
            if (sanitizedSpeakerId) {
                activeSegment.value = {
                    speaker: sanitizedSpeakerId,
                    text: '',
                    startTime: validatedTime ?? activeSegment.value.startTime ?? 0,
                    endTime: validatedTime ?? activeSegment.value.endTime ?? 0
                }
            }
        }

        // Ongoing speech resets the 3s silence countdown; when it stops firing
        // (silence), the timer finalizes the section — including this interim
        clearTimeout(stabilizationTimer.value)
        stabilizationTimer.value = setTimeout(() => {
            finalizeActiveSegment()
        }, STABILIZATION_MS)
    }

    /**
     * Finalize the currently active segment
     */
    function finalizeActiveSegment() {
        // Include a dangling interim: on abrupt silence (e.g. paused playback)
        // the recognizer may never turn its last interim into a final result —
        // absorbing it here keeps that speech from being lost.
        const combinedText = [activeSegment.value.text, interimText.value]
            .filter(Boolean).join(' ').trim()

        // Guard against race condition and invalid segments
        if (isFinalizing || !combinedText || !activeSegment.value.speaker) {
            return
        }

        hasEnded.value = false
        if (interimText.value) {
            activeSegment.value = { ...activeSegment.value, text: combinedText, pieces: [...activeSegment.value.pieces ?? [], interimText.value] }
            // Cumulative: interims cover the WHOLE utterance, so after a second
            // absorption the committed prefix spans both absorbed parts
            committedPrefix = `${committedPrefix} ${interimText.value}`.trim()
            interimText.value = ''
        }

        // The same text by the same person is a duplicate; two people may both say "Ja."
        if (activeSegment.value.text === lastFinalized?.text && activeSegment.value.speaker === lastFinalized.speaker) {
            buffer('Skipping duplicate segment', 'Text identical to last finalized segment')
            return
        }

        isFinalizing = true  // Set local guard flag
        isFinalizingRef.value = true  // CRITICAL: Signal to App.vue that finalization is in progress

        try {
            const segment = {
                speaker: activeSegment.value.speaker,
                text: activeSegment.value.text,
                startTime: activeSegment.value.startTime,
                endTime: activeSegment.value.endTime,
                ...(activeSegment.value.pieces?.length > 1 && { pieces: activeSegment.value.pieces })
            }

            buffer('Finalized segment', `${segment.speaker} (${segment.startTime}s-${segment.endTime}s, ${segment.text.length} chars)`)

            // Add to finalized segments
            finalizedSegments.value = [...finalizedSegments.value, segment]

            // Track last finalized text to prevent duplicates
            lastFinalized = segment

            // Clear active segment
            activeSegment.value = {
                speaker: null,
                text: '',
                startTime: null,
                endTime: null
            }

            // Clear timer
            clearTimeout(stabilizationTimer.value)
            stabilizationTimer.value = null

            // Clear the finalizing flag at the END, after finalization is complete
            isFinalizingRef.value = false
        } finally {
            isFinalizing = false  // Always reset flag
        }
    }

    /**
     * Finalize buffer (called on pause/stop)
     */
    function finalizeBuffer() {
        // Interim-only content counts too: on pause/stop the recognizer may
        // never deliver a final result for it, so finalize it now
        if (activeSegment.value.text?.length > 0 || interimText.value) {
            buffer('Manual finalize', 'Finalizing active segment')
            clearTimeout(stabilizationTimer.value)
            finalizeActiveSegment()
        }
    }

    /**
     * End the active segment with the sentence of its nth word. What follows is the beginning of the next one.
     *
     * @param {number} startSeconds of what follows
     */
    function finalizeSentence(count, startSeconds) {
        const { speaker, text, endTime } = activeSegment.value
        const words = text.split(/\s+/)
        const last = words.findIndex((word, i) => i >= count - 1 && endsSentence(word))
        const rest = last < 0 ? '' : words.slice(last + 1).join(' ')
        if (rest) activeSegment.value = { ...activeSegment.value, text: words.slice(0, last + 1).join(' '), endTime: Math.max(activeSegment.value.startTime, Math.min(endTime, startSeconds)) }
        finalizeBuffer()
        if (!rest) return
        activeSegment.value = { speaker, text: rest, startTime: startSeconds, endTime: Math.max(endTime, startSeconds) }
        stabilizationTimer.value = setTimeout(finalizeActiveSegment, STABILIZATION_MS)
    }

    /**
     * Clear active segment (called after finalization)
     */
    function clearBuffer() {
        activeSegment.value = {
            speaker: null,
            text: '',
            startTime: null,
            endTime: null
        }
        interimText.value = ''
        clearTimeout(stabilizationTimer.value)
        stabilizationTimer.value = null
    }

    /**
     * Clear all state (called on session end)
     */
    function clearAll() {
        startNewSegment(0)  // Reset with start time of 0
        finalizedSegments.value = []
        lastFinalized = null
        committedPrefix = ''
        // Reset waiting flag for new session
        isWaitingForStop.value = false
    }

    /**
     * Initialize a new segment with a given start time
     * Called when recording starts and after each segment finalization
     * @param {number} initialStartTime - The start time for the new segment
     */
    function startNewSegment(initialStartTime) {
        // Validate start time to prevent NaN in reactive state
        if (!Number.isFinite(initialStartTime) || initialStartTime < 0) {
            error('Invalid initialStartTime provided to startNewSegment', {
                initialStartTime,
                fallback: 0
            })
            initialStartTime = 0  // Use safe default
        }

        // Apply 24-hour cap (consistent with useAudioCapture)
        const MAX_TIME = 86400
        const validatedTime = Math.min(Math.max(initialStartTime, 0), MAX_TIME)

        activeSegment.value = {
            speaker: null,
            text: '',
            startTime: validatedTime,
            endTime: validatedTime
        }
        // Clear any existing stabilization timer
        clearTimeout(stabilizationTimer.value)
        stabilizationTimer.value = null
    }

    // Backward compatibility: map activeSegment to liveCaptionBuffer structure.
    // The caption shows accumulated final text plus the trailing interim text,
    // mirroring Chrome Live Caption's rolling display.
    const liveCaptionBuffer = computed(() => ({
        speaker: activeSegment.value.speaker,
        text: [activeSegment.value.text, interimText.value].filter(Boolean).join(' '),
        isNewSentence: hasEnded.value,
        lastFinalizedText: '', // Not tracked in simplified architecture
        segments: activeSegment.value.text ? [{
            speaker: activeSegment.value.speaker,
            text: activeSegment.value.text,
            start: activeSegment.value.startTime,
            end: activeSegment.value.endTime
        }] : [],
        startTime: activeSegment.value.startTime,
        lastUpdateTime: activeSegment.value.endTime,
        isAccumulating: !!activeSegment.value.text
    }))

    // Cleanup timer on component unmount to prevent memory leaks
    onBeforeUnmount(() => {
        if (stabilizationTimer.value) {
            clearTimeout(stabilizationTimer.value)
            stabilizationTimer.value = null
        }
        // Clear all arrays to free memory
        finalizedSegments.value = []
        activeSegment.value = {
            speaker: null,
            text: '',
            startTime: null,
            endTime: null
        }
    })

    return {
        liveCaptionBuffer,
        finalizedSegments,
        stabilizationTimer,
        appendSegment,
        addFinalized,
        updateInterim,
        interimText,
        finalizeBuffer,
        finalizeSentence,
        clearBuffer,
        clearAll,
        startNewSegment,
        activeSegment,  // Export for App.vue overflow detection
        isWaitingForStop,  // Export for App.vue
        isFinalizing: isFinalizingRef  // Export for overflow detection coordination
    }
}
