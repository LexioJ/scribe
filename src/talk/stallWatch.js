/**
 * Notices when people speak but no text arrives.
 *
 * Nobody reports that: Talk confirms the captions even if no sound reaches the
 * caption app (measured with Janus 1.4.6 and newer), and an encrypted call or a
 * stopped server look the same. A source that has worked before gets twice the
 * time for the second step: then it may just be noise that Talk takes for speech.
 *
 * @param {object} options
 * @param {number} options.limitSeconds of speech without text, before each of the two steps
 * @param {() => void} options.onRetry
 * @param {() => void} options.onGiveUp
 */
export function createStallWatch({ limitSeconds = 10, onRetry, onGiveUp }) {
    let missing = 0
    let hasRetried = false
    let hasWorked = false

    return {
        /** Call this once a second */
        tick(isAnyoneSpeaking) {
            const limit = hasRetried && hasWorked ? 2 * limitSeconds : limitSeconds
            if (!isAnyoneSpeaking || ++missing < limit) return
            missing = 0
            if (hasRetried) {
                onGiveUp()
            } else {
                hasRetried = true
                onRetry()
            }
        },
        /** Text arrived */
        heard() {
            missing = 0
            hasRetried = false
            hasWorked = true
        },
    }
}
