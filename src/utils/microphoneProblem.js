import { translate as t } from '@nextcloud/l10n'

const TRY_MS = 5000
/** The page has to say at once that the microphone is gone */
const PERMISSION_MS = 500

const REASONS = {
    NotAllowedError: 'microphone',
    NotFoundError: 'no-microphone',
    NotReadableError: 'microphone-busy',
    AbortError: 'microphone-busy',
    OverconstrainedError: 'microphone-gone',
}

const inTime = (work, ms) => Promise.race([work, new Promise(resolve => setTimeout(resolve, ms, null))])

/** Why this page cannot open a microphone itself. null: it can, or it takes too long to know */
async function tryOwn() {
    const stream = navigator.mediaDevices.getUserMedia({ audio: true })
    // Only a try, also if the answer comes too late
    const letGo = stream.then(is => is.getTracks().forEach(track => track.stop())).then(() => null)
    return inTime(letGo.catch(err => REASONS[err?.name] ?? null), TRY_MS)
}

/**
 * Why a microphone could not be opened, for microphoneProblemText(). The recognizer of the browser opens one itself, that of the
 * system and not the one chosen in the browser. With "audio-capture" it gets no sound, but the page may still have some.
 *
 * @param {Error} err its cause counts as well
 * @returns {Promise<'microphone'|'no-microphone'|'microphone-busy'|'microphone-gone'|null>} null: it was something else
 */
export async function findMicrophoneProblem(err) {
    for (const { name, message } of [err, err?.cause].filter(Boolean)) {
        if (REASONS[name]) return REASONS[name]
        if (/: not-allowed$/.test(message)) return 'microphone'
        if (/: audio-capture$/.test(message)) return tryOwn()
    }
    return null
}

/** @returns {Promise<string|null>} 'granted' | 'denied' | 'prompt', null if the browser does not say */
export const microphonePermission = () => inTime(Promise.resolve(navigator.permissions?.query({ name: 'microphone' })).then(is => is?.state ?? null, () => null), PERMISSION_MS)

/** A header of the server can forbid the microphone to the whole page. Then no setting of the browser helps. Firefox does not say it. */
const isForbiddenByServer = () => (document.permissionsPolicy ?? document.featurePolicy)?.allowsFeature('microphone') === false

/** @returns {{name: string, description: string}|undefined} what is wrong, and what helps */
export function microphoneProblemText(problem) {
    const [name, description] = {
        microphone: [t('scribe', 'Scribe may not use the microphone'), isForbiddenByServer() ? t('scribe', 'The server does not allow it so far. Your administration can change that.') : t('scribe', 'Allow the microphone via the icon next to the address bar and try again.')],
        'no-microphone': [t('scribe', 'No microphone was found'), t('scribe', 'Connect one, or choose another one in the sound settings of your computer. Then try again.')],
        'microphone-busy': [t('scribe', 'The microphone cannot be used right now'), t('scribe', 'Another program may be using it, for example Teams or Zoom. Close that program and try again.')],
        'microphone-gone': [t('scribe', 'The chosen microphone is not there any more'), t('scribe', 'Connect it again, or choose another one in the sound settings of your computer. Then try again.')],
    }[problem] ?? []
    return name && { name, description }
}
