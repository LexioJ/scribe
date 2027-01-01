import { warn } from '../utils/logger.js'

const ASK_EVERY_MS = 20_000

/**
 * The captions of Talk are the best source of text, and often they are only
 * interrupted: Talk had to reconnect, or the caption app was restarted. While
 * another source has taken over, this notices when they are back.
 *
 * Talk confirms every request, so only a finished sentence counts.
 *
 * @param {ReturnType<import('./talkCall.js').openCall>} call
 * @param {() => void} onBack called once; from then on nobody waits any more
 * @param {object} options
 * @param {() => boolean} options.mayAsk false: the user wants no server any more, and the page has only got to know it now
 * @returns {() => void} stops waiting
 */
export function awaitCaptions(call, onBack, { mayAsk = () => true } = {}) {
    let isRequested = false
    const timer = setInterval(async () => {
        if (!mayAsk()) return stop()
        try {
            await call.requestCaptions()
            isRequested = true
        } catch (err) {
            warn('There are still no captions', err)
        }
    }, ASK_EVERY_MS)
    const stopListening = call.onCaption(({ isFinal }) => {
        if (!isFinal || !mayAsk()) return
        end()
        isRequested = false // Somebody needs them now
        onBack()
    })

    function end() {
        clearInterval(timer)
        stopListening()
    }

    function stop() {
        end()
        if (!isRequested || !call.isActive()) return
        // Otherwise the caption app goes on working for nobody
        isRequested = false
        call.releaseCaptions().catch(err => warn('Could not switch off the captions', err))
    }

    return stop
}
